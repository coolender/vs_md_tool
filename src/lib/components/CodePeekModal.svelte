<script lang="ts">
  import { onMount, onDestroy, tick } from "svelte";
  import { codePeekTarget, closeCodePeek, extToShikiLang } from "../ai/codePeek.ts";
  import { aiConfig, dispatchAiAction } from "../ai/store.ts";
  import { highlightLinesToHtml } from "../markdown/parser.ts";
  import { readTextFile } from "../tauri/fs.ts";
  import { theme } from "../theme/theme.ts";
  import { basename } from "../utils.ts";

  let loading = false;
  let errorMsg = "";
  let rawLines: string[] = [];
  let highlightedLines: string[] = [];
  let truncatedNotice = "";
  let activeLine = 0;
  let activeEndLine = 0;
  let copied = false;

  // 窗口定位、拖拽、缩放、最大化状态
  let maximized = false;
  let winW = 760;
  let winH = 540;
  let winX = 80;
  let winY = 60;
  let draggingWin = false;
  let resizingWin = false;
  let dragOffsetX = 0;
  let dragOffsetY = 0;
  let resizeStartX = 0;
  let resizeStartY = 0;
  let resizeStartW = 0;
  let resizeStartH = 0;

  // 文件内快速查找
  let searchQuery = "";
  let searchMatches: number[] = [];
  let matchCursor = -1;

  let codeBodyEl: HTMLElement;
  let lastPath = "";
  let lastTheme = $theme;
  let rawTextCache = "";

  function centerModal() {
    if (typeof window === "undefined") return;
    winW = Math.min(800, Math.max(420, Math.round(window.innerWidth * 0.78)));
    winH = Math.min(580, Math.max(320, Math.round(window.innerHeight * 0.76)));
    winX = Math.max(16, Math.round((window.innerWidth - winW) / 2));
    winY = Math.max(16, Math.round((window.innerHeight - winH) / 2));
  }

  onMount(() => {
    centerModal();
  });

  async function loadTarget() {
    const t = $codePeekTarget;
    if (!t) return;
    activeLine = t.line ?? 0;
    activeEndLine = t.endLine ?? (t.line ?? 0);

    if (t.path !== lastPath) {
      lastPath = t.path;
      loading = true;
      errorMsg = "";
      truncatedNotice = "";
      searchQuery = "";
      searchMatches = [];
      matchCursor = -1;
      try {
        const full = await readTextFile(t.path);
        const maxChars = 350000;
        const maxLines = 4000;
        let sliced = full.length > maxChars ? full.slice(0, maxChars) : full;
        const lines = sliced.split(/\r?\n/);
        if (lines.length > maxLines) {
          rawLines = lines.slice(0, maxLines);
          truncatedNotice = `文件过大，已仅展示前 ${maxLines} 行（共 ${lines.length} 行）`;
        } else if (full.length > maxChars) {
          rawLines = lines;
          truncatedNotice = `文件过大，已截取前 ${Math.round(maxChars / 1000)} KB 展示`;
        } else {
          rawLines = lines;
        }
        rawTextCache = rawLines.join("\n");
        highlightedLines = await highlightLinesToHtml(
          rawTextCache,
          extToShikiLang(t.path),
        );
      } catch (e) {
        errorMsg = `读取源码失败：${String(e instanceof Error ? e.message : e)}`;
        rawLines = [];
        highlightedLines = [];
      } finally {
        loading = false;
      }
    }

    if (activeLine > 0) {
      await tick();
      scrollToLine(activeLine);
    }
  }

  $: if ($codePeekTarget) {
    void loadTarget();
  } else {
    lastPath = "";
  }

  $: if ($theme !== lastTheme && $codePeekTarget && rawTextCache) {
    lastTheme = $theme;
    const pathNow = $codePeekTarget.path;
    void highlightLinesToHtml(rawTextCache, extToShikiLang(pathNow)).then((res) => {
      if ($codePeekTarget?.path === pathNow) highlightedLines = res;
    });
  }

  function scrollToLine(ln1: number) {
    if (!codeBodyEl || ln1 <= 0) return;
    const row = codeBodyEl.querySelector(`[data-code-line="${ln1}"]`) as HTMLElement | null;
    if (row) {
      row.scrollIntoView({ block: "center" });
    }
  }

  function updateSearch() {
    const q = searchQuery.trim().toLowerCase();
    if (!q) {
      searchMatches = [];
      matchCursor = -1;
      return;
    }
    const found: number[] = [];
    for (let i = 0; i < rawLines.length; i++) {
      if (rawLines[i].toLowerCase().includes(q)) found.push(i + 1);
    }
    searchMatches = found;
    if (found.length > 0) {
      matchCursor = 0;
      activeLine = found[0];
      activeEndLine = found[0];
      scrollToLine(activeLine);
    } else {
      matchCursor = -1;
    }
  }

  function stepSearch(delta: 1 | -1) {
    if (searchMatches.length === 0) return;
    matchCursor = (matchCursor + delta + searchMatches.length) % searchMatches.length;
    activeLine = searchMatches[matchCursor];
    activeEndLine = activeLine;
    scrollToLine(activeLine);
  }

  async function copySnippet() {
    if (!rawLines.length) return;
    let text = rawLines.join("\n");
    if (activeLine > 0) {
      const s = Math.max(0, activeLine - 1);
      const e = Math.min(rawLines.length, Math.max(activeLine, activeEndLine));
      text = rawLines.slice(s, e).join("\n");
    }
    try {
      await navigator.clipboard?.writeText(text);
      copied = true;
      setTimeout(() => (copied = false), 1400);
    } catch {
      /* ignore */
    }
  }

  function askAiAboutCode() {
    const t = $codePeekTarget;
    if (!t || !rawLines.length) return;
    const center = activeLine > 0 ? activeLine : 1;
    const start = Math.max(1, center - 12);
    const end = Math.min(rawLines.length, Math.max(center + 20, activeEndLine + 8));
    const snippet = rawLines
      .slice(start - 1, end)
      .map((l, idx) => `${start + idx}: ${l}`)
      .join("\n");
    const lang = extToShikiLang(t.path);
    const prompt = `请结合当前阅读的文档，帮我详细解读 \`${basename(t.path)}\`（L${start}-L${end}）的实现逻辑、关键输入输出与边界条件：`;
    dispatchAiAction({
      action: "ask",
      selection: `\`\`\`${lang}\n// ${t.displayPath} (L${start}-L${end})\n${snippet}\n\`\`\``,
      prompt,
    });
  }

  function startWinDrag(e: PointerEvent) {
    if (e.button !== 0 || maximized) return;
    const el = e.target as HTMLElement | null;
    if (el?.closest("button, input")) return;
    e.preventDefault();
    draggingWin = true;
    document.body.style.userSelect = "none";
    dragOffsetX = e.clientX - winX;
    dragOffsetY = e.clientY - winY;
    const onMove = (ev: PointerEvent) => {
      winX = Math.max(8, Math.min(window.innerWidth - 180, ev.clientX - dragOffsetX));
      winY = Math.max(8, Math.min(window.innerHeight - 60, ev.clientY - dragOffsetY));
    };
    const finish = () => {
      if (!draggingWin) return;
      draggingWin = false;
      document.body.style.userSelect = "";
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
  }

  function startWinResize(e: PointerEvent) {
    if (e.button !== 0 || maximized) return;
    e.preventDefault();
    e.stopPropagation();
    resizingWin = true;
    document.body.style.userSelect = "none";
    resizeStartX = e.clientX;
    resizeStartY = e.clientY;
    resizeStartW = winW;
    resizeStartH = winH;
    const onMove = (ev: PointerEvent) => {
      winW = Math.max(380, Math.min(window.innerWidth - winX - 8, resizeStartW + (ev.clientX - resizeStartX)));
      winH = Math.max(260, Math.min(window.innerHeight - winY - 8, resizeStartH + (ev.clientY - resizeStartY)));
    };
    const finish = () => {
      if (!resizingWin) return;
      resizingWin = false;
      document.body.style.userSelect = "";
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
  }

  onDestroy(() => {
    document.body.style.userSelect = "";
  });
</script>

<svelte:window
  on:keydown={(e) => {
    if ($codePeekTarget && e.key === "Escape") {
      e.preventDefault();
      closeCodePeek();
    }
  }}
/>

{#if $codePeekTarget}
  <div
    class="code-peek-win"
    class:maximized
    style={maximized
      ? "left: 14px; top: 14px; width: calc(100vw - 28px); height: calc(100vh - 28px);"
      : `left: ${winX}px; top: ${winY}px; width: ${winW}px; height: ${winH}px;`}
    role="dialog"
    aria-label="源码速览"
  >
    <!-- svelte-ignore a11y-no-static-element-interactions -->
    <div class="cp-head" on:pointerdown={startWinDrag}>
      <div class="cp-title-wrap" title={$codePeekTarget.path}>
        <span class="cp-lang-badge">{extToShikiLang($codePeekTarget.path)}</span>
        <span class="cp-title">{basename($codePeekTarget.path)}</span>
        {#if activeLine > 0}
          <span class="cp-line-pill">L{activeLine}{activeEndLine > activeLine ? `-${activeEndLine}` : ""}</span>
        {/if}
        <span class="cp-subpath">{$codePeekTarget.path}</span>
      </div>

      <div class="cp-actions">
        <div class="cp-find-wrap">
          <input
            class="cp-find"
            type="text"
            bind:value={searchQuery}
            on:input={updateSearch}
            on:keydown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                stepSearch(e.shiftKey ? -1 : 1);
              }
            }}
            placeholder="🔍 搜索..."
          />
          {#if searchMatches.length > 0}
            <span class="cp-find-cnt">{matchCursor + 1}/{searchMatches.length}</span>
          {/if}
        </div>

        <button
          type="button"
          class="cp-btn"
          on:click={() => void copySnippet()}
          title={activeLine > 0 ? "复制高亮行" : "复制全部代码"}
        >{copied ? "✓ 已复制" : "📋 复制"}</button>

        {#if $aiConfig.enabled}
          <button
            type="button"
            class="cp-btn primary"
            on:click={askAiAboutCode}
            title="将当前聚焦代码段发送给 AI 助手解读"
          >💬 问 AI</button>
        {/if}

        <button
          type="button"
          class="cp-icon"
          on:click={() => (maximized = !maximized)}
          title={maximized ? "还原大小" : "最大化"}
        >{maximized ? "⤡" : "⤢"}</button>
        <button
          type="button"
          class="cp-icon close"
          on:click={closeCodePeek}
          title="关闭源码速览 (Esc)"
        >×</button>
      </div>
    </div>

    {#if truncatedNotice}
      <div class="cp-notice">ℹ {truncatedNotice}</div>
    {/if}

    <div class="cp-body" bind:this={codeBodyEl}>
      {#if loading}
        <div class="cp-state">正在加载并高亮源码...</div>
      {:else if errorMsg}
        <div class="cp-state err">⚠ {errorMsg}</div>
      {:else}
        <div class="cp-code-table">
          {#each highlightedLines as lineHtml, idx}
            {@const ln = idx + 1}
            {@const isFocused = activeLine > 0 && ln >= activeLine && ln <= Math.max(activeLine, activeEndLine)}
            {@const isMatch = searchMatches.includes(ln)}
            <div
              class="cp-row"
              class:focused={isFocused}
              class:matched={isMatch && !isFocused}
              data-code-line={ln}
            >
              <button
                type="button"
                class="cp-ln"
                on:click={() => {
                  activeLine = ln;
                  activeEndLine = ln;
                }}
                title="点击定位此行"
              >{ln}</button>
              <span class="cp-code">{@html lineHtml}</span>
            </div>
          {/each}
        </div>
      {/if}
    </div>

    {#if !maximized}
      <!-- svelte-ignore a11y-no-static-element-interactions -->
      <div
        class="cp-resize-grip"
        title="拖动调整源码窗大小"
        on:pointerdown={startWinResize}
      ></div>
    {/if}
  </div>
{/if}

<style>
  .code-peek-win {
    position: fixed;
    z-index: 240;
    display: flex;
    flex-direction: column;
    border-radius: 10px;
    border: 1px solid var(--border);
    background: color-mix(in srgb, var(--bg-elevated) 92%, transparent);
    backdrop-filter: blur(14px);
    box-shadow: 0 18px 48px rgba(0, 0, 0, 0.28);
    overflow: hidden;
  }
  .cp-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 7px 10px;
    border-bottom: 1px solid var(--border-soft);
    background: var(--bg-soft);
    cursor: move;
    user-select: none;
    flex-shrink: 0;
  }
  .cp-title-wrap {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    flex: 1;
  }
  .cp-lang-badge {
    padding: 1px 6px;
    border-radius: 4px;
    background: var(--accent-soft);
    color: var(--accent);
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    flex-shrink: 0;
  }
  .cp-title {
    font-weight: 600;
    font-size: 13px;
    color: var(--fg);
    white-space: nowrap;
  }
  .cp-line-pill {
    padding: 1px 5px;
    border-radius: 4px;
    background: rgba(26, 127, 55, 0.14);
    color: #1a7f37;
    font-size: 11px;
    font-weight: 600;
    flex-shrink: 0;
  }
  .cp-subpath {
    font-size: 11px;
    color: var(--fg-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .cp-actions {
    display: flex;
    align-items: center;
    gap: 5px;
    flex-shrink: 0;
  }
  .cp-find-wrap {
    display: flex;
    align-items: center;
    gap: 3px;
  }
  .cp-find {
    width: 120px;
    height: 24px;
    padding: 0 7px;
    border-radius: 5px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--fg);
    font-size: 11.5px;
    outline: none;
  }
  .cp-find:focus {
    border-color: var(--accent);
    width: 150px;
  }
  .cp-find-cnt {
    font-size: 11px;
    color: var(--fg-muted);
    font-variant-numeric: tabular-nums;
  }
  .cp-btn {
    height: 24px;
    padding: 0 8px;
    border-radius: 5px;
    border: 1px solid var(--border-soft);
    background: var(--bg);
    color: var(--fg-soft);
    font-size: 11.5px;
    cursor: pointer;
    white-space: nowrap;
  }
  .cp-btn:hover {
    border-color: var(--accent);
    color: var(--accent);
  }
  .cp-btn.primary {
    background: var(--accent);
    border-color: var(--accent);
    color: #fff;
  }
  .cp-btn.primary:hover {
    opacity: 0.92;
    color: #fff;
  }
  .cp-icon {
    width: 24px;
    height: 24px;
    border-radius: 5px;
    color: var(--fg-muted);
    font-size: 14px;
    cursor: pointer;
  }
  .cp-icon:hover {
    background: var(--bg);
    color: var(--fg);
  }
  .cp-icon.close:hover {
    color: var(--danger);
  }
  .cp-notice {
    padding: 4px 10px;
    font-size: 11.5px;
    background: rgba(210, 153, 34, 0.14);
    color: var(--fg);
    border-bottom: 1px solid var(--border-soft);
    flex-shrink: 0;
  }
  .cp-body {
    flex: 1;
    overflow: auto;
    background: var(--bg);
    font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace);
    font-size: 12.5px;
    line-height: 1.55;
  }
  .cp-state {
    padding: 1.5rem;
    color: var(--fg-muted);
    font-family: inherit;
  }
  .cp-state.err {
    color: var(--danger);
  }
  .cp-code-table {
    display: table;
    width: 100%;
    padding: 6px 0 18px;
  }
  .cp-row {
    display: flex;
    align-items: flex-start;
    min-height: 19px;
    padding-right: 14px;
  }
  .cp-row.focused {
    background: color-mix(in srgb, var(--accent) 16%, transparent);
  }
  .cp-row.matched {
    background: rgba(250, 204, 21, 0.16);
  }
  .cp-ln {
    width: 48px;
    flex-shrink: 0;
    padding: 0 10px 0 6px;
    text-align: right;
    color: var(--fg-muted);
    font-size: 11.5px;
    user-select: none;
    cursor: pointer;
    font-variant-numeric: tabular-nums;
  }
  .cp-ln:hover {
    color: var(--accent);
  }
  .cp-row.focused .cp-ln {
    color: var(--accent);
    font-weight: 700;
  }
  .cp-code {
    flex: 1;
    white-space: pre;
    color: var(--fg);
  }
  .cp-resize-grip {
    position: absolute;
    right: 2px;
    bottom: 2px;
    width: 14px;
    height: 14px;
    cursor: nwse-resize;
    border-right: 2px solid var(--border);
    border-bottom: 2px solid var(--border);
    border-bottom-right-radius: 3px;
    opacity: 0.7;
  }
  .cp-resize-grip:hover {
    border-color: var(--accent);
    opacity: 1;
  }
</style>
