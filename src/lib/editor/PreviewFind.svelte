<script lang="ts">
  import { tick, onDestroy } from "svelte";
  import { tr } from "../i18n/index.ts";

  export let visible = false;
  export let container: HTMLElement | null = null;
  export let onClose: () => void = () => {};

  let inputEl: HTMLInputElement;
  let query = "";
  let caseSensitive = false;
  let hits: HTMLElement[] = [];
  let currentIdx = -1;

  export async function focusInput() {
    await tick();
    inputEl?.focus();
    inputEl?.select();
  }

  export function refresh() {
    if (!visible) return;
    runSearch(false);
  }

  export function clearHighlights() {
    if (!container) {
      hits = [];
      currentIdx = -1;
      return;
    }
    const marks = container.querySelectorAll("mark.preview-find-hit");
    marks.forEach((m) => {
      const parent = m.parentNode;
      if (!parent) return;
      while (m.firstChild) parent.insertBefore(m.firstChild, m);
      parent.removeChild(m);
      parent.normalize();
    });
    hits = [];
    currentIdx = -1;
  }

  function isSkippedNode(node: Text): boolean {
    const parent = node.parentElement;
    if (!parent) return true;
    if (
      parent.closest(
        "script, style, svg, .katex-mathml, .code-toolbar, mark.preview-find-hit",
      )
    ) {
      return true;
    }
    return false;
  }

  function runSearch(scrollToFirst = true) {
    clearHighlights();
    const q = query;
    if (!visible || !container || !q) return;

    const needle = caseSensitive ? q : q.toLowerCase();
    const textNodes: Text[] = [];
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    let n: Node | null;
    while ((n = walker.nextNode())) {
      const txt = n as Text;
      if (!txt.nodeValue || isSkippedNode(txt)) continue;
      const hay = caseSensitive ? txt.nodeValue : txt.nodeValue.toLowerCase();
      if (hay.includes(needle)) {
        textNodes.push(txt);
      }
    }

    const found: HTMLElement[] = [];
    for (const txt of textNodes) {
      const raw = txt.nodeValue ?? "";
      const hay = caseSensitive ? raw : raw.toLowerCase();
      let pos = 0;
      const frag = document.createDocumentFragment();
      while (pos < raw.length) {
        const idx = hay.indexOf(needle, pos);
        if (idx < 0) {
          frag.appendChild(document.createTextNode(raw.slice(pos)));
          break;
        }
        if (idx > pos) {
          frag.appendChild(document.createTextNode(raw.slice(pos, idx)));
        }
        const hit = document.createElement("mark");
        hit.className = "preview-find-hit";
        hit.textContent = raw.slice(idx, idx + q.length);
        frag.appendChild(hit);
        found.push(hit);
        pos = idx + q.length;
      }
      txt.parentNode?.replaceChild(frag, txt);
    }

    hits = found;
    if (hits.length > 0) {
      setActiveHit(0, scrollToFirst);
    }
  }

  function setActiveHit(nextIdx: number, scroll = true) {
    if (hits.length === 0) {
      currentIdx = -1;
      return;
    }
    if (currentIdx >= 0 && hits[currentIdx]) {
      hits[currentIdx].classList.remove("current");
    }
    currentIdx = (nextIdx + hits.length) % hits.length;
    const active = hits[currentIdx];
    active.classList.add("current");
    if (scroll) {
      active.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }

  function step(dir: 1 | -1) {
    if (hits.length === 0) return;
    setActiveHit(currentIdx + dir, true);
  }

  function close() {
    clearHighlights();
    onClose();
  }

  function handleKeydown(e: KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (e.key === "Enter") {
      e.preventDefault();
      step(e.shiftKey ? -1 : 1);
    }
  }

  $: if (visible) {
    void focusInput();
  } else {
    clearHighlights();
  }

  $: if (visible && container) {
    void query;
    void caseSensitive;
    runSearch(true);
  }

  onDestroy(() => {
    clearHighlights();
  });
</script>

{#if visible}
  <div class="preview-find" role="search">
    <input
      bind:this={inputEl}
      class="find-input"
      type="text"
      bind:value={query}
      placeholder={tr("find.placeholder")}
      on:keydown={handleKeydown}
    />
    <span class="find-count">
      {#if !query}
        0/0
      {:else if hits.length === 0}
        {tr("find.noResult")}
      {:else}
        {currentIdx + 1}/{hits.length}
      {/if}
    </span>
    <button
      type="button"
      class="find-btn"
      class:active={caseSensitive}
      on:click={() => (caseSensitive = !caseSensitive)}
      title={tr("find.caseSensitive")}
    >Aa</button>
    <button
      type="button"
      class="find-btn"
      on:click={() => step(-1)}
      disabled={hits.length === 0}
      title={tr("find.prev")}
    >↑</button>
    <button
      type="button"
      class="find-btn"
      on:click={() => step(1)}
      disabled={hits.length === 0}
      title={tr("find.next")}
    >↓</button>
    <button
      type="button"
      class="find-btn"
      on:click={close}
      title={tr("find.close")}
    >×</button>
  </div>
{/if}

<style>
  .preview-find {
    position: sticky;
    top: 10px;
    margin: 0 16px 0 auto;
    width: fit-content;
    z-index: 40;
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 4px 6px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: 7px;
    box-shadow: var(--shadow);
  }
  .find-input {
    width: 190px;
    height: 26px;
    padding: 0 8px;
    border-radius: 4px;
    border: 1px solid var(--border-soft);
    background: var(--bg-soft);
    color: var(--fg);
    font-size: 12.5px;
    outline: none;
  }
  .find-input:focus {
    border-color: var(--accent);
  }
  .find-count {
    min-width: 44px;
    text-align: center;
    font-size: 11.5px;
    color: var(--fg-muted);
    font-variant-numeric: tabular-nums;
  }
  .find-btn {
    min-width: 24px;
    height: 24px;
    padding: 0 5px;
    border-radius: 4px;
    font-size: 12px;
    color: var(--fg-soft);
    cursor: pointer;
  }
  .find-btn:hover:not(:disabled) {
    background: var(--bg-soft);
    color: var(--fg);
  }
  .find-btn.active {
    background: var(--accent-soft);
    color: var(--accent);
    font-weight: 600;
  }
  .find-btn:disabled {
    opacity: 0.35;
    cursor: default;
  }
</style>
