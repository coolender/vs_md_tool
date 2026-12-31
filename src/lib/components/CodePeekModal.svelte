<script lang="ts">
  import { onMount, onDestroy, tick } from "svelte";
  import { codePeekTarget, closeCodePeek, extToShikiLang } from "../ai/codePeek.ts";
  import { aiConfig, dispatchAiAction } from "../ai/store.ts";
  import { highlightLinesToHtml } from "../markdown/parser.ts";
  import { extractCodeSymbols, type CodeSymbol } from "../code/symbols.ts";
  import { parseUnifiedGitPatch, type ParsedPatchFile } from "../code/diffEngine.ts";
  import {
    gitGetDiff,
    gitListCommits,
    gitFileBlame,
    openFileInIde,
    openGitHistoryWorkbench,
    type GitCommitItem,
    type GitBlameLine,
  } from "../code/gitClient.ts";
  import { readTextFile } from "../tauri/fs.ts";
  import { theme } from "../theme/theme.ts";
  import { basename } from "../utils.ts";

  export let onInsertText: ((text: string) => void) | undefined = undefined;

  type PeekTab = "source" | "diff" | "history" | "blame";

  let loading = false;
  let errorMsg = "";
  let peekTab: PeekTab = "source";
  let rawLines: string[] = [];
  let highlightedLines: string[] = [];
  let symbols: CodeSymbol[] = [];
  let truncatedNotice = "";
  let activeLine = 0;
  let activeEndLine = 0;
  let anchorLine = 0;
  let copied = false;
  let statusToast = "";
  let statusTimer: ReturnType<typeof setTimeout> | null = null;

  // Git 扩展状态
  let fileDiffFiles: ParsedPatchFile[] = [];
  let diffLoading = false;
  let diffError = "";
  let histCommits: GitCommitItem[] = [];
  let histLoading = false;
  let selectedHistHash = "";
  let histDiffFiles: ParsedPatchFile[] = [];
  let blameLines: GitBlameLine[] = [];
  let blameMap = new Map<number, GitBlameLine>();
  let blameLoading = false;
  let blameError = "";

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

  // 文件内快速查找与可搜索符号跳转浮层
  let searchQuery = "";
  let searchMatches: number[] = [];
  let matchCursor = -1;
  let symMenuOpen = false;
  let symQuery = "";
  let symIdx = 0;
  let symInputEl: HTMLInputElement | null = null;

  let codeBodyEl: HTMLElement;
  let lastPath = "";
  let lastTheme = $theme;
  let rawTextCache = "";

  function centerModal() {
    if (typeof window === "undefined") return;
    winW = Math.min(920, Math.max(460, Math.round(window.innerWidth * 0.82)));
    winH = Math.min(580, Math.max(320, Math.round(window.innerHeight * 0.76)));
    winX = Math.max(16, Math.round((window.innerWidth - winW) / 2));
    winY = Math.max(16, Math.round((window.innerHeight - winH) / 2));
  }

  onMount(() => {
    centerModal();
  });

  function fileDirOf(p: string): string {
    const idx = Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\"));
    return idx > 0 ? p.slice(0, idx) : "";
  }

  function showToast(msg: string) {
    statusToast = msg;
    if (statusTimer) clearTimeout(statusTimer);
    statusTimer = setTimeout(() => {
      statusToast = "";
      statusTimer = null;
    }, 2400);
  }

  async function loadTarget() {
    const t = $codePeekTarget;
    if (!t) return;
    activeLine = t.line ?? 0;
    activeEndLine = t.endLine ?? (t.line ?? 0);
    anchorLine = activeLine;

    if (t.path !== lastPath) {
      lastPath = t.path;
      peekTab = "source";
      loading = true;
      errorMsg = "";
      truncatedNotice = "";
      searchQuery = "";
      searchMatches = [];
      matchCursor = -1;
      symMenuOpen = false;
      symQuery = "";
      symIdx = 0;
      fileDiffFiles = [];
      diffError = "";
      histCommits = [];
      histDiffFiles = [];
      selectedHistHash = "";
      blameLines = [];
      blameMap = new Map();
      blameError = "";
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
        symbols = extractCodeSymbols(rawTextCache, t.path);
        highlightedLines = await highlightLinesToHtml(
          rawTextCache,
          extToShikiLang(t.path),
        );
      } catch (e) {
        errorMsg = `读取源码失败：${String(e instanceof Error ? e.message : e)}`;
        rawLines = [];
        highlightedLines = [];
        symbols = [];
      } finally {
        loading = false;
      }
    }

    if (activeLine > 0 && peekTab === "source") {
      await tick();
      scrollToLine(activeLine);
    }
  }

  async function switchPeekTab(next: PeekTab) {
    const t = $codePeekTarget;
    if (!t) return;
    peekTab = next;
    if (next !== "source" && next !== "blame") {
      symMenuOpen = false;
      symQuery = "";
    }
    const dir = fileDirOf(t.path);
    if (!dir) return;

    if (next === "diff" && fileDiffFiles.length === 0 && !diffLoading) {
      diffLoading = true;
      diffError = "";
      try {
        const p = await gitGetDiff(dir, { mode: "working", filePath: t.path, maxChars: 120_000 });
        fileDiffFiles = parseUnifiedGitPatch(p.unified_patch);
      } catch (e) {
        diffError = String(e instanceof Error ? e.message : e);
      } finally {
        diffLoading = false;
      }
    } else if (next === "history" && histCommits.length === 0 && !histLoading) {
      histLoading = true;
      try {
        histCommits = await gitListCommits(dir, { filePath: t.path, limit: 30 });
        if (histCommits.length > 0 && !selectedHistHash) {
          await loadHistCommit(histCommits[0].hash);
        }
      } catch (e) {
        showToast(String(e instanceof Error ? e.message : e));
      } finally {
        histLoading = false;
      }
    } else if (next === "blame" && blameLines.length === 0 && !blameLoading) {
      blameLoading = true;
      blameError = "";
      try {
        blameLines = await gitFileBlame(dir, t.path, 1500);
        const m = new Map<number, GitBlameLine>();
        for (const b of blameLines) m.set(b.line, b);
        blameMap = m;
      } catch (e) {
        blameError = String(e instanceof Error ? e.message : e);
      } finally {
        blameLoading = false;
      }
    }
  }

  async function loadHistCommit(hash: string) {
    const t = $codePeekTarget;
    if (!t || !hash) return;
    selectedHistHash = hash;
    try {
      const p = await gitGetDiff(fileDirOf(t.path), {
        mode: "commit",
        baseRev: hash,
        filePath: t.path,
        maxChars: 120_000,
      });
      histDiffFiles = parseUnifiedGitPatch(p.unified_patch);
    } catch {
      histDiffFiles = [];
    }
  }

  function formatRefBadge(): string {
    const t = $codePeekTarget;
    if (!t) return "";
    const lnPart =
      activeLine > 0
        ? `#L${activeLine}${activeEndLine > activeLine ? `-L${activeEndLine}` : ""}`
        : "";
    return `\`${t.displayPath}${lnPart}\``;
  }

  async function copyAiRef() {
    const ref = formatRefBadge();
    if (!ref) return;
    await navigator.clipboard?.writeText(ref);
    showToast(`已复制引用 ${ref}`);
  }

  function insertRefToDoc() {
    const ref = formatRefBadge();
    if (!ref) return;
    if (onInsertText) {
      onInsertText(ref);
      showToast(`已插入引用 ${ref}`);
    } else {
      void navigator.clipboard?.writeText(ref);
      showToast(`已复制引用 ${ref}`);
    }
  }

  async function openCurrentInIde() {
    const t = $codePeekTarget;
    if (!t) return;
    try {
      const msg = await openFileInIde(t.path, {
        line: activeLine || 1,
        workDir: fileDirOf(t.path),
      });
      showToast(msg);
    } catch (e) {
      showToast(String(e instanceof Error ? e.message : e));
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

  $: filteredSymbols = (() => {
    const q = symQuery.trim().toLowerCase();
    if (!q) return symbols;
    return symbols.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.kind.toLowerCase().includes(q) ||
        `l${s.line}`.includes(q),
    );
  })();
  $: if (symIdx >= filteredSymbols.length) symIdx = Math.max(0, filteredSymbols.length - 1);
  $: currentSymbol = (() => {
    if (activeLine <= 0 || symbols.length === 0) return null;
    let found: CodeSymbol | null = null;
    for (const s of symbols) {
      if (s.line <= activeLine) found = s;
      else break;
    }
    return found;
  })();

  async function toggleSymMenu() {
    symMenuOpen = !symMenuOpen;
    if (symMenuOpen) {
      symQuery = "";
      const curIdx = currentSymbol
        ? symbols.findIndex((s) => s.line === currentSymbol.line)
        : 0;
      symIdx = curIdx >= 0 ? curIdx : 0;
      await tick();
      symInputEl?.focus();
    }
  }

  function jumpToSymbol(sym: CodeSymbol) {
    activeLine = sym.line;
    activeEndLine = sym.line;
    anchorLine = sym.line;
    symMenuOpen = false;
    symQuery = "";
    scrollToLine(sym.line);
  }

  function handleSymKeydown(e: KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      symMenuOpen = false;
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      if (filteredSymbols.length > 0) symIdx = (symIdx + 1) % filteredSymbols.length;
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (filteredSymbols.length > 0) {
        symIdx = (symIdx - 1 + filteredSymbols.length) % filteredSymbols.length;
      }
    } else if (e.key === "Enter") {
      e.preventDefault();
      const target = filteredSymbols[symIdx];
      if (target) jumpToSymbol(target);
    }
  }

  function startWinDrag(e: PointerEvent) {
    if (e.button !== 0 || maximized) return;
    const el = e.target as HTMLElement | null;
    if (el?.closest("button, input, select, textarea, option, label, a, .cp-sym-wrap")) return;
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
    if (statusTimer) clearTimeout(statusTimer);
    document.body.style.userSelect = "";
  });
</script>

<svelte:window
  on:keydown={(e) => {
    if ($codePeekTarget && e.key === "Escape") {
      e.preventDefault();
      if (symMenuOpen) {
        symMenuOpen = false;
      } else {
        closeCodePeek();
      }
    }
  }}
  on:pointerdown={(e) => {
    if (symMenuOpen && !(e.target as HTMLElement | null)?.closest(".cp-sym-wrap")) {
      symMenuOpen = false;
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
        {#if symbols.length > 0 && (peekTab === "source" || peekTab === "blame")}
          <!-- svelte-ignore a11y-no-static-element-interactions -->
          <div class="cp-sym-wrap" on:pointerdown|stopPropagation>
            <button
              type="button"
              class="cp-sym-btn"
              class:open={symMenuOpen}
              aria-haspopup="listbox"
              aria-expanded={symMenuOpen}
              on:click={() => void toggleSymMenu()}
              title="跳转函数 / 类型 / 类符号（共 {symbols.length} 个）"
            >
              <span class="cp-sym-ico">ƒ</span>
              <span class="cp-sym-label">{currentSymbol ? currentSymbol.name : "符号"}</span>
              <span class="cp-sym-cnt">{symbols.length}</span>
              <span class="cp-sym-caret">▾</span>
            </button>

            {#if symMenuOpen}
              <div
                class="cp-sym-menu"
                role="listbox"
                aria-label="符号跳转列表"
                style="max-height: {Math.max(150, maximized ? 520 : winH - 78)}px;"
              >
                <input
                  bind:this={symInputEl}
                  bind:value={symQuery}
                  class="cp-sym-input"
                  type="text"
                  placeholder="🔍 筛选符号 ({symbols.length})..."
                  on:input={() => (symIdx = 0)}
                  on:keydown={handleSymKeydown}
                />
                <div class="cp-sym-list">
                  {#if filteredSymbols.length === 0}
                    <div class="cp-sym-empty">无匹配符号</div>
                  {:else}
                    {#each filteredSymbols as sym, i (`${sym.line}:${sym.name}`)}
                      <button
                        type="button"
                        role="option"
                        aria-selected={i === symIdx}
                        class="cp-sym-item"
                        class:selected={i === symIdx}
                        class:current={currentSymbol?.line === sym.line}
                        on:mouseenter={() => (symIdx = i)}
                        on:click={() => jumpToSymbol(sym)}
                        title="{sym.kind} {sym.name} (L{sym.line})"
                      >
                        <span class="cp-sym-kind">{sym.kind}</span>
                        <span class="cp-sym-name">{sym.name}</span>
                        <span class="cp-sym-ln">L{sym.line}</span>
                      </button>
                    {/each}
                  {/if}
                </div>
              </div>
            {/if}
          </div>
        {/if}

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

        <button type="button" class="cp-btn" on:click={() => void copyAiRef()} title="复制代码行引用（供粘贴或 AI 提问）">📎 引用</button>
        <button type="button" class="cp-btn" on:click={insertRefToDoc} title="插入行引用到当前文档">📝 插引用</button>
        <button type="button" class="cp-btn" on:click={() => void openCurrentInIde()} title="在 Cursor / VS Code 中跳转到此行">🚀 IDE</button>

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

    <div class="cp-tabs">
      <button type="button" class:active={peekTab === "source"} on:click={() => void switchPeekTab("source")}>📄 源码</button>
      <button type="button" class:active={peekTab === "diff"} on:click={() => void switchPeekTab("diff")}>± 工作区 Diff</button>
      <button type="button" class:active={peekTab === "history"} on:click={() => void switchPeekTab("history")}>🕰️ 历史</button>
      <button type="button" class:active={peekTab === "blame"} on:click={() => void switchPeekTab("blame")}>👤 Blame</button>
      <span class="cp-tabs-spacer"></span>
      {#if statusToast}
        <span class="cp-toast">{statusToast}</span>
      {/if}
      <button
        type="button"
        class="cp-tab-link"
        on:click={() => {
          const t = $codePeekTarget;
          if (t) openGitHistoryWorkbench(fileDirOf(t.path), { filePath: t.path });
        }}
        title="在 Diff & Git 工作台打开此文件历史"
      >± 工作台</button>
    </div>

    {#if truncatedNotice && peekTab === "source"}
      <div class="cp-notice">ℹ {truncatedNotice}</div>
    {/if}

    <div class="cp-body" bind:this={codeBodyEl}>
      {#if peekTab === "diff"}
        {#if diffLoading}
          <div class="cp-state">正在读取工作区 Diff...</div>
        {:else if diffError}
          <div class="cp-state err">⚠ {diffError}</div>
        {:else if fileDiffFiles.length === 0}
          <div class="cp-state">该文件相对 HEAD 暂无修改。</div>
        {:else}
          {#each fileDiffFiles as pf}
            {#each pf.unifiedRows as row}
              {#if row.kind === "fold"}
                <div class="cp-hunk">{row.headerText}</div>
              {:else}
                <div class="cp-drow {row.lineKind}">
                  <span class="cp-dln">{row.oldNo || ""}</span>
                  <span class="cp-dln">{row.newNo || ""}</span>
                  <span class="cp-dsig">{row.lineKind === "add" ? "+" : row.lineKind === "del" ? "-" : " "}</span>
                  <span class="cp-code">
                    {#if row.spans}
                      {#each row.spans as sp}<span class:cp-ch-add={sp.changed && row.lineKind === "add"} class:cp-ch-del={sp.changed && row.lineKind === "del"}>{sp.text}</span>{/each}
                    {:else}{row.text ?? ""}{/if}
                  </span>
                </div>
              {/if}
            {/each}
          {/each}
        {/if}
      {:else if peekTab === "history"}
        <div class="cp-hist-split">
          <div class="cp-hist-list">
            {#if histLoading}
              <div class="cp-state">加载历史...</div>
            {:else if histCommits.length === 0}
              <div class="cp-state">暂无提交历史。</div>
            {:else}
              {#each histCommits as c}
                <button
                  type="button"
                  class="cp-hitem"
                  class:active={selectedHistHash === c.hash}
                  on:click={() => void loadHistCommit(c.hash)}
                >
                  <div class="cp-htop"><span class="cp-hash">{c.short_hash}</span><span>{c.relative_date}</span></div>
                  <div class="cp-hsubj">{c.subject}</div>
                  <div class="cp-hmeta">{c.author} · {c.date}</div>
                </button>
              {/each}
            {/if}
          </div>
          <div class="cp-hist-diff">
            {#if histDiffFiles.length === 0}
              <div class="cp-state">选择左侧提交查看变更。</div>
            {:else}
              {#each histDiffFiles as pf}
                {#each pf.unifiedRows as row}
                  {#if row.kind === "fold"}
                    <div class="cp-hunk">{row.headerText}</div>
                  {:else}
                    <div class="cp-drow {row.lineKind}">
                      <span class="cp-dln">{row.oldNo || ""}</span>
                      <span class="cp-dln">{row.newNo || ""}</span>
                      <span class="cp-dsig">{row.lineKind === "add" ? "+" : row.lineKind === "del" ? "-" : " "}</span>
                      <span class="cp-code">{row.text ?? ""}</span>
                    </div>
                  {/if}
                {/each}
              {/each}
            {/if}
          </div>
        </div>
      {:else if peekTab === "blame"}
        {#if blameLoading}
          <div class="cp-state">正在计算 Git Blame...</div>
        {:else if blameError}
          <div class="cp-state err">⚠ {blameError}</div>
        {:else if loading}
          <div class="cp-state">正在加载并高亮源码...</div>
        {:else}
          <div class="cp-code-table">
            {#each highlightedLines as lineHtml, idx}
              {@const ln = idx + 1}
              {@const bm = blameMap.get(ln)}
              <div class="cp-row" data-code-line={ln}>
                <button
                  type="button"
                  class="cp-blame-col"
                  class:uncom={bm?.is_uncommitted}
                  title={bm ? `${bm.short_hash} · ${bm.author} (${bm.date})\n${bm.summary}` : ""}
                  on:click={() => {
                    if (bm && !bm.is_uncommitted) {
                      void switchPeekTab("history").then(() => void loadHistCommit(bm.commit_hash));
                    }
                  }}
                >
                  {#if bm}
                    <span class="cp-bhash">{bm.short_hash}</span>
                    <span class="cp-bauth">{bm.author}</span>
                    <span class="cp-bdate">{bm.date}</span>
                  {/if}
                </button>
                <span class="cp-ln">{ln}</span>
                <span class="cp-code">{@html lineHtml}</span>
              </div>
            {/each}
          </div>
        {/if}
      {:else if loading}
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
                on:click={(e) => {
                  if (e.shiftKey && anchorLine > 0) {
                    activeLine = Math.min(anchorLine, ln);
                    activeEndLine = Math.max(anchorLine, ln);
                  } else {
                    anchorLine = ln;
                    activeLine = ln;
                    activeEndLine = ln;
                  }
                }}
                title="点击定位此行；Shift+点击选中行范围"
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
    position: relative;
    z-index: 12;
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
    overflow: hidden;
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
    overflow: hidden;
    text-overflow: ellipsis;
    min-width: 0;
    flex-shrink: 1;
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
    flex: 0 10 auto;
    min-width: 0;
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
  .cp-sym-wrap {
    position: relative;
    flex-shrink: 0;
    cursor: default;
  }
  .cp-sym-btn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    max-width: 172px;
    height: 24px;
    padding: 0 7px;
    border-radius: 5px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--fg);
    font-size: 11.5px;
    cursor: pointer;
    white-space: nowrap;
  }
  .cp-sym-btn:hover,
  .cp-sym-btn.open {
    border-color: var(--accent);
    color: var(--accent);
  }
  .cp-sym-ico {
    font-style: italic;
    font-weight: 700;
    color: var(--accent);
    flex-shrink: 0;
  }
  .cp-sym-label {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
  }
  .cp-sym-cnt {
    font-size: 10px;
    padding: 0 4px;
    border-radius: 999px;
    background: var(--accent-soft);
    color: var(--accent);
    font-variant-numeric: tabular-nums;
    flex-shrink: 0;
  }
  .cp-sym-caret {
    font-size: 10px;
    opacity: 0.7;
    flex-shrink: 0;
  }
  .cp-sym-menu {
    position: absolute;
    top: calc(100% + 5px);
    left: 0;
    z-index: 30;
    width: min(320px, 72vw);
    display: flex;
    flex-direction: column;
    border-radius: 8px;
    border: 1px solid var(--border);
    background: var(--bg-elevated, var(--bg));
    box-shadow: 0 14px 36px rgba(0, 0, 0, 0.28);
    overflow: hidden;
    cursor: default;
  }
  .cp-sym-input {
    width: 100%;
    padding: 7px 10px;
    border: none;
    border-bottom: 1px solid var(--border-soft);
    background: var(--bg-soft);
    color: var(--fg);
    font-size: 12px;
    outline: none;
    flex-shrink: 0;
  }
  .cp-sym-list {
    flex: 1;
    overflow-y: auto;
    padding: 4px;
    display: flex;
    flex-direction: column;
    gap: 1px;
  }
  .cp-sym-empty {
    padding: 12px 10px;
    text-align: center;
    color: var(--fg-muted);
    font-size: 11.5px;
  }
  .cp-sym-item {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    text-align: left;
    padding: 5px 8px;
    border-radius: 5px;
    cursor: pointer;
    font-size: 11.5px;
    color: var(--fg);
  }
  .cp-sym-item.selected {
    background: var(--accent-soft);
  }
  .cp-sym-item.current .cp-sym-name {
    color: var(--accent);
    font-weight: 600;
  }
  .cp-sym-kind {
    font-size: 10px;
    font-family: var(--font-mono, ui-monospace, monospace);
    padding: 0 4px;
    border-radius: 3px;
    background: var(--bg-soft);
    border: 1px solid var(--border-soft);
    color: var(--fg-muted);
    flex-shrink: 0;
  }
  .cp-sym-name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .cp-sym-ln {
    font-size: 10.5px;
    color: var(--fg-muted);
    font-family: var(--font-mono, ui-monospace, monospace);
    font-variant-numeric: tabular-nums;
    flex-shrink: 0;
  }
  .cp-tabs {
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 0 10px;
    border-bottom: 1px solid var(--border-soft);
    background: var(--bg-soft);
    flex-shrink: 0;
  }
  .cp-tabs > button {
    padding: 5px 9px;
    font-size: 11.5px;
    color: var(--fg-muted);
    border-bottom: 2px solid transparent;
    cursor: pointer;
    white-space: nowrap;
  }
  .cp-tabs > button.active {
    color: var(--accent);
    font-weight: 600;
    border-bottom-color: var(--accent);
  }
  .cp-tabs-spacer { flex: 1; }
  .cp-toast { font-size: 11px; color: #1a7f37; margin-right: 8px; }
  .cp-tab-link { font-size: 11px; color: var(--accent); }
  .cp-hunk {
    padding: 2px 10px;
    background: color-mix(in srgb, var(--accent) 10%, var(--bg-soft));
    color: var(--fg-muted);
    font-size: 11px;
  }
  .cp-drow { display: flex; align-items: flex-start; padding-right: 10px; }
  .cp-drow.add { background: rgba(26, 127, 55, 0.12); }
  .cp-drow.del { background: rgba(207, 34, 46, 0.12); }
  .cp-dln { width: 38px; text-align: right; padding-right: 6px; color: var(--fg-muted); font-size: 11px; flex-shrink: 0; user-select: none; }
  .cp-dsig { width: 14px; text-align: center; color: var(--fg-muted); flex-shrink: 0; user-select: none; }
  .cp-ch-add { background: rgba(26, 127, 55, 0.30); border-radius: 2px; }
  .cp-ch-del { background: rgba(207, 34, 46, 0.28); border-radius: 2px; }
  .cp-hist-split { display: flex; height: 100%; }
  .cp-hist-list { width: 220px; flex-shrink: 0; overflow-y: auto; border-right: 1px solid var(--border-soft); background: var(--bg-soft); }
  .cp-hist-diff { flex: 1; overflow: auto; }
  .cp-hitem { display: block; width: 100%; text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--border-soft); cursor: pointer; }
  .cp-hitem.active { background: color-mix(in srgb, var(--accent) 15%, transparent); }
  .cp-htop { display: flex; justify-content: space-between; font-size: 10.5px; color: var(--fg-muted); }
  .cp-hash { color: var(--accent); font-weight: 600; font-family: var(--font-mono, monospace); }
  .cp-hsubj { font-size: 11.5px; color: var(--fg); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cp-hmeta { font-size: 10px; color: var(--fg-muted); }
  .cp-blame-col {
    width: 196px;
    flex-shrink: 0;
    display: flex;
    gap: 5px;
    padding: 0 6px;
    text-align: left;
    font-size: 10.5px;
    color: var(--fg-muted);
    border-right: 1px solid var(--border-soft);
    overflow: hidden;
    cursor: pointer;
    user-select: none;
  }
  .cp-blame-col:hover { background: var(--bg-soft); color: var(--fg); }
  .cp-blame-col.uncom { color: #9a6700; }
  .cp-bhash { font-family: var(--font-mono, monospace); color: var(--accent); flex-shrink: 0; }
  .cp-bauth { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cp-bdate { flex-shrink: 0; font-variant-numeric: tabular-nums; }
</style>
