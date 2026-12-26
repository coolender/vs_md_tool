<script lang="ts">
  import type { SidecarAnnotation } from "./types.ts";

  export let annotations: SidecarAnnotation[] = [];
  export let onExport: () => void = () => {};
  export let onClear: () => void = () => {};
  export let onJumpQuote: (quote: string) => void = () => {};
  export let onRemove: (id: string) => void = () => {};
</script>

<div class="notes-pane">
  <div class="notes-head">
    <button
      type="button"
      class="n-chip"
      disabled={annotations.length === 0}
      on:click={onExport}
    >📤 导出为读书笔记 (.md)</button>
    <button
      type="button"
      class="n-chip"
      disabled={annotations.length === 0}
      on:click={onClear}
    >清空</button>
  </div>
  {#if annotations.length === 0}
    <div class="n-welcome">
      阅读区划词选择「🟡/🔵/🔴」或「📌 批注」即可添加无侵入伴生批注——**绝对不会修改原 Markdown 文件**。
    </div>
  {:else}
    {#each annotations as ann (ann.id)}
      <div class="note-card">
        <div class="nc-head">
          <span class="nc-dot {ann.color}"></span>
          <button type="button" class="nc-jump" on:click={() => onJumpQuote(ann.quote)}>跳转原文 ↗</button>
          <button type="button" class="nc-del" on:click={() => onRemove(ann.id)}>×</button>
        </div>
        <blockquote class="nc-quote">{ann.quote}</blockquote>
        {#if ann.note}
          <div class="nc-body">{ann.note}</div>
        {/if}
      </div>
    {/each}
  {/if}
</div>

<style>
  .notes-pane {
    flex: 1;
    overflow-y: auto;
    padding: 0.6rem;
    display: flex;
    flex-direction: column;
    gap: 0.65rem;
  }
  .notes-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }
  .n-chip {
    height: 24px;
    padding: 0 7px;
    border-radius: 5px;
    border: 1px solid var(--border-soft);
    background: var(--bg-soft);
    color: var(--fg-soft);
    font-size: 11.5px;
    cursor: pointer;
  }
  .n-chip:hover:not(:disabled) {
    border-color: var(--accent);
    color: var(--accent);
  }
  .n-chip:disabled {
    opacity: 0.45;
    cursor: default;
  }
  .n-welcome {
    padding: 0.85rem;
    border-radius: 8px;
    background: var(--bg-soft);
    color: var(--fg-soft);
    font-size: 12.5px;
    line-height: 1.6;
  }
  .note-card {
    padding: 0.6rem;
    border-radius: 7px;
    border: 1px solid var(--border-soft);
    background: var(--bg-soft);
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }
  .nc-head {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .nc-dot {
    width: 10px;
    height: 10px;
    border-radius: 50%;
  }
  .nc-dot.yellow { background: #facc15; }
  .nc-dot.blue { background: #3b82f6; }
  .nc-dot.red { background: #ef4444; }
  .nc-jump {
    font-size: 11.5px;
    color: var(--accent);
    cursor: pointer;
  }
  .nc-del {
    margin-left: auto;
    color: var(--fg-muted);
    cursor: pointer;
  }
  .nc-quote {
    margin: 0;
    padding-left: 0.5rem;
    border-left: 2px solid var(--border);
    color: var(--fg-soft);
    font-size: 12px;
  }
  .nc-body {
    font-size: 12px;
    color: var(--fg);
  }
</style>
