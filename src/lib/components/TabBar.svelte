<script lang="ts">
  import { tick } from "svelte";
  import { tabs, activeId, switchTab, closeTab, closeOthers, closeAll, openNew, reopenLastClosedTab, hasClosedTabs } from "../stores/doc.ts";
  import { recentFiles } from "../stores/recent.ts";
  import { isTauri } from "../tauri/fs.ts";
  import { openDocumentFromPath } from "../formats/loader.ts";
  import { getFormatIcon } from "../formats/detector.ts";
  import { t, tr } from "../i18n/index.ts";

  let tabBarEl: HTMLElement;
  let showRecent = false;
  let ctxMenuId: string | null = null;
  let ctxMenuX = 0;
  let ctxMenuY = 0;

  $: if ($activeId && tabBarEl) {
    void tick().then(() => {
      tabBarEl?.querySelector(".tab.active")?.scrollIntoView({
        block: "nearest",
        inline: "nearest",
      });
    });
  }

  async function reopen(path: string) {
    showRecent = false;
    if (!isTauri) return;
    try {
      await openDocumentFromPath(path);
    } catch (e) {
      // 文件可能已移动/删除或格式受保护
      alert(`${tr("dialog.fileMissing")}\n${String(e)}`);
    }
  }

  function handleWheel(e: WheelEvent) {
    // 水平滚动：Shift+滚轮 或 触摸板横向
    const el = e.currentTarget as HTMLElement;
    if (e.deltaY !== 0 && el.scrollWidth > el.clientWidth) {
      el.scrollLeft += e.deltaY;
      e.preventDefault();
    }
  }

  function close(e: MouseEvent, id: string) {
    e.stopPropagation();
    void closeTab(id);
  }

  // 右键菜单
  function onContextMenu(e: MouseEvent, id: string) {
    e.preventDefault();
    e.stopPropagation();
    ctxMenuId = id;
    // 定位到鼠标点；右边缘超出时向左偏
    const menuW = 180;
    const vw = window.innerWidth;
    ctxMenuX = e.clientX + menuW > vw ? e.clientX - menuW : e.clientX;
    ctxMenuY = e.clientY;
  }

  function closeOthersClick() {
    const id = ctxMenuId;
    ctxMenuId = null;
    if (id) void closeOthers(id);
  }

  function closeAllClick() {
    ctxMenuId = null;
    void closeAll();
  }

  function reopenClosedClick() {
    ctxMenuId = null;
    void reopenLastClosedTab();
  }

  function closeThisClick() {
    const id = ctxMenuId;
    ctxMenuId = null;
    if (id) void closeTab(id);
  }
</script>

<svelte:window
  on:click={() => { showRecent = false; ctxMenuId = null; }}
  on:contextmenu={(e) => {
    // 点击非标签区时关闭菜单
    if (!(e.target as HTMLElement)?.closest('.tab[data-id]')) ctxMenuId = null;
  }}
/>

<div class="tabs-bar" bind:this={tabBarEl} on:wheel={handleWheel}>
  {#each $tabs as tab (tab.id)}
    <button
      class="tab {tab.id === $activeId ? 'active' : ''}"
      data-id={tab.id}
      on:click={() => switchTab(tab.id)}
      on:contextmenu={(e) => onContextMenu(e, tab.id)}
      title={tab.path ?? tab.name}
    >
      <span class="name">{#if tab.formatKind && tab.formatKind !== "markdown" && tab.path}{getFormatIcon(tab.path)}{" "}{/if}{tab.name}</span>
      <span class="dirty" class:show={tab.dirty}>●</span>
      <span
        class="close"
        on:click={(e) => close(e, tab.id)}
        on:keydown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            e.stopPropagation();
            void closeTab(tab.id);
          }
        }}
        role="button"
        tabindex="-1"
        title={tr("tab.close")}
      >×</span>
    </button>
  {/each}
  <button class="tab new" on:click={openNew} title={tr("tab.new")}>+</button>

  {#if ctxMenuId !== null}
    <!-- svelte-ignore a11y-no-static-element-interactions, a11y-click-events-have-key-events -->
    <div
      class="ctx-menu"
      style="left:{ctxMenuX}px; top:{ctxMenuY}px"
      on:click|stopPropagation
      on:contextmenu|preventDefault|stopPropagation
      role="menu"
      tabindex="-1"
    >
      <button class="ctx-item" on:click={closeThisClick} role="menuitem">
        <span class="ctx-key">×</span>
        <span>{$t("tab.close")}</span>
      </button>
      <button class="ctx-item" on:click={closeOthersClick} role="menuitem">
        <span class="ctx-key"></span>
        <span>{$t("tab.closeOthers")}</span>
      </button>
      <button class="ctx-item" on:click={closeAllClick} role="menuitem">
        <span class="ctx-key"></span>
        <span>{$t("tab.closeAll")}</span>
      </button>
      <button class="ctx-item" on:click={reopenClosedClick} disabled={!$hasClosedTabs} role="menuitem">
        <span class="ctx-key">↺</span>
        <span>{$t("tab.reopenClosed")}</span>
      </button>
    </div>
  {/if}

  <div class="recent-wrap">
    <button class="tab recent" on:click|stopPropagation={() => (showRecent = !showRecent)} title={tr("tab.recent")}>
      ▾
    </button>
    {#if showRecent}
      <div
        class="recent-menu"
        role="menu"
        tabindex="-1"
        on:click|stopPropagation
        on:keydown={(e) => { if (e.key === "Escape") showRecent = false; }}
      >
        <div class="recent-head">{$t("tab.recent")}</div>
        {#if $recentFiles.length === 0}
          <div class="recent-empty">{$t("toolbar.recent.empty")}</div>
        {:else}
          {#each $recentFiles.slice(0, 12) as f}
            <button class="recent-item" role="menuitem" on:click={() => reopen(f.path)} title={f.path}>
              {f.name}
            </button>
          {/each}
        {/if}
      </div>
    {/if}
  </div>
</div>

<style>
  .tabs-bar {
    display: flex;
    align-items: stretch;
    gap: 3px;
    height: 36px;
    padding: 4px 0.45rem 0;
    background: color-mix(in srgb, var(--bg-soft) 72%, var(--border-soft));
    border-bottom: 1px solid var(--border);
    overflow-x: auto;
    overflow-y: hidden;
    scrollbar-width: thin;
    flex-shrink: 0;
  }
  .tabs-bar::-webkit-scrollbar {
    height: 4px;
  }
  .tabs-bar::-webkit-scrollbar-thumb {
    background: var(--border);
    border-radius: 2px;
  }
  .tab {
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: auto;
    padding: 0 0.55rem 0 0.75rem;
    border-radius: 6px 6px 0 0;
    font-size: 12.5px;
    color: var(--fg-muted);
    background: transparent;
    white-space: nowrap;
    flex-shrink: 0;
    cursor: pointer;
    border: 1px solid transparent;
    border-bottom: none;
    transition: background 0.12s, color 0.12s;
  }
  .tab:not(.active):not(.new):not(.recent)::after {
    content: "";
    position: absolute;
    right: -2px;
    top: 22%;
    bottom: 22%;
    width: 1px;
    background: var(--border-soft);
    pointer-events: none;
  }
  .tab:not(.active):not(.new):not(.recent):hover {
    background: color-mix(in srgb, var(--bg) 55%, transparent);
    color: var(--fg);
  }
  .tab:not(.active):not(.new):not(.recent):hover::after {
    opacity: 0;
  }
  .tab.active {
    background: color-mix(in srgb, var(--accent) 8%, var(--bg));
    color: var(--fg);
    font-weight: 600;
    border-color: var(--border);
    border-bottom: 1px solid var(--bg);
    margin-bottom: -1px;
    z-index: 2;
    box-shadow: 0 -1px 5px rgba(0, 0, 0, 0.08);
  }
  .tab.active::before {
    content: "";
    position: absolute;
    left: -1px;
    right: -1px;
    top: -1px;
    height: 3px;
    background: var(--accent);
    border-radius: 6px 6px 0 0;
  }
  .name {
    max-width: 160px;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .dirty {
    color: #d97706;
    font-size: 11px;
    opacity: 0;
    width: 9px;
    line-height: 1;
  }
  :global([data-theme="dark"]) .dirty {
    color: #f59e0b;
  }
  .dirty.show {
    opacity: 1;
  }
  .close {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 16px;
    height: 16px;
    border-radius: 3px;
    font-size: 14px;
    color: var(--fg-muted);
    opacity: 0;
  }
  .tab:hover .close,
  .tab.active .close {
    opacity: 0.7;
  }
  .close:hover {
    background: var(--bg-soft);
    color: var(--danger, #d33);
    opacity: 1 !important;
  }
  .tab.new,
  .tab.recent {
    width: 26px;
    height: 26px;
    align-self: center;
    justify-content: center;
    padding: 0;
    border-radius: 5px;
    color: var(--fg-muted);
  }
  .tab.new:hover,
  .tab.recent:hover {
    background: var(--bg);
    color: var(--fg);
  }
  .recent-wrap {
    position: relative;
    margin-left: auto;
    display: flex;
    align-items: center;
  }
  .recent-menu {
    position: absolute;
    top: 28px;
    right: 0;
    min-width: 220px;
    max-height: 340px;
    overflow-y: auto;
    background: var(--bg);
    border: 1px solid var(--border-soft);
    border-radius: 6px;
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.15);
    z-index: 50;
    padding: 4px;
  }
  .recent-head,
  .recent-empty {
    padding: 0.3rem 0.7rem;
    font-size: 11px;
    color: var(--fg-muted);
  }
  .recent-item {
    display: block;
    width: 100%;
    text-align: left;
    padding: 0.35rem 0.7rem;
    font-size: 12.5px;
    color: var(--fg-soft);
    border-radius: 4px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .recent-item:hover {
    background: var(--bg-soft);
    color: var(--fg);
  }
  .ctx-menu {
    position: fixed;
    min-width: 160px;
    background: var(--bg);
    border: 1px solid var(--border-soft);
    border-radius: 6px;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.18);
    z-index: 200;
    padding: 4px;
    user-select: none;
  }
  .ctx-item {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    padding: 0.4rem 0.7rem;
    border-radius: 4px;
    font-size: 12.5px;
    color: var(--fg-soft);
    text-align: left;
  }
  .ctx-item:hover:not(:disabled) {
    background: var(--accent);
    color: #fff;
  }
  .ctx-item:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .ctx-key {
    display: inline-block;
    width: 16px;
    text-align: center;
    color: var(--fg-muted);
    font-size: 13px;
  }
  .ctx-item:hover .ctx-key {
    color: rgba(255, 255, 255, 0.85);
  }
</style>
