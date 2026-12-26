<script lang="ts">
  import { unsavedCloseState, resolveUnsavedConfirm } from "../stores/closeConfirm.ts";
  import { t } from "../i18n/index.ts";

  function onKeydown(e: KeyboardEvent) {
    if (!$unsavedCloseState) return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      resolveUnsavedConfirm("cancel");
    }
  }
</script>

<svelte:window on:keydown={onKeydown} />

{#if $unsavedCloseState}
  {@const req = $unsavedCloseState.request}
  <!-- svelte-ignore a11y-no-static-element-interactions, a11y-click-events-have-key-events -->
  <div
    class="unsaved-overlay"
    role="presentation"
    on:click={() => resolveUnsavedConfirm("cancel")}
  >
    <div
      class="unsaved-dialog"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="unsaved-dlg-title"
      tabindex="-1"
      on:click|stopPropagation
    >
      <div class="ud-head">
        <span class="ud-icon" aria-hidden="true">⚠</span>
        <div class="ud-titles">
          <div id="unsaved-dlg-title" class="ud-title">{req.title}</div>
          {#if req.subtitle}
            <div class="ud-sub">{req.subtitle}</div>
          {/if}
        </div>
      </div>

      {#if req.tabs.length > 0}
        <ul class="ud-list">
          {#each req.tabs as item (item.id)}
            <li class="ud-item">
              <span class="ud-name">{item.name}</span>
              {#if item.path}
                <span class="ud-path" title={item.path}>{item.path}</span>
              {:else}
                <span class="ud-badge">{$t("dialog.closeConfirm.untitledBadge")}</span>
              {/if}
            </li>
          {/each}
        </ul>
      {/if}

      <div class="ud-actions">
        <button
          type="button"
          class="ud-btn primary"
          on:click={() => resolveUnsavedConfirm("save")}
        >💾 {$t("dialog.closeConfirm.saveAll")}</button>
        <button
          type="button"
          class="ud-btn danger"
          on:click={() => resolveUnsavedConfirm("discard")}
        >{$t("dialog.closeConfirm.discardAll")}</button>
        <button
          type="button"
          class="ud-btn"
          on:click={() => resolveUnsavedConfirm("cancel")}
        >{$t("dialog.closeConfirm.cancel")}</button>
      </div>
    </div>
  </div>
{/if}

<style>
  .unsaved-overlay {
    position: fixed;
    inset: 0;
    z-index: 400;
    background: rgba(0, 0, 0, 0.42);
    backdrop-filter: blur(2px);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 1rem;
  }
  .unsaved-dialog {
    width: 440px;
    max-width: 94vw;
    background: var(--bg-elevated, var(--bg));
    border: 1px solid var(--border);
    border-radius: 10px;
    box-shadow: 0 18px 48px rgba(0, 0, 0, 0.28);
    padding: 1.15rem 1.25rem 1rem;
    display: flex;
    flex-direction: column;
    gap: 0.9rem;
    color: var(--fg);
  }
  .ud-head {
    display: flex;
    align-items: flex-start;
    gap: 0.7rem;
  }
  .ud-icon {
    font-size: 20px;
    line-height: 1.2;
    color: #d97706;
    flex-shrink: 0;
  }
  :global([data-theme="dark"]) .ud-icon {
    color: #f59e0b;
  }
  .ud-titles {
    min-width: 0;
  }
  .ud-title {
    font-size: 15px;
    font-weight: 600;
    color: var(--fg);
  }
  .ud-sub {
    margin-top: 0.25rem;
    font-size: 12.5px;
    color: var(--fg-soft);
    line-height: 1.45;
  }
  .ud-list {
    list-style: none;
    margin: 0;
    padding: 0.45rem 0.65rem;
    max-height: 180px;
    overflow-y: auto;
    border-radius: 6px;
    border: 1px solid var(--border-soft);
    background: var(--bg-soft);
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
  }
  .ud-item {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    font-size: 12.5px;
    min-width: 0;
  }
  .ud-name {
    font-weight: 600;
    color: var(--fg);
    flex-shrink: 0;
    max-width: 50%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .ud-path {
    font-size: 11px;
    color: var(--fg-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
  }
  .ud-badge {
    font-size: 10.5px;
    padding: 1px 6px;
    border-radius: 10px;
    background: color-mix(in srgb, #f59e0b 18%, transparent);
    color: #b45309;
    flex-shrink: 0;
  }
  :global([data-theme="dark"]) .ud-badge {
    color: #fbbf24;
  }
  .ud-actions {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin-top: 0.1rem;
  }
  .ud-btn {
    height: 32px;
    padding: 0 0.9rem;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--fg);
    font-size: 12.5px;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.12s, border-color 0.12s, filter 0.12s;
  }
  .ud-btn:hover {
    background: var(--bg-soft);
  }
  .ud-btn.primary {
    background: var(--accent);
    border-color: var(--accent);
    color: #fff;
  }
  .ud-btn.primary:hover {
    background: var(--accent);
    filter: brightness(1.08);
  }
  .ud-btn.danger {
    color: var(--danger);
    border-color: color-mix(in srgb, var(--danger) 45%, var(--border));
    background: transparent;
  }
  .ud-btn.danger:hover {
    background: color-mix(in srgb, var(--danger) 10%, transparent);
    border-color: var(--danger);
  }
</style>
