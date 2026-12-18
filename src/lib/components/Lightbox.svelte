<script context="module" lang="ts">
  export type LightboxItem =
    | { kind: "image"; src: string; alt: string }
    | { kind: "svg"; svgHtml: string };
</script>

<script lang="ts">
  import { tr } from "../i18n/index.ts";

  export let item: LightboxItem | null = null;
  export let onClose: () => void = () => {};

  let scale = 1;
  let tx = 0;
  let ty = 0;
  let dragging = false;
  let startX = 0;
  let startY = 0;
  let lastItem: LightboxItem | null = null;

  $: if (item !== lastItem) {
    lastItem = item;
    scale = 1;
    tx = 0;
    ty = 0;
    dragging = false;
  }

  function zoom(delta: number) {
    scale = Math.max(0.25, Math.min(5, Number((scale + delta).toFixed(2))));
  }

  function reset() {
    scale = 1;
    tx = 0;
    ty = 0;
  }

  function onWheel(e: WheelEvent) {
    e.preventDefault();
    zoom(e.deltaY < 0 ? 0.2 : -0.2);
  }

  function onPointerDown(e: PointerEvent) {
    if (e.button !== 0) return;
    dragging = true;
    startX = e.clientX - tx;
    startY = e.clientY - ty;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }

  function onPointerMove(e: PointerEvent) {
    if (!dragging) return;
    tx = e.clientX - startX;
    ty = e.clientY - startY;
  }

  function onPointerUp(e: PointerEvent) {
    if (!dragging) return;
    dragging = false;
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
  }

  function onKeydown(e: KeyboardEvent) {
    if (!item) return;
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else if (e.key === "+" || e.key === "=") {
      zoom(0.25);
    } else if (e.key === "-") {
      zoom(-0.25);
    } else if (e.key === "0") {
      reset();
    }
  }
</script>

<svelte:window on:keydown={onKeydown} />

{#if item}
  <!-- svelte-ignore a11y-no-static-element-interactions, a11y-click-events-have-key-events -->
  <div class="lightbox-overlay" on:click={onClose} on:wheel={onWheel}>
    <div class="lightbox-bar" on:click|stopPropagation>
      <button type="button" class="lb-btn" on:click={() => zoom(-0.25)} title={tr("lightbox.zoomOut")}>−</button>
      <span class="lb-scale">{Math.round(scale * 100)}%</span>
      <button type="button" class="lb-btn" on:click={() => zoom(0.25)} title={tr("lightbox.zoomIn")}>+</button>
      <button type="button" class="lb-btn" on:click={reset} title={tr("lightbox.reset")}>1:1</button>
      <button type="button" class="lb-btn close" on:click={onClose} title={tr("lightbox.close")}>×</button>
    </div>

    <div
      class="lightbox-stage"
      class:dragging
      on:click|stopPropagation
      on:pointerdown={onPointerDown}
      on:pointermove={onPointerMove}
      on:pointerup={onPointerUp}
    >
      <div
        class="lightbox-content"
        style="transform: translate({tx}px, {ty}px) scale({scale})"
      >
        {#if item.kind === "image"}
          <img src={item.src} alt={item.alt} draggable="false" />
        {:else}
          <div class="lightbox-svg-card">
            {@html item.svgHtml}
          </div>
        {/if}
      </div>
    </div>
  </div>
{/if}

<style>
  .lightbox-overlay {
    position: fixed;
    inset: 0;
    z-index: 300;
    background: rgba(0, 0, 0, 0.78);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    user-select: none;
  }
  .lightbox-bar {
    position: fixed;
    top: 16px;
    right: 20px;
    z-index: 310;
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 4px 8px;
    border-radius: 8px;
    background: rgba(24, 24, 28, 0.85);
    border: 1px solid rgba(255, 255, 255, 0.16);
    color: #fff;
  }
  .lb-btn {
    min-width: 28px;
    height: 26px;
    padding: 0 6px;
    border-radius: 5px;
    color: #fff;
    font-size: 14px;
    cursor: pointer;
  }
  .lb-btn:hover {
    background: rgba(255, 255, 255, 0.15);
  }
  .lb-btn.close {
    font-size: 18px;
    margin-left: 4px;
  }
  .lb-scale {
    min-width: 46px;
    text-align: center;
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    color: rgba(255, 255, 255, 0.85);
  }
  .lightbox-stage {
    width: 100%;
    height: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    cursor: grab;
  }
  .lightbox-stage.dragging {
    cursor: grabbing;
  }
  .lightbox-content {
    transform-origin: center center;
    transition: transform 0.04s linear;
  }
  .lightbox-content img {
    max-width: 90vw;
    max-height: 85vh;
    border-radius: 6px;
    box-shadow: 0 12px 48px rgba(0, 0, 0, 0.45);
    background: var(--bg);
  }
  .lightbox-svg-card {
    background: var(--bg);
    padding: 1.5rem;
    border-radius: 10px;
    box-shadow: 0 12px 48px rgba(0, 0, 0, 0.45);
    max-width: 90vw;
    max-height: 85vh;
    overflow: visible;
  }
  .lightbox-svg-card :global(svg) {
    max-width: 82vw;
    max-height: 76vh;
    width: auto;
    height: auto;
  }
</style>
