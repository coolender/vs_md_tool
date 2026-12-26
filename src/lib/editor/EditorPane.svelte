<script lang="ts">
  import { onMount, onDestroy } from "svelte";
  import Editor from "./Editor.svelte";
  import Preview from "./Preview.svelte";
  import { syncScroll } from "./scrollSync.ts";
  import { mode, saveTabMode, getTabMode } from "../stores/mode.ts";
  import { doc, setContent, activeId } from "../stores/doc.ts";
  import { extractOutline } from "../markdown/parser.ts";
  import {
    outline,
    activeHeadingId,
    saveActiveHeading,
    getActiveHeading,
    type OutlineItem,
  } from "../stores/outline.ts";
  import { scheduleAutoSave } from "../stores/fileWatch.ts";
  import { recordNav, isRestoringNav } from "../stores/navHistory.ts";
  import { get } from "svelte/store";
  let editorEl: HTMLElement;
  let previewEl: HTMLElement;
  let paneEl: HTMLElement;
  let previewComponent: Preview;
  let editorComponent: Editor;
  let detachSync: (() => void) | null = null;
  let splitRatio = 50;
  let resizingSplit = false;

  function startSplitResize(e: PointerEvent) {
    if (e.button !== 0 || !paneEl) return;
    e.preventDefault();
    resizingSplit = true;
    document.body.style.userSelect = "none";
    document.body.style.cursor = "col-resize";
    const onMove = (ev: PointerEvent) => {
      const rect = paneEl.getBoundingClientRect();
      if (rect.width <= 0) return;
      const pct = ((ev.clientX - rect.left) / rect.width) * 100;
      splitRatio = Math.max(20, Math.min(80, Math.round(pct * 10) / 10));
    };
    const finish = () => {
      if (!resizingSplit) return;
      resizingSplit = false;
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
  }

  function resetSplitRatio() {
    splitRatio = 50;
  }

  // 记录上次活动标签与内容，用于切标签立即同步大纲
  let lastActiveId = $activeId;
  let lastDocPath = $doc.path;
  let lastOutlineContent = "";
  let outlineTimer: ReturnType<typeof setTimeout> | null = null;

  function syncOutlineNow(content: string): OutlineItem[] {
    if (outlineTimer) {
      clearTimeout(outlineTimer);
      outlineTimer = null;
    }
    lastOutlineContent = content;
    const items = extractOutline(content);
    outline.set(items);
    return items;
  }

  function scheduleOutlineSync(content: string) {
    if (outlineTimer) clearTimeout(outlineTimer);
    outlineTimer = setTimeout(() => {
      outlineTimer = null;
      syncOutlineNow(content);
    }, 180);
  }

  function handleInput(v: string) {
    setContent(v);
    scheduleAutoSave(get(activeId));
  }

  /** 滚动到指定锚点：根据当前模式委托给编辑器或预览。
   *  - edit / split：编辑器定位到源码行（split 同时让预览滚动）
   *  - read：预览滚动到锚点元素
   */
  export async function scrollToId(id: string) {
    recordNav({ tabId: $activeId, path: $doc.path, headingId: get(activeHeadingId) });
    activeHeadingId.set(id);
    saveActiveHeading($activeId, id);
    recordNav({ tabId: $activeId, path: $doc.path, headingId: id });
    const m = $mode;
    if (m === "read") {
      await previewComponent?.scrollToId?.(id);
      return;
    }
    // 编辑/分栏模式：从大纲 id 找到对应源码行号，编辑器定位
    const item = $outline.find((it) => it.id === id);
    const line = item?.line ?? 0;
    await editorComponent?.scrollToLine?.(line, id);
    if (m === "split") {
      // 分栏下也尝试同步预览
      await previewComponent?.scrollToId?.(id);
    }
  }

  /** 打开阅读区页内查找条 */
  export function openPreviewFind() {
    previewComponent?.openFind?.();
  }

  /** 返回预览区 prose 容器 DOM（用于导出 HTML） */
  export function getPreviewContainer(): HTMLElement | null {
    return previewComponent?.getContainer?.() ?? null;
  }

  /** 向编辑区光标处插入文本 */
  export function insertText(text: string) {
    editorComponent?.insertTextAtCursor?.(text);
  }

  /** 应用 AI 生成的全文修改（保留编辑器撤销栈） */
  export function applyContentEdit(newContent: string): boolean {
    return editorComponent?.applyContentEdit?.(newContent) ?? false;
  }

  /** 按 0-based 行号跳转到编辑区或阅读区 */
  export async function scrollToLine(line0: number) {
    if ($mode === "read") {
      previewComponent?.scrollToLine?.(line0);
      return;
    }
    await editorComponent?.scrollToLine?.(line0);
    if ($mode === "split") {
      previewComponent?.scrollToLine?.(line0);
    }
  }

  /** 触发编辑区内联 AI 改写 */
  export function triggerInlineAi(instruction: string, label?: string) {
    editorComponent?.triggerInlineAi?.(instruction, label);
  }

  /** 触发智能粘贴 (Ctrl+Shift+V) */
  export async function triggerSmartPaste() {
    await editorComponent?.triggerSmartPaste?.();
  }

  /** 撤销（转发给 Editor，供工具栏按钮调用） */
  export function undo() {
    editorComponent?.undo?.();
  }

  /** 重做（转发给 Editor，供工具栏按钮调用） */
  export function redo() {
    editorComponent?.redo?.();
  }

  // 滚动同步：编辑器滚动 -> 预览滚动（仅分栏模式）
  function setupSync() {
    if (detachSync) {
      detachSync();
      detachSync = null;
    }
    if ($mode !== "split") return;
    const cmScroller = editorEl.querySelector(".cm-scroller") as HTMLElement | null;
    const scrollTarget = previewEl.querySelector(".preview-scroll") as HTMLElement | null;
    const contentEl = previewComponent?.getContainer?.() ?? null;
    if (cmScroller && scrollTarget) {
      detachSync = syncScroll(
        cmScroller,
        scrollTarget,
        () => editorComponent?.getTopLine?.() ?? null,
        contentEl,
      );
    }
  }

  $: if (editorEl && previewEl) {
    // 模式变化时重置同步
    void $mode;
    requestAnimationFrame(setupSync);
  }

  // 切标签：存出旧标签的模式与大纲焦点，恢复新标签的模式，并同步更新大纲与焦点
  $: if ($activeId !== lastActiveId) {
    if (lastActiveId) {
      saveTabMode(lastActiveId, $mode);
      saveActiveHeading(lastActiveId, get(activeHeadingId));
    }
    const saved = getTabMode($activeId);
    if (saved && saved !== $mode) mode.set(saved);

    const nextItems = syncOutlineNow($doc.content);
    const savedHeading = getActiveHeading($activeId);
    const validHeading =
      savedHeading && nextItems.some((it) => it.id === savedHeading)
        ? savedHeading
        : null;
    activeHeadingId.set(validHeading);

    lastActiveId = $activeId;
    lastDocPath = $doc.path;
    if (!isRestoringNav() && $doc.path) {
      recordNav({ tabId: $activeId, path: $doc.path, headingId: validHeading });
    }
  }

  // 同标签内内容变化（输入或就地打开文件替换空白页）→ 更新大纲
  $: if ($activeId === lastActiveId && $doc.content !== lastOutlineContent) {
    if ($doc.path !== lastDocPath) {
      lastDocPath = $doc.path;
      syncOutlineNow($doc.content);
    } else {
      scheduleOutlineSync($doc.content);
    }
  }

  onMount(() => {
    syncOutlineNow($doc.content);
    requestAnimationFrame(setupSync);
  });

  onDestroy(() => {
    if (outlineTimer) {
      clearTimeout(outlineTimer);
      outlineTimer = null;
    }
    if (detachSync) {
      detachSync();
      detachSync = null;
    }
  });
</script>

<div
  class="pane"
  class:dragging={resizingSplit}
  data-mode={$mode}
  bind:this={paneEl}
  style={$mode === "split" ? `grid-template-columns: ${splitRatio}% 6px 1fr;` : undefined}
>
  <div class="pane-col editor-col" bind:this={editorEl}>
    <Editor value={$doc.content} tabId={$activeId} onInput={handleInput} bind:this={editorComponent} />
  </div>
  <!-- svelte-ignore a11y-no-static-element-interactions -->
  <div
    class="split-resizer"
    class:active={$mode === "split"}
    title="左右拖动调整分栏比例（双击均分）"
    on:pointerdown={startSplitResize}
    on:dblclick={resetSplitRatio}
  ></div>
  <div class="pane-col preview-col" bind:this={previewEl}>
    <Preview source={$doc.content} mode={$mode} tabId={$activeId} bind:this={previewComponent} />
  </div>
</div>

<style>
  .pane {
    display: grid;
    height: 100%;
    min-height: 0;
    transition: grid-template-columns 0.18s ease;
  }
  .pane.dragging {
    transition: none;
  }
  .pane[data-mode="split"] {
    grid-template-columns: 1fr 6px 1fr;
  }
  .pane[data-mode="read"] {
    grid-template-columns: 0 0 1fr;
  }
  .pane[data-mode="edit"] {
    grid-template-columns: 1fr 0 0;
  }
  .split-resizer {
    position: relative;
    cursor: col-resize;
    background: var(--border-soft);
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
  }
  .split-resizer:not(.active) {
    pointer-events: none;
  }
  .split-resizer::after {
    content: "";
    width: 2px;
    height: 32px;
    border-radius: 2px;
    background: var(--border);
    opacity: 0;
    transition: opacity 0.15s, background 0.15s;
  }
  .split-resizer:hover::after,
  .pane.dragging .split-resizer::after {
    opacity: 1;
    background: var(--accent);
  }
  .split-resizer:hover,
  .pane.dragging .split-resizer {
    background: color-mix(in srgb, var(--accent) 20%, transparent);
  }
  .pane-col {
    min-width: 0;
    overflow: hidden;
  }
  .pane[data-mode="read"] .editor-col {
    visibility: hidden;
    pointer-events: none;
  }
  .pane[data-mode="edit"] .preview-col {
    visibility: hidden;
    pointer-events: none;
  }
</style>
