<script lang="ts">
  import { onMount, onDestroy } from "svelte";
  import {
    brainHubState,
    closeBrainHub,
    type BrainHubTab,
  } from "../brain/store.ts";
  import {
    buildGraphFromTabs,
    layoutForceGraph,
    type VaultGraphScan,
    type VaultNoteMeta,
  } from "../brain/graphEngine.ts";
  import {
    compileKnowledgeArtifact,
    type CompiledArtifactFormat,
  } from "../brain/contextCompiler.ts";
  import { doc, tabs, openFileInTab } from "../stores/doc.ts";
  import { isTauri, isMobile, isContentUri, readTextFile, saveAsFile } from "../tauri/fs.ts";
  import { libraryDirStore } from "../mobile/libraryVault.ts";
  import { isMobileShell } from "../mobile/store.ts";
  import {
    aiConfig,
    aiPanelOpen,
    dispatchAiAction,
    settingsModalRequest,
  } from "../ai/store.ts";

  export let onOpenHit: (path: string, line0: number) => void = () => {};

  let maximized = false;
  let winW = 1080;
  let winH = 700;
  let winX = 56;
  let winY = 40;
  let dragging = false;
  let resizing = false;
  let dragOffX = 0;
  let dragOffY = 0;
  let resStartX = 0;
  let resStartY = 0;
  let resStartW = 0;
  let resStartH = 0;

  let activeTab: BrainHubTab = "graph";
  let sourceMode: "auto" | "tabs" | "folder" = "auto";
  let scan: VaultGraphScan | null = null;
  let loading = false;
  let err = "";
  let notice = "";
  let noticeTimer: ReturnType<typeof setTimeout> | null = null;

  // Graph controls
  let tagFilter = "";
  let nodeQuery = "";
  let focusRelPath: string | null = null;
  let zoom = 1;
  let panX = 0;
  let panY = 0;
  let panning = false;
  let panStartX = 0;
  let panStartY = 0;

  // Task filter
  let taskFilter: "open" | "done" | "all" = "open";
  let taskQuery = "";

  // Context Compiler state
  let selectedRels = new Set<string>();
  let compileFormat: CompiledArtifactFormat = "context-pack";
  let tokenBudget = 16_000;
  let redactSecrets = true;
  let maskPii = false;
  let compilerTitle = "";
  let compilerGoal = "";
  let compiledOut = "";
  let compiledMeta: {
    estimatedTokens: number;
    includedNotes: number;
    totalNotes: number;
    truncated: boolean;
    redactedCount: number;
    findings: string[];
  } | null = null;
  let compiling = false;

  function toast(msg: string) {
    notice = msg;
    if (noticeTimer) clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => {
      notice = "";
      noticeTimer = null;
    }, 2800);
  }

  function docDir(p: string | null): string | null {
    if (!p || isContentUri(p)) return null;
    const i = Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\"));
    return i > 0 ? p.slice(0, i) : null;
  }

  function effectiveGraphDir(): string | null {
    return docDir($doc.path) ?? ($libraryDirStore || null);
  }

  function centerModal() {
    if (typeof window === "undefined") return;
    winW = Math.min(1140, Math.max(660, Math.round(window.innerWidth * 0.88)));
    winH = Math.min(750, Math.max(480, Math.round(window.innerHeight * 0.84)));
    winX = Math.max(12, Math.round((window.innerWidth - winW) / 2));
    winY = Math.max(12, Math.round((window.innerHeight - winH) / 2));
  }

  async function runScan() {
    loading = true;
    err = "";
    try {
      const folder = effectiveGraphDir();
      const useFolder =
        isTauri && folder && (sourceMode === "folder" || sourceMode === "auto");
      if (useFolder && folder) {
        const { invoke } = await import("@tauri-apps/api/core");
        scan = await invoke<VaultGraphScan>("scan_knowledge_graph", {
          dir: folder,
          maxFiles: 300,
        });
      } else {
        scan = buildGraphFromTabs(
          $tabs.map((t) => ({ path: t.path, name: t.name, content: t.content })),
        );
      }

      if (scan.notes.length > 0 && !focusRelPath) {
        const curName = $doc.path ? $doc.path.split(/[\\/]/).pop() : "";
        const match = scan.notes.find(
          (n) => (curName && n.rel_path.endsWith(curName)) || n.path === $doc.path,
        );
        focusRelPath = match?.rel_path ?? scan.notes[0].rel_path;
      }
      if (selectedRels.size === 0 && scan.notes.length > 0) {
        selectedRels = new Set(scan.notes.slice(0, 8).map((n) => n.rel_path));
      }
      if (!compilerTitle && scan.root) {
        const rName = scan.root.split(/[\\/]/).filter(Boolean).pop();
        compilerTitle = rName && rName !== "(当前打开标签)" ? `${rName} 知识规范` : "当前知识库精选";
      }
    } catch (e) {
      err = String(e instanceof Error ? e.message : e);
      scan = buildGraphFromTabs(
        $tabs.map((t) => ({ path: t.path, name: t.name, content: t.content })),
      );
    } finally {
      loading = false;
    }
  }

  let initRef: object | null = null;
  $: if ($brainHubState && $brainHubState !== initRef) {
    initRef = $brainHubState;
    activeTab = $brainHubState.tab;
    void runScan();
  } else if (!$brainHubState) {
    initRef = null;
  }

  onMount(() => {
    centerModal();
  });

  onDestroy(() => {
    if (noticeTimer) clearTimeout(noticeTimer);
    document.body.style.userSelect = "";
  });

  $: layout = scan
    ? layoutForceGraph(scan, {
        width: 900,
        height: 500,
        focusRelPath,
        tagFilter,
        query: nodeQuery,
      })
    : null;

  $: focusedNode =
    layout?.nodes.find((n) => n.meta.rel_path === focusRelPath) ?? layout?.nodes[0] ?? null;

  $: hubNotes = layout
    ? [...layout.nodes].sort((a, b) => b.degree - a.degree).slice(0, 8)
    : [];

  $: orphanNotes = scan
    ? scan.notes.filter((n) => scan!.orphan_rel_paths.includes(n.rel_path))
    : [];

  $: flatTasks = (() => {
    if (!scan) return [];
    const list: { note: VaultNoteMeta; line: number; done: boolean; text: string }[] = [];
    for (const n of scan.notes) {
      for (const tk of n.tasks) {
        if (taskFilter === "open" && tk.done) continue;
        if (taskFilter === "done" && !tk.done) continue;
        if (taskQuery.trim()) {
          const q = taskQuery.trim().toLowerCase();
          if (!`${tk.text} ${n.title} ${n.rel_path}`.toLowerCase().includes(q)) continue;
        }
        list.push({ note: n, line: tk.line, done: tk.done, text: tk.text });
      }
    }
    return list;
  })();

  function toggleSelectRel(rel: string) {
    const next = new Set(selectedRels);
    if (next.has(rel)) next.delete(rel);
    else next.add(rel);
    selectedRels = next;
  }

  function selectFocusWith1Hop() {
    if (!scan || !focusRelPath) return;
    const next = new Set<string>([focusRelPath]);
    for (const e of scan.edges) {
      if (e.source_rel === focusRelPath) next.add(e.target_rel);
      if (e.target_rel === focusRelPath) next.add(e.source_rel);
    }
    selectedRels = next;
    activeTab = "compiler";
    toast(`已选中核心节点及 ${next.size - 1} 篇 1 跳关联笔记`);
  }

  async function openNote(meta: VaultNoteMeta, line0 = 0) {
    const tabMatch = $tabs.find((t) => (meta.path && t.path === meta.path) || t.name === meta.rel_path);
    if (tabMatch) {
      onOpenHit(tabMatch.path ?? tabMatch.name, line0);
      closeBrainHub();
      return;
    }
    if (isTauri && meta.path && !meta.path.startsWith("(")) {
      onOpenHit(meta.path, line0);
      closeBrainHub();
    }
  }

  function createMissingNote(rawTarget: string) {
    const clean = rawTarget.trim().replace(/^(\.\/|\/)+/, "");
    const fname = /\.(md|markdown|mdx|txt)$/i.test(clean) ? clean : `${clean}.md`;
    const title = fname.split(/[\\/]/).pop()?.replace(/\.(md|markdown|mdx|txt)$/i, "") || "新笔记";
    openFileInTab(fname, `# ${title}\n\n> 由 VsMReader 断链体检自动创建，补充 \`[[${title}]]\` 内容。\n\n`);
    closeBrainHub();
  }

  async function loadNoteContent(meta: VaultNoteMeta): Promise<string> {
    const openTab = $tabs.find((t) => (t.path && t.path === meta.path) || t.name === meta.rel_path);
    if (openTab) return openTab.content;
    if (isTauri && meta.path) {
      try {
        return await readTextFile(meta.path);
      } catch {
        return "";
      }
    }
    return "";
  }

  async function runCompile() {
    if (!scan || selectedRels.size === 0) {
      toast("请先勾选至少 1 篇笔记");
      return;
    }
    compiling = true;
    try {
      const picked = scan.notes.filter((n) => selectedRels.has(n.rel_path));
      const sources: { meta: VaultNoteMeta; content: string }[] = [];
      for (const meta of picked) {
        sources.push({ meta, content: await loadNoteContent(meta) });
      }
      const res = compileKnowledgeArtifact({
        format: compileFormat,
        title: compilerTitle || "知识库精选",
        notes: sources,
        tokenBudget,
        redactSecrets,
        maskPii,
        extraGoal: compilerGoal,
      });
      compiledOut = res.markdown;
      compiledMeta = {
        estimatedTokens: res.estimatedTokens,
        includedNotes: res.includedNotes,
        totalNotes: res.totalNotes,
        truncated: res.truncated,
        redactedCount: res.redactedCount,
        findings: res.findings,
      };
      toast(
        res.redactedCount > 0
          ? `编译完成（约 ${res.estimatedTokens} Tokens，已脱敏 ${res.redactedCount} 处）`
          : `编译完成（约 ${res.estimatedTokens} Tokens）`,
      );
    } finally {
      compiling = false;
    }
  }

  async function copyCompiled() {
    if (!compiledOut) return;
    await navigator.clipboard?.writeText(compiledOut);
    toast("已复制编译产物到剪贴板");
  }

  function openCompiledInTab() {
    if (!compiledOut) return;
    const fname =
      compileFormat === "skill-md"
        ? "SKILL.md"
        : compileFormat === "action-plan"
          ? "跨文档行动清单.md"
          : `${compilerTitle || "AI上下文包"}.md`;
    openFileInTab(fname, compiledOut);
    closeBrainHub();
  }

  async function saveCompiledFile() {
    if (!compiledOut) return;
    if (isTauri && !isMobile) {
      const { save } = await import("@tauri-apps/plugin-dialog");
      const { invoke } = await import("@tauri-apps/api/core");
      const defaultPath =
        compileFormat === "skill-md"
          ? "SKILL.md"
          : compileFormat === "deep-research"
            ? "RESEARCH_BRIEF.md"
            : "AI_CONTEXT_PACK.md";
      const target = await save({ defaultPath, filters: [{ name: "Markdown", extensions: ["md"] }] });
      if (!target) return;
      await invoke("write_text_file", { path: target, content: compiledOut });
      toast("已保存至本地文件");
    } else {
      await saveAsFile(compiledOut);
      toast("已下载 Markdown 文件");
    }
  }

  function sendCompiledToAi(synthMode: "brief" | "skill" | "gaps") {
    if (!$aiConfig.enabled) {
      settingsModalRequest.set({ open: true, focusAi: true });
      return;
    }
    if (!compiledOut) {
      toast("请先点击「立即脱敏编译」");
      return;
    }
    aiPanelOpen.set(true);
    dispatchAiAction({
      action: "knowledgeSynth",
      synthMode,
      compiledContext: compiledOut,
      prompt: compilerGoal.trim() || compilerTitle.trim() || undefined,
    });
    closeBrainHub();
  }

  function createSprintChecklistTab() {
    if (flatTasks.length === 0) return;
    const lines = [
      `# 跨文档行动待办总览`,
      "",
      `> 汇总自 ${scan?.root ?? "当前笔记"}（共 ${flatTasks.length} 项）`,
      "",
      ...flatTasks.map(
        (t) => `- [${t.done ? "x" : " "}] ${t.text}  （来源：\`${t.note.rel_path}\`:L${t.line}）`,
      ),
    ];
    openFileInTab("跨文档行动待办总览.md", lines.join("\n"));
    closeBrainHub();
  }

  function handleSvgWheel(e: WheelEvent) {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.9;
    zoom = Math.max(0.45, Math.min(2.6, +(zoom * factor).toFixed(2)));
  }

  function startPan(e: PointerEvent) {
    if ((e.target as HTMLElement)?.closest(".bh-node")) return;
    panning = true;
    panStartX = e.clientX - panX;
    panStartY = e.clientY - panY;
    const onMove = (ev: PointerEvent) => {
      if (!panning) return;
      panX = ev.clientX - panStartX;
      panY = ev.clientY - panStartY;
    };
    const stop = () => {
      panning = false;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", stop);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", stop);
  }

  function startDrag(e: PointerEvent) {
    if (e.button !== 0 || maximized) return;
    if ((e.target as HTMLElement)?.closest("button, input, select, textarea")) return;
    e.preventDefault();
    dragging = true;
    document.body.style.userSelect = "none";
    dragOffX = e.clientX - winX;
    dragOffY = e.clientY - winY;
    const onMove = (ev: PointerEvent) => {
      winX = Math.max(8, Math.min(window.innerWidth - 220, ev.clientX - dragOffX));
      winY = Math.max(8, Math.min(window.innerHeight - 80, ev.clientY - dragOffY));
    };
    const finish = () => {
      dragging = false;
      document.body.style.userSelect = "";
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finish);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finish);
  }

  function startResize(e: PointerEvent) {
    if (e.button !== 0 || maximized) return;
    e.preventDefault();
    e.stopPropagation();
    resizing = true;
    document.body.style.userSelect = "none";
    resStartX = e.clientX;
    resStartY = e.clientY;
    resStartW = winW;
    resStartH = winH;
    const onMove = (ev: PointerEvent) => {
      winW = Math.max(660, Math.min(window.innerWidth - winX - 8, resStartW + (ev.clientX - resStartX)));
      winH = Math.max(460, Math.min(window.innerHeight - winY - 8, resStartH + (ev.clientY - resStartY)));
    };
    const finish = () => {
      resizing = false;
      document.body.style.userSelect = "";
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finish);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finish);
  }
</script>

<svelte:window
  on:keydown={(e) => {
    if ($brainHubState && e.key === "Escape") {
      e.preventDefault();
      closeBrainHub();
    }
  }}
/>

{#if $brainHubState}
  <div
    class="bh-win"
    class:mobile-full={$isMobileShell}
    style={maximized || $isMobileShell
      ? "left: 0; top: var(--safe-top); width: 100vw; height: calc(100vh - var(--safe-top) - var(--safe-bottom)); border-radius: 0;"
      : `left: ${winX}px; top: ${winY}px; width: ${winW}px; height: ${winH}px;`}
    role="dialog"
    aria-label="第二大脑知识图谱与 AI 上下文编译器"
  >
    <!-- svelte-ignore a11y-no-static-element-interactions -->
    <header class="bh-head" on:pointerdown={startDrag}>
      <div class="bh-title-wrap">
        <span class="bh-title">🧠 知识图谱 &amp; AI 上下文编译器</span>
        <span class="bh-sub">双链星图 · 断链孤岛体检 · 跨文档待办 · 脱敏 SKILL.md 编译</span>
      </div>
      <div class="bh-hacts">
        {#if isTauri && effectiveGraphDir()}
          <select
            class="bh-src"
            bind:value={sourceMode}
            on:change={() => void runScan()}
            title="切换扫描范围"
          >
            <option value="auto">自动（目录优先）</option>
            <option value="folder">当前目录全库</option>
            <option value="tabs">仅已打开标签</option>
          </select>
        {/if}
        <button type="button" class="bh-icon" on:click={() => void runScan()} title="重新扫描">↻</button>
        <button type="button" class="bh-icon" on:click={() => (maximized = !maximized)} title="最大化 / 还原">
          {maximized ? "⤡" : "⤢"}
        </button>
        <button type="button" class="bh-icon close" on:click={closeBrainHub} title="关闭 (Esc)">×</button>
      </div>
    </header>

    <nav class="bh-tabs">
      <button type="button" class:active={activeTab === "graph"} on:click={() => (activeTab = "graph")}>
        🕸️ 交互知识图谱{#if scan} ({scan.notes.length}){/if}
      </button>
      <button type="button" class:active={activeTab === "doctor"} on:click={() => (activeTab = "doctor")}>
        🩺 断链与孤岛体检{#if scan} ({scan.broken_links.length + scan.orphan_rel_paths.length}){/if}
      </button>
      <button type="button" class:active={activeTab === "tasks"} on:click={() => (activeTab = "tasks")}>
        ✅ 跨文档待办{#if scan} ({scan.total_tasks - scan.done_tasks}/{scan.total_tasks}){/if}
      </button>
      <button type="button" class:active={activeTab === "compiler"} on:click={() => (activeTab = "compiler")}>
        🛡️ AI 上下文与 SKILL 编译器
      </button>
      <span class="bh-spacer"></span>
      {#if notice}<span class="bh-toast">✓ {notice}</span>{/if}
    </nav>

    <div class="bh-body">
      {#if loading}
        <div class="bh-center">正在扫描知识库关系与待办...</div>
      {:else if err && !scan}
        <div class="bh-center err">{err}</div>
      {:else if activeTab === "graph" && scan && layout}
        <div class="bh-graph-layout">
          <div class="bh-canvas-col">
            <div class="bh-filter-bar">
              <input class="bh-input" bind:value={nodeQuery} placeholder="🔍 筛选笔记标题 / 标签..." />
              <div class="bh-tags">
                <button type="button" class="bh-tag" class:active={tagFilter === ""} on:click={() => (tagFilter = "")}>全部</button>
                {#each layout.allTags.slice(0, 8) as tg}
                  <button
                    type="button"
                    class="bh-tag"
                    class:active={tagFilter.toLowerCase() === tg.tag.toLowerCase()}
                    on:click={() => (tagFilter = tagFilter === tg.tag ? "" : tg.tag)}
                  >#{tg.tag} ({tg.count})</button>
                {/each}
              </div>
              <button type="button" class="bh-mini" on:click={() => { zoom = 1; panX = 0; panY = 0; }}>复位</button>
            </div>

            <!-- svelte-ignore a11y-no-static-element-interactions -->
            <div class="bh-svg-wrap" on:wheel={handleSvgWheel} on:pointerdown={startPan}>
              <svg viewBox="0 0 {layout.width} {layout.height}" class="bh-svg">
                <g transform="translate({panX},{panY}) scale({zoom})">
                  {#each layout.edges as e (`${e.source.meta.rel_path}->${e.target.meta.rel_path}:${e.kind}`)}
                    <line
                      x1={e.source.x}
                      y1={e.source.y}
                      x2={e.target.x}
                      y2={e.target.y}
                      class="bh-edge"
                      class:hl={e.highlighted}
                      class:dashed={e.kind === "mdlink"}
                    />
                  {/each}
                  {#each layout.nodes as n (n.meta.rel_path)}
                    <!-- svelte-ignore a11y-click-events-have-key-events -->
                    <g
                      class="bh-node"
                      class:focus={n.isFocus}
                      class:nbr={n.isNeighbor}
                      class:orphan={n.isOrphan}
                      transform="translate({n.x},{n.y})"
                      on:click|stopPropagation={() => (focusRelPath = n.meta.rel_path)}
                      on:dblclick|stopPropagation={() => void openNote(n.meta)}
                    >
                      <circle r={n.r} />
                      <text y={n.r + 14} text-anchor="middle">
                        {n.meta.title.length > 14 ? n.meta.title.slice(0, 14) + "…" : n.meta.title}
                      </text>
                    </g>
                  {/each}
                </g>
              </svg>
              <div class="bh-legend">
                <span><i class="dot focus"></i>当前聚焦</span>
                <span><i class="dot nbr"></i>1 跳关联</span>
                <span><i class="dot orphan"></i>孤岛节点</span>
                <span>滚轮缩放 · 拖拽平移 · 双击打开</span>
              </div>
            </div>
          </div>

          <aside class="bh-inspector">
            {#if focusedNode}
              <div class="bh-insp-card">
                <h4>{focusedNode.meta.title}</h4>
                <div class="bh-insp-path">{focusedNode.meta.rel_path}</div>
                <div class="bh-stats-grid">
                  <div><b>{focusedNode.inDegree}</b><span>入链</span></div>
                  <div><b>{focusedNode.outDegree}</b><span>出链</span></div>
                  <div><b>{focusedNode.meta.words}</b><span>字数</span></div>
                  <div><b>{focusedNode.meta.tasks.length}</b><span>待办</span></div>
                </div>
                {#if focusedNode.meta.tags.length > 0}
                  <div class="bh-insp-tags">
                    {#each focusedNode.meta.tags as t}
                      <span>#{t}</span>
                    {/each}
                  </div>
                {/if}
                <div class="bh-insp-btns">
                  <button type="button" class="bh-btn primary" on:click={() => void openNote(focusedNode.meta)}>📄 打开笔记</button>
                  <button type="button" class="bh-btn" on:click={selectFocusWith1Hop}>🛡️ 编译本节点 + 1 跳</button>
                </div>
              </div>
            {/if}

            <div class="bh-insp-card">
              <h5>📊 知识库概览</h5>
              <div class="bh-kv"><span>总笔记数</span><b>{scan.notes.length}</b></div>
              <div class="bh-kv"><span>有效双链边</span><b>{scan.edges.length}</b></div>
              <div class="bh-kv"><span>断链待修复</span><b class:warn={scan.broken_links.length > 0}>{scan.broken_links.length}</b></div>
              <div class="bh-kv"><span>孤岛笔记</span><b>{scan.orphan_rel_paths.length}</b></div>
            </div>

            {#if hubNotes.length > 0}
              <div class="bh-insp-card">
                <h5>🏆 核心枢纽排行</h5>
                {#each hubNotes.slice(0, 5) as hn}
                  <button type="button" class="bh-hub-row" on:click={() => (focusRelPath = hn.meta.rel_path)}>
                    <span class="name">{hn.meta.title}</span>
                    <span class="deg">{hn.degree} 链</span>
                  </button>
                {/each}
              </div>
            {/if}
          </aside>
        </div>
      {:else if activeTab === "doctor" && scan}
        <div class="bh-two-col">
          <section class="bh-panel">
            <div class="bh-panel-head">
              <h4>🩹 断链检测（{scan.broken_links.length}）</h4>
              <span>点击可直接补建缺失笔记或跳转出处</span>
            </div>
            {#if scan.broken_links.length === 0}
              <div class="bh-ok">🎉 太棒了！未发现任何失效的 `[[双链]]` 或本地相对链接。</div>
            {:else}
              {#each scan.broken_links as bl (`${bl.source_rel}:${bl.line}:${bl.raw_target}`)}
                <div class="bh-doc-row">
                  <div class="bh-doc-info">
                    <div class="bh-doc-title"><code>{bl.kind === "wikilink" ? `[[${bl.raw_target}]]` : bl.raw_target}</code></div>
                    <div class="bh-doc-sub">出自 {bl.source_rel} · 第 {bl.line} 行</div>
                  </div>
                  <div class="bh-doc-acts">
                    <button type="button" class="bh-mini" on:click={() => { onOpenHit(bl.source_path, Math.max(0, bl.line - 1)); closeBrainHub(); }}>跳转</button>
                    <button type="button" class="bh-mini primary" on:click={() => createMissingNote(bl.raw_target)}>+ 补建笔记</button>
                  </div>
                </div>
              {/each}
            {/if}
          </section>

          <section class="bh-panel">
            <div class="bh-panel-head">
              <h4>🏝️ 孤岛笔记（{orphanNotes.length}）</h4>
              <span>既无入链也无出链，建议用双链连入主干</span>
            </div>
            {#if orphanNotes.length === 0}
              <div class="bh-ok">✨ 知识网络连通良好，暂无孤岛笔记。</div>
            {:else}
              {#each orphanNotes as on}
                <div class="bh-doc-row">
                  <div class="bh-doc-info">
                    <div class="bh-doc-title">{on.title}</div>
                    <div class="bh-doc-sub">{on.rel_path} · {on.words} 字</div>
                  </div>
                  <div class="bh-doc-acts">
                    <button type="button" class="bh-mini" on:click={() => void openNote(on)}>打开</button>
                  </div>
                </div>
              {/each}
            {/if}
          </section>
        </div>
      {:else if activeTab === "tasks" && scan}
        <div class="bh-tasks-wrap">
          <div class="bh-filter-bar">
            <div class="bh-tags">
              <button type="button" class="bh-tag" class:active={taskFilter === "open"} on:click={() => (taskFilter = "open")}>待办 ({scan.total_tasks - scan.done_tasks})</button>
              <button type="button" class="bh-tag" class:active={taskFilter === "done"} on:click={() => (taskFilter = "done")}>已完成 ({scan.done_tasks})</button>
              <button type="button" class="bh-tag" class:active={taskFilter === "all"} on:click={() => (taskFilter = "all")}>全部 ({scan.total_tasks})</button>
            </div>
            <input class="bh-input" bind:value={taskQuery} placeholder="🔍 搜索待办或来源文件..." />
            <button type="button" class="bh-btn primary" on:click={createSprintChecklistTab} disabled={flatTasks.length === 0}>
              📋 汇总为行动清单标签
            </button>
          </div>
          <div class="bh-task-list">
            {#if flatTasks.length === 0}
              <div class="bh-center">当前筛选下没有待办任务。</div>
            {:else}
              {#each flatTasks as item (`${item.note.rel_path}:${item.line}:${item.text}`)}
                <button
                  type="button"
                  class="bh-task-row"
                  on:click={() => void openNote(item.note, Math.max(0, item.line - 1))}
                >
                  <span class="bh-chk">{item.done ? "☑" : "☐"}</span>
                  <span class="bh-ttext" class:done={item.done}>{item.text}</span>
                  <span class="bh-tsrc">{item.note.rel_path}:L{item.line}</span>
                </button>
              {/each}
            {/if}
          </div>
        </div>
      {:else if activeTab === "compiler" && scan}
        <div class="bh-comp-grid">
          <aside class="bh-comp-side">
            <label class="bh-label">
              产物格式
              <select bind:value={compileFormat} class="bh-select">
                <option value="context-pack">📦 多文档 LLM 上下文包 (Context Pack)</option>
                <option value="skill-md">📜 专属 AI SKILL.md / AGENTS.md 规范</option>
                <option value="deep-research">🔬 Deep Research 调研简报包</option>
                <option value="action-plan">✅ 跨文档冲刺行动清单</option>
              </select>
            </label>
            <label class="bh-label">
              产物标题
              <input class="bh-input full" bind:value={compilerTitle} placeholder="如：前端架构规范 / 季度复盘" />
            </label>
            <label class="bh-label">
              任务目标（可选）
              <textarea class="bh-textarea" bind:value={compilerGoal} rows="2" placeholder="说明想让 AI 重点完成什么..." ></textarea>
            </label>
            <label class="bh-label">
              Token 预算上限
              <select bind:value={tokenBudget} class="bh-select">
                <option value={4000}>4K Tokens（轻量提问）</option>
                <option value={16000}>16K Tokens（推荐平衡）</option>
                <option value={32000}>32K Tokens（深度长文）</option>
                <option value={64000}>64K Tokens（全量编译）</option>
              </select>
            </label>
            <label class="bh-check"><input type="checkbox" bind:checked={redactSecrets} /> 🛡️ 开启密钥/Token/私钥脱敏盾（推荐）</label>
            <label class="bh-check"><input type="checkbox" bind:checked={maskPii} /> 🙈 同时遮蔽邮箱 / 手机号 / IPv4</label>

            <div class="bh-pick-head">
              <span>选择笔记（{selectedRels.size}/{scan.notes.length}）</span>
              <div>
                <button type="button" class="bh-mini" on:click={() => (selectedRels = new Set(scan!.notes.map((n) => n.rel_path)))}>全选</button>
                <button type="button" class="bh-mini" on:click={() => (selectedRels = new Set())}>清空</button>
              </div>
            </div>
            <div class="bh-pick-list">
              {#each scan.notes as n (n.rel_path)}
                <label class="bh-pick-item">
                  <input type="checkbox" checked={selectedRels.has(n.rel_path)} on:change={() => toggleSelectRel(n.rel_path)} />
                  <span class="name" title={n.rel_path}>{n.title}</span>
                  <span class="wc">{n.words}字</span>
                </label>
              {/each}
            </div>

            <button type="button" class="bh-btn primary full" on:click={() => void runCompile()} disabled={compiling}>
              {compiling ? "编译脱敏中..." : "⚡ 立即脱敏编译"}
            </button>
          </aside>

          <section class="bh-comp-out">
            <div class="bh-comp-bar">
              <div class="bh-comp-stats">
                {#if compiledMeta}
                  <span class="pill">约 <b>{compiledMeta.estimatedTokens.toLocaleString()}</b> Tokens</span>
                  <span class="pill">纳入 <b>{compiledMeta.includedNotes}/{compiledMeta.totalNotes}</b> 篇</span>
                  {#if compiledMeta.redactedCount > 0}
                    <span class="pill safe">🛡️ 已脱敏 {compiledMeta.redactedCount} 处</span>
                  {/if}
                  {#if compiledMeta.truncated}
                    <span class="pill warn">已按预算截断</span>
                  {/if}
                {:else}
                  <span class="hint">勾选左侧笔记后点击「立即脱敏编译」即可离线生成。</span>
                {/if}
              </div>
              <div class="bh-comp-acts">
                <button type="button" class="bh-mini" on:click={() => void copyCompiled()} disabled={!compiledOut}>复制</button>
                <button type="button" class="bh-mini" on:click={openCompiledInTab} disabled={!compiledOut}>新标签打开</button>
                <button type="button" class="bh-mini" on:click={() => void saveCompiledFile()} disabled={!compiledOut}>保存 .md</button>
              </div>
            </div>

            <textarea
              class="bh-out-area"
              readonly
              value={compiledOut}
              placeholder="编译后的 Context Pack / SKILL.md / Deep Research Brief 将在此预览（100% 本地处理，零数据外发）..."
            ></textarea>

            <div class="bh-ai-send">
              <span>将脱敏产物直连 AI 深度综合（`/synth`）：</span>
              <button type="button" class="bh-mini primary" on:click={() => sendCompiledToAi("brief")} disabled={!compiledOut}>🧠 生成深度简报</button>
              <button type="button" class="bh-mini" on:click={() => sendCompiledToAi("skill")} disabled={!compiledOut}>📜 提炼 SKILL.md</button>
              <button type="button" class="bh-mini" on:click={() => sendCompiledToAi("gaps")} disabled={!compiledOut}>🔎 盲区与冲突体检</button>
            </div>
          </section>
        </div>
      {/if}
    </div>

    <!-- svelte-ignore a11y-no-static-element-interactions -->
    <div class="bh-resize" on:pointerdown={startResize} title="拖动缩放窗口"></div>
  </div>
{/if}

<style>
  .bh-win {
    position: fixed;
    z-index: 330;
    display: flex;
    flex-direction: column;
    background: var(--bg);
    color: var(--fg);
    border: 1px solid var(--border);
    border-radius: 14px;
    box-shadow: 0 24px 64px rgba(0, 0, 0, 0.3);
    overflow: hidden;
  }
  .bh-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 9px 14px;
    background: var(--bg-soft);
    border-bottom: 1px solid var(--border-soft);
    cursor: grab;
    user-select: none;
  }
  .bh-title-wrap { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  .bh-title { font-size: 14px; font-weight: 700; }
  .bh-sub { font-size: 11px; color: var(--fg-muted); }
  .bh-hacts { display: flex; align-items: center; gap: 6px; }
  .bh-src {
    padding: 3px 6px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--fg);
    font-size: 11.5px;
  }
  .bh-icon {
    width: 26px; height: 26px; border-radius: 6px;
    border: 1px solid var(--border-soft); background: var(--bg); color: var(--fg-soft); cursor: pointer;
  }
  .bh-icon:hover { border-color: var(--accent); color: var(--accent); }
  .bh-icon.close:hover { background: #dc2626; border-color: #dc2626; color: #fff; }
  .bh-tabs {
    display: flex; align-items: center; gap: 4px;
    padding: 0 12px; border-bottom: 1px solid var(--border-soft); background: var(--bg); flex-shrink: 0;
  }
  .bh-tabs button {
    padding: 9px 12px; font-size: 12.5px; color: var(--fg-muted);
    border-bottom: 2px solid transparent; cursor: pointer; white-space: nowrap;
  }
  .bh-tabs button.active { color: var(--accent); border-bottom-color: var(--accent); font-weight: 600; }
  .bh-spacer { flex: 1; }
  .bh-toast { font-size: 11.5px; color: #16a34a; font-weight: 600; white-space: nowrap; }
  .bh-body { flex: 1; min-height: 0; overflow: hidden; display: flex; flex-direction: column; padding: 12px; }
  .bh-center { margin: auto; color: var(--fg-muted); font-size: 13px; }
  .bh-center.err { color: var(--danger); }
  .bh-graph-layout { flex: 1; min-height: 0; display: grid; grid-template-columns: 1fr 270px; gap: 12px; }
  .bh-canvas-col { display: flex; flex-direction: column; min-height: 0; gap: 8px; }
  .bh-filter-bar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .bh-input, .bh-select, .bh-textarea {
    padding: 5px 9px; border-radius: 7px; border: 1px solid var(--border);
    background: var(--bg-soft); color: var(--fg); font-size: 12px;
  }
  .bh-input.full { width: 100%; }
  .bh-tags { display: flex; gap: 5px; flex-wrap: wrap; flex: 1; }
  .bh-tag {
    padding: 2px 8px; border-radius: 999px; font-size: 11px;
    border: 1px solid var(--border-soft); background: var(--bg-soft); color: var(--fg-soft); cursor: pointer;
  }
  .bh-tag.active { background: var(--accent-soft); border-color: var(--accent); color: var(--accent); font-weight: 600; }
  .bh-svg-wrap {
    flex: 1; min-height: 0; position: relative; border: 1px solid var(--border-soft);
    border-radius: 10px; background: radial-gradient(circle at 50% 45%, color-mix(in srgb, var(--accent) 6%, var(--bg-soft)), var(--bg));
    overflow: hidden; cursor: grab;
  }
  .bh-svg { width: 100%; height: 100%; display: block; }
  .bh-edge { stroke: color-mix(in srgb, var(--fg-muted) 38%, transparent); stroke-width: 1.4; }
  .bh-edge.dashed { stroke-dasharray: 4 3; }
  .bh-edge.hl { stroke: var(--accent); stroke-width: 2.6; opacity: 1; }
  .bh-node { cursor: pointer; }
  .bh-node circle {
    fill: color-mix(in srgb, var(--accent) 76%, var(--bg));
    stroke: var(--bg); stroke-width: 2; transition: transform .15s, fill .15s;
  }
  .bh-node.orphan circle { fill: #94a3b8; }
  .bh-node.nbr circle { fill: #10b981; }
  .bh-node.focus circle { fill: #f59e0b; stroke: var(--fg); stroke-width: 2.6; }
  .bh-node text {
    fill: var(--fg);
    font-size: 11px;
    font-weight: 500;
    pointer-events: none;
    paint-order: stroke;
    stroke: var(--bg);
    stroke-width: 4px;
    stroke-linejoin: round;
  }
  .bh-legend {
    position: absolute; left: 10px; bottom: 8px; display: flex; gap: 10px; align-items: center;
    font-size: 10.5px; color: var(--fg-muted); padding: 3px 9px; border-radius: 999px;
    background: color-mix(in srgb, var(--bg) 85%, transparent); border: 1px solid var(--border-soft);
  }
  .dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 4px; }
  .dot.focus { background: #f59e0b; }
  .dot.nbr { background: #10b981; }
  .dot.orphan { background: #94a3b8; }
  .bh-inspector { display: flex; flex-direction: column; gap: 10px; overflow-y: auto; }
  .bh-insp-card {
    border: 1px solid var(--border-soft); border-radius: 10px; padding: 11px; background: var(--bg-soft);
    display: flex; flex-direction: column; gap: 7px;
  }
  .bh-insp-card h4, .bh-insp-card h5 { margin: 0; font-size: 13px; }
  .bh-insp-path { font-size: 11px; color: var(--fg-muted); word-break: break-all; }
  .bh-stats-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; text-align: center; }
  .bh-stats-grid div { background: var(--bg); border-radius: 7px; padding: 5px 2px; border: 1px solid var(--border-soft); }
  .bh-stats-grid b { display: block; font-size: 14px; color: var(--accent); }
  .bh-stats-grid span { font-size: 10px; color: var(--fg-muted); }
  .bh-insp-tags { display: flex; gap: 4px; flex-wrap: wrap; }
  .bh-insp-tags span { font-size: 10.5px; padding: 1px 6px; border-radius: 999px; background: var(--accent-soft); color: var(--accent); }
  .bh-insp-btns { display: flex; flex-direction: column; gap: 6px; }
  .bh-btn {
    padding: 6px 12px; border-radius: 7px; border: 1px solid var(--border);
    background: var(--bg); color: var(--fg); font-size: 12px; cursor: pointer;
  }
  .bh-btn.primary { background: var(--accent); border-color: var(--accent); color: #fff; font-weight: 600; }
  .bh-btn.full { width: 100%; }
  .bh-kv { display: flex; justify-content: space-between; font-size: 12px; }
  .bh-kv b.warn { color: #dc2626; }
  .bh-hub-row {
    display: flex; justify-content: space-between; gap: 6px; width: 100%; text-align: left;
    padding: 4px 6px; border-radius: 6px; font-size: 11.5px; cursor: pointer;
  }
  .bh-hub-row:hover { background: var(--bg); }
  .bh-hub-row .name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .bh-hub-row .deg { color: var(--accent); font-weight: 600; flex-shrink: 0; }
  .bh-two-col { flex: 1; min-height: 0; display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  .bh-panel {
    display: flex; flex-direction: column; gap: 8px; overflow-y: auto;
    border: 1px solid var(--border-soft); border-radius: 10px; padding: 12px; background: var(--bg-soft);
  }
  .bh-panel-head { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
  .bh-panel-head h4 { margin: 0; font-size: 13.5px; }
  .bh-panel-head span { font-size: 11px; color: var(--fg-muted); }
  .bh-ok { padding: 18px; text-align: center; color: #16a34a; font-size: 12.5px; }
  .bh-doc-row {
    display: flex; align-items: center; justify-content: space-between; gap: 8px;
    padding: 8px 10px; border-radius: 8px; background: var(--bg); border: 1px solid var(--border-soft);
  }
  .bh-doc-info { min-width: 0; flex: 1; }
  .bh-doc-title { font-size: 12.5px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .bh-doc-sub { font-size: 11px; color: var(--fg-muted); margin-top: 2px; }
  .bh-doc-acts { display: flex; gap: 5px; flex-shrink: 0; }
  .bh-mini {
    padding: 3px 8px; border-radius: 6px; border: 1px solid var(--border);
    background: var(--bg); color: var(--fg-soft); font-size: 11.5px; cursor: pointer;
  }
  .bh-mini.primary { background: var(--accent); border-color: var(--accent); color: #fff; font-weight: 600; }
  .bh-tasks-wrap { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 10px; }
  .bh-task-list { flex: 1; overflow-y: auto; display: flex; flex-direction: column; gap: 6px; }
  .bh-task-row {
    display: flex; align-items: center; gap: 8px; width: 100%; text-align: left;
    padding: 8px 12px; border-radius: 8px; border: 1px solid var(--border-soft); background: var(--bg-soft); cursor: pointer;
  }
  .bh-task-row:hover { border-color: var(--accent); }
  .bh-chk { font-size: 14px; color: var(--accent); }
  .bh-ttext { flex: 1; font-size: 12.5px; }
  .bh-ttext.done { text-decoration: line-through; color: var(--fg-muted); }
  .bh-tsrc { font-size: 11px; color: var(--fg-muted); font-family: var(--font-mono, monospace); flex-shrink: 0; }
  .bh-comp-grid { flex: 1; min-height: 0; display: grid; grid-template-columns: 310px 1fr; gap: 12px; }
  .bh-comp-side {
    display: flex; flex-direction: column; gap: 8px; overflow-y: auto;
    border: 1px solid var(--border-soft); border-radius: 10px; padding: 11px; background: var(--bg-soft);
  }
  .bh-label { display: flex; flex-direction: column; gap: 3px; font-size: 11.5px; font-weight: 600; color: var(--fg-soft); }
  .bh-check { display: flex; align-items: center; gap: 6px; font-size: 11.5px; color: var(--fg); cursor: pointer; }
  .bh-pick-head { display: flex; justify-content: space-between; align-items: center; font-size: 11.5px; font-weight: 600; margin-top: 2px; }
  .bh-pick-list {
    max-height: 165px; overflow-y: auto; border: 1px solid var(--border-soft); border-radius: 7px;
    background: var(--bg); padding: 4px; display: flex; flex-direction: column; gap: 2px;
  }
  .bh-pick-item { display: flex; align-items: center; gap: 6px; padding: 3px 5px; font-size: 11.5px; cursor: pointer; }
  .bh-pick-item .name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .bh-pick-item .wc { font-size: 10px; color: var(--fg-muted); }
  .bh-comp-out { display: flex; flex-direction: column; gap: 8px; min-height: 0; }
  .bh-comp-bar { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; }
  .bh-comp-stats { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
  .pill { font-size: 11px; padding: 2px 8px; border-radius: 999px; background: var(--bg-soft); border: 1px solid var(--border-soft); }
  .pill.safe { color: #16a34a; border-color: rgba(22, 163, 74, 0.35); background: rgba(22, 163, 74, 0.08); }
  .pill.warn { color: #d97706; border-color: rgba(217, 119, 6, 0.35); background: rgba(217, 119, 6, 0.08); }
  .hint { font-size: 11.5px; color: var(--fg-muted); }
  .bh-comp-acts { display: flex; gap: 5px; }
  .bh-out-area {
    flex: 1; min-height: 0; width: 100%; resize: none; padding: 12px;
    border-radius: 10px; border: 1px solid var(--border); background: var(--code-bg, var(--bg-soft));
    color: var(--fg); font-family: var(--font-mono, ui-monospace, Consolas, monospace); font-size: 12px; line-height: 1.55;
  }
  .bh-ai-send {
    display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
    font-size: 11.5px; color: var(--fg-muted); padding: 6px 10px; border-radius: 8px; background: var(--bg-soft);
  }
  .bh-resize {
    position: absolute; right: 2px; bottom: 2px; width: 14px; height: 14px;
    cursor: nwse-resize; background: linear-gradient(135deg, transparent 50%, var(--border) 50%);
  }
</style>
