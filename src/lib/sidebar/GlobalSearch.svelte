<script lang="ts">
  import { tick } from "svelte";
  import { doc } from "../stores/doc.ts";
  import { isTauri, isContentUri } from "../tauri/fs.ts";
  import { libraryDirStore } from "../mobile/libraryVault.ts";
  import { t, tr } from "../i18n/index.ts";
  import { debounce } from "../utils.ts";

  export let onOpenHit: (path: string, line0: number) => void = () => {};

  interface SearchHit {
    path: string;
    rel_path: string;
    line: number;
    snippet: string;
    heading: string;
  }

  let inputEl: HTMLInputElement;
  let query = "";
  let caseSensitive = false;
  let includeCode = false;
  let customRoot = "";
  let hits: SearchHit[] = [];
  let searching = false;
  let error = "";
  let lastDocPath: string | null = $doc.path;

  function docDir(path: string | null): string {
    if (!path || isContentUri(path)) return "";
    const i = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
    return i > 0 ? path.slice(0, i) : "";
  }

  $: if ($doc.path !== lastDocPath) {
    lastDocPath = $doc.path;
    customRoot = "";
  }

  $: activeDir = customRoot || docDir($doc.path) || $libraryDirStore;

  export async function focusSearch() {
    await tick();
    inputEl?.focus();
    inputEl?.select();
  }

  async function runSearch() {
    const q = query.trim();
    if (!q || !activeDir || !isTauri) {
      hits = [];
      error = "";
      return;
    }
    searching = true;
    error = "";
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      hits = await invoke<SearchHit[]>("search_in_dir", {
        dir: activeDir,
        query: q,
        caseSensitive,
        includeCode,
        maxResults: 200,
      });
    } catch (e) {
      error = String(e);
      hits = [];
    } finally {
      searching = false;
    }
  }

  const scheduleSearch = debounce(() => {
    void runSearch();
  }, 220);

  async function expandScopeUp() {
    if (!activeDir || !isTauri) return;
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const parent = await invoke<string | null>("parent_dir", { path: activeDir });
      if (parent) {
        customRoot = parent;
        void runSearch();
      }
    } catch {
      /* top */
    }
  }

  $: grouped = (() => {
    const map = new Map<string, { path: string; items: SearchHit[] }>();
    for (const h of hits) {
      let g = map.get(h.rel_path);
      if (!g) {
        g = { path: h.path, items: [] };
        map.set(h.rel_path, g);
      }
      g.items.push(h);
    }
    return Array.from(map.entries());
  })();
</script>

<div class="gsearch">
  {#if !activeDir}
    <div class="empty">{$t("search.noDir")}</div>
  {:else}
    <div class="search-head">
      <div class="input-row">
        <input
          bind:this={inputEl}
          class="q-input"
          type="text"
          bind:value={query}
          placeholder={tr("search.placeholder")}
          on:input={scheduleSearch}
          on:keydown={(e) => {
            if (e.key === "Enter") void runSearch();
          }}
        />
      </div>
      <div class="opt-row">
        <button
          type="button"
          class="opt-btn"
          class:active={caseSensitive}
          on:click={() => {
            caseSensitive = !caseSensitive;
            void runSearch();
          }}
          title={tr("find.caseSensitive")}
        >Aa</button>
        <button
          type="button"
          class="opt-btn"
          class:active={includeCode}
          on:click={() => {
            includeCode = !includeCode;
            void runSearch();
          }}
          title={tr("search.includeCode")}
        >&lt;/&gt;</button>
        <button
          type="button"
          class="opt-btn scope"
          on:click={expandScopeUp}
          title={activeDir}
        >↑ {activeDir.split(/[\\/]/).pop() || activeDir}</button>
      </div>
    </div>

    <div class="results">
      {#if searching}
        <div class="empty">{$t("search.searching")}</div>
      {:else if error}
        <div class="empty err">{error}</div>
      {:else if query.trim() && hits.length === 0}
        <div class="empty">{$t("search.empty")}</div>
      {:else}
        {#each grouped as [rel, group]}
          <div class="file-group">
            <div class="file-head" title={group.path}>
              <span class="file-name">{rel}</span>
              <span class="badge">{group.items.length}</span>
            </div>
            {#each group.items as h}
              <button
                type="button"
                class="hit-btn"
                on:click={() => onOpenHit(h.path, h.line - 1)}
                title={h.heading ? `${h.heading} (L${h.line})` : `L${h.line}`}
              >
                <span class="ln">:{h.line}</span>
                <span class="snip">{h.snippet}</span>
              </button>
            {/each}
          </div>
        {/each}
      {/if}
    </div>
  {/if}
</div>

<style>
  .gsearch {
    height: 100%;
    display: flex;
    flex-direction: column;
    font-size: 12.5px;
    overflow: hidden;
  }
  .search-head {
    padding: 0.45rem 0.55rem;
    border-bottom: 1px solid var(--border-soft);
    display: flex;
    flex-direction: column;
    gap: 5px;
    flex-shrink: 0;
  }
  .q-input {
    width: 100%;
    padding: 0.35rem 0.5rem;
    background: var(--bg-soft);
    border: 1px solid var(--border-soft);
    border-radius: 4px;
    color: var(--fg);
    font-size: 12.5px;
    outline: none;
  }
  .q-input:focus {
    border-color: var(--accent);
  }
  .opt-row {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .opt-btn {
    height: 22px;
    padding: 0 6px;
    border-radius: 3px;
    font-size: 11px;
    color: var(--fg-muted);
    border: 1px solid var(--border-soft);
    cursor: pointer;
  }
  .opt-btn:hover {
    color: var(--fg);
    background: var(--bg-soft);
  }
  .opt-btn.active {
    background: var(--accent-soft);
    color: var(--accent);
    border-color: var(--accent);
    font-weight: 600;
  }
  .opt-btn.scope {
    margin-left: auto;
    max-width: 140px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .results {
    flex: 1;
    overflow-y: auto;
    padding: 0.3rem 0;
  }
  .empty {
    padding: 0.7rem 0.8rem;
    color: var(--fg-muted);
    font-size: 12px;
  }
  .empty.err {
    color: var(--danger);
  }
  .file-group {
    margin-bottom: 0.4rem;
  }
  .file-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    padding: 0.25rem 0.65rem;
    font-size: 11.5px;
    font-weight: 600;
    color: var(--fg);
    background: var(--bg-soft);
  }
  .file-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .badge {
    font-size: 10.5px;
    padding: 0 5px;
    border-radius: 8px;
    background: var(--border-soft);
    color: var(--fg-soft);
  }
  .hit-btn {
    display: flex;
    align-items: baseline;
    gap: 6px;
    width: 100%;
    padding: 0.22rem 0.65rem;
    text-align: left;
    color: var(--fg-soft);
    cursor: pointer;
  }
  .hit-btn:hover {
    background: var(--bg-soft);
    color: var(--fg);
  }
  .ln {
    font-family: var(--font-mono);
    font-size: 11px;
    color: var(--accent);
    flex-shrink: 0;
  }
  .snip {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 12px;
  }
</style>
