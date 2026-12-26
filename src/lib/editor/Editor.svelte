<script lang="ts">
  import { onMount, onDestroy } from "svelte";
  import { get } from "svelte/store";
  import {
    EditorView,
    keymap,
    lineNumbers,
    highlightActiveLine,
    highlightActiveLineGutter,
    drawSelection,
  } from "@codemirror/view";
  import { EditorState, Compartment } from "@codemirror/state";
  import {
    defaultKeymap,
    history,
    historyKeymap,
    undo as undoCmd,
    redo as redoCmd,
    undoDepth,
    redoDepth,
    deleteLine,
  } from "@codemirror/commands";
  import { searchKeymap } from "@codemirror/search";
  import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
  import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
  import { tags } from "@lezer/highlight";
  import { resolvedTheme } from "../theme/theme.ts";
  import { themePrefs } from "../stores/themePrefs.ts";
  import { markdownEnhancements } from "./markdownEnhance.ts";
  import { dragDropEnhancements } from "./dragDrop.ts";
  import { ghostTextExtension } from "../ai/ghostText.ts";
  import {
    inlineDiffExtension,
    syncDiffEffect,
    startInlineAiRewrite,
  } from "../ai/inlineDiff.ts";
  import { aiConfig, getActiveProfile, pendingDiff } from "../ai/store.ts";
  import { completeAiChat } from "../ai/client.ts";
  import { buildSmartPasteImagePrompt, buildSmartPasteTextPrompt } from "../ai/presets.ts";
  import { mode } from "../stores/mode.ts";
  import {
    outline,
    activeHeadingId,
    saveActiveHeading,
    type OutlineItem,
  } from "./../stores/outline.ts";
  import {
    saveEditorState,
    getEditorState,
    saveScrollPos,
    getScrollPos,
    editorHistory,
  } from "./editorState.ts";

  // props
  export let value: string;
  export let tabId: string;
  export let onInput: (v: string) => void = () => {};

  let host: HTMLElement;
  let view: EditorView | null = null;
  let lastExternal = value;
  let lastTabId = tabId;

  // 当前模式（响应式本地副本，供闭包读取）
  let curMode = $mode;
  $: curMode = $mode;
  let prevMode = $mode;
  // 切标签或大纲点击跳转后短暂抑制 scroll 联动，防止滚动重置/平滑动画冲掉已恢复的大纲焦点
  let suppressScrollSyncUntil = 0;
  let scrollRaf: number | null = null;
  let restoreTimers: ReturnType<typeof setTimeout>[] = [];
  let detachScroller: (() => void) | null = null;

  function clearRestoreTimers() {
    for (const timer of restoreTimers) clearTimeout(timer);
    restoreTimers = [];
  }

  /** 滚动到指定源码行（用于大纲跳转在编辑模式下定位） */
  export async function scrollToLine(line: number, headingId?: string) {
    if (!view) return;
    suppressScrollSyncUntil = performance.now() + 350;
    if (headingId !== undefined) {
      activeHeadingId.set(headingId);
      saveActiveHeading(lastTabId, headingId);
    }
    const lineCount = view.state.doc.lines;
    const targetLine = Math.max(1, Math.min(line + 1, lineCount));
    const pos = view.state.doc.line(targetLine).from;
    view.dispatch({
      effects: EditorView.scrollIntoView(pos, { y: "start", yMargin: 12 }),
      selection: { anchor: pos },
    });
    view.focus();
  }

  function updateActiveHeadingFromLine(lineNum: number) {
    const items: OutlineItem[] = get(outline);
    if (items.length === 0) {
      activeHeadingId.set(null);
      saveActiveHeading(lastTabId, null);
      return;
    }
    // 1-based 行号 → 找最后一个 line + 1 <= lineNum 的标题
    let found: OutlineItem | null = null;
    for (const it of items) {
      if (it.line + 1 <= lineNum) found = it;
      else break;
    }
    const nextId = found ? found.id : null;
    activeHeadingId.set(nextId);
    saveActiveHeading(lastTabId, nextId);
  }

  function updateActiveHeadingFromPos(v: EditorView, pos: number) {
    const clamped = Math.max(0, Math.min(pos, v.state.doc.length));
    const lineNum = v.state.doc.lineAt(clamped).number;
    updateActiveHeadingFromLine(lineNum);
  }

  /**
   * 根据编辑器视口顶部可见行，反查最近一个标题，更新大纲高亮。
   * 编辑/分栏模式下编辑器是主滚动源，用源码行号定位标题比 DOM 更直接。
   */
  function updateActiveHeadingFromEditor(v: EditorView) {
    if (v.scrollDOM.clientWidth === 0) return;
    try {
      const topLine = v.state.doc.lineAt(
        v.lineBlockAtHeight(v.scrollDOM.scrollTop + 40).from,
      ).number;
      updateActiveHeadingFromLine(topLine);
    } catch {
      /* 布局未稳定时跳过 */
    }
  }

  /** 撤销（供工具栏按钮调用） */
  export function undo() {
    if (view) undoCmd(view);
  }

  /** 重做（供工具栏按钮调用） */
  export function redo() {
    if (view) redoCmd(view);
  }

  /** 取编辑器视口顶部对应的 0-based 小数行号（用于分栏按行锚点同步） */
  export function getTopLine(): number | null {
    if (!view || view.scrollDOM.clientWidth === 0) return null;
    try {
      const scrollTop = view.scrollDOM.scrollTop + 4;
      const block = view.lineBlockAtHeight(scrollTop);
      const line = view.state.doc.lineAt(block.from);
      const frac = block.height > 0 ? Math.max(0, Math.min(1, (scrollTop - block.top) / block.height)) : 0;
      return line.number - 1 + frac;
    } catch {
      return null;
    }
  }

  /** 在当前光标位置插入文本（供原生拖拽图片/文件调用） */
  export function insertTextAtCursor(text: string) {
    if (!view || !text) return;
    const pos = view.state.selection.main.head;
    view.dispatch({
      changes: { from: pos, insert: text },
      selection: { anchor: pos + text.length },
      scrollIntoView: true,
    });
    view.focus();
  }

  /** 在外部应用 AI 编辑结果（计算最小公共前后缀diff，保留 Ctrl+Z 撤销栈） */
  export function applyContentEdit(newContent: string): boolean {
    if (!view) return false;
    const oldContent = view.state.doc.toString();
    if (oldContent === newContent) return true;
    let start = 0;
    const minLen = Math.min(oldContent.length, newContent.length);
    while (start < minLen && oldContent.charCodeAt(start) === newContent.charCodeAt(start)) {
      start++;
    }
    let oldEnd = oldContent.length;
    let newEnd = newContent.length;
    while (
      oldEnd > start &&
      newEnd > start &&
      oldContent.charCodeAt(oldEnd - 1) === newContent.charCodeAt(newEnd - 1)
    ) {
      oldEnd--;
      newEnd--;
    }
    const insert = newContent.slice(start, newEnd);
    view.dispatch({
      changes: { from: start, to: oldEnd, insert },
      scrollIntoView: true,
    });
    return true;
  }

  /** 触发编辑器内联 AI 改写/生成（显示红绿 Diff 确认条） */
  export function triggerInlineAi(instruction: string, label?: string) {
    if (!view) return;
    startInlineAiRewrite(view, instruction, undefined, label);
  }

  /** 触发智能粘贴 (Ctrl+Shift+V)：剪贴板截图转公式/表格/流程图，或杂乱文本转规整 Markdown */
  export async function triggerSmartPaste() {
    if (!view) return;
    const cfg = get(aiConfig);
    if (!cfg.enabled) return;

    const sel = view.state.selection.main;
    const from = sel.from;
    const to = sel.to;
    const original = from < to ? view.state.sliceDoc(from, to) : "";

    let imageDataUrl: string | null = null;
    try {
      if (navigator.clipboard?.read) {
        const items = await navigator.clipboard.read();
        for (const item of items) {
          const imgType = item.types.find((t) => t.startsWith("image/"));
          if (imgType) {
            const blob = await item.getType(imgType);
            imageDataUrl = await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onload = () => resolve(String(reader.result ?? ""));
              reader.onerror = () => reject(reader.error);
              reader.readAsDataURL(blob);
            });
            break;
          }
        }
      }
    } catch {
      /* 无图片或浏览器限制 read()，继续尝试纯文本 */
    }

    if (imageDataUrl) {
      pendingDiff.set({
        from,
        to,
        original,
        proposed: "",
        streaming: true,
        promptLabel: "📸 截图识别转 Markdown",
      });
      try {
        const out = await completeAiChat({
          profile: getActiveProfile(cfg),
          proxyUrl: cfg.proxyUrl,
          useVisionModel: true,
          messages: [
            {
              role: "user",
              content: [
                { type: "text", text: buildSmartPasteImagePrompt() },
                { type: "image_url", image_url: { url: imageDataUrl } },
              ],
            },
          ],
          temperature: 0.1,
        });
        pendingDiff.set({
          from,
          to,
          original,
          proposed: out.trim(),
          streaming: false,
          promptLabel: "📸 截图识别转 Markdown",
        });
      } catch (e) {
        pendingDiff.set({
          from,
          to,
          original,
          proposed: "",
          streaming: false,
          promptLabel: "📸 截图识别转 Markdown",
          error: String(e instanceof Error ? e.message : e),
        });
      }
      return;
    }

    let rawText = "";
    try {
      rawText = (await navigator.clipboard?.readText?.()) ?? "";
    } catch {
      rawText = "";
    }
    if (!rawText.trim()) {
      alert("剪贴板为空或无权限读取。");
      return;
    }

    pendingDiff.set({
      from,
      to,
      original,
      proposed: "",
      streaming: true,
      promptLabel: "📋 智能粘贴整理",
    });
    try {
      const out = await completeAiChat({
        profile: getActiveProfile(cfg),
        proxyUrl: cfg.proxyUrl,
        messages: [{ role: "user", content: buildSmartPasteTextPrompt(rawText.slice(0, 10000)) }],
        temperature: 0.2,
      });
      pendingDiff.set({
        from,
        to,
        original,
        proposed: out.trim(),
        streaming: false,
        promptLabel: "📋 智能粘贴整理",
      });
    } catch (e) {
      pendingDiff.set({
        from,
        to,
        original,
        proposed: "",
        streaming: false,
        promptLabel: "📋 智能粘贴整理",
        error: String(e instanceof Error ? e.message : e),
      });
    }
  }

  /** 取编辑器视口顶部可见的文档偏移（pos）。
   *  用 lineBlockAtHeight 从 scrollDOM 顶部反查行，再取该行起点 pos。
   *  scrollTop 受 setState 后 DOM 布局未稳定影响，pos 语义稳定可靠。 */
  function topVisiblePos(): number {
    if (!view) return 0;
    try {
      const block = view.lineBlockAtHeight(
        view.scrollDOM.scrollTop + 4,
      );
      return block.from;
    } catch {
      return 0;
    }
  }

  // 亮/暗 Markdown 语法高亮样式
  const lightStyle = HighlightStyle.define([
    { tag: tags.heading, color: "#1f2328", fontWeight: "600" },
    { tag: tags.strong, fontWeight: "700" },
    { tag: tags.emphasis, fontStyle: "italic" },
    { tag: tags.link, color: "#0969da", textDecoration: "underline" },
    { tag: tags.url, color: "#0969da" },
    { tag: tags.quote, color: "#656d76", fontStyle: "italic" },
    { tag: tags.monospace, color: "#1f2328", background: "#f6f8fa" },
    { tag: tags.processingInstruction, color: "#8c959f" },
  ]);
  const darkStyle = HighlightStyle.define([
    { tag: tags.heading, color: "#e6edf3", fontWeight: "600" },
    { tag: tags.strong, fontWeight: "700" },
    { tag: tags.emphasis, fontStyle: "italic" },
    { tag: tags.link, color: "#58a6ff", textDecoration: "underline" },
    { tag: tags.url, color: "#58a6ff" },
    { tag: tags.quote, color: "#8b949e", fontStyle: "italic" },
    { tag: tags.monospace, color: "#e6edf3", background: "#161b22" },
    { tag: tags.processingInstruction, color: "#6e7681" },
  ]);

  const syntaxThemeComp = new Compartment();
  let lastSyntaxTheme = $resolvedTheme;
  let lastFontSize = $themePrefs.readingFontSize;

  function currentMdStyle() {
    return $resolvedTheme === "dark" ? darkStyle : lightStyle;
  }

  function buildExtensions() {
    const mdStyle = currentMdStyle();
    return [
      EditorView.lineWrapping,
      // 拼写检查：启用浏览器原生拼写检查（英文等拉丁语系）。
      // 中文等 CJK 语种浏览器不检查，无副作用。
      EditorView.contentAttributes.of({
        spellcheck: "true",
        autocorrect: "on",
        autocapitalize: "on",
      }),
      lineNumbers(),
      highlightActiveLine(),
      highlightActiveLineGutter(),
      drawSelection(),
      history(),
      ...markdownEnhancements,
      ...dragDropEnhancements,
      ...ghostTextExtension,
      ...inlineDiffExtension,
      keymap.of([
        // Ctrl+D 删除当前行（必须置于 defaultKeymap 之前，
        // 覆盖后者将 Ctrl-D 绑到"向下复制行"的默认行为）
        { key: "Ctrl-d", run: deleteLine },
        ...defaultKeymap,
        ...historyKeymap,
        ...searchKeymap,
      ]),
      markdown({ base: markdownLanguage }),
      syntaxThemeComp.of(syntaxHighlighting(mdStyle)),
      EditorView.updateListener.of((vu) => {
        if (vu.docChanged) {
          lastExternal = vu.state.doc.toString();
          onInput(lastExternal);
        }
        // 用户主动移动光标/选区时同步左侧大纲焦点（跳过程序触发的选区更新与抑制窗口）
        if (
          vu.selectionSet &&
          (curMode === "edit" || curMode === "split") &&
          performance.now() >= suppressScrollSyncUntil &&
          vu.transactions.some((tr) => tr.isUserEvent("select"))
        ) {
          updateActiveHeadingFromPos(vu.view, vu.state.selection.main.head);
        }
        // 更新撤销/重做可用性（仅在变化时 set，避免频繁重渲染）
        const canUndo = undoDepth(vu.state) > 0;
        const canRedo = redoDepth(vu.state) > 0;
        if (
          canUndo !== lastHist.canUndo ||
          canRedo !== lastHist.canRedo
        ) {
          lastHist = { canUndo, canRedo };
          editorHistory.set(lastHist);
        }
      }),
    ];
  }

  let lastHist = { canUndo: false, canRedo: false };

  onMount(() => {
    // 启动时若该标签有缓存状态（如从草稿恢复后切回），优先恢复
    const saved = getEditorState(tabId);
    const initial =
      saved && saved.doc.toString() === value
        ? saved
        : EditorState.create({ doc: value, extensions: buildExtensions() });
    view = new EditorView({ parent: host, state: initial });
    lastExternal = view.state.doc.toString();
    lastTabId = tabId;
    // 监听滚动容器（rAF 节流）联动大纲高亮
    const scroller = view.scrollDOM;
    const onScroll = () => {
      if (scrollRaf !== null) return;
      scrollRaf = requestAnimationFrame(() => {
        scrollRaf = null;
        if (
          view &&
          (curMode === "edit" || curMode === "split") &&
          performance.now() >= suppressScrollSyncUntil
        ) {
          updateActiveHeadingFromEditor(view);
        }
      });
    };
    scroller.addEventListener("scroll", onScroll, { passive: true });
    detachScroller = () => scroller.removeEventListener("scroll", onScroll);

    // 恢复缓存的滚动位置（deferred 后 DOM 已布局）
    const savedPos = getScrollPos(tabId);
    if (savedPos != null) {
      requestAnimationFrame(() => {
        if (view) {
          const clamped = Math.max(0, Math.min(savedPos, view.state.doc.length));
          view.dispatch({
            effects: EditorView.scrollIntoView(clamped, { y: "start", yMargin: 0 }),
          });
        }
      });
    }
    // 同步初始撤销/重做可用性
    const canUndo = undoDepth(view.state) > 0;
    const canRedo = redoDepth(view.state) > 0;
    if (canUndo !== lastHist.canUndo || canRedo !== lastHist.canRedo) {
      lastHist = { canUndo, canRedo };
      editorHistory.set(lastHist);
    }
    // 编辑模式下初始即定位大纲高亮
    if (curMode === "edit" || curMode === "split") {
      updateActiveHeadingFromEditor(view);
    }
  });

  onDestroy(() => {
    clearRestoreTimers();
    if (scrollRaf !== null) {
      cancelAnimationFrame(scrollRaf);
      scrollRaf = null;
    }
    if (detachScroller) {
      detachScroller();
      detachScroller = null;
    }
    // 卸载前存出当前标签状态与滚动位置，便于组件重建时恢复
    if (view) {
      saveEditorState(lastTabId, view.state);
      if (view.scrollDOM.clientWidth > 0) {
        saveScrollPos(lastTabId, topVisiblePos());
      }
    }
    view?.destroy();
    view = null;
  });

  // 切标签：存出旧标签状态与滚动位置，恢复/重建新标签状态。
  // 必须置于内容同步块之前，保证切标签优先于内容同步。
  $: if (view && tabId !== lastTabId) {
    clearRestoreTimers();
    saveEditorState(lastTabId, view.state);
    // 若切走前处于阅读模式（编辑器列被折叠为 0 宽），不要覆盖之前缓存的编辑滚动位置
    const wasCollapsed = view.scrollDOM.clientWidth < 50;
    if (!wasCollapsed) {
      saveScrollPos(lastTabId, topVisiblePos());
    }
    lastTabId = tabId;
    prevMode = curMode;
    const saved = getEditorState(tabId);
    if (saved && saved.doc.toString() === value) {
      // 恢复缓存状态（含 undo 历史/光标/选区），setState 不压入撤销栈
      view.setState(saved);
    } else {
      // 内容与缓存不一致（如磁盘重载）→ 重建
      view.setState(
        EditorState.create({ doc: value, extensions: buildExtensions() }),
      );
    }
    // 确保切回的缓存 state 也使用当前主题
    view.dispatch({
      effects: syntaxThemeComp.reconfigure(syntaxHighlighting(currentMdStyle())),
    });
    lastExternal = value;
    // 同步当前标签撤销/重做可用性
    const canUndo = undoDepth(view.state) > 0;
    const canRedo = redoDepth(view.state) > 0;
    if (canUndo !== lastHist.canUndo || canRedo !== lastHist.canRedo) {
      lastHist = { canUndo, canRedo };
      editorHistory.set(lastHist);
    }

    // 切标签后抑制滚动联动，避免 setState 瞬时 scrollTop=0 冲掉缓存的大纲焦点
    suppressScrollSyncUntil = performance.now() + (wasCollapsed ? 480 : 350);
    const savedPos = getScrollPos(tabId);
    const targetTab = tabId;

    if (curMode === "edit" || curMode === "split") {
      // 若 EditorPane 无有效缓存大纲焦点，则按恢复位置或光标位置即时推算
      if (get(activeHeadingId) == null) {
        updateActiveHeadingFromPos(view, savedPos ?? view.state.selection.main.head);
      }
    }

    // 滚动位置不在 EditorState 内，setState 不保留——用 scrollIntoView 恢复，同时恢复编辑区焦点。
    // 若编辑器列从阅读模式展开（0 → 1fr 有 180ms 过渡），需在过渡完成后重测布局并再次应用。
    const applyRestore = () => {
      if (!view || lastTabId !== targetTab) return;
      if (savedPos != null) {
        const clamped = Math.max(0, Math.min(savedPos, view.state.doc.length));
        view.dispatch({
          effects: EditorView.scrollIntoView(clamped, { y: "start", yMargin: 0 }),
        });
      }
      if (curMode === "edit" || curMode === "split") {
        view.focus();
      }
    };
    restoreTimers.push(setTimeout(applyRestore, 0));
    if (wasCollapsed) {
      restoreTimers.push(
        setTimeout(() => {
          if (!view || lastTabId !== targetTab) return;
          view.requestMeasure();
          applyRestore();
        }, 220),
      );
    }
  }

  // 同步 AI Inline Diff 提案到 CodeMirror 装饰
  $: if (view) {
    const val = $pendingDiff;
    queueMicrotask(() => {
      if (view) view.dispatch({ effects: syncDiffEffect.of(val) });
    });
  }

  // 主题切换时实时重配 CodeMirror 语法高亮，不重建 EditorState
  $: if (view && $resolvedTheme !== lastSyntaxTheme) {
    lastSyntaxTheme = $resolvedTheme;
    view.dispatch({
      effects: syntaxThemeComp.reconfigure(syntaxHighlighting(currentMdStyle())),
    });
  }

  // 字号缩放时通知 CodeMirror 重新测量行高与行号槽
  $: if (view && $themePrefs.readingFontSize !== lastFontSize) {
    lastFontSize = $themePrefs.readingFontSize;
    requestAnimationFrame(() => view?.requestMeasure());
  }

  // 模式切换到编辑/分栏时，按编辑器滚动位置定位大纲高亮
  $: if (view && curMode !== prevMode) {
    prevMode = curMode;
    if (
      (curMode === "edit" || curMode === "split") &&
      performance.now() >= suppressScrollSyncUntil
    ) {
      updateActiveHeadingFromEditor(view);
    }
  }

  // 外部 value 变化时同步到编辑器（避免覆盖用户正在输入的内容）
  // 仅同标签内的外部变动（如打开文件就地替换、磁盘重载）触发；切标签由上面的块处理。
  // 用 setState 重建而非 dispatch 全文替换——dispatch 会把替换压入撤销栈，
  // 导致打开文件后 Ctrl+Z 能撤销回空白模板（"回退到空白文档"bug）。
  // 外部整体内容变化语义上是"新文档"，旧撤销历史无意义，重建清空。
  $: if (view && tabId === lastTabId && value !== lastExternal) {
    lastExternal = value;
    view.setState(
      EditorState.create({ doc: value, extensions: buildExtensions() }),
    );
    // 重建后同步撤销/重做可用性
    const canUndo = undoDepth(view.state) > 0;
    const canRedo = redoDepth(view.state) > 0;
    if (canUndo !== lastHist.canUndo || canRedo !== lastHist.canRedo) {
      lastHist = { canUndo, canRedo };
      editorHistory.set(lastHist);
    }
  }
</script>

<div class="editor-wrap" bind:this={host}></div>

<style>
  .editor-wrap {
    height: 100%;
    overflow: hidden;
  }
  .editor-wrap :global(.cm-editor) {
    height: 100%;
  }
</style>
