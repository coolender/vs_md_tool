<script lang="ts">
  import { onMount, onDestroy } from "svelte";
  import {
    aiConfig,
    dispatchAiAction,
    updateAiConfig,
    popoverMute,
    mutePopoverForDoc,
    mutePopoverForSession,
    isPopoverAllowed,
  } from "./store.ts";
  import { addSidecarAnnotation } from "./annotations.ts";
  import { doc, activeId } from "../stores/doc.ts";
  import { isTauri } from "../tauri/fs.ts";
  import type { SidecarColor } from "./types.ts";

  export let onEditorRewrite: (instruction: string, label: string) => void = () => {};

  let visible = false;
  let x = 0;
  let y = 0;
  let placeBelow = false;
  let selection = "";
  let inEditor = false;
  let noteMode = false;
  let noteText = "";
  let muteMenuOpen = false;
  let altDuringDrag = false;
  let showTimer: ReturnType<typeof setTimeout> | null = null;

  function hide() {
    if (showTimer) {
      clearTimeout(showTimer);
      showTimer = null;
    }
    visible = false;
    noteMode = false;
    muteMenuOpen = false;
    noteText = "";
  }

  function updateFromSelection(ev?: MouseEvent, altHeld = false) {
    const gate = isPopoverAllowed($aiConfig, $popoverMute, $activeId, $doc.path, altHeld);
    if (!gate.allowed) {
      hide();
      return;
    }
    const target = ev?.target as HTMLElement | null;
    if (target?.closest(".ai-sel-pop")) return;

    const sel = window.getSelection();
    const text = sel?.toString().trim() ?? "";
    if (text.length < 2 || !sel || sel.rangeCount === 0) {
      hide();
      return;
    }

    const anchorNode = sel.anchorNode;
    const anchorEl =
      anchorNode instanceof HTMLElement ? anchorNode : anchorNode?.parentElement;
    if (!anchorEl) {
      hide();
      return;
    }

    const insideEditor = Boolean(anchorEl.closest(".cm-editor"));
    const insidePreview = Boolean(anchorEl.closest(".preview-scroll .prose"));
    if (!insideEditor && !insidePreview) {
      hide();
      return;
    }

    const range = sel.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0 && !ev) {
      hide();
      return;
    }

    const vw = window.innerWidth;
    const baseX = rect.width > 0 ? rect.left + rect.width / 2 : (ev?.clientX ?? 200);
    const nearTop = (rect.height > 0 ? rect.top : (ev?.clientY ?? 120)) < 115;

    selection = text;
    inEditor = insideEditor;
    placeBelow = nearTop;
    x = Math.max(12, Math.min(vw - 440, baseX - 180));
    y = nearTop
      ? (rect.height > 0 ? rect.bottom + 10 : (ev?.clientY ?? 120) + 14)
      : (rect.height > 0 ? rect.top - 10 : (ev?.clientY ?? 120) - 10);
    noteMode = false;
    muteMenuOpen = false;
    visible = true;
  }

  function onMouseDown(e: MouseEvent) {
    const target = e.target as HTMLElement | null;
    if (target?.closest(".ai-sel-pop")) return;
    altDuringDrag = e.altKey;
    hide();
  }

  function onMouseUp(e: MouseEvent) {
    const target = e.target as HTMLElement | null;
    if (target?.closest(".ai-sel-pop")) return;
    const altHeld = Boolean(e.altKey || altDuringDrag);
    altDuringDrag = false;
    if (showTimer) clearTimeout(showTimer);
    showTimer = setTimeout(() => {
      showTimer = null;
      updateFromSelection(e, altHeld);
    }, 60);
  }

  function onKeydown(e: KeyboardEvent) {
    if (e.key === "Alt") {
      altDuringDrag = true;
      return;
    }
    if (e.key === "Escape" && visible) {
      hide();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c" && visible) {
      hide();
    }
  }

  function onScrollCapture() {
    if (visible) hide();
  }

  onMount(() => {
    window.addEventListener("scroll", onScrollCapture, true);
  });

  onDestroy(() => {
    if (showTimer) clearTimeout(showTimer);
    window.removeEventListener("scroll", onScrollCapture, true);
  });

  function runPreviewAction(
    action: "explain" | "translate" | "diagram" | "docVsCode" | "handoff" | "ask" | "editDoc" | "svgChart",
    customPrompt?: string,
  ) {
    const q = selection;
    hide();
    dispatchAiAction({ action, selection: q, prompt: customPrompt });
  }

  function runRewrite(instruction: string, label: string) {
    hide();
    onEditorRewrite(instruction, label);
  }

  async function saveHighlight(color: SidecarColor, note = "") {
    if (!$doc.path) {
      alert("请先保存文档后再添加无侵入伴生批注。");
      return;
    }
    const q = selection;
    hide();
    await addSidecarAnnotation($doc.path, {
      quote: q,
      color,
      note,
      kind: "user",
    });
  }

  function muteDoc() {
    mutePopoverForDoc($activeId, $doc.path);
    hide();
  }

  function muteSession() {
    mutePopoverForSession();
    hide();
  }

  function switchAltMode() {
    updateAiConfig({ selectionPopoverMode: "alt", selectionPopover: true });
    hide();
  }

  function disablePermanently() {
    updateAiConfig({ selectionPopoverMode: "off", selectionPopover: false });
    hide();
  }
</script>

<svelte:window
  on:mousedown={onMouseDown}
  on:mouseup={onMouseUp}
  on:keydown={onKeydown}
  on:copy={hide}
  on:cut={hide}
/>

{#if visible && $aiConfig.enabled && $aiConfig.selectionPopover}
  <!-- svelte-ignore a11y-no-static-element-interactions, a11y-click-events-have-key-events -->
  <div
    class="ai-sel-pop"
    class:place-above={!placeBelow}
    style="left:{x}px; top:{y}px"
    on:mousedown|stopPropagation|preventDefault
    on:click|stopPropagation
  >
    {#if noteMode}
      <div class="note-box">
        <input
          class="note-input"
          type="text"
          bind:value={noteText}
          placeholder="输入批注内容（不改原文件）..."
          on:keydown={(e) => {
            if (e.key === "Enter") void saveHighlight("yellow", noteText);
          }}
        />
        <button type="button" class="pop-btn primary" on:click={() => void saveHighlight("yellow", noteText)}>保存</button>
        <button type="button" class="pop-btn" on:click={() => (noteMode = false)}>取消</button>
      </div>
    {:else if muteMenuOpen}
      <button type="button" class="pop-btn" on:click={muteDoc} title="仅当前文档在本次打开期间不再弹出">📄 本文档不弹</button>
      <button type="button" class="pop-btn" on:click={muteSession} title="本次启动期间所有文档暂停弹出（重开软件恢复）">🌙 本次启动静音</button>
      <button type="button" class="pop-btn" on:click={switchAltMode} title="改为仅在按住 Alt 划词时弹出，日常复制不打扰">⌨ 仅按住 Alt 弹出</button>
      <button type="button" class="pop-btn danger" on:click={disablePermanently} title="永久关闭划词浮窗（可在 AI 抽屉或设置重新开启）">🚫 永久关闭</button>
      <button type="button" class="pop-btn" on:click={() => (muteMenuOpen = false)}>返回</button>
    {:else if inEditor}
      <button type="button" class="pop-btn" on:click={() => runRewrite("请润色优化以下内容，使其表达更专业清晰，保持原意不变：", "✨ 润色")}>✨ 润色</button>
      <button type="button" class="pop-btn" on:click={() => runRewrite("请精简以下内容，保留全部核心技术信息，删去冗余表述：", "✂️ 精简")}>✂️ 精简</button>
      <button type="button" class="pop-btn" on:click={() => runRewrite("请适当补充细节、示例或说明来扩写以下内容：", "📝 扩写")}>📝 扩写</button>
      <button type="button" class="pop-btn" on:click={() => runRewrite("请将以下内容整理为结构清晰的 Markdown 表格：", "📋 表格")}>📋 表格</button>
      <button type="button" class="pop-btn" on:click={() => runRewrite("请将以下描述转化为合法的 Mermaid 流程图（输出 ```mermaid 代码块）：", "📊 图解")}>📊 流程图</button>
      <button type="button" class="pop-btn" on:click={() => runPreviewAction("svgChart")} title="转化为自适应亮暗主题的纯矢量 <svg> 图表/信息卡">🖼 SVG图</button>
      <button type="button" class="pop-btn" on:click={() => runRewrite("请将以下数学或逻辑描述转化为标准 KaTeX 公式（行内 $...$ 或块级 $$...$$）：", "∑ 公式")}>∑ 公式</button>
      <button type="button" class="pop-btn" on:click={() => runPreviewAction("docVsCode")}>🔍 核验</button>
      {#if isTauri}
        <button type="button" class="pop-btn" on:click={() => runPreviewAction("handoff")} title="带上下文启动 Claude Code / Codex / Cursor / VS Code 深度分析">🚀 深挖</button>
      {/if}
      <button type="button" class="pop-btn" on:click={() => runPreviewAction("ask")}>💬 追问</button>
      <span class="pop-sep"></span>
      <button type="button" class="pop-btn muted" on:click={() => (muteMenuOpen = true)} title="暂停或关闭划词浮窗">🔕</button>
      <button type="button" class="pop-btn muted" on:click={hide} title="关闭本次浮窗 (Esc)">×</button>
    {:else}
      <button type="button" class="pop-btn" on:click={() => runPreviewAction("explain")}>💡 解释</button>
      <button type="button" class="pop-btn" on:click={() => runPreviewAction("translate")}>🌐 翻译</button>
      <button type="button" class="pop-btn" on:click={() => runPreviewAction("editDoc")} title="交给 AI 助手生成可直接应用的文档修改">✏️ AI 改写</button>
      <button type="button" class="pop-btn" on:click={() => runPreviewAction("diagram")}>📊 图解</button>
      <button type="button" class="pop-btn" on:click={() => runPreviewAction("svgChart")} title="将选中文字或表格转化为纯矢量 <svg> 图表/信息卡">🖼 SVG图</button>
      <button type="button" class="pop-btn" on:click={() => runPreviewAction("docVsCode")}>🔍 源码核验</button>
      {#if isTauri}
        <button type="button" class="pop-btn" on:click={() => runPreviewAction("handoff")} title="带上下文启动 Claude Code / Codex / Cursor / VS Code 深度分析">🚀 深挖</button>
      {/if}
      {#if $aiConfig.sidecarAnnotations}
        <span class="pop-sep"></span>
        <button type="button" class="pop-btn dot" on:click={() => void saveHighlight("yellow")} title="无侵入黄标">🟡</button>
        <button type="button" class="pop-btn dot" on:click={() => void saveHighlight("blue")} title="无侵入蓝标">🔵</button>
        <button type="button" class="pop-btn dot" on:click={() => void saveHighlight("red")} title="无侵入红标">🔴</button>
        <button type="button" class="pop-btn" on:click={() => (noteMode = true)} title="添加伴生便签">📌 批注</button>
      {/if}
      <button type="button" class="pop-btn" on:click={() => runPreviewAction("ask")}>💬 追问</button>
      {#each $aiConfig.customPrompts.slice(0, 3) as cp}
        <button type="button" class="pop-btn" on:click={() => runPreviewAction("ask", cp.prompt)}>{cp.name}</button>
      {/each}
      <span class="pop-sep"></span>
      <button type="button" class="pop-btn muted" on:click={() => (muteMenuOpen = true)} title="暂停或关闭划词浮窗">🔕</button>
      <button type="button" class="pop-btn muted" on:click={hide} title="关闭本次浮窗 (Esc)">×</button>
    {/if}
  </div>
{/if}

<style>
  .ai-sel-pop {
    position: fixed;
    z-index: 260;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px;
    max-width: 440px;
    padding: 4px;
    border-radius: 8px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.2);
  }
  .ai-sel-pop.place-above {
    transform: translateY(-100%);
  }
  .pop-btn {
    height: 26px;
    padding: 0 7px;
    border-radius: 5px;
    font-size: 12px;
    color: var(--fg);
    cursor: pointer;
    white-space: nowrap;
  }
  .pop-btn:hover {
    background: var(--accent-soft);
    color: var(--accent);
  }
  .pop-btn.primary {
    background: var(--accent);
    color: #fff;
  }
  .pop-btn.danger {
    color: var(--danger);
  }
  .pop-btn.muted {
    color: var(--fg-muted);
    padding: 0 5px;
  }
  .pop-btn.dot {
    padding: 0 4px;
  }
  .pop-sep {
    width: 1px;
    height: 16px;
    background: var(--border-soft);
    margin: 0 2px;
  }
  .note-box {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .note-input {
    width: 210px;
    height: 26px;
    padding: 0 7px;
    border-radius: 4px;
    border: 1px solid var(--border);
    background: var(--bg-soft);
    color: var(--fg);
    font-size: 12px;
    outline: none;
  }
</style>
