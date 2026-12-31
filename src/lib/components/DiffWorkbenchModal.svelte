<script lang="ts">
  import { onMount, onDestroy, tick } from "svelte";
  import {
    diffWorkbenchState,
    closeDiffWorkbench,
    activeGitInfo,
    fetchGitRepoInfo,
    gitListChanges,
    gitListCommits,
    gitListRefs,
    gitGetDiff,
    gitFileAtRev,
    gitStageFile,
    gitUnstageFile,
    gitStageAll,
    gitDiscardFile,
    gitCommitChanges,
    openFileInIde,
    type DiffWorkbenchTab,
    type GitRepoInfo,
    type GitFileStatus,
    type GitCommitItem,
    type GitRefItem,
    type GitDiffPayload,
  } from "../code/gitClient.ts";
  import {
    computeTextDiff,
    parseUnifiedGitPatch,
    type UnifiedDiffRow,
    type SplitDiffRow,
    type ParsedPatchFile,
  } from "../code/diffEngine.ts";
  import { buildAiContextPack, estimateTokens } from "../code/contextPack.ts";
  import { doc, tabs, setContent, openFileInTab } from "../stores/doc.ts";
  import { scheduleAutoSave } from "../stores/fileWatch.ts";
  import { activeId } from "../stores/doc.ts";
  import { isTauri, readTextFile } from "../tauri/fs.ts";
  import {
    aiConfig,
    aiPanelOpen,
    getActiveProfile,
    getLinkedReposForDoc,
    dispatchAiAction,
  } from "../ai/store.ts";
  import { openCodePeek, isCodeFilePath } from "../ai/codePeek.ts";
  import { basename } from "../utils.ts";
  import { get } from "svelte/store";

  function dirOf(p: string | null | undefined): string {
    if (!p) return "";
    const idx = Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\"));
    return idx > 0 ? p.slice(0, idx) : "";
  }

  function normPath(p: string): string {
    return p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  }

  // 窗口状态
  let maximized = false;
  let winW = 1080;
  let winH = 680;
  let winX = 60;
  let winY = 42;
  let dragging = false;
  let resizing = false;
  let dragOffX = 0;
  let dragOffY = 0;
  let resStartX = 0;
  let resStartY = 0;
  let resStartW = 0;
  let resStartH = 0;

  // 通用视图设置
  let activeTab: DiffWorkbenchTab = "working";
  let viewMode: "split" | "unified" = "split";
  let showFullContext = false;
  let noticeText = "";
  let noticeTimer: ReturnType<typeof setTimeout> | null = null;
  let errText = "";
  let copiedDiff = false;

  // 仓库管理
  let repoCandidates: string[] = [];
  let activeRepoDir = "";
  let repoInfo: GitRepoInfo | null = null;

  // Tab 1: 文档/文本对比
  let docPreset: "disk" | "tab" | "clipboard" | "scratch" = "disk";
  let leftLabel = "旧版本";
  let rightLabel = "新版本";
  let leftText = "";
  let rightText = "";
  let compareTabId = "";
  let editScratch = false;
  $: docDiffResult = computeTextDiff(leftText, rightText, {
    contextLines: 3,
    showAll: showFullContext,
  });

  // Tab 2: Git 工作区
  let workLoading = false;
  let changes: GitFileStatus[] = [];
  let selectedWorkFile: string | null = null;
  let workDiffMode: "working" | "unstaged" | "staged" = "working";
  let workDiffPayload: GitDiffPayload | null = null;
  let workDiffFiles: ParsedPatchFile[] = [];
  let commitMsg = "";
  let commitBusy = false;
  let aiCommitBusy = false;

  // Tab 3: 历史与跨版本 Diff
  let histLoading = false;
  let histSearch = "";
  let histFollowCurrent = false;
  let commits: GitCommitItem[] = [];
  let refs: GitRefItem[] = [];
  let selectedCommitHash = "";
  let baseRev = "";
  let targetRev = "WORKDIR";
  let histDiffPayload: GitDiffPayload | null = null;
  let histDiffFiles: ParsedPatchFile[] = [];
  let selectedHistFile = "";
  let histDiffBusy = false;

  // Tab 4: AI 上下文打包
  interface WsFile {
    path: string;
    rel_path: string;
    title: string;
    size: number;
    is_code: boolean;
  }
  let packLoading = false;
  let packFiles: WsFile[] = [];
  let packFilter = "";
  let selectedPackPaths = new Set<string>();
  let packIncludeTree = true;
  let packIncludeSymbols = true;
  let packIncludeGitDiff = true;
  let packIncludeCurrentDoc = true;
  let packPreview = "";
  let packTokens = 0;
  let packChars = 0;
  let packFileCount = 0;
  let packTruncated = false;
  let packGitDiffCache = "";
  let packGitLabel = "";
  let packBuildBusy = false;
  let packCopied = false;

  let initializedForState: object | null = null;

  function showNotice(msg: string) {
    noticeText = msg;
    if (noticeTimer) clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => {
      noticeText = "";
      noticeTimer = null;
    }, 2800);
  }

  function centerModal() {
    if (typeof window === "undefined") return;
    winW = Math.min(1200, Math.max(640, Math.round(window.innerWidth * 0.88)));
    winH = Math.min(760, Math.max(460, Math.round(window.innerHeight * 0.84)));
    winX = Math.max(12, Math.round((window.innerWidth - winW) / 2));
    winY = Math.max(12, Math.round((window.innerHeight - winH) / 2));
  }

  function buildRepoCandidates(preferred?: string) {
    const out: string[] = [];
    const seen = new Set<string>();
    const add = (d: string | null | undefined) => {
      if (!d || !d.trim()) return;
      const clean = d.trim().replace(/[\\/]+$/, "");
      const k = normPath(clean);
      if (seen.has(k)) return;
      seen.add(k);
      out.push(clean);
    };
    add(preferred);
    add($activeGitInfo?.repo_root);
    add(dirOf($doc.path));
    for (const r of getLinkedReposForDoc($aiConfig, $doc.path)) add(r);
    repoCandidates = out;
    if (!activeRepoDir || !seen.has(normPath(activeRepoDir))) {
      activeRepoDir = out[0] ?? "";
    }
  }

  onMount(() => {
    centerModal();
  });

  onDestroy(() => {
    if (noticeTimer) clearTimeout(noticeTimer);
    document.body.style.userSelect = "";
  });

  $: if ($diffWorkbenchState && $diffWorkbenchState !== initializedForState) {
    initializedForState = $diffWorkbenchState;
    void applyIncomingState($diffWorkbenchState);
  } else if (!$diffWorkbenchState) {
    initializedForState = null;
  }

  async function applyIncomingState(st: NonNullable<typeof $diffWorkbenchState>) {
    errText = "";
    activeTab = st.tab;
    buildRepoCandidates(st.repoDir);

    if (st.tab === "doc") {
      if (st.leftContent !== undefined || st.rightContent !== undefined) {
        docPreset = "scratch";
        leftLabel = st.leftLabel ?? "左侧 A";
        rightLabel = st.rightLabel ?? "右侧 B";
        leftText = st.leftContent ?? "";
        rightText = st.rightContent ?? "";
        editScratch = false;
      } else {
        await applyDocPreset($doc.path ? "disk" : "scratch");
      }
      return;
    }

    if (activeRepoDir && isTauri) {
      await loadRepoMeta();
    }
    if (st.tab === "working") {
      selectedWorkFile = st.filePath ?? null;
      await refreshWorking();
    } else if (st.tab === "history") {
      if (st.baseRev) baseRev = st.baseRev;
      if (st.targetRev) targetRev = st.targetRev;
      if (st.filePath) {
        histFollowCurrent = true;
        selectedHistFile = st.filePath;
      }
      await refreshHistory();
      if (st.baseRev) {
        await loadHistoryRangeDiff();
      }
    } else if (st.tab === "pack") {
      await loadPackWorkspace();
    }
  }

  async function loadRepoMeta() {
    if (!activeRepoDir || !isTauri) {
      repoInfo = null;
      return;
    }
    try {
      repoInfo = await fetchGitRepoInfo(activeRepoDir);
      if (repoInfo.is_repo) {
        activeGitInfo.set(repoInfo);
      }
    } catch {
      repoInfo = null;
    }
  }

  async function handleRepoChange(dir: string) {
    activeRepoDir = dir;
    selectedWorkFile = null;
    selectedHistFile = "";
    selectedCommitHash = "";
    baseRev = "";
    targetRev = "WORKDIR";
    await loadRepoMeta();
    if (activeTab === "working") await refreshWorking();
    else if (activeTab === "history") await refreshHistory();
    else if (activeTab === "pack") await loadPackWorkspace();
  }

  async function switchTab(next: DiffWorkbenchTab) {
    activeTab = next;
    errText = "";
    if (next === "doc" && !leftText && !rightText) {
      await applyDocPreset($doc.path ? "disk" : "scratch");
    } else if (next === "working") {
      await refreshWorking();
    } else if (next === "history") {
      await refreshHistory();
    } else if (next === "pack" && packFiles.length === 0) {
      await loadPackWorkspace();
    }
  }

  // ---- Tab 1: Doc Diff ----
  async function applyDocPreset(preset: "disk" | "tab" | "clipboard" | "scratch") {
    docPreset = preset;
    errText = "";
    editScratch = preset === "scratch";
    if (preset === "disk") {
      if (!$doc.path || !isTauri) {
        errText = "当前文档尚未保存到磁盘，请切换为其他对比方式";
        return;
      }
      try {
        leftLabel = `磁盘 (${basename($doc.path)})`;
        leftText = await readTextFile($doc.path);
        rightLabel = `编辑器 (${basename($doc.path)}${$doc.dirty ? " *" : ""})`;
        rightText = $doc.content;
      } catch (e) {
        errText = `读取磁盘文件失败: ${String(e)}`;
      }
    } else if (preset === "tab") {
      const others = $tabs.filter((t) => t.id !== $activeId);
      const chosen = others.find((t) => t.id === compareTabId) ?? others[0];
      if (!chosen) {
        errText = "暂无其他打开的标签页可供对比";
        return;
      }
      compareTabId = chosen.id;
      leftLabel = `当前 (${basename($doc.path ?? "未命名")})`;
      leftText = $doc.content;
      rightLabel = `标签 (${chosen.name})`;
      rightText = chosen.content;
    } else if (preset === "clipboard") {
      try {
        const clip = await navigator.clipboard?.readText?.();
        leftLabel = `当前 (${basename($doc.path ?? "未命名")})`;
        leftText = $doc.content;
        rightLabel = "剪贴板";
        rightText = clip ?? "";
      } catch {
        errText = "无法读取剪贴板，可切换到自由粘贴模式手动 Ctrl+V";
      }
    } else {
      leftLabel = "文本 A";
      rightLabel = "文本 B";
    }
  }

  function swapDocSides() {
    const tmpT = leftText;
    leftText = rightText;
    rightText = tmpT;
    const tmpL = leftLabel;
    leftLabel = rightLabel;
    rightLabel = tmpL;
  }

  // ---- Tab 2: Working Tree ----
  async function refreshWorking() {
    if (!activeRepoDir || !isTauri) {
      changes = [];
      workDiffPayload = null;
      workDiffFiles = [];
      return;
    }
    workLoading = true;
    errText = "";
    try {
      await loadRepoMeta();
      if (!repoInfo?.is_repo) {
        changes = [];
        workDiffPayload = null;
        workDiffFiles = [];
        errText = "当前选定目录不是 Git 仓库";
        return;
      }
      changes = await gitListChanges(activeRepoDir);
      if (selectedWorkFile && !changes.some((c) => normPath(c.rel_path) === normPath(selectedWorkFile!) || normPath(c.abs_path) === normPath(selectedWorkFile!))) {
        selectedWorkFile = changes[0]?.rel_path ?? null;
      } else if (!selectedWorkFile && changes.length > 0) {
        selectedWorkFile = changes[0].rel_path;
      }
      await loadWorkingDiff();
    } catch (e) {
      errText = String(e instanceof Error ? e.message : e);
    } finally {
      workLoading = false;
    }
  }

  async function loadWorkingDiff() {
    if (!activeRepoDir || !isTauri || !repoInfo?.is_repo) return;
    try {
      const payload = await gitGetDiff(activeRepoDir, {
        mode: workDiffMode,
        filePath: selectedWorkFile ?? undefined,
        maxChars: 140_000,
      });
      workDiffPayload = payload;
      workDiffFiles = parseUnifiedGitPatch(payload.unified_patch);
    } catch (e) {
      errText = String(e instanceof Error ? e.message : e);
      workDiffPayload = null;
      workDiffFiles = [];
    }
  }

  async function handleStageToggle(ch: GitFileStatus, stage: boolean) {
    try {
      if (stage) await gitStageFile(activeRepoDir, ch.rel_path);
      else await gitUnstageFile(activeRepoDir, ch.rel_path);
      await refreshWorking();
    } catch (e) {
      errText = String(e);
    }
  }

  async function handleStageAllSafe() {
    try {
      const cnt = await gitStageAll(activeRepoDir);
      showNotice(`已暂存 ${cnt} 个文件（已自动跳过敏感与锁文件）`);
      await refreshWorking();
    } catch (e) {
      errText = String(e);
    }
  }

  async function handleDiscard(ch: GitFileStatus) {
    if (!confirm(`确认丢弃「${ch.rel_path}」的未暂存修改？此操作不可撤销。`)) return;
    try {
      await gitDiscardFile(activeRepoDir, ch.rel_path);
      showNotice(`已丢弃修改：${ch.rel_path}`);
      await refreshWorking();
    } catch (e) {
      errText = String(e);
    }
  }

  async function handleCommit() {
    if (!commitMsg.trim() || commitBusy) return;
    commitBusy = true;
    errText = "";
    try {
      const out = await gitCommitChanges(activeRepoDir, commitMsg.trim());
      commitMsg = "";
      showNotice(`提交成功：${out}`);
      await refreshWorking();
    } catch (e) {
      errText = String(e);
    } finally {
      commitBusy = false;
    }
  }

  async function handleAiCommitMessage() {
    if (aiCommitBusy || !$aiConfig.enabled || !activeRepoDir) return;
    aiCommitBusy = true;
    errText = "";
    try {
      const staged = await gitGetDiff(activeRepoDir, {
        mode: "staged",
        maxChars: 24_000,
        sanitizeForAi: true,
      });
      const diffPayload = staged.unified_patch.trim()
        ? staged
        : await gitGetDiff(activeRepoDir, {
            mode: "working",
            maxChars: 24_000,
            sanitizeForAi: true,
          });
      if (!diffPayload.unified_patch.trim()) {
        showNotice("暂无可用于生成提交信息的非敏感变更");
        return;
      }
      const [{ buildAiCommitMessagePrompt }, { completeAiChat }] = await Promise.all([
        import("../ai/skills/gitReview.ts"),
        import("../ai/client.ts"),
      ]);
      const prompt = buildAiCommitMessagePrompt(diffPayload.unified_patch, repoInfo?.branch ?? "");
      const res = await completeAiChat({
        profile: getActiveProfile($aiConfig),
        proxyUrl: $aiConfig.proxyUrl,
        messages: [{ role: "user", content: prompt }],
        temperature: 0.2,
      });
      commitMsg = res.trim();
      showNotice("已由 AI 生成提交信息草稿（请核对后提交）");
    } catch (e) {
      errText = `AI 生成提交信息失败：${String(e instanceof Error ? e.message : e)}`;
    } finally {
      aiCommitBusy = false;
    }
  }

  // ---- Tab 3: History & Range ----
  async function refreshHistory() {
    if (!activeRepoDir || !isTauri) {
      commits = [];
      refs = [];
      return;
    }
    histLoading = true;
    errText = "";
    try {
      await loadRepoMeta();
      if (!repoInfo?.is_repo) {
        commits = [];
        refs = [];
        errText = "当前选定目录不是 Git 仓库";
        return;
      }
      const followPath = histFollowCurrent ? ($doc.path ?? (selectedHistFile || undefined)) : undefined;
      const [cList, rList] = await Promise.all([
        gitListCommits(activeRepoDir, {
          filePath: followPath,
          limit: 80,
          search: histSearch.trim() || undefined,
        }),
        gitListRefs(activeRepoDir),
      ]);
      commits = cList;
      refs = rList;
      if (!selectedCommitHash && commits.length > 0 && !baseRev) {
        selectedCommitHash = commits[0].hash;
        await loadCommitDiff(commits[0].hash);
      }
    } catch (e) {
      errText = String(e instanceof Error ? e.message : e);
    } finally {
      histLoading = false;
    }
  }

  async function loadCommitDiff(hash: string) {
    if (!activeRepoDir || !hash) return;
    selectedCommitHash = hash;
    histDiffBusy = true;
    errText = "";
    try {
      const fp = histFollowCurrent && $doc.path ? $doc.path : undefined;
      const payload = await gitGetDiff(activeRepoDir, {
        mode: "commit",
        baseRev: hash,
        filePath: fp,
        maxChars: 160_000,
      });
      histDiffPayload = payload;
      histDiffFiles = parseUnifiedGitPatch(payload.unified_patch);
      selectedHistFile = histDiffFiles[0]?.displayPath ?? "";
    } catch (e) {
      errText = String(e instanceof Error ? e.message : e);
      histDiffPayload = null;
      histDiffFiles = [];
    } finally {
      histDiffBusy = false;
    }
  }

  async function loadHistoryRangeDiff() {
    if (!activeRepoDir || !baseRev.trim()) {
      errText = "请先选择一个基准版本 Base";
      return;
    }
    histDiffBusy = true;
    errText = "";
    selectedCommitHash = "";
    try {
      const fp = histFollowCurrent && $doc.path ? $doc.path : undefined;
      const payload = await gitGetDiff(activeRepoDir, {
        mode: "range",
        baseRev: baseRev.trim(),
        targetRev: targetRev.trim() || "WORKDIR",
        filePath: fp,
        maxChars: 160_000,
      });
      histDiffPayload = payload;
      histDiffFiles = parseUnifiedGitPatch(payload.unified_patch);
      selectedHistFile = histDiffFiles[0]?.displayPath ?? "";
    } catch (e) {
      errText = String(e instanceof Error ? e.message : e);
      histDiffPayload = null;
      histDiffFiles = [];
    } finally {
      histDiffBusy = false;
    }
  }

  function currentHistoryTargetRev(): string {
    return selectedCommitHash || (targetRev !== "WORKDIR" ? targetRev : baseRev);
  }

  async function openHistoryFileInTab(relPath: string, rev: string) {
    if (!activeRepoDir || !relPath || !rev) return;
    try {
      const content = await gitFileAtRev(activeRepoDir, rev, relPath);
      const shortRev = rev.slice(0, 7);
      openFileInTab(`${basename(relPath)}@${shortRev}`, content);
      showNotice(`已在新标签打开 ${basename(relPath)}@${shortRev}`);
    } catch (e) {
      errText = String(e);
    }
  }

  async function restoreHistoryToCurrentDoc(relPath: string, rev: string) {
    if (!activeRepoDir || !relPath || !rev) return;
    try {
      const content = await gitFileAtRev(activeRepoDir, rev, relPath);
      if (!confirm(`确定将当前编辑器内容替换为 ${basename(relPath)} @ ${rev.slice(0, 7)}？（可通过 Ctrl+Z 撤销）`)) return;
      setContent(content);
      scheduleAutoSave(get(activeId));
      showNotice(`已恢复到 ${rev.slice(0, 7)} 版本（支持 Ctrl+Z 撤销）`);
    } catch (e) {
      errText = String(e);
    }
  }

  function isCurrentDocRelPath(relPath: string): boolean {
    if (!$doc.path || !relPath || !repoInfo?.repo_root) return false;
    const abs = `${repoInfo.repo_root}/${relPath}`;
    return normPath(abs) === normPath($doc.path);
  }

  // ---- Tab 4: AI Context Pack ----
  async function loadPackWorkspace() {
    if (!activeRepoDir || !isTauri) {
      packFiles = [];
      return;
    }
    packLoading = true;
    errText = "";
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const files = await invoke<WsFile[]>("list_workspace_files", {
        dir: activeRepoDir,
        includeCode: true,
        maxFiles: 1200,
      });
      packFiles = files;
      await loadRepoMeta();
      if (repoInfo?.is_repo) {
        const diffP = await gitGetDiff(activeRepoDir, {
          mode: "working",
          maxChars: 30_000,
          sanitizeForAi: true,
        }).catch(() => null);
        packGitDiffCache = diffP?.unified_patch ?? "";
        packGitLabel = diffP ? `${diffP.old_label} ↔ ${diffP.new_label}` : "";
      } else {
        packGitDiffCache = "";
        packGitLabel = "";
      }
      if (selectedPackPaths.size === 0 && packFiles.length > 0) {
        // 默认勾选变更文件；若无变更则留空供用户快速选择
        const chList = repoInfo?.is_repo ? await gitListChanges(activeRepoDir).catch(() => []) : [];
        const chSet = new Set(chList.map((c) => normPath(c.rel_path)));
        const next = new Set<string>();
        for (const f of packFiles) {
          if (chSet.has(normPath(f.rel_path))) next.add(f.path);
        }
        selectedPackPaths = next;
      }
      await rebuildContextPack();
    } catch (e) {
      errText = String(e);
    } finally {
      packLoading = false;
    }
  }

  async function rebuildContextPack() {
    if (packBuildBusy) return;
    packBuildBusy = true;
    try {
      const chosen = packFiles.filter((f) => selectedPackPaths.has(f.path));
      const loaded: { relPath: string; content: string; isCode?: boolean }[] = [];
      for (const f of chosen.slice(0, 60)) {
        try {
          const text = await readTextFile(f.path);
          loaded.push({ relPath: f.rel_path, content: text, isCode: f.is_code });
        } catch {
          /* skip unreadable */
        }
      }
      const res = buildAiContextPack({
        repoName: basename(activeRepoDir),
        treePaths: packFiles.map((f) => f.rel_path),
        includeTree: packIncludeTree,
        includeSymbols: packIncludeSymbols,
        gitDiff: packIncludeGitDiff ? packGitDiffCache : "",
        gitLabel: packGitLabel,
        currentDocPath: $doc.path ? basename($doc.path) : undefined,
        currentDocContent: packIncludeCurrentDoc ? $doc.content : undefined,
        files: loaded,
        maxChars: 180_000,
      });
      packPreview = res.markdown;
      packTokens = res.estimatedTokens;
      packChars = res.chars;
      packFileCount = res.fileCount;
      packTruncated = res.truncated;
    } finally {
      packBuildBusy = false;
    }
  }

  function togglePackFile(path: string) {
    const next = new Set(selectedPackPaths);
    if (next.has(path)) next.delete(path);
    else next.add(path);
    selectedPackPaths = next;
    void rebuildContextPack();
  }

  function selectAllCodePack() {
    const next = new Set<string>();
    for (const f of packFiles) {
      if (f.is_code && isCodeFilePath(f.rel_path)) next.add(f.path);
    }
    selectedPackPaths = next;
    void rebuildContextPack();
  }

  async function selectChangedOnlyPack() {
    if (!repoInfo?.is_repo) {
      showNotice("当前目录不是 Git 仓库");
      return;
    }
    const chList = await gitListChanges(activeRepoDir).catch(() => []);
    const chSet = new Set(chList.map((c) => normPath(c.rel_path)));
    const next = new Set<string>();
    for (const f of packFiles) {
      if (chSet.has(normPath(f.rel_path))) next.add(f.path);
    }
    selectedPackPaths = next;
    await rebuildContextPack();
  }

  function clearPackSelection() {
    selectedPackPaths = new Set();
    void rebuildContextPack();
  }

  async function copyPack() {
    if (!packPreview) return;
    await navigator.clipboard?.writeText(packPreview);
    packCopied = true;
    showNotice(`已复制 AI 上下文包（约 ${packTokens.toLocaleString()} tokens）`);
    setTimeout(() => (packCopied = false), 1500);
  }

  function openPackInNewTab() {
    if (!packPreview) return;
    openFileInTab(`ai-context-${basename(activeRepoDir) || "pack"}.md`, packPreview);
    showNotice("已在新标签打开 AI 上下文包");
  }

  function sendPackToAi() {
    if (!packPreview || !$aiConfig.enabled) return;
    aiPanelOpen.set(true);
    dispatchAiAction({
      action: "ask",
      selection: packPreview.slice(0, 48_000),
      prompt: "我打包了当前代码仓库的上下文（含目录树、符号地图与选中文件），请帮我快速梳理整体架构、关键数据流与潜在优化点：",
    });
    closeDiffWorkbench();
  }

  // ---- 辅助动作 ----
  async function copyCurrentDiff() {
    let text = "";
    if (activeTab === "doc") {
      text = docDiffResult.unifiedRows
        .filter((r) => r.kind === "line")
        .map((r) => `${r.lineKind === "add" ? "+" : r.lineKind === "del" ? "-" : " "}${r.text ?? ""}`)
        .join("\n");
    } else if (activeTab === "working") {
      text = workDiffPayload?.unified_patch ?? "";
    } else if (activeTab === "history") {
      text = histDiffPayload?.unified_patch ?? "";
    } else {
      text = packPreview;
    }
    if (!text) return;
    await navigator.clipboard?.writeText(text);
    copiedDiff = true;
    setTimeout(() => (copiedDiff = false), 1400);
  }

  async function openInIde(relPath: string) {
    if (!activeRepoDir || !relPath) return;
    const abs = repoInfo?.repo_root ? `${repoInfo.repo_root}/${relPath}` : relPath;
    try {
      const msg = await openFileInIde(abs, { line: 1, workDir: repoInfo?.repo_root || activeRepoDir });
      showNotice(msg);
    } catch (e) {
      errText = String(e);
    }
  }

  function peekRepoFile(relPath: string) {
    if (!activeRepoDir || !relPath) return;
    const abs = repoInfo?.repo_root ? `${repoInfo.repo_root}/${relPath}` : relPath;
    void openCodePeek(abs, $doc.path, [repoInfo?.repo_root || activeRepoDir]);
  }

  function dispatchAiReview(mode: "working" | "range" | "commit") {
    if (!$aiConfig.enabled) return;
    let prompt = "";
    if (mode === "working") prompt = "";
    else if (mode === "commit" && selectedCommitHash) prompt = selectedCommitHash;
    else if (mode === "range" && baseRev) prompt = `${baseRev}..${targetRev === "WORKDIR" ? "HEAD" : targetRev}`;
    aiPanelOpen.set(true);
    dispatchAiAction({ action: "gitReview", prompt });
  }

  function dispatchAiGitSync(arg = "") {
    if (!$aiConfig.enabled) return;
    aiPanelOpen.set(true);
    dispatchAiAction({ action: "gitSync", prompt: arg });
  }

  // 拖拽 / 缩放
  function startDrag(e: PointerEvent) {
    if (e.button !== 0 || maximized) return;
    const el = e.target as HTMLElement | null;
    if (el?.closest("button, input, select, textarea, a, label")) return;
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
      window.removeEventListener("pointercancel", finish);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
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
      winW = Math.max(600, Math.min(window.innerWidth - winX - 8, resStartW + (ev.clientX - resStartX)));
      winH = Math.max(420, Math.min(window.innerHeight - winY - 8, resStartH + (ev.clientY - resStartY)));
    };
    const finish = () => {
      resizing = false;
      document.body.style.userSelect = "";
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
  }

  $: filteredPackFiles = packFiles.filter((f) => {
    const q = packFilter.trim().toLowerCase();
    return !q || f.rel_path.toLowerCase().includes(q);
  });

  $: activeHistFileObj =
    histDiffFiles.find((f) => f.displayPath === selectedHistFile) ?? histDiffFiles[0] ?? null;
  $: _unusedTick = tick;
</script>

<svelte:window
  on:keydown={(e) => {
    if ($diffWorkbenchState && e.key === "Escape") {
      e.preventDefault();
      closeDiffWorkbench();
    }
  }}
/>

{#if $diffWorkbenchState}
  <div
    class="dw-win"
    style={maximized
      ? "left: 10px; top: 10px; width: calc(100vw - 20px); height: calc(100vh - 20px);"
      : `left: ${winX}px; top: ${winY}px; width: ${winW}px; height: ${winH}px;`}
    role="dialog"
    aria-label="Diff 与 Git 工作台"
  >
    <!-- 顶部栏 -->
    <!-- svelte-ignore a11y-no-static-element-interactions -->
    <header class="dw-head" on:pointerdown={startDrag}>
      <div class="dw-head-left">
        <span class="dw-title">± Diff &amp; Git</span>
        {#if repoCandidates.length > 0 && activeTab !== "doc"}
          <select
            class="dw-select"
            value={activeRepoDir}
            on:change={(e) => void handleRepoChange(e.currentTarget.value)}
            title="切换 Git 仓库 / 工作目录"
          >
            {#each repoCandidates as dir}
              <option value={dir}>{basename(dir)} — {dir}</option>
            {/each}
          </select>
        {/if}
        {#if repoInfo?.is_repo}
          <span class="dw-branch">⎇ {repoInfo.branch}</span>
        {/if}
      </div>

      <div class="dw-head-actions">
        {#if activeTab !== "pack"}
          <div class="dw-seg">
            <button type="button" class:active={viewMode === "split"} on:click={() => (viewMode = "split")}>并排</button>
            <button type="button" class:active={viewMode === "unified"} on:click={() => (viewMode = "unified")}>统一</button>
          </div>
          {#if activeTab === "doc"}
            <button
              type="button"
              class="dw-btn"
              on:click={() => (showFullContext = !showFullContext)}
              title="切换折叠未改动上下文 / 完整视图"
            >{showFullContext ? "折叠" : "全文"}</button>
          {/if}
        {/if}
        <button type="button" class="dw-btn" on:click={() => void copyCurrentDiff()}>
          {copiedDiff ? "✓ 已复制" : "📋 复制"}
        </button>
        <button type="button" class="dw-icon" on:click={() => (maximized = !maximized)} title={maximized ? "还原" : "最大化"}>
          {maximized ? "⤡" : "⤢"}
        </button>
        <button type="button" class="dw-icon close" on:click={closeDiffWorkbench} title="关闭 (Esc)">×</button>
      </div>
    </header>

    <!-- 四大标签页 -->
    <nav class="dw-tabs">
      <button type="button" class:active={activeTab === "doc"} on:click={() => void switchTab("doc")}>
        📝 文档/文本对比
      </button>
      <button type="button" class:active={activeTab === "working"} on:click={() => void switchTab("working")}>
        🌿 Git 工作区 {#if repoInfo?.is_repo && changes.length > 0}<span class="dw-badge">{changes.length}</span>{/if}
      </button>
      <button type="button" class:active={activeTab === "history"} on:click={() => void switchTab("history")}>
        🕰️ 历史与跨版本 Diff
      </button>
      <button type="button" class:active={activeTab === "pack"} on:click={() => void switchTab("pack")}>
        📦 AI 上下文打包
      </button>
      <span class="dw-tabs-spacer"></span>
      {#if noticeText}<span class="dw-notice">{noticeText}</span>{/if}
      {#if errText}<span class="dw-err" title={errText}>⚠ {errText}</span>{/if}
    </nav>

    <!-- 主内容 -->
    <div class="dw-body">
      {#if activeTab === "doc"}
        <div class="dw-subbar">
          <button type="button" class="dw-btn" class:active={docPreset === "disk"} on:click={() => void applyDocPreset("disk")}>未保存 ↔ 磁盘</button>
          <button type="button" class="dw-btn" class:active={docPreset === "tab"} on:click={() => void applyDocPreset("tab")}>当前标签 ↔ 其他标签</button>
          {#if docPreset === "tab"}
            <select
              class="dw-select"
              value={compareTabId}
              on:change={(e) => {
                compareTabId = e.currentTarget.value;
                void applyDocPreset("tab");
              }}
            >
              {#each $tabs.filter((t) => t.id !== $activeId) as tabItem}
                <option value={tabItem.id}>{tabItem.name}</option>
              {/each}
            </select>
          {/if}
          <button type="button" class="dw-btn" class:active={docPreset === "clipboard"} on:click={() => void applyDocPreset("clipboard")}>当前 ↔ 剪贴板</button>
          <button type="button" class="dw-btn" class:active={docPreset === "scratch"} on:click={() => void applyDocPreset("scratch")}>自由粘贴 / 代码块对比</button>
          <button type="button" class="dw-btn" on:click={swapDocSides}>⇄ 交换左右</button>
          <button type="button" class="dw-btn" on:click={() => (editScratch = !editScratch)}>
            {editScratch ? "隐藏编辑区" : "✎ 编辑文本"}
          </button>
          <span class="dw-stat">
            <span class="add">+{docDiffResult.stats.additions}</span>
            <span class="del">-{docDiffResult.stats.deletions}</span>
            {#if docDiffResult.fallbackUsed}<span class="warn">大文件快速对齐</span>{/if}
          </span>
        </div>

        {#if editScratch}
          <div class="dw-scratch-grid">
            <div class="dw-scratch-col">
              <div class="dw-scratch-label">{leftLabel}</div>
              <textarea bind:value={leftText} placeholder="在此粘贴左侧/旧文本..."></textarea>
            </div>
            <div class="dw-scratch-col">
              <div class="dw-scratch-label">{rightLabel}</div>
              <textarea bind:value={rightText} placeholder="在此粘贴右侧/新文本..."></textarea>
            </div>
          </div>
        {/if}

        <div class="dw-diff-scroll">
          <div class="dw-col-headers">
            <span>{leftLabel}</span>
            {#if viewMode === "split"}<span>{rightLabel}</span>{/if}
          </div>
          {#if docDiffResult.stats.additions === 0 && docDiffResult.stats.deletions === 0}
            <div class="dw-empty">两侧内容完全一致，无差异。</div>
          {:else if viewMode === "split"}
            {#each docDiffResult.splitRows as row}
              {#if row.kind === "fold"}
                <button type="button" class="dw-fold-row" on:click={() => (showFullContext = true)}>
                  ⋯ 展开 {row.foldedCount} 行未改动内容 ⋯
                </button>
              {:else}
                <div class="dw-split-row">
                  <div class="dw-cell {row.left?.kind ?? 'empty'}">
                    <span class="dw-ln">{row.left?.lineNo || ""}</span>
                    <span class="dw-txt">
                      {#if row.left?.spans}
                        {#each row.left.spans as sp}<span class:dw-ch-del={sp.changed}>{sp.text}</span>{/each}
                      {:else}
                        {row.left?.text ?? ""}
                      {/if}
                    </span>
                  </div>
                  <div class="dw-cell {row.right?.kind ?? 'empty'}">
                    <span class="dw-ln">{row.right?.lineNo || ""}</span>
                    <span class="dw-txt">
                      {#if row.right?.spans}
                        {#each row.right.spans as sp}<span class:dw-ch-add={sp.changed}>{sp.text}</span>{/each}
                      {:else}
                        {row.right?.text ?? ""}
                      {/if}
                    </span>
                  </div>
                </div>
              {/if}
            {/each}
          {:else}
            {#each docDiffResult.unifiedRows as row}
              {#if row.kind === "fold"}
                <button type="button" class="dw-fold-row" on:click={() => (showFullContext = true)}>
                  ⋯ 展开 {row.foldedCount} 行未改动内容 ⋯
                </button>
              {:else}
                <div class="dw-uni-row {row.lineKind}">
                  <span class="dw-ln">{row.oldNo || ""}</span>
                  <span class="dw-ln">{row.newNo || ""}</span>
                  <span class="dw-sig">{row.lineKind === "add" ? "+" : row.lineKind === "del" ? "-" : " "}</span>
                  <span class="dw-txt">
                    {#if row.spans}
                      {#each row.spans as sp}<span class:dw-ch-add={sp.changed && row.lineKind === "add"} class:dw-ch-del={sp.changed && row.lineKind === "del"}>{sp.text}</span>{/each}
                    {:else}
                      {row.text ?? ""}
                    {/if}
                  </span>
                </div>
              {/if}
            {/each}
          {/if}
        </div>
      {:else if activeTab === "working"}
        <div class="dw-split-pane">
          <aside class="dw-side">
            <div class="dw-side-head">
              <span>变更 ({changes.length})</span>
              <div class="dw-side-btns">
                <button type="button" class="dw-mini" on:click={() => void handleStageAllSafe()} title="暂存所有非敏感与非锁文件">全部暂存</button>
                <button type="button" class="dw-mini" on:click={() => void refreshWorking()} title="刷新状态">↻</button>
              </div>
            </div>
            <div class="dw-file-list">
              {#if workLoading}
                <div class="dw-empty">正在读取 Git 状态...</div>
              {:else if changes.length === 0}
                <div class="dw-empty">工作区干净，暂无未提交修改。</div>
              {:else}
                {#each changes as ch}
                  <div class="dw-file-item" class:active={selectedWorkFile === ch.rel_path}>
                    <button
                      type="button"
                      class="dw-file-main"
                      on:click={() => {
                        selectedWorkFile = ch.rel_path;
                        void loadWorkingDiff();
                      }}
                      title={ch.rel_path}
                    >
                      <span class="dw-kind {ch.kind}">{ch.kind === "untracked" ? "?" : ch.index_status.trim() || ch.worktree_status.trim() || "M"}</span>
                      <span class="dw-fpath">{ch.rel_path}</span>
                      {#if ch.is_sensitive}<span class="dw-sens" title="敏感文件，AI 与一键暂存将跳过">敏感</span>{/if}
                      {#if ch.staged}<span class="dw-tag-st">暂存</span>{/if}
                    </button>
                    <div class="dw-file-ops">
                      {#if ch.unstaged}
                        <button type="button" class="dw-op" on:click={() => void handleStageToggle(ch, true)} title="暂存 (+)">+</button>
                      {/if}
                      {#if ch.staged}
                        <button type="button" class="dw-op" on:click={() => void handleStageToggle(ch, false)} title="取消暂存 (−)">−</button>
                      {/if}
                      {#if ch.kind !== "untracked" && ch.unstaged}
                        <button type="button" class="dw-op danger" on:click={() => void handleDiscard(ch)} title="丢弃未暂存修改 (↩)">↩</button>
                      {/if}
                    </div>
                  </div>
                {/each}
              {/if}
            </div>

            <div class="dw-commit-box">
              <textarea bind:value={commitMsg} placeholder="输入提交信息（先暂存需提交的文件）..."></textarea>
              <div class="dw-commit-actions">
                {#if $aiConfig.enabled}
                  <button type="button" class="dw-btn" disabled={aiCommitBusy} on:click={() => void handleAiCommitMessage()}>
                    {aiCommitBusy ? "生成中..." : "✨ AI 生成提交信息"}
                  </button>
                {/if}
                <button type="button" class="dw-btn primary" disabled={commitBusy || !commitMsg.trim()} on:click={() => void handleCommit()}>
                  {commitBusy ? "提交中..." : "提交"}
                </button>
              </div>
            </div>
          </aside>

          <section class="dw-main-pane">
            <div class="dw-subbar">
              <div class="dw-seg">
                <button type="button" class:active={workDiffMode === "working"} on:click={() => { workDiffMode = "working"; void loadWorkingDiff(); }}>vs HEAD</button>
                <button type="button" class:active={workDiffMode === "unstaged"} on:click={() => { workDiffMode = "unstaged"; void loadWorkingDiff(); }}>未暂存</button>
                <button type="button" class:active={workDiffMode === "staged"} on:click={() => { workDiffMode = "staged"; void loadWorkingDiff(); }}>已暂存</button>
              </div>
              {#if selectedWorkFile}
                <button type="button" class="dw-btn" on:click={() => peekRepoFile(selectedWorkFile!)}>🔍 速览源码</button>
                <button type="button" class="dw-btn" on:click={() => void openInIde(selectedWorkFile!)}>🚀 IDE 打开</button>
              {/if}
              {#if $aiConfig.enabled}
                <button type="button" class="dw-btn" on:click={() => dispatchAiGitSync()}>🔄 同步到当前文档</button>
                <button type="button" class="dw-btn primary" on:click={() => dispatchAiReview("working")}>🧐 AI 代码走查</button>
              {/if}
              {#if workDiffPayload}
                <span class="dw-stat">
                  <span class="add">+{workDiffPayload.total_additions}</span>
                  <span class="del">-{workDiffPayload.total_deletions}</span>
                </span>
              {/if}
            </div>
            <div class="dw-diff-scroll">
              {#if workDiffFiles.length === 0}
                <div class="dw-empty">当前筛选模式下暂无文本差异。</div>
              {:else}
                {#each workDiffFiles as pf}
                  <div class="dw-patch-card">
                    <div class="dw-patch-head">
                      <span class="dw-patch-path">{pf.displayPath}</span>
                      <span class="dw-stat"><span class="add">+{pf.additions}</span> <span class="del">-{pf.deletions}</span></span>
                    </div>
                    {#if viewMode === "split"}
                      {#each pf.splitRows as row}
                        {#if row.kind === "fold"}
                          <div class="dw-hunk-head">{row.headerText}</div>
                        {:else}
                          <div class="dw-split-row">
                            <div class="dw-cell {row.left?.kind ?? 'empty'}">
                              <span class="dw-ln">{row.left?.lineNo || ""}</span>
                              <span class="dw-txt">
                                {#if row.left?.spans}
                                  {#each row.left.spans as sp}<span class:dw-ch-del={sp.changed}>{sp.text}</span>{/each}
                                {:else}{row.left?.text ?? ""}{/if}
                              </span>
                            </div>
                            <div class="dw-cell {row.right?.kind ?? 'empty'}">
                              <span class="dw-ln">{row.right?.lineNo || ""}</span>
                              <span class="dw-txt">
                                {#if row.right?.spans}
                                  {#each row.right.spans as sp}<span class:dw-ch-add={sp.changed}>{sp.text}</span>{/each}
                                {:else}{row.right?.text ?? ""}{/if}
                              </span>
                            </div>
                          </div>
                        {/if}
                      {/each}
                    {:else}
                      {#each pf.unifiedRows as row}
                        {#if row.kind === "fold"}
                          <div class="dw-hunk-head">{row.headerText}</div>
                        {:else}
                          <div class="dw-uni-row {row.lineKind}">
                            <span class="dw-ln">{row.oldNo || ""}</span>
                            <span class="dw-ln">{row.newNo || ""}</span>
                            <span class="dw-sig">{row.lineKind === "add" ? "+" : row.lineKind === "del" ? "-" : " "}</span>
                            <span class="dw-txt">
                              {#if row.spans}
                                {#each row.spans as sp}<span class:dw-ch-add={sp.changed && row.lineKind === "add"} class:dw-ch-del={sp.changed && row.lineKind === "del"}>{sp.text}</span>{/each}
                              {:else}{row.text ?? ""}{/if}
                            </span>
                          </div>
                        {/if}
                      {/each}
                    {/if}
                  </div>
                {/each}
              {/if}
            </div>
          </section>
        </div>
      {:else if activeTab === "history"}
        <div class="dw-subbar">
          <span class="dw-lbl">跨版本 Base ↔ Target：</span>
          <input class="dw-rev-in" list="dw-refs-list" bind:value={baseRev} placeholder="如 v0.3.0 / HEAD~3" />
          <span>↔</span>
          <input class="dw-rev-in" list="dw-refs-list" bind:value={targetRev} placeholder="WORKDIR 或 HEAD" />
          <datalist id="dw-refs-list">
            <option value="WORKDIR"></option>
            <option value="HEAD"></option>
            {#each refs as rf}
              <option value={rf.name}>{rf.kind === "tag" ? "🏷" : rf.kind === "remote" ? "☁" : "⎇"} {rf.short_hash}</option>
            {/each}
            {#each commits.slice(0, 30) as c}
              <option value={c.short_hash}>{c.subject}</option>
            {/each}
          </datalist>
          <button type="button" class="dw-btn primary" on:click={() => void loadHistoryRangeDiff()}>对比</button>
          {#if $aiConfig.enabled && (selectedCommitHash || baseRev)}
            <button type="button" class="dw-btn" on:click={() => dispatchAiReview(selectedCommitHash ? "commit" : "range")}>
              🧐 AI 走查
            </button>
          {/if}
          {#if histDiffPayload}
            <span class="dw-stat">
              <span class="add">+{histDiffPayload.total_additions}</span>
              <span class="del">-{histDiffPayload.total_deletions}</span>
            </span>
          {/if}
        </div>

        <div class="dw-split-pane">
          <aside class="dw-side wide">
            <div class="dw-side-head col">
              <input
                class="dw-search"
                bind:value={histSearch}
                on:keydown={(e) => { if (e.key === "Enter") void refreshHistory(); }}
                placeholder="🔍 搜索提交消息/作者/Hash..."
              />
              <label class="dw-check">
                <input type="checkbox" bind:checked={histFollowCurrent} on:change={() => void refreshHistory()} />
                <span>仅追踪当前文档 (--follow)</span>
              </label>
            </div>
            {#if refs.length > 0}
              <div class="dw-ref-chips">
                {#each refs.slice(0, 12) as rf}
                  <button
                    type="button"
                    class="dw-chip"
                    on:click={() => {
                      if (!baseRev) baseRev = rf.name;
                      else { targetRev = rf.name; void loadHistoryRangeDiff(); }
                    }}
                    title="{rf.kind}: {rf.name} ({rf.date})"
                  >{rf.kind === "tag" ? "🏷" : rf.kind === "remote" ? "☁" : "⎇"} {rf.name}</button>
                {/each}
              </div>
            {/if}
            <div class="dw-file-list">
              {#if histLoading}
                <div class="dw-empty">正在读取提交历史...</div>
              {:else if commits.length === 0}
                <div class="dw-empty">暂无匹配的提交记录。</div>
              {:else}
                {#each commits as c}
                  <div class="dw-commit-item" class:active={selectedCommitHash === c.hash}>
                    <button type="button" class="dw-commit-main" on:click={() => void loadCommitDiff(c.hash)}>
                      <div class="dw-c-top">
                        <span class="dw-hash">{c.short_hash}</span>
                        <span class="dw-c-date">{c.relative_date}</span>
                      </div>
                      <div class="dw-c-subj">{c.subject}</div>
                      <div class="dw-c-meta">{c.author} · {c.date}</div>
                    </button>
                    <button
                      type="button"
                      class="dw-mini"
                      on:click={() => {
                        baseRev = c.short_hash;
                        showNotice(`已设基准 Base = ${c.short_hash}，选择 Target 后点击对比`);
                      }}
                    >设为基准</button>
                  </div>
                {/each}
              {/if}
            </div>
          </aside>

          <section class="dw-main-pane">
            {#if histDiffFiles.length > 0}
              <div class="dw-hist-files">
                {#each histDiffFiles as pf}
                  <button
                    type="button"
                    class="dw-hfile-pill"
                    class:active={activeHistFileObj?.displayPath === pf.displayPath}
                    on:click={() => (selectedHistFile = pf.displayPath)}
                  >
                    <span>{basename(pf.displayPath)}</span>
                    <span class="add">+{pf.additions}</span>
                    <span class="del">-{pf.deletions}</span>
                  </button>
                {/each}
              </div>
            {/if}

            {#if activeHistFileObj}
              <div class="dw-subbar compact">
                <span class="dw-patch-path" title={activeHistFileObj.displayPath}>{activeHistFileObj.displayPath}</span>
                <span class="dw-tabs-spacer"></span>
                {#if currentHistoryTargetRev()}
                  <button
                    type="button"
                    class="dw-btn"
                    on:click={() => void openHistoryFileInTab(activeHistFileObj.displayPath, currentHistoryTargetRev())}
                  >📄 新标签打开此历史版本</button>
                  {#if isCurrentDocRelPath(activeHistFileObj.displayPath) || /\.(md|markdown|mdx|txt)$/i.test(activeHistFileObj.displayPath)}
                    <button
                      type="button"
                      class="dw-btn"
                      on:click={() => void restoreHistoryToCurrentDoc(activeHistFileObj.displayPath, currentHistoryTargetRev())}
                    >⏪ 恢复到编辑器</button>
                  {/if}
                {/if}
              </div>
            {/if}

            <div class="dw-diff-scroll">
              {#if histDiffBusy}
                <div class="dw-empty">正在计算版本差异...</div>
              {:else if !activeHistFileObj}
                <div class="dw-empty">在左侧选择一条提交，或在顶部指定 Base ↔ Target 点击对比。</div>
              {:else if viewMode === "split"}
                {#each activeHistFileObj.splitRows as row}
                  {#if row.kind === "fold"}
                    <div class="dw-hunk-head">{row.headerText}</div>
                  {:else}
                    <div class="dw-split-row">
                      <div class="dw-cell {row.left?.kind ?? 'empty'}">
                        <span class="dw-ln">{row.left?.lineNo || ""}</span>
                        <span class="dw-txt">
                          {#if row.left?.spans}
                            {#each row.left.spans as sp}<span class:dw-ch-del={sp.changed}>{sp.text}</span>{/each}
                          {:else}{row.left?.text ?? ""}{/if}
                        </span>
                      </div>
                      <div class="dw-cell {row.right?.kind ?? 'empty'}">
                        <span class="dw-ln">{row.right?.lineNo || ""}</span>
                        <span class="dw-txt">
                          {#if row.right?.spans}
                            {#each row.right.spans as sp}<span class:dw-ch-add={sp.changed}>{sp.text}</span>{/each}
                          {:else}{row.right?.text ?? ""}{/if}
                        </span>
                      </div>
                    </div>
                  {/if}
                {/each}
              {:else}
                {#each activeHistFileObj.unifiedRows as row}
                  {#if row.kind === "fold"}
                    <div class="dw-hunk-head">{row.headerText}</div>
                  {:else}
                    <div class="dw-uni-row {row.lineKind}">
                      <span class="dw-ln">{row.oldNo || ""}</span>
                      <span class="dw-ln">{row.newNo || ""}</span>
                      <span class="dw-sig">{row.lineKind === "add" ? "+" : row.lineKind === "del" ? "-" : " "}</span>
                      <span class="dw-txt">
                        {#if row.spans}
                          {#each row.spans as sp}<span class:dw-ch-add={sp.changed && row.lineKind === "add"} class:dw-ch-del={sp.changed && row.lineKind === "del"}>{sp.text}</span>{/each}
                        {:else}{row.text ?? ""}{/if}
                      </span>
                    </div>
                  {/if}
                {/each}
              {/if}
            </div>
          </section>
        </div>
      {:else}
        <!-- Tab 4: AI Context Pack -->
        <div class="dw-split-pane">
          <aside class="dw-side wide">
            <div class="dw-side-head col">
              <input class="dw-search" bind:value={packFilter} placeholder="🔍 筛选文件..." />
              <div class="dw-side-btns wrap">
                <button type="button" class="dw-mini" on:click={selectAllCodePack}>全选代码</button>
                <button type="button" class="dw-mini" on:click={() => void selectChangedOnlyPack()}>仅变更文件</button>
                <button type="button" class="dw-mini" on:click={clearPackSelection}>清空</button>
              </div>
            </div>
            <div class="dw-file-list">
              {#if packLoading}
                <div class="dw-empty">正在扫描工作区文件...</div>
              {:else if filteredPackFiles.length === 0}
                <div class="dw-empty">未找到可打包文件（已自动忽略 node_modules / target / 敏感文件）。</div>
              {:else}
                {#each filteredPackFiles as wf}
                  <label class="dw-pack-row" title={wf.rel_path}>
                    <input
                      type="checkbox"
                      checked={selectedPackPaths.has(wf.path)}
                      on:change={() => togglePackFile(wf.path)}
                    />
                    <span class="dw-fpath">{wf.rel_path}</span>
                    <span class="dw-sz">{wf.is_code ? "code" : "doc"}</span>
                  </label>
                {/each}
              {/if}
            </div>
          </aside>

          <section class="dw-main-pane">
            <div class="dw-subbar">
              <label class="dw-check"><input type="checkbox" bind:checked={packIncludeTree} on:change={() => void rebuildContextPack()} />目录树</label>
              <label class="dw-check"><input type="checkbox" bind:checked={packIncludeSymbols} on:change={() => void rebuildContextPack()} />符号地图</label>
              <label class="dw-check"><input type="checkbox" bind:checked={packIncludeGitDiff} on:change={() => void rebuildContextPack()} />脱敏 Diff</label>
              <label class="dw-check"><input type="checkbox" bind:checked={packIncludeCurrentDoc} on:change={() => void rebuildContextPack()} />当前文档</label>
              <span class="dw-token-pill">~{(packTokens || estimateTokens(packPreview)).toLocaleString()} tokens · {packFileCount} 文件</span>
            </div>
            <div class="dw-subbar compact">
              <button type="button" class="dw-btn primary" on:click={() => void copyPack()}>
                {packCopied ? "✓ 已复制" : "📋 复制 AI 上下文包"}
              </button>
              <button type="button" class="dw-btn" on:click={openPackInNewTab}>📄 在新标签打开</button>
              {#if $aiConfig.enabled}
                <button type="button" class="dw-btn" on:click={sendPackToAi}>💬 发送到 AI 助手提问</button>
              {/if}
              {#if packTruncated}
                <span class="dw-err">已达 180K 字符上限，部分文件已略过</span>
              {/if}
              <span class="dw-tabs-spacer"></span>
              <span class="dw-stat">{packChars.toLocaleString()} chars</span>
            </div>
            <pre class="dw-pack-preview">{packPreview || "勾选左侧文件或启用目录树 / Diff 后，将在此实时生成 Repomix 风格的 AI 上下文包。"}</pre>
          </section>
        </div>
      {/if}
    </div>

    {#if !maximized}
      <!-- svelte-ignore a11y-no-static-element-interactions -->
      <div class="dw-resize" on:pointerdown={startResize} title="拖动调整窗口大小"></div>
    {/if}
  </div>
{/if}

<style>
  .dw-win {
    position: fixed;
    z-index: 235;
    display: flex;
    flex-direction: column;
    border-radius: 11px;
    border: 1px solid var(--border);
    background: var(--bg);
    box-shadow: 0 20px 56px rgba(0, 0, 0, 0.34);
    overflow: hidden;
  }
  .dw-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 7px 12px;
    background: var(--bg-soft);
    border-bottom: 1px solid var(--border-soft);
    cursor: move;
    user-select: none;
    flex-shrink: 0;
  }
  .dw-head-left, .dw-head-actions {
    display: flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
  }
  .dw-title {
    font-weight: 700;
    font-size: 13px;
    color: var(--fg);
    white-space: nowrap;
  }
  .dw-branch {
    padding: 2px 7px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--accent) 14%, transparent);
    color: var(--accent);
    font-size: 11.5px;
    font-weight: 600;
    white-space: nowrap;
  }
  .dw-select {
    max-width: 280px;
    height: 25px;
    padding: 0 6px;
    border-radius: 5px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--fg);
    font-size: 11.5px;
  }
  .dw-tabs {
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 0 10px;
    border-bottom: 1px solid var(--border-soft);
    background: var(--bg-soft);
    flex-shrink: 0;
  }
  .dw-tabs > button {
    padding: 6px 11px;
    font-size: 12px;
    color: var(--fg-muted);
    border-bottom: 2px solid transparent;
    cursor: pointer;
    white-space: nowrap;
  }
  .dw-tabs > button:hover { color: var(--fg); }
  .dw-tabs > button.active {
    color: var(--accent);
    font-weight: 600;
    border-bottom-color: var(--accent);
  }
  .dw-tabs-spacer { flex: 1; }
  .dw-badge {
    margin-left: 3px;
    padding: 0 5px;
    border-radius: 999px;
    background: var(--accent);
    color: #fff;
    font-size: 10.5px;
  }
  .dw-notice { font-size: 11.5px; color: #1a7f37; margin-right: 8px; white-space: nowrap; }
  .dw-err { font-size: 11.5px; color: var(--danger, #cf222e); margin-right: 8px; max-width: 280px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .dw-body {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .dw-subbar {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    padding: 6px 10px;
    border-bottom: 1px solid var(--border-soft);
    background: var(--bg);
    flex-shrink: 0;
  }
  .dw-subbar.compact { padding: 4px 10px; }
  .dw-lbl { font-size: 11.5px; color: var(--fg-muted); }
  .dw-seg {
    display: inline-flex;
    border: 1px solid var(--border);
    border-radius: 5px;
    overflow: hidden;
  }
  .dw-seg button {
    padding: 2px 8px;
    font-size: 11.5px;
    color: var(--fg-soft);
    background: var(--bg);
    cursor: pointer;
  }
  .dw-seg button.active {
    background: var(--accent);
    color: #fff;
  }
  .dw-btn {
    height: 25px;
    padding: 0 8px;
    border-radius: 5px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--fg-soft);
    font-size: 11.5px;
    cursor: pointer;
    white-space: nowrap;
  }
  .dw-btn:hover:not(:disabled), .dw-btn.active { border-color: var(--accent); color: var(--accent); }
  .dw-btn.primary { background: var(--accent); border-color: var(--accent); color: #fff; }
  .dw-btn.primary:hover:not(:disabled) { opacity: 0.92; color: #fff; }
  .dw-btn:disabled { opacity: 0.45; cursor: not-allowed; }
  .dw-icon { width: 25px; height: 25px; border-radius: 5px; color: var(--fg-muted); font-size: 14px; cursor: pointer; }
  .dw-icon:hover { background: var(--bg); color: var(--fg); }
  .dw-icon.close:hover { color: var(--danger, #cf222e); }
  .dw-stat { display: inline-flex; gap: 6px; font-size: 11.5px; font-family: var(--font-mono, monospace); margin-left: auto; }
  .add { color: #1a7f37; font-weight: 600; }
  .del { color: #cf222e; font-weight: 600; }
  :global([data-theme="dark"]) .add { color: #3fb950; }
  :global([data-theme="dark"]) .del { color: #f85149; }
  .warn { color: #9a6700; }
  .dw-scratch-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
    padding: 8px 10px;
    border-bottom: 1px solid var(--border-soft);
    background: var(--bg-soft);
    flex-shrink: 0;
  }
  .dw-scratch-col { display: flex; flex-direction: column; gap: 4px; }
  .dw-scratch-label { font-size: 11px; color: var(--fg-muted); }
  .dw-scratch-col textarea {
    height: 110px;
    resize: vertical;
    padding: 6px 8px;
    border-radius: 5px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--fg);
    font-family: var(--font-mono, monospace);
    font-size: 12px;
  }
  .dw-split-pane {
    flex: 1;
    min-height: 0;
    display: flex;
    overflow: hidden;
  }
  .dw-side {
    width: 265px;
    flex-shrink: 0;
    border-right: 1px solid var(--border-soft);
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background: var(--bg-soft);
  }
  .dw-side.wide { width: 295px; }
  .dw-side-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    padding: 6px 8px;
    border-bottom: 1px solid var(--border-soft);
    font-size: 11.5px;
    font-weight: 600;
    color: var(--fg-soft);
  }
  .dw-side-head.col { flex-direction: column; align-items: stretch; }
  .dw-side-btns { display: flex; gap: 4px; }
  .dw-side-btns.wrap { flex-wrap: wrap; }
  .dw-mini {
    padding: 2px 6px;
    border-radius: 4px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--fg-soft);
    font-size: 11px;
    cursor: pointer;
    white-space: nowrap;
  }
  .dw-mini:hover { border-color: var(--accent); color: var(--accent); }
  .dw-search, .dw-rev-in {
    height: 25px;
    padding: 0 7px;
    border-radius: 5px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--fg);
    font-size: 11.5px;
  }
  .dw-rev-in { width: 150px; }
  .dw-check { display: inline-flex; align-items: center; gap: 4px; font-size: 11.5px; color: var(--fg-soft); cursor: pointer; }
  .dw-file-list { flex: 1; overflow-y: auto; padding: 3px 0; }
  .dw-file-item {
    display: flex;
    align-items: center;
    gap: 3px;
    padding: 2px 6px;
  }
  .dw-file-item.active { background: color-mix(in srgb, var(--accent) 14%, transparent); }
  .dw-file-main {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 5px;
    text-align: left;
    padding: 3px 2px;
    font-size: 11.5px;
    color: var(--fg);
    cursor: pointer;
  }
  .dw-kind {
    width: 15px;
    text-align: center;
    font-weight: 700;
    font-family: var(--font-mono, monospace);
    font-size: 11px;
    flex-shrink: 0;
  }
  .dw-kind.added, .dw-kind.untracked { color: #1a7f37; }
  .dw-kind.deleted { color: #cf222e; }
  .dw-kind.modified, .dw-kind.renamed { color: #9a6700; }
  .dw-fpath { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .dw-sens { padding: 0 4px; border-radius: 3px; background: rgba(207, 34, 46, 0.14); color: #cf222e; font-size: 10px; flex-shrink: 0; }
  .dw-tag-st { padding: 0 4px; border-radius: 3px; background: rgba(26, 127, 55, 0.14); color: #1a7f37; font-size: 10px; flex-shrink: 0; }
  .dw-file-ops { display: flex; gap: 2px; flex-shrink: 0; }
  .dw-op { width: 20px; height: 20px; border-radius: 3px; font-size: 12px; color: var(--fg-soft); cursor: pointer; }
  .dw-op:hover { background: var(--bg); color: var(--accent); }
  .dw-op.danger:hover { color: #cf222e; }
  .dw-commit-box {
    border-top: 1px solid var(--border-soft);
    padding: 7px;
    display: flex;
    flex-direction: column;
    gap: 5px;
    background: var(--bg);
  }
  .dw-commit-box textarea {
    height: 64px;
    resize: vertical;
    padding: 5px 7px;
    border-radius: 5px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--fg);
    font-size: 11.5px;
  }
  .dw-commit-actions { display: flex; justify-content: flex-end; gap: 5px; flex-wrap: wrap; }
  .dw-main-pane { flex: 1; min-width: 0; display: flex; flex-direction: column; overflow: hidden; }
  .dw-diff-scroll {
    flex: 1;
    overflow: auto;
    font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace);
    font-size: 12px;
    line-height: 1.48;
  }
  .dw-col-headers {
    position: sticky;
    top: 0;
    z-index: 2;
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
    gap: 1px;
    padding: 4px 10px;
    background: var(--bg-soft);
    border-bottom: 1px solid var(--border-soft);
    font-size: 11px;
    color: var(--fg-muted);
    font-family: inherit;
  }
  .dw-split-row {
    display: grid;
    grid-template-columns: 1fr 1fr;
    border-bottom: 1px solid color-mix(in srgb, var(--border-soft) 45%, transparent);
  }
  .dw-cell {
    display: flex;
    align-items: flex-start;
    min-width: 0;
    padding-right: 8px;
    border-right: 1px solid var(--border-soft);
  }
  .dw-cell:last-child { border-right: none; }
  .dw-cell.add, .dw-uni-row.add { background: rgba(26, 127, 55, 0.11); }
  .dw-cell.del, .dw-uni-row.del { background: rgba(207, 34, 46, 0.11); }
  .dw-cell.empty { background: color-mix(in srgb, var(--bg-soft) 70%, transparent); }
  :global([data-theme="dark"]) .dw-cell.add, :global([data-theme="dark"]) .dw-uni-row.add { background: rgba(63, 185, 80, 0.14); }
  :global([data-theme="dark"]) .dw-cell.del, :global([data-theme="dark"]) .dw-uni-row.del { background: rgba(248, 81, 73, 0.15); }
  .dw-uni-row {
    display: flex;
    align-items: flex-start;
    padding-right: 10px;
    border-bottom: 1px solid color-mix(in srgb, var(--border-soft) 35%, transparent);
  }
  .dw-ln {
    width: 40px;
    flex-shrink: 0;
    padding: 0 6px;
    text-align: right;
    color: var(--fg-muted);
    font-size: 11px;
    user-select: none;
    font-variant-numeric: tabular-nums;
  }
  .dw-sig { width: 14px; flex-shrink: 0; text-align: center; user-select: none; color: var(--fg-muted); }
  .dw-txt { flex: 1; white-space: pre-wrap; word-break: break-all; color: var(--fg); }
  .dw-ch-add { background: rgba(26, 127, 55, 0.30); border-radius: 2px; }
  .dw-ch-del { background: rgba(207, 34, 46, 0.28); border-radius: 2px; }
  .dw-fold-row, .dw-hunk-head {
    width: 100%;
    text-align: left;
    padding: 3px 10px;
    font-size: 11px;
    color: var(--fg-muted);
    background: color-mix(in srgb, var(--accent) 8%, var(--bg-soft));
    border-bottom: 1px solid var(--border-soft);
  }
  .dw-fold-row { cursor: pointer; text-align: center; }
  .dw-fold-row:hover { color: var(--accent); }
  .dw-patch-card { border-bottom: 2px solid var(--border); }
  .dw-patch-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 5px 10px;
    background: var(--bg-soft);
    border-bottom: 1px solid var(--border-soft);
    position: sticky;
    top: 0;
    z-index: 2;
  }
  .dw-patch-path { font-weight: 600; font-size: 12px; color: var(--fg); font-family: var(--font-mono, monospace); }
  .dw-ref-chips { display: flex; flex-wrap: wrap; gap: 4px; padding: 5px 8px; border-bottom: 1px solid var(--border-soft); }
  .dw-chip { padding: 1px 6px; border-radius: 999px; border: 1px solid var(--border); background: var(--bg); color: var(--fg-soft); font-size: 10.5px; cursor: pointer; }
  .dw-chip:hover { border-color: var(--accent); color: var(--accent); }
  .dw-commit-item {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 5px 8px;
    border-bottom: 1px solid color-mix(in srgb, var(--border-soft) 65%, transparent);
  }
  .dw-commit-item.active { background: color-mix(in srgb, var(--accent) 14%, transparent); }
  .dw-commit-main { flex: 1; min-width: 0; text-align: left; cursor: pointer; }
  .dw-c-top { display: flex; align-items: center; gap: 6px; }
  .dw-hash { font-family: var(--font-mono, monospace); font-size: 11px; color: var(--accent); font-weight: 600; }
  .dw-c-date { font-size: 10.5px; color: var(--fg-muted); margin-left: auto; }
  .dw-c-subj { font-size: 12px; color: var(--fg); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .dw-c-meta { font-size: 10.5px; color: var(--fg-muted); }
  .dw-hist-files {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    padding: 5px 8px;
    border-bottom: 1px solid var(--border-soft);
    background: var(--bg-soft);
    flex-shrink: 0;
  }
  .dw-hfile-pill {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 7px;
    border-radius: 5px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--fg-soft);
    font-size: 11px;
    cursor: pointer;
  }
  .dw-hfile-pill.active { border-color: var(--accent); color: var(--accent); font-weight: 600; }
  .dw-pack-row {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 3px 8px;
    font-size: 11.5px;
    color: var(--fg);
    cursor: pointer;
  }
  .dw-pack-row:hover { background: var(--bg); }
  .dw-sz { font-size: 10px; color: var(--fg-muted); text-transform: uppercase; }
  .dw-token-pill {
    margin-left: auto;
    padding: 2px 8px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--accent) 14%, transparent);
    color: var(--accent);
    font-size: 11px;
    font-weight: 600;
  }
  .dw-pack-preview {
    flex: 1;
    margin: 0;
    padding: 10px 12px;
    overflow: auto;
    background: var(--bg);
    color: var(--fg);
    font-family: var(--font-mono, ui-monospace, SFMono-Regular, Menlo, Consolas, monospace);
    font-size: 11.5px;
    line-height: 1.45;
    white-space: pre-wrap;
    word-break: break-word;
  }
  .dw-empty { padding: 1.4rem; color: var(--fg-muted); font-size: 12.5px; text-align: center; }
  .dw-resize {
    position: absolute;
    right: 2px;
    bottom: 2px;
    width: 14px;
    height: 14px;
    cursor: nwse-resize;
    border-right: 2px solid var(--border);
    border-bottom: 2px solid var(--border);
  }
</style>
