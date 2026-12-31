<script lang="ts">
  import { tick } from "svelte";
  import FileTree from "./FileTree.svelte";
  import Outline from "./Outline.svelte";
  import GlobalSearch from "./GlobalSearch.svelte";
  import Backlinks from "./Backlinks.svelte";
  import GitSidebar from "./GitSidebar.svelte";
  import { isTauri, isMobile } from "../tauri/fs.ts";
  import { t } from "../i18n/index.ts";

  // props
  export let onJump: (id: string) => void = () => {};
  export let onOpenHit: (path: string, line0: number) => void = () => {};

  let tab: "outline" | "files" | "search" | "backlinks" | "git" = "outline";
  let searchRef: GlobalSearch;

  export async function openSearchTab() {
    tab = "search";
    await tick();
    await searchRef?.focusSearch?.();
  }

  export async function openGitTab() {
    if (!isTauri || isMobile) return;
    tab = "git";
    await tick();
  }
</script>

<div class="sidebar-inner">
  <div class="sidebar-tabs">
    <button
      class="tab {tab === 'outline' ? 'active' : ''}"
      on:click={() => (tab = "outline")}
    >{$t("sidebar.outline")}</button>
    <button
      class="tab {tab === 'files' ? 'active' : ''}"
      on:click={() => (tab = "files")}
    >{$t("sidebar.files")}</button>
    <button
      class="tab {tab === 'search' ? 'active' : ''}"
      on:click={() => (tab = "search")}
    >{$t("sidebar.search")}</button>
    <button
      class="tab {tab === 'backlinks' ? 'active' : ''}"
      on:click={() => (tab = "backlinks")}
    >{$t("sidebar.backlinks")}</button>
    {#if isTauri && !isMobile}
      <button
        class="tab {tab === 'git' ? 'active' : ''}"
        on:click={() => (tab = "git")}
      >{$t("sidebar.git")}</button>
    {/if}
  </div>

  <div class="sidebar-body">
    {#if tab === "outline"}
      <Outline onJump={onJump} />
    {:else if tab === "files"}
      <FileTree />
    {:else if tab === "search"}
      <GlobalSearch bind:this={searchRef} onOpenHit={onOpenHit} />
    {:else if tab === "git" && isTauri && !isMobile}
      <GitSidebar />
    {:else}
      <Backlinks onOpenHit={onOpenHit} />
    {/if}
  </div>
</div>

<style>
  .sidebar-inner {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .sidebar-tabs {
    display: flex;
    border-bottom: 1px solid var(--border-soft);
    flex-shrink: 0;
  }
  .tab {
    flex: 1;
    padding: 0.4rem 0;
    font-size: 12px;
    color: var(--fg-muted);
    border-bottom: 2px solid transparent;
    cursor: pointer;
  }
  .tab:hover {
    color: var(--fg-soft);
  }
  .tab.active {
    color: var(--fg);
    border-bottom-color: var(--accent);
  }
  .sidebar-body {
    flex: 1;
    min-height: 0;
    overflow: hidden;
    display: flex;
    flex-direction: column;
  }
</style>
