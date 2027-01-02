<script lang="ts">
  import {
    mobileActiveTab,
    mobileEditSheetOpen,
    mobileTocOpen,
    openLibraryModal,
  } from "../mobile/store.ts";
  import { mode } from "../stores/mode.ts";
  import { doc } from "../stores/doc.ts";
  import { convertTabToEditableMarkdown } from "../formats/loader.ts";
  import { aiConfig, aiPanelOpen, settingsModalRequest } from "../ai/store.ts";
  import { ttsBarVisible, ttsState, openTtsBar, closeTtsBar } from "../persona/ttsReader.ts";
  import { clozeMode, toggleClozeMode, elderCareMode, setElderCareMode } from "../persona/store.ts";

  export let onRequestTtsStart: () => void = () => {};

  async function handleShelf() {
    mobileActiveTab.set("shelf");
    openLibraryModal("shelf");
  }

  function handleReadOrToc() {
    mobileEditSheetOpen.set(false);
    aiPanelOpen.set(false);
    if ($mode !== "read") {
      mode.set("read");
      mobileTocOpen.set(false);
      mobileActiveTab.set("read");
      return;
    }
    mobileTocOpen.update((v) => !v);
    mobileActiveTab.set("read");
  }

  function handleTts() {
    mobileEditSheetOpen.set(false);
    mobileTocOpen.set(false);
    mobileActiveTab.set("tts");
    if ($ttsBarVisible && ($ttsState.playing || $ttsState.paused)) {
      closeTtsBar();
      return;
    }
    openTtsBar();
    if (!$ttsState.playing && !$ttsState.paused) {
      onRequestTtsStart();
    }
  }

  function handleEditMenu() {
    mobileTocOpen.set(false);
    mobileActiveTab.set("edit");
    mobileEditSheetOpen.update((v) => !v);
  }

  function handleAi() {
    mobileEditSheetOpen.set(false);
    mobileTocOpen.set(false);
    mobileActiveTab.set("ai");
    if (!$aiConfig.enabled) {
      settingsModalRequest.set({ open: true, focusAi: true });
      return;
    }
    aiPanelOpen.update((v) => !v);
  }

  async function enterEditMode() {
    mobileEditSheetOpen.set(false);
    if ($doc.readOnlySource) {
      await convertTabToEditableMarkdown();
      return;
    }
    mode.set("edit");
  }

  function triggerCloze() {
    mobileEditSheetOpen.set(false);
    mode.set("read");
    toggleClozeMode();
  }

  function triggerElder() {
    mobileEditSheetOpen.set(false);
    mode.set("read");
    setElderCareMode(!$elderCareMode);
  }
</script>

{#if $mobileEditSheetOpen}
  <!-- svelte-ignore a11y-click-events-have-key-events, a11y-no-static-element-interactions -->
  <div class="mobile-sheet-backdrop" on:click={() => mobileEditSheetOpen.set(false)}>
    <div class="mobile-edit-pills" on:click|stopPropagation>
      <button type="button" class="mep-btn" on:click={() => void enterEditMode()}>
        {#if $doc.readOnlySource}
          📥 转为 .md 编辑
        {:else}
          ✏️ Markdown 编辑
        {/if}
      </button>
      <button
        type="button"
        class="mep-btn"
        class:active={$clozeMode.active}
        on:click={triggerCloze}
      >🧠 挖空闪卡</button>
      <button
        type="button"
        class="mep-btn"
        class:active={$elderCareMode}
        on:click={triggerElder}
      >👓 长辈大字</button>
    </div>
  </div>
{/if}

<nav class="mobile-nav-bar" aria-label="移动端底部导航">
  <button
    type="button"
    class="mnb-btn"
    class:active={$mobileActiveTab === "shelf"}
    on:click={handleShelf}
  >
    <span class="mnb-ico">📚</span>
    <span class="mnb-lbl">书架</span>
  </button>

  <button
    type="button"
    class="mnb-btn"
    class:active={$mobileActiveTab === "read" || $mobileTocOpen}
    on:click={handleReadOrToc}
  >
    <span class="mnb-ico">{$mobileTocOpen ? "📑" : "📖"}</span>
    <span class="mnb-lbl">{$mobileTocOpen ? "目录开" : "阅读"}</span>
  </button>

  <button
    type="button"
    class="mnb-btn"
    class:active={$ttsBarVisible || $ttsState.playing || $ttsState.paused}
    on:click={handleTts}
  >
    <span class="mnb-ico">🎧{#if $ttsState.playing}<i class="mnb-dot"></i>{/if}</span>
    <span class="mnb-lbl">听书</span>
  </button>

  <button
    type="button"
    class="mnb-btn"
    class:active={$mobileEditSheetOpen || $mode === "edit" || $clozeMode.active}
    on:click={handleEditMenu}
  >
    <span class="mnb-ico">✏️</span>
    <span class="mnb-lbl">编辑/闪卡</span>
  </button>

  <button
    type="button"
    class="mnb-btn"
    class:active={$aiConfig.enabled && $aiPanelOpen}
    on:click={handleAi}
  >
    <span class="mnb-ico">✨</span>
    <span class="mnb-lbl">AI</span>
  </button>
</nav>

<style>
  .mobile-nav-bar {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 240;
    display: flex;
    align-items: stretch;
    justify-content: space-around;
    height: calc(var(--mobile-tabbar-h) + var(--safe-bottom));
    padding: 0 var(--safe-right) var(--safe-bottom) var(--safe-left);
    background: color-mix(in srgb, var(--bg-elevated) 96%, transparent);
    backdrop-filter: blur(12px);
    border-top: 1px solid var(--border);
    box-shadow: 0 -4px 18px rgba(0, 0, 0, 0.08);
    flex-shrink: 0;
  }
  .mnb-btn {
    flex: 1;
    min-width: 0;
    min-height: 48px;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    color: var(--fg-muted);
    font-size: 10.5px;
    font-weight: 500;
    -webkit-tap-highlight-color: transparent;
    transition: color 0.14s, background 0.14s;
  }
  .mnb-btn:active {
    background: var(--bg-soft);
  }
  .mnb-btn.active {
    color: var(--accent);
    font-weight: 600;
  }
  .mnb-ico {
    position: relative;
    font-size: 18px;
    line-height: 1.1;
  }
  .mnb-dot {
    position: absolute;
    top: -1px;
    right: -5px;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: #16a34a;
    border: 1.5px solid var(--bg-elevated);
  }
  .mnb-lbl {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    max-width: 100%;
  }
  .mobile-sheet-backdrop {
    position: fixed;
    inset: 0;
    z-index: 238;
    background: rgba(15, 23, 42, 0.25);
    display: flex;
    align-items: flex-end;
    justify-content: center;
    padding-bottom: calc(var(--mobile-tabbar-h) + var(--safe-bottom) + 10px);
  }
  .mobile-edit-pills {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: 10px 12px;
    max-width: calc(100vw - 24px);
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: 16px;
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.22);
  }
  .mep-btn {
    min-height: 40px;
    padding: 0 14px;
    border-radius: 999px;
    border: 1px solid var(--border);
    background: var(--bg-soft);
    color: var(--fg);
    font-size: 13px;
    font-weight: 500;
    white-space: nowrap;
  }
  .mep-btn.active {
    background: var(--accent-soft);
    border-color: var(--accent);
    color: var(--accent);
    font-weight: 600;
  }
</style>
