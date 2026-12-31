<script lang="ts">
  import { onMount } from "svelte";
  import { doc } from "../stores/doc.ts";
  import { isTauri, isMobile } from "../tauri/fs.ts";
  import { openCodePeek } from "../ai/codePeek.ts";
  import {
    activeGitInfo,
    refreshActiveGitInfo,
    gitListChanges,
    gitListCommits,
    openGitWorkingWorkbench,
    openGitHistoryWorkbench,
    openContextPackWorkbench,
    type GitFileStatus,
    type GitCommitItem,
  } from "../code/gitClient.ts";
  import { basename } from "../utils.ts";

  let loading = false;
  let error = "";
  let changes: GitFileStatus[] = [];
  let commits: GitCommitItem[] = [];
  let followCurrentFile = false;
  let lastLoadedDir = "";

  function docDirOf(p: string | null): string {
    if (!p) return "";
    const i = Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\"));
    return i > 0 ? p.slice(0, i) : "";
  }

  async function refresh(force = false) {
    if (!isTauri || isMobile) return;
    const dir = docDirOf($doc.path);
    if (!dir) {
      changes = [];
      commits = [];
      lastLoadedDir = "";
      return;
    }
    if (!force && dir === lastLoadedDir && $activeGitInfo?.is_repo) return;
    loading = true;
    error = "";
    try {
      const info = await refreshActiveGitInfo(dir);
      lastLoadedDir = dir;
      if (!info?.is_repo) {
        changes = [];
        commits = [];
        return;
      }
      const [ch, cm] = await Promise.all([
        gitListChanges(info.repo_root),
        gitListCommits(info.repo_root, {
          filePath: followCurrentFile && $doc.path ? $doc.path : undefined,
          limit: 20,
        }),
      ]);
      changes = ch;
      commits = cm;
    } catch (e) {
      error = String(e instanceof Error ? e.message : e);
    } finally {
      loading = false;
    }
  }

  onMount(() => {
    void refresh(true);
  });

  $: if (isTauri && !isMobile) {
    const d = docDirOf($doc.path);
    if (d && d !== lastLoadedDir) {
      void refresh(false);
    }
  }
</script>

<div class="git-sb">
  {#if !isTauri || isMobile}
    <div class="empty">仅桌面端支持本地 Git 视图。</div>
  {:else if !$doc.path}
    <div class="empty">请先打开一个本地 Git 仓库中的文档。</div>
  {:else if loading && !$activeGitInfo}
    <div class="empty">正在检测 Git 仓库...</div>
  {:else if !$activeGitInfo?.is_repo}
    <div class="empty">
      当前文档目录不是 Git 仓库。
      <button type="button" class="link-btn" on:click={() => openContextPackWorkbench(docDirOf($doc.path))}>
        仍可使用 📦 AI 上下文打包
      </button>
    </div>
  {:else}
    <div class="head">
      <div class="branch-row">
        <span class="branch" title={$activeGitInfo.repo_root}>⎇ {$activeGitInfo.branch}</span>
        <span class="repo">{basename($activeGitInfo.repo_root)}</span>
        <button type="button" class="icon-btn" on:click={() => void refresh(true)} title="刷新 Git 状态">↻</button>
      </div>
      <div class="counts">
        <span>暂存 <b>{$activeGitInfo.staged_count}</b></span>
        <span>修改 <b>{$activeGitInfo.modified_count}</b></span>
        <span>新增 <b>{$activeGitInfo.untracked_count}</b></span>
        {#if $activeGitInfo.ahead > 0 || $activeGitInfo.behind > 0}
          <span class="sync">↑{$activeGitInfo.ahead} ↓{$activeGitInfo.behind}</span>
        {/if}
      </div>
      <div class="quick-btns">
        <button type="button" class="qbtn primary" on:click={() => openGitWorkingWorkbench($activeGitInfo?.repo_root)}>
          ± Diff 工作台
        </button>
        <button type="button" class="qbtn" on:click={() => openContextPackWorkbench($activeGitInfo?.repo_root)}>
          📦 打包
        </button>
      </div>
    </div>

    {#if error}
      <div class="err">{error}</div>
    {/if}

    <div class="scroll">
      <div class="sec-head">变更文件 ({changes.length})</div>
      {#if changes.length === 0}
        <div class="muted">工作区干净</div>
      {:else}
        {#each changes as ch}
          <div class="ch-row">
            <button
              type="button"
              class="ch-main"
              on:click={() => openGitWorkingWorkbench($activeGitInfo?.repo_root, ch.rel_path)}
              title={ch.rel_path}
            >
              <span class="kind {ch.kind}">{ch.kind === "untracked" ? "?" : ch.index_status.trim() || ch.worktree_status.trim() || "M"}</span>
              <span class="name">{ch.rel_path}</span>
              {#if ch.is_sensitive}<span class="sens">!</span>{/if}
            </button>
            <button
              type="button"
              class="peek-btn"
              on:click={() => void openCodePeek(ch.abs_path, $doc.path, [$activeGitInfo?.repo_root ?? ""])}
              title="速览源码 / Blame / 历史"
            >🔍</button>
          </div>
        {/each}
      {/if}

      <div class="sec-head row">
        <span>最近提交</span>
        <label class="follow">
          <input type="checkbox" bind:checked={followCurrentFile} on:change={() => void refresh(true)} />
          仅当前文件
        </label>
      </div>
      {#if commits.length === 0}
        <div class="muted">暂无提交记录</div>
      {:else}
        {#each commits as c}
          <button
            type="button"
            class="commit-row"
            on:click={() => openGitHistoryWorkbench($activeGitInfo?.repo_root, { baseRev: c.hash })}
            title="{c.short_hash} · {c.author} ({c.date})\n{c.subject}"
          >
            <div class="c-top">
              <span class="hash">{c.short_hash}</span>
              <span class="date">{c.relative_date}</span>
            </div>
            <div class="subj">{c.subject}</div>
          </button>
        {/each}
      {/if}
    </div>
  {/if}
</div>

<style>
  .git-sb {
    height: 100%;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    font-size: 12px;
  }
  .head {
    padding: 0.45rem 0.55rem;
    border-bottom: 1px solid var(--border-soft);
    background: var(--bg-soft);
    display: flex;
    flex-direction: column;
    gap: 5px;
    flex-shrink: 0;
  }
  .branch-row { display: flex; align-items: center; gap: 5px; min-width: 0; }
  .branch {
    font-weight: 700;
    color: var(--accent);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .repo { font-size: 11px; color: var(--fg-muted); flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .icon-btn { width: 22px; height: 22px; border-radius: 4px; color: var(--fg-muted); cursor: pointer; }
  .icon-btn:hover { background: var(--bg); color: var(--fg); }
  .counts { display: flex; gap: 8px; font-size: 11px; color: var(--fg-muted); }
  .counts b { color: var(--fg); }
  .sync { margin-left: auto; color: var(--accent); font-weight: 600; }
  .quick-btns { display: flex; gap: 5px; }
  .qbtn {
    flex: 1;
    height: 24px;
    border-radius: 5px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--fg-soft);
    font-size: 11.5px;
    cursor: pointer;
  }
  .qbtn.primary { background: var(--accent); border-color: var(--accent); color: #fff; }
  .qbtn:hover { opacity: 0.92; }
  .scroll { flex: 1; overflow-y: auto; padding-bottom: 10px; }
  .sec-head {
    padding: 0.45rem 0.6rem 0.2rem;
    font-size: 11px;
    font-weight: 600;
    color: var(--fg-muted);
    text-transform: uppercase;
  }
  .sec-head.row { display: flex; align-items: center; justify-content: space-between; }
  .follow { display: inline-flex; align-items: center; gap: 3px; text-transform: none; font-weight: 400; cursor: pointer; }
  .ch-row { display: flex; align-items: center; padding: 1px 4px 1px 6px; }
  .ch-row:hover { background: var(--bg-soft); }
  .ch-main { flex: 1; min-width: 0; display: flex; align-items: center; gap: 5px; text-align: left; padding: 3px 2px; cursor: pointer; color: var(--fg); }
  .kind { width: 14px; text-align: center; font-weight: 700; font-family: var(--font-mono, monospace); font-size: 11px; flex-shrink: 0; }
  .kind.added, .kind.untracked { color: #1a7f37; }
  .kind.deleted { color: #cf222e; }
  .kind.modified, .kind.renamed { color: #9a6700; }
  .name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .sens { color: #cf222e; font-weight: 700; font-size: 11px; }
  .peek-btn { width: 22px; height: 22px; border-radius: 4px; font-size: 11px; cursor: pointer; opacity: 0.7; }
  .peek-btn:hover { opacity: 1; background: var(--bg); }
  .commit-row {
    display: block;
    width: 100%;
    text-align: left;
    padding: 4px 8px;
    border-bottom: 1px solid color-mix(in srgb, var(--border-soft) 50%, transparent);
    cursor: pointer;
  }
  .commit-row:hover { background: var(--bg-soft); }
  .c-top { display: flex; justify-content: space-between; font-size: 10.5px; color: var(--fg-muted); }
  .hash { font-family: var(--font-mono, monospace); color: var(--accent); font-weight: 600; }
  .subj { font-size: 11.5px; color: var(--fg); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .empty, .muted { padding: 0.5rem 0.7rem; color: var(--fg-muted); font-size: 11.5px; }
  .err { padding: 0.35rem 0.6rem; color: var(--danger, #cf222e); font-size: 11px; }
  .link-btn { display: block; margin-top: 6px; color: var(--accent); cursor: pointer; text-decoration: underline; }
</style>
