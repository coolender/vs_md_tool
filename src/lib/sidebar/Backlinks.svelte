<script lang="ts">
  import { doc } from "../stores/doc.ts";
  import { isTauri, isContentUri } from "../tauri/fs.ts";
  import { libraryDirStore } from "../mobile/libraryVault.ts";
  import { tr } from "../i18n/index.ts";
  import { openBrainHub } from "../brain/store.ts";

  export let onOpenHit: (path: string, line0: number) => void = () => {};

  interface BacklinkHit {
    path: string;
    rel_path: string;
    title: string;
    line: number;
    snippet: string;
    kind: "wikilink" | "mdlink";
  }

  let customScopeDir: string | null = null;
  let lastDocPath: string | null = null;
  let hits: BacklinkHit[] = [];
  let loading = false;
  let err = "";

  function docDir(path: string | null): string | null {
    if (!path || isContentUri(path)) return null;
    const i = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
    return i > 0 ? path.slice(0, i) : null;
  }

  $: activeDir = customScopeDir ?? docDir($doc.path) ?? ($libraryDirStore || null);

  $: if ($doc.path !== lastDocPath) {
    lastDocPath = $doc.path;
    customScopeDir = null;
    void scanBacklinks();
  }

  export async function scanBacklinks() {
    err = "";
    if (!isTauri || !$doc.path || !activeDir) {
      hits = [];
      return;
    }
    loading = true;
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      hits = await invoke<BacklinkHit[]>("find_backlinks", {
        dir: activeDir,
        targetPath: $doc.path,
        maxResults: 150,
      });
    } catch (e) {
      err = String(e);
      hits = [];
    } finally {
      loading = false;
    }
  }

  async function expandToParent() {
    if (!activeDir || !isTauri) return;
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const p = await invoke<string | null>("parent_dir", { path: activeDir });
      if (p) {
        customScopeDir = p;
        await scanBacklinks();
      }
    } catch {
      /* ignore */
    }
  }
</script>

<div class="bl-pane">
  <div class="bl-head">
    <span class="bl-scope" title={activeDir ?? ""}>{activeDir ?? tr("search.noDir")}</span>
    {#if activeDir}
      <button type="button" class="bl-btn" on:click={() => openBrainHub("graph")} title="打开知识图谱与断链体检 (Ctrl+Shift+K)">🕸️ 图谱</button>
      <button type="button" class="bl-btn" on:click={expandToParent} title={tr("search.upScope")}>⬆</button>
      <button type="button" class="bl-btn" on:click={() => void scanBacklinks()} title="刷新反链">↻</button>
    {/if}
  </div>

  <div class="bl-body">
    {#if !$doc.path}
      <div class="bl-empty">打开已保存的 Markdown 文档后，可查看引用它的 `[[双向链接]]` 与普通链接。</div>
    {:else if loading}
      <div class="bl-empty">{tr("search.searching")}</div>
    {:else if err}
      <div class="bl-empty err">{err}</div>
    {:else if hits.length === 0}
      <div class="bl-empty">当前目录下暂无引用此文档的笔记。</div>
    {:else}
      <div class="bl-count">共找到 {hits.length} 处反向引用</div>
      {#each hits as h (`${h.path}:${h.line}`)}
        <button
          type="button"
          class="bl-item"
          on:click={() => onOpenHit(h.path, Math.max(0, h.line - 1))}
          title={`${h.rel_path}:${h.line}`}
        >
          <div class="bl-item-top">
            <span class="bl-title">{h.title}</span>
            <span class="bl-kind">{h.kind === "wikilink" ? "[[双链]]" : "链接"}</span>
          </div>
          <div class="bl-meta">{h.rel_path} · 第 {h.line} 行</div>
          <div class="bl-snippet">{h.snippet}</div>
        </button>
      {/each}
    {/if}
  </div>
</div>

<style>
  .bl-pane {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
    font-size: 12px;
  }
  .bl-head {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 0.4rem 0.6rem;
    border-bottom: 1px solid var(--border-soft);
    background: var(--bg-soft);
  }
  .bl-scope {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--fg-muted);
    font-size: 11px;
  }
  .bl-btn {
    padding: 1px 6px;
    border-radius: 4px;
    border: 1px solid var(--border-soft);
    background: var(--bg);
    color: var(--fg-soft);
    cursor: pointer;
    font-size: 11.5px;
    flex-shrink: 0;
  }
  .bl-btn:hover {
    border-color: var(--accent);
    color: var(--accent);
  }
  .bl-body {
    flex: 1;
    overflow-y: auto;
    padding: 0.35rem 0;
  }
  .bl-empty {
    padding: 0.85rem 0.8rem;
    color: var(--fg-muted);
    line-height: 1.5;
  }
  .bl-empty.err {
    color: var(--danger);
  }
  .bl-count {
    padding: 0.25rem 0.75rem 0.4rem;
    font-size: 11px;
    color: var(--fg-muted);
  }
  .bl-item {
    display: flex;
    flex-direction: column;
    gap: 2px;
    width: 100%;
    text-align: left;
    padding: 0.45rem 0.75rem;
    border-bottom: 1px solid var(--border-soft);
    cursor: pointer;
  }
  .bl-item:hover {
    background: var(--bg-soft);
  }
  .bl-item-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }
  .bl-title {
    font-weight: 600;
    color: var(--fg);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .bl-kind {
    padding: 0 4px;
    border-radius: 3px;
    background: var(--accent-soft);
    color: var(--accent);
    font-size: 10.5px;
    flex-shrink: 0;
  }
  .bl-meta {
    font-size: 11px;
    color: var(--fg-muted);
  }
  .bl-snippet {
    font-size: 11.5px;
    color: var(--fg-soft);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
