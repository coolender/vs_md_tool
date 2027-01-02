<script lang="ts">
  import { onMount, onDestroy, tick } from "svelte";
  import { isTauri, isMobile, isContentUri } from "../tauri/fs.ts";
  import { openDocumentFromPath } from "../formats/loader.ts";
  import { getFormatIcon, isFileTreeDocPath } from "../formats/detector.ts";
  import { pushRecent } from "../stores/recent.ts";
  import { doc, openFileInTab, syncTabsAfterRename, syncTabsAfterDelete } from "../stores/doc.ts";
  import { libraryDirStore, initLibraryVault, libraryRevision } from "../mobile/libraryVault.ts";
  import { isCodeFilePath, openCodePeek } from "../ai/codePeek.ts";
  import { t, tr } from "../i18n/index.ts";
  import {
    ancestorDirsBetween,
    flattenVisibleTree,
    isPathInsideDir,
    joinTreePath,
    normalizeTreePath,
    parentOfTreePath,
    sameTreePath,
    type FlatTreeNode,
    type TreeDirEntry,
  } from "./fileTreeModel.ts";

  let root = "";
  let childrenMap: Record<string, TreeDirEntry[]> = {};
  let expandedSet = new Set<string>();
  let loadingSet = new Set<string>();
  let loadingRoot = false;
  let error = "";
  let showCodeFiles = true;
  let filterQuery = "";
  let deepHits: { path: string; rel_path: string; title: string; is_code: boolean }[] = [];
  let deepSearching = false;
  let filterTimer: ReturnType<typeof setTimeout> | null = null;
  let lastAutoDocPath = "";
  let lastLibRev = 0;

  // 右键菜单状态
  let ctxMenu: {
    x: number;
    y: number;
    targetPath: string;
    targetName: string;
    isDir: boolean;
    isRootBlank: boolean;
  } | null = null;

  // 内联输入弹窗（新建笔记 / 新建文件夹 / 重命名）
  let dialog: {
    kind: "new-note" | "new-folder" | "rename";
    parentDir: string;
    oldPath: string;
    value: string;
    error: string;
    busy: boolean;
  } | null = null;
  let dialogInputEl: HTMLInputElement | null = null;

  // 删除二次确认
  let deleteConfirm: {
    path: string;
    name: string;
    isDir: boolean;
    busy: boolean;
    error: string;
  } | null = null;

  async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
    const { invoke: fn } = await import("@tauri-apps/api/core");
    return fn<T>(cmd, args);
  }

  function normalizeDirEntry(raw: { name: string; isDir?: boolean; is_dir?: boolean; size?: number }): TreeDirEntry {
    return {
      name: raw.name,
      isDir: Boolean(raw.isDir ?? raw.is_dir),
      size: Number(raw.size ?? 0),
    };
  }

  function currentDocDir(): string {
    if (!$doc.path || isContentUri($doc.path)) return "";
    return parentOfTreePath($doc.path);
  }

  async function openLibraryRoot() {
    const dir = $libraryDirStore || (await initLibraryVault());
    if (dir) await loadRoot(dir);
  }

  function shortName(path: string): string {
    if (!path) return "";
    const i = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
    return i >= 0 ? path.slice(i + 1) : path;
  }

  async function loadDirEntries(dirPath: string): Promise<TreeDirEntry[]> {
    if (!isTauri || !dirPath) return [];
    const key = normalizeTreePath(dirPath);
    loadingSet = new Set(loadingSet).add(key);
    try {
      const raw = await invoke<{ name: string; isDir?: boolean; is_dir?: boolean; size?: number }[]>(
        "list_dir",
        { path: dirPath },
      );
      const list = raw.map(normalizeDirEntry);
      childrenMap = { ...childrenMap, [key]: list };
      return list;
    } finally {
      const next = new Set(loadingSet);
      next.delete(key);
      loadingSet = next;
    }
  }

  async function loadRoot(path: string) {
    if (!isTauri || !path) return;
    loadingRoot = true;
    error = "";
    try {
      childrenMap = {};
      expandedSet = new Set();
      root = path;
      await loadDirEntries(path);
    } catch (e) {
      error = String(e);
      childrenMap = {};
    } finally {
      loadingRoot = false;
    }
  }

  async function refreshTree() {
    if (!root) return;
    const dirsToReload = [root];
    for (const [k, _v] of Object.entries(childrenMap)) {
      if (expandedSet.has(k)) {
        const matchKey = k;
        if (matchKey !== normalizeTreePath(root)) dirsToReload.push(matchKey);
      }
    }
    error = "";
    for (const d of dirsToReload) {
      try {
        await loadDirEntries(d);
      } catch {
        /* 跳过已移动或无权目录 */
      }
    }
    if (filterQuery.trim()) scheduleDeepFilter(filterQuery);
  }

  async function refreshParentDir(dirPath: string) {
    const key = normalizeTreePath(dirPath);
    if (!key) return;
    try {
      await loadDirEntries(dirPath);
    } catch {
      /* ignore */
    }
  }

  async function toggleFolder(node: FlatTreeNode) {
    const key = normalizeTreePath(node.fullPath);
    const next = new Set(expandedSet);
    if (next.has(key)) {
      next.delete(key);
      expandedSet = next;
      return;
    }
    next.add(key);
    expandedSet = next;
    if (!childrenMap[key]) {
      try {
        await loadDirEntries(node.fullPath);
      } catch {
        /* ignore */
      }
    }
  }

  async function openEntryNode(node: FlatTreeNode) {
    if (node.isDir) {
      await toggleFolder(node);
      return;
    }
    await openFileByPath(node.fullPath, node.name);
  }

  async function openFileByPath(full: string, fileName: string) {
    if (isFileTreeDocPath(fileName)) {
      try {
        const opened = await openDocumentFromPath(full);
        if (opened) pushRecent(full);
      } catch (err) {
        alert(`${tr("filetree.openFailed")}\n${String(err)}`);
      }
      return;
    }
    if (isCodeFilePath(fileName)) {
      await openCodePeek(full, $doc.path, root ? [root] : []);
    }
  }

  async function goUp() {
    if (!root) return;
    try {
      const parent = await invoke<string | null>("parent_dir", { path: root });
      if (parent && parent !== root) {
        const prevRoot = root;
        await loadRoot(parent);
        const key = normalizeTreePath(prevRoot);
        expandedSet = new Set(expandedSet).add(key);
        await loadDirEntries(prevRoot).catch(() => {});
      }
    } catch {
      /* 顶层 */
    }
  }

  function scheduleDeepFilter(raw: string) {
    if (filterTimer) clearTimeout(filterTimer);
    const q = raw.trim();
    if (!q || !root || !isTauri) {
      deepHits = [];
      deepSearching = false;
      return;
    }
    filterTimer = setTimeout(async () => {
      deepSearching = true;
      try {
        const files = await invoke<{ path: string; rel_path: string; title: string; is_code: boolean }[]>(
          "list_workspace_files",
          { dir: root, includeCode: showCodeFiles, maxFiles: 600 },
        );
        const ql = q.toLowerCase();
        deepHits = files
          .filter((f) => f.rel_path.toLowerCase().includes(ql) || f.title.toLowerCase().includes(ql))
          .slice(0, 60);
      } catch {
        deepHits = [];
      } finally {
        deepSearching = false;
      }
    }, 200);
  }

  $: scheduleDeepFilter(filterQuery);

  $: flatNodes = flattenVisibleTree({
    root,
    childrenMap,
    expandedSet,
    loadingSet,
    showCodeFiles,
    filterQuery,
    isDocName: isFileTreeDocPath,
    isCodeName: isCodeFilePath,
  });

  $: renderedPathsSet = new Set(flatNodes.map((n) => normalizeTreePath(n.fullPath)));
  $: extraDeepHits = filterQuery.trim()
    ? deepHits.filter((h) => !renderedPathsSet.has(normalizeTreePath(h.path)))
    : [];

  // 上下文菜单
  function openContextMenu(e: MouseEvent, node: FlatTreeNode | null) {
    if (isMobile || !root) return;
    e.preventDefault();
    e.stopPropagation();
    const x = Math.min(window.innerWidth - 170, Math.max(8, e.clientX));
    const y = Math.min(window.innerHeight - 190, Math.max(8, e.clientY));
    if (node) {
      ctxMenu = {
        x,
        y,
        targetPath: node.fullPath,
        targetName: node.name,
        isDir: node.isDir,
        isRootBlank: false,
      };
    } else {
      ctxMenu = {
        x,
        y,
        targetPath: root,
        targetName: shortName(root),
        isDir: true,
        isRootBlank: true,
      };
    }
  }

  function closeOverlays() {
    ctxMenu = null;
  }

  async function openDialog(kind: "new-note" | "new-folder" | "rename", parentDir: string, oldPath = "", initial = "") {
    ctxMenu = null;
    deleteConfirm = null;
    dialog = { kind, parentDir, oldPath, value: initial, error: "", busy: false };
    await tick();
    dialogInputEl?.focus();
    if (kind === "rename" && dialogInputEl) {
      const dotIdx = initial.lastIndexOf(".");
      dialogInputEl.setSelectionRange(0, dotIdx > 0 ? dotIdx : initial.length);
    }
  }

  function askDelete(path: string, name: string, isDir: boolean) {
    ctxMenu = null;
    dialog = null;
    deleteConfirm = { path, name, isDir, busy: false, error: "" };
  }

  async function submitDialog() {
    if (!dialog || dialog.busy) return;
    let name = dialog.value.trim();
    if (!name) {
      dialog = { ...dialog, error: "名称不能为空" };
      return;
    }
    if (/[<>:"/\\|?*]/.test(name)) {
      dialog = { ...dialog, error: "名称不能包含非法字符 <>:\"/\\|?*" };
      return;
    }
    dialog = { ...dialog, busy: true, error: "" };
    try {
      if (dialog.kind === "new-note") {
        if (!name.includes(".")) name = `${name}.md`;
        const target = joinTreePath(dialog.parentDir, name);
        const initial = `# ${name.replace(/\.[^.]+$/, "")}\n\n`;
        await invoke<string>("create_note_file", { path: target, content: initial });
        const expandKey = normalizeTreePath(dialog.parentDir);
        if (!sameTreePath(dialog.parentDir, root)) {
          expandedSet = new Set(expandedSet).add(expandKey);
        }
        await refreshParentDir(dialog.parentDir);
        openFileInTab(target, initial);
        pushRecent(target);
      } else if (dialog.kind === "new-folder") {
        const target = joinTreePath(dialog.parentDir, name);
        await invoke<string>("create_dir_entry", { path: target });
        const expandKey = normalizeTreePath(dialog.parentDir);
        if (!sameTreePath(dialog.parentDir, root)) {
          expandedSet = new Set(expandedSet).add(expandKey);
        }
        await refreshParentDir(dialog.parentDir);
      } else if (dialog.kind === "rename") {
        const target = joinTreePath(dialog.parentDir, name);
        await invoke<string>("rename_fs_entry", { oldPath: dialog.oldPath, newPath: target });
        syncTabsAfterRename(dialog.oldPath, target);
        await refreshParentDir(dialog.parentDir);
        if (sameTreePath(dialog.oldPath, root)) {
          root = target;
        }
      }
      dialog = null;
    } catch (e) {
      if (dialog) dialog = { ...dialog, busy: false, error: String(e) };
    }
  }

  async function confirmDeleteEntry() {
    if (!deleteConfirm || deleteConfirm.busy) return;
    deleteConfirm = { ...deleteConfirm, busy: true, error: "" };
    try {
      const target = deleteConfirm.path;
      const parent = parentOfTreePath(target);
      await invoke<boolean>("delete_fs_entry", { path: target });
      syncTabsAfterDelete(target);
      const nextExpanded = new Set(expandedSet);
      nextExpanded.delete(normalizeTreePath(target));
      expandedSet = nextExpanded;
      if (parent) await refreshParentDir(parent);
      deleteConfirm = null;
    } catch (e) {
      if (deleteConfirm) deleteConfirm = { ...deleteConfirm, busy: false, error: String(e) };
    }
  }

  async function revealDocInTree(docPath: string) {
    const ancestors = ancestorDirsBetween(root, docPath);
    if (ancestors.length === 0) return;
    const next = new Set(expandedSet);
    for (const a of ancestors) {
      const key = normalizeTreePath(a);
      next.add(key);
      if (!childrenMap[key]) {
        await loadDirEntries(a).catch(() => {});
      }
    }
    expandedSet = next;
  }

  function handleWindowClick(e: MouseEvent) {
    if (ctxMenu && !(e.target as HTMLElement | null)?.closest(".ft-ctx-menu")) {
      ctxMenu = null;
    }
  }

  onMount(() => {
    const d = currentDocDir();
    if (d && !isMobile) {
      lastAutoDocPath = $doc.path ?? "";
      void loadRoot(d);
    } else if (isTauri) {
      void openLibraryRoot();
    }
  });

  onDestroy(() => {
    if (filterTimer) clearTimeout(filterTimer);
  });

  // 书架导入/同步后自动刷新
  $: if ($libraryRevision !== lastLibRev) {
    lastLibRev = $libraryRevision;
    if (root && $libraryDirStore && sameTreePath(root, $libraryDirStore)) {
      void refreshTree();
    }
  }

  // 文档切换：若仍在当前根目录树内，保持根目录稳定并自动展开祖先文件夹；否则切换根目录
  $: if (isTauri && $doc.path && $doc.path !== lastAutoDocPath) {
    lastAutoDocPath = $doc.path;
    const d = currentDocDir();
    if (d && !isMobile) {
      if (!root || !isPathInsideDir($doc.path, root)) {
        void loadRoot(d);
      } else {
        void revealDocInTree($doc.path);
      }
    } else if (!root && $libraryDirStore) {
      void loadRoot($libraryDirStore);
    }
  }
</script>

<svelte:window on:click={handleWindowClick} on:keydown={(e) => { if (e.key === "Escape") { ctxMenu = null; dialog = null; deleteConfirm = null; } }} />

<!-- svelte-ignore a11y-no-static-element-interactions -->
<div class="filetree" on:contextmenu={(e) => openContextMenu(e, null)}>
    <div class="tree-head">
      <button type="button" class="tool-btn" on:click={() => void openLibraryRoot()} disabled={!isTauri} title="切换到内置书架 Vault 目录">📚</button>
      <button type="button" class="tool-btn" on:click={goUp} disabled={!root || isMobile} title={tr("filetree.up")}>↑</button>
      <span class="path" title={root}>{shortName(root) || tr("filetree.browse")}</span>
      <button
        type="button"
        class="tool-btn"
        disabled={!root}
        on:click={() => void openDialog("new-note", root)}
        title={tr("filetree.newNote")}
      >+📄</button>
      <button
        type="button"
        class="tool-btn"
        disabled={!root}
        on:click={() => void openDialog("new-folder", root)}
        title={tr("filetree.newFolder")}
      >+📁</button>
      <button
        type="button"
        class="tool-btn"
        disabled={!root}
        on:click={() => void refreshTree()}
        title={tr("filetree.refresh")}
      >↻</button>
      <button
        type="button"
        class="code-toggle"
        class:active={showCodeFiles}
        on:click={() => (showCodeFiles = !showCodeFiles)}
        title={tr("filetree.toggleCode")}
      >&lt;/&gt;</button>
    </div>

    {#if root}
      <div class="filter-row">
        <input
          type="text"
          class="tree-filter"
          bind:value={filterQuery}
          placeholder={tr("filetree.filter")}
          aria-label={tr("filetree.filter")}
        />
        {#if filterQuery}
          <button
            type="button"
            class="filter-clear"
            on:click={() => (filterQuery = "")}
            title="清空过滤"
          >×</button>
        {/if}
      </div>
    {/if}

    {#if dialog}
      <div class="ft-inline-box" on:click|stopPropagation on:keydown|stopPropagation>
        <div class="ft-box-title">
          {dialog.kind === "new-note"
            ? tr("filetree.newNote")
            : dialog.kind === "new-folder"
              ? tr("filetree.newFolder")
              : tr("filetree.rename")}
        </div>
        <form on:submit|preventDefault={() => void submitDialog()}>
          <input
            type="text"
            class="ft-box-input"
            bind:this={dialogInputEl}
            bind:value={dialog.value}
            placeholder={dialog.kind === "new-folder" ? "输入文件夹名" : "输入名称（默认 .md）"}
          />
          {#if dialog.error}
            <div class="ft-box-err">{dialog.error}</div>
          {/if}
          <div class="ft-box-actions">
            <button type="submit" class="ft-btn primary" disabled={dialog.busy}>确定</button>
            <button type="button" class="ft-btn" on:click={() => (dialog = null)}>取消</button>
          </div>
        </form>
      </div>
    {/if}

    {#if deleteConfirm}
      <div class="ft-inline-box danger" on:click|stopPropagation on:keydown|stopPropagation>
        <div class="ft-box-title">确认删除{deleteConfirm.isDir ? "文件夹" : "文件"}</div>
        <div class="ft-box-desc">
          确定永久删除 <b>{deleteConfirm.name}</b>{deleteConfirm.isDir ? " 及其全部子内容" : ""}？
        </div>
        {#if deleteConfirm.error}
          <div class="ft-box-err">{deleteConfirm.error}</div>
        {/if}
        <div class="ft-box-actions">
          <button type="button" class="ft-btn danger" disabled={deleteConfirm.busy} on:click={() => void confirmDeleteEntry()}>确认删除</button>
          <button type="button" class="ft-btn" on:click={() => (deleteConfirm = null)}>取消</button>
        </div>
      </div>
    {/if}

    {#if loadingRoot}
      <div class="empty">{$t("filetree.loading")}</div>
    {:else if error}
      <div class="empty">{$t("filetree.readFailed")}</div>
    {:else if flatNodes.length === 0 && extraDeepHits.length === 0}
      <div class="empty">
        {#if deepSearching}
          {$t("filetree.loading")}
        {:else if filterQuery.trim()}
          未匹配到文件
        {:else}
          {$t("filetree.empty")}
        {/if}
      </div>
    {:else}
      {#each flatNodes as node (node.fullPath)}
        {@const active = Boolean($doc.path && sameTreePath($doc.path, node.fullPath))}
        <button
          type="button"
          class="entry {node.isDir ? 'dir' : 'file'}"
          class:active
          style="padding-left: {8 + node.depth * 14}px;"
          on:click={() => void openEntryNode(node)}
          on:contextmenu={(e) => openContextMenu(e, node)}
          title={!node.isDir && !isFileTreeDocPath(node.name) && isCodeFilePath(node.name) ? `${node.name}（点击速览源码 / Diff / Blame）` : node.fullPath}
        >
          <span class="twist">{node.isDir ? (node.loading ? "…" : node.expanded ? "▾" : "▸") : ""}</span>
          <span class="icon">
            {node.isDir
              ? node.expanded
                ? "📂"
                : "📁"
              : isFileTreeDocPath(node.name)
                ? getFormatIcon(node.name)
                : isCodeFilePath(node.name)
                  ? "🧩"
                  : "📄"}
          </span>
          <span class="name">{node.name}</span>
        </button>
      {/each}

      {#if extraDeepHits.length > 0}
        <div class="deep-sep">子目录匹配 ({extraDeepHits.length})</div>
        {#each extraDeepHits as hit (hit.path)}
          {@const hitName = shortName(hit.path)}
          <button
            type="button"
            class="entry file deep-hit"
            class:active={Boolean($doc.path && sameTreePath($doc.path, hit.path))}
            on:click={() => void openFileByPath(hit.path, hitName)}
            title={hit.path}
          >
            <span class="twist"></span>
            <span class="icon">{isFileTreeDocPath(hitName) ? getFormatIcon(hitName) : "🧩"}</span>
            <span class="name">{hit.rel_path}</span>
          </button>
        {/each}
      {/if}
    {/if}
</div>

{#if ctxMenu}
  <div
    class="ft-ctx-menu"
    role="menu"
    tabindex="-1"
    style="left: {ctxMenu.x}px; top: {ctxMenu.y}px;"
    on:click|stopPropagation
    on:keydown={(e) => { if (e.key === "Escape") closeOverlays(); }}
  >
    <button
      type="button"
      class="ft-ctx-item"
      role="menuitem"
      on:click={() => void openDialog("new-note", ctxMenu!.isDir ? ctxMenu!.targetPath : parentOfTreePath(ctxMenu!.targetPath))}
    >📄 {tr("filetree.newNote")}</button>
    <button
      type="button"
      class="ft-ctx-item"
      role="menuitem"
      on:click={() => void openDialog("new-folder", ctxMenu!.isDir ? ctxMenu!.targetPath : parentOfTreePath(ctxMenu!.targetPath))}
    >📁 {tr("filetree.newFolder")}</button>
    {#if !ctxMenu.isRootBlank}
      {#if ctxMenu.isDir}
        <button
          type="button"
          class="ft-ctx-item"
          role="menuitem"
          on:click={() => {
            const p = ctxMenu!.targetPath;
            ctxMenu = null;
            void loadRoot(p);
          }}
        >📌 设为当前根目录</button>
      {/if}
      <div class="ft-ctx-sep"></div>
      <button
        type="button"
        class="ft-ctx-item"
        role="menuitem"
        on:click={() => void openDialog("rename", parentOfTreePath(ctxMenu!.targetPath), ctxMenu!.targetPath, ctxMenu!.targetName)}
      >✏️ {tr("filetree.rename")}</button>
      <button
        type="button"
        class="ft-ctx-item danger"
        role="menuitem"
        on:click={() => askDelete(ctxMenu!.targetPath, ctxMenu!.targetName, ctxMenu!.isDir)}
      >🗑 {tr("filetree.delete")}</button>
    {/if}
  </div>
{/if}

<style>
  .filetree {
    height: 100%;
    overflow-y: auto;
    padding: 0 0 0.6rem;
    font-size: 12.5px;
    position: relative;
  }
  .tree-head {
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 0.3rem 0.45rem;
    position: sticky;
    top: 0;
    z-index: 3;
    background: var(--bg);
    border-bottom: 1px solid var(--border-soft);
  }
  .tool-btn {
    min-width: 20px;
    height: 20px;
    padding: 0 3px;
    border-radius: 3px;
    color: var(--fg-muted);
    font-size: 11px;
    cursor: pointer;
    flex-shrink: 0;
  }
  .tool-btn:hover:not(:disabled) {
    background: var(--bg-soft);
    color: var(--fg);
  }
  .tool-btn:disabled {
    opacity: 0.3;
    cursor: default;
  }
  .path {
    flex: 1;
    min-width: 0;
    font-size: 11px;
    color: var(--fg-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    padding: 0 2px;
  }
  .filter-row {
    position: sticky;
    top: 29px;
    z-index: 2;
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 4px 6px;
    background: var(--bg);
    border-bottom: 1px solid var(--border-soft);
  }
  .tree-filter {
    flex: 1;
    min-width: 0;
    height: 22px;
    padding: 0 6px;
    border-radius: 4px;
    border: 1px solid var(--border-soft);
    background: var(--bg-soft);
    color: var(--fg);
    font-size: 11.5px;
  }
  .tree-filter:focus {
    outline: none;
    border-color: var(--accent);
  }
  .filter-clear {
    width: 18px;
    height: 18px;
    border-radius: 3px;
    font-size: 12px;
    color: var(--fg-muted);
    cursor: pointer;
  }
  .filter-clear:hover {
    background: var(--bg-soft);
    color: var(--fg);
  }
  .empty {
    padding: 0.6rem 0.8rem;
    color: var(--fg-muted);
    font-size: 12px;
  }
  .entry {
    display: flex;
    align-items: center;
    gap: 4px;
    width: 100%;
    text-align: left;
    padding: 0.24rem 0.6rem;
    color: var(--fg-soft);
    border-radius: 0;
    cursor: pointer;
  }
  .entry:hover {
    background: var(--bg-soft);
    color: var(--fg);
  }
  .entry.active {
    background: var(--accent-soft);
    color: var(--accent);
    font-weight: 500;
  }
  .entry.dir {
    color: var(--fg);
    font-weight: 500;
  }
  .twist {
    width: 11px;
    flex-shrink: 0;
    font-size: 10px;
    color: var(--fg-muted);
    text-align: center;
  }
  .icon {
    width: 15px;
    flex-shrink: 0;
    font-size: 12.5px;
  }
  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .deep-sep {
    padding: 6px 10px 2px;
    font-size: 10.5px;
    color: var(--fg-muted);
    border-top: 1px dashed var(--border-soft);
    margin-top: 4px;
  }
  .code-toggle {
    padding: 0 4px;
    height: 19px;
    border-radius: 3px;
    font-size: 10px;
    font-family: var(--font-mono, monospace);
    color: var(--fg-muted);
    border: 1px solid transparent;
    cursor: pointer;
    flex-shrink: 0;
  }
  .code-toggle.active {
    color: var(--accent);
    border-color: color-mix(in srgb, var(--accent) 45%, transparent);
    background: color-mix(in srgb, var(--accent) 10%, transparent);
  }
  .ft-inline-box {
    margin: 6px;
    padding: 7px 8px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--bg-elevated);
    box-shadow: var(--shadow);
  }
  .ft-inline-box.danger {
    border-color: color-mix(in srgb, #cf222e 55%, var(--border));
  }
  .ft-box-title {
    font-size: 11.5px;
    font-weight: 600;
    margin-bottom: 5px;
  }
  .ft-box-desc {
    font-size: 11.5px;
    color: var(--fg-soft);
    margin-bottom: 6px;
    word-break: break-all;
  }
  .ft-box-input {
    width: 100%;
    height: 24px;
    padding: 0 6px;
    border-radius: 4px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--fg);
    font-size: 12px;
    box-sizing: border-box;
  }
  .ft-box-err {
    margin-top: 4px;
    font-size: 11px;
    color: #cf222e;
  }
  .ft-box-actions {
    display: flex;
    justify-content: flex-end;
    gap: 5px;
    margin-top: 6px;
  }
  .ft-btn {
    padding: 2px 8px;
    height: 22px;
    border-radius: 4px;
    border: 1px solid var(--border);
    background: var(--bg-soft);
    color: var(--fg);
    font-size: 11px;
    cursor: pointer;
  }
  .ft-btn.primary {
    background: var(--accent);
    border-color: var(--accent);
    color: #fff;
  }
  .ft-btn.danger {
    background: #cf222e;
    border-color: #cf222e;
    color: #fff;
  }
  .ft-ctx-menu {
    position: fixed;
    z-index: 300;
    min-width: 152px;
    padding: 4px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: 7px;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.22);
    display: flex;
    flex-direction: column;
    gap: 1px;
  }
  .ft-ctx-item {
    text-align: left;
    padding: 5px 8px;
    border-radius: 4px;
    font-size: 12px;
    color: var(--fg);
    cursor: pointer;
  }
  .ft-ctx-item:hover {
    background: var(--bg-soft);
  }
  .ft-ctx-item.danger {
    color: #cf222e;
  }
  .ft-ctx-sep {
    height: 1px;
    margin: 3px 4px;
    background: var(--border-soft);
  }
</style>
