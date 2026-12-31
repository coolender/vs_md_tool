<script lang="ts">
  import { stats } from "../stores/stats.ts";
  import { doc } from "../stores/doc.ts";
  import { saveError } from "../stores/fileWatch.ts";
  import { isTauri, isMobile } from "../tauri/fs.ts";
  import {
    activeGitInfo,
    openGitWorkingWorkbench,
    openDocDiffWorkbench,
  } from "../code/gitClient.ts";
  import {
    clozeMode,
    toggleClozeMode,
    focusTimer,
    toggleFocusTimer,
    formatTimerSeconds,
    openPersonaStudio,
  } from "../persona/store.ts";
  import { t, tr } from "../i18n/index.ts";

  let mode: "default" | "chars" | "words" = "default";

  function fmt(n: number): string {
    return n.toLocaleString();
  }

  function cycleMode() {
    mode = mode === "default" ? "words" : mode === "words" ? "chars" : "default";
  }

  $: gitDirtyCount = $activeGitInfo
    ? $activeGitInfo.staged_count + $activeGitInfo.modified_count + $activeGitInfo.untracked_count
    : 0;
</script>

<footer class="statusbar">
  {#if $saveError}
    <span class="save-error" title={$saveError}>⚠</span>
  {/if}
  <button type="button" class="stats-btn item" on:click={cycleMode} title={tr("status.cycleHint")}>
    {#if mode === "words"}
      {fmt($stats.words)} {$t("status.words")}
    {:else if mode === "chars"}
      {fmt($stats.chars)} {$t("status.chars")}
    {:else}
      {fmt($stats.words)} {$t("status.words")} · {fmt($stats.lines)} {$t("status.lines")} · {$t("status.about")} {$stats.readingMinutes} {$t("status.minutes")}
    {/if}
  </button>
  {#if isTauri && !isMobile && $activeGitInfo?.is_repo}
    <button
      type="button"
      class="git-pill item"
      on:click={() => openGitWorkingWorkbench($activeGitInfo?.repo_root)}
      title={tr("status.gitHint")}
    >
      ⎇ {$activeGitInfo.branch}{#if gitDirtyCount > 0}<span class="git-dirty">*{gitDirtyCount}</span>{/if}
    </button>
  {/if}
  {#if isTauri && !isMobile}
    <button
      type="button"
      class="stats-btn item diff-link"
      on:click={() => openDocDiffWorkbench()}
      title={tr("toolbar.diff.title")}
    >± Diff</button>
  {/if}
  <button
    type="button"
    class="stats-btn item diff-link"
    class:active-pill={$clozeMode.active}
    on:click={() => toggleClozeMode()}
    title="切换挖空背诵遮罩（点击 ==考点== 逐个揭晓，支持打印空白默写卷）"
  >🧠 背诵</button>
  <button
    type="button"
    class="stats-btn item diff-link"
    on:click={() => openPersonaStudio("modes")}
    title="打开长辈大字关怀、离线语音听书与课堂专注钟"
  >🔊 朗读</button>
  {#if $focusTimer.running || $focusTimer.completedCount > 0}
    <button
      type="button"
      class="git-pill item"
      on:click={() => toggleFocusTimer()}
      title="{$focusTimer.label}（点击暂停/继续，已完成 {$focusTimer.completedCount} 轮）"
    >
      🍅 {formatTimerSeconds($focusTimer.secondsLeft)}{$focusTimer.running ? "" : " ⏸"}
    </button>
  {/if}
  <span class="spacer"></span>
  <span class="item path" title={$doc.path ?? tr("doc.unsaved")}>
    {$doc.path ?? tr("doc.unsaved")}
  </span>
</footer>

<style>
  .statusbar {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    height: var(--statusbar-h);
    padding: 0 0.6rem;
    background: var(--bg-soft);
    border-top: 1px solid var(--border-soft);
    font-size: 11.5px;
    color: var(--fg-muted);
    flex-shrink: 0;
    user-select: none;
  }
  .stats-btn {
    cursor: pointer;
    color: inherit;
    font: inherit;
    padding: 0;
  }
  .stats-btn:hover {
    color: var(--fg);
  }
  .item {
    white-space: nowrap;
  }
  .spacer {
    flex: 1;
  }
  .path {
    max-width: 50%;
    overflow: hidden;
    text-overflow: ellipsis;
    font-variant-numeric: tabular-nums;
  }
  .save-error {
    color: #d33;
    font-size: 13px;
    cursor: help;
    flex-shrink: 0;
  }
  .git-pill {
    cursor: pointer;
    color: var(--accent);
    font: inherit;
    font-weight: 600;
    padding: 0 5px;
    border-radius: 3px;
    background: color-mix(in srgb, var(--accent) 10%, transparent);
  }
  .git-pill:hover {
    background: color-mix(in srgb, var(--accent) 18%, transparent);
  }
  .git-dirty {
    margin-left: 3px;
    color: #9a6700;
  }
  :global([data-theme="dark"]) .git-dirty {
    color: #d29922;
  }
  .diff-link {
    padding: 0 4px;
    border-radius: 3px;
  }
  .diff-link:hover,
  .diff-link.active-pill {
    color: var(--accent);
    font-weight: 600;
  }
</style>
