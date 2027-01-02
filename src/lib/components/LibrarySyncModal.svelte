<script lang="ts">
  import { onMount, onDestroy } from "svelte";
  import {
    libraryModalState,
    closeLibraryModal,
    isMobileShell,
    type LibraryModalTab,
  } from "../mobile/store.ts";
  import {
    libraryDirStore,
    libraryItemsStore,
    initLibraryVault,
    refreshLibraryItems,
    importActiveTabToLibrary,
    isPathInLibrary,
    bumpLibraryRevision,
    type LibraryItem,
  } from "../mobile/libraryVault.ts";
  import {
    WEBDAV_PRESETS,
    defaultWebDavConfig,
    isValidWebDavUrl,
    loadWebDavConfig,
    saveWebDavConfig,
    testWebDavConnection,
    runWebDavSync,
    type WebDavConfig,
    type WebDavSyncSummary,
    type WebDavTestResult,
  } from "../mobile/webdavSync.ts";
  import { doc, openFileInTab, syncTabsAfterDelete } from "../stores/doc.ts";
  import { openDocumentFromPath } from "../formats/loader.ts";
  import { getSavedBookProgress, ensureProgressLoaded } from "../formats/bookStore.ts";
  import { getFormatIcon, isEbookPath, getFileExt } from "../formats/detector.ts";
  import { pushRecent } from "../stores/recent.ts";
  import { openBrainHub } from "../brain/store.ts";
  import { isTauri, pickDocumentForOpen } from "../tauri/fs.ts";

  interface LanDropInfo {
    running: boolean;
    port: number;
    token: string;
    urls: string[];
    primaryUrl: string;
    sharedCount: number;
    receivedCount: number;
    expiresAtMs: number;
  }

  let activeTab: LibraryModalTab = "shelf";
  let searchQuery = "";
  let filterGroup: "all" | "ebooks" | "notes" | "other" = "all";
  let busy = false;
  let toastMsg = "";
  let toastTimer: ReturnType<typeof setTimeout> | null = null;
  let deleteTarget: LibraryItem | null = null;
  let newNoteName = "";
  let showNewNote = false;

  // LAN Drop state
  let dropInfo: LanDropInfo = {
    running: false,
    port: 0,
    token: "",
    urls: [],
    primaryUrl: "",
    sharedCount: 0,
    receivedCount: 0,
    expiresAtMs: 0,
  };
  let selectedUrl = "";
  let qrSvgHtml = "";
  let peerUrlInput = "";
  let recentReceived: LibraryItem[] = [];
  let unlistenReceived: (() => void) | null = null;

  // WebDAV state
  let davConfig: WebDavConfig = defaultWebDavConfig();
  let davTestResult: WebDavTestResult | null = null;
  let davSummary: WebDavSyncSummary | null = null;
  let davError = "";

  function toast(msg: string) {
    toastMsg = msg;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastMsg = "";
      toastTimer = null;
    }, 3000);
  }

  async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
    const { invoke: fn } = await import("@tauri-apps/api/core");
    return fn<T>(cmd, args);
  }

  function formatSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  function formatTime(ms: number): string {
    if (!ms) return "";
    const d = new Date(ms);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getMonth() + 1}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  $: canImportCurrent =
    isTauri && !isPathInLibrary($doc.path, $libraryDirStore);

  $: filteredItems = $libraryItemsStore.filter((item) => {
    const ext = item.ext.toLowerCase();
    if (filterGroup === "ebooks" && !isEbookPath(item.name) && ext !== "txt" && ext !== "pdf") {
      return false;
    }
    if (filterGroup === "notes" && !["md", "markdown", "mdx"].includes(ext)) {
      return false;
    }
    if (
      filterGroup === "other" &&
      (isEbookPath(item.name) || ["md", "markdown", "mdx", "txt", "pdf"].includes(ext))
    ) {
      return false;
    }
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return item.title.toLowerCase().includes(q) || item.relPath.toLowerCase().includes(q);
  });

  async function renderQr(url: string) {
    if (!url) {
      qrSvgHtml = "";
      return;
    }
    try {
      const { renderQrSvg } = await import("../mobile/qrSvg.ts");
      qrSvgHtml = renderQrSvg(url, { ecc: "M", pixelSize: 220, margin: 3 });
    } catch (e) {
      qrSvgHtml = "";
      toast(`二维码生成失败: ${String(e)}`);
    }
  }

  async function loadLanStatus() {
    if (!isTauri) return;
    try {
      const st = await invoke<LanDropInfo>("lan_drop_status");
      dropInfo = st;
      if (st.running && st.urls.length > 0) {
        if (!selectedUrl || !st.urls.includes(selectedUrl)) {
          selectedUrl = st.primaryUrl || st.urls[0];
        }
        await renderQr(selectedUrl);
      } else {
        qrSvgHtml = "";
      }
    } catch {
      /* ignore */
    }
  }

  async function startLanDrop() {
    if (!isTauri || busy) return;
    busy = true;
    try {
      const sharedPaths = $doc.path && !/^content:\/\//i.test($doc.path) ? [$doc.path] : [];
      const info = await invoke<LanDropInfo>("lan_drop_start", { sharedPaths });
      dropInfo = info;
      selectedUrl = info.primaryUrl || info.urls[0] || "";
      await renderQr(selectedUrl);
      toast("局域网传书已开启，请用手机扫码直传");
    } catch (e) {
      toast(`开启失败: ${String(e)}`);
    } finally {
      busy = false;
    }
  }

  async function stopLanDrop() {
    if (!isTauri || busy) return;
    busy = true;
    try {
      await invoke<boolean>("lan_drop_stop");
      dropInfo = {
        running: false,
        port: 0,
        token: "",
        urls: [],
        primaryUrl: "",
        sharedCount: 0,
        receivedCount: 0,
        expiresAtMs: 0,
      };
      qrSvgHtml = "";
      toast("局域网传书已关闭");
    } finally {
      busy = false;
    }
  }

  async function copyUrl(url: string) {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      toast("已复制局域网传书链接");
    } catch {
      toast("复制失败，请手动选择复制");
    }
  }

  async function pullFromPeer() {
    if (!isTauri || busy) return;
    const url = peerUrlInput.trim();
    if (!url) {
      toast("请先输入桌面端或手机端的传书链接");
      return;
    }
    busy = true;
    try {
      const imported = await invoke<LibraryItem[]>("lan_drop_pull_to_library", {
        peerUrl: url,
        fileIds: null,
      });
      await refreshLibraryItems();
      bumpLibraryRevision();
      recentReceived = [...imported, ...recentReceived].slice(0, 10);
      toast(`已拉取并收入书架 ${imported.length} 个文件`);
    } catch (e) {
      toast(`拉取失败: ${String(e)}`);
    } finally {
      busy = false;
    }
  }

  async function pushActiveToPeer() {
    if (!isTauri || busy) return;
    const url = peerUrlInput.trim();
    if (!url) {
      toast("请先输入对方传书链接");
      return;
    }
    if (!$doc.path || /^content:\/\//i.test($doc.path)) {
      toast("请先将当前文档收入书架或保存至本地后再推送");
      return;
    }
    busy = true;
    try {
      const sent = await invoke<number>("lan_drop_push_to_peer", {
        peerUrl: url,
        filePaths: [$doc.path],
      });
      toast(`已推送 ${sent} 个文件到对方书架`);
    } catch (e) {
      toast(`推送失败: ${String(e)}`);
    } finally {
      busy = false;
    }
  }

  async function handleImportExternalFile() {
    if (!isTauri || busy) return;
    busy = true;
    try {
      const picked = await pickDocumentForOpen();
      if (!picked) return;
      if (/^content:\/\//i.test(picked.path) || /^file:\/\//i.test(picked.path)) {
        const opened = await openDocumentFromPath(picked.path);
        if (opened) {
          const item = await importActiveTabToLibrary(opened);
          if (item) toast(`已导入书架：${item.name}`);
        }
      } else {
        const item = await invoke<LibraryItem>("library_import_file", {
          sourcePath: picked.path,
          subDir: null,
          overwrite: false,
        });
        await refreshLibraryItems();
        bumpLibraryRevision();
        toast(`已导入书架：${item.name}`);
      }
    } catch (e) {
      toast(`导入失败: ${String(e)}`);
    } finally {
      busy = false;
    }
  }

  async function handleImportCurrentDoc() {
    if (!isTauri || busy) return;
    busy = true;
    try {
      const item = await importActiveTabToLibrary();
      if (item) toast(`已收入书架：${item.name}`);
    } catch (e) {
      toast(`收入书架失败: ${String(e)}`);
    } finally {
      busy = false;
    }
  }

  async function handleCreateLibraryNote() {
    if (!isTauri || busy) return;
    let name = newNoteName.trim();
    if (!name) return;
    if (!getFileExt(name)) name += ".md";
    const libDir = $libraryDirStore || (await initLibraryVault());
    const target = `${libDir.replace(/[\\/]+$/, "")}/${name}`;
    const initial = `# ${name.replace(/\.[^.]+$/, "")}\n\n`;
    busy = true;
    try {
      await invoke<string>("create_note_file", { path: target, content: initial });
      newNoteName = "";
      showNewNote = false;
      await refreshLibraryItems();
      bumpLibraryRevision();
      openFileInTab(target, initial);
      pushRecent(target);
      closeLibraryModal();
    } catch (e) {
      toast(`新建失败: ${String(e)}`);
    } finally {
      busy = false;
    }
  }

  async function openShelfItem(item: LibraryItem) {
    try {
      const opened = await openDocumentFromPath(item.path);
      if (opened) {
        pushRecent(item.path);
        closeLibraryModal();
      }
    } catch (e) {
      toast(`打开失败: ${String(e)}`);
    }
  }

  async function confirmDeleteShelfItem() {
    if (!deleteTarget || !isTauri || busy) return;
    busy = true;
    try {
      await invoke<boolean>("delete_fs_entry", { path: deleteTarget.path });
      syncTabsAfterDelete(deleteTarget.path);
      deleteTarget = null;
      await refreshLibraryItems();
      bumpLibraryRevision();
      toast("已从书架移除");
    } catch (e) {
      toast(`删除失败: ${String(e)}`);
    } finally {
      busy = false;
    }
  }

  async function handleTestWebDav() {
    if (!isTauri || busy) return;
    if (!isValidWebDavUrl(davConfig.baseUrl)) {
      davError = "请填写合法的 http:// 或 https:// WebDAV 地址";
      return;
    }
    busy = true;
    davError = "";
    davTestResult = null;
    try {
      davTestResult = await testWebDavConnection(davConfig);
    } catch (e) {
      davError = String(e);
    } finally {
      busy = false;
    }
  }

  async function handleSyncWebDav() {
    if (!isTauri || busy) return;
    if (!isValidWebDavUrl(davConfig.baseUrl)) {
      davError = "请填写合法的 http:// 或 https:// WebDAV 地址";
      return;
    }
    busy = true;
    davError = "";
    davSummary = null;
    try {
      davSummary = await runWebDavSync(davConfig);
      toast(`同步完成：上传 ${davSummary.uploaded} · 下载 ${davSummary.downloaded}`);
    } catch (e) {
      davError = String(e);
    } finally {
      busy = false;
    }
  }

  function bookProgressBadge(item: LibraryItem): string {
    if (!isEbookPath(item.name) && item.ext !== "txt") return "";
    const p = getSavedBookProgress(item.path);
    if (!p) return "";
    const pct = Math.round(Math.max(0, Math.min(1, p.scrollRatio)) * 100);
    return `第 ${p.chapterIndex + 1} 章 · ${pct}%`;
  }

  let initRef: object | null = null;
  $: if ($libraryModalState && $libraryModalState !== initRef) {
    initRef = $libraryModalState;
    activeTab = $libraryModalState.tab;
    void ensureProgressLoaded();
    if (isTauri) {
      void initLibraryVault().then(() => refreshLibraryItems());
      void loadLanStatus();
      void loadWebDavConfig().then((cfg) => (davConfig = cfg));
    }
  } else if (!$libraryModalState) {
    initRef = null;
  }

  onMount(async () => {
    if (!isTauri) return;
    try {
      const { listen } = await import("@tauri-apps/api/event");
      unlistenReceived = await listen<LibraryItem>("lan-drop-received", (ev) => {
        if (ev.payload) {
          recentReceived = [ev.payload, ...recentReceived].slice(0, 10);
          dropInfo = { ...dropInfo, receivedCount: dropInfo.receivedCount + 1 };
          void refreshLibraryItems();
          bumpLibraryRevision();
          toast(`📲 已收到传书：${ev.payload.name}`);
        }
      });
    } catch {
      /* ignore */
    }
  });

  onDestroy(() => {
    if (toastTimer) clearTimeout(toastTimer);
    unlistenReceived?.();
  });
</script>

<svelte:window
  on:keydown={(e) => {
    if ($libraryModalState && e.key === "Escape") {
      e.preventDefault();
      closeLibraryModal();
    }
  }}
/>

{#if $libraryModalState}
  <!-- svelte-ignore a11y-click-events-have-key-events, a11y-no-static-element-interactions -->
  <div class="lib-modal-backdrop" class:mobile={$isMobileShell} on:click={closeLibraryModal}>
    <div
      class="lib-modal"
      class:mobile={$isMobileShell}
      role="dialog"
      aria-modal="true"
      aria-label="本地书架与跨端同步"
      tabindex="-1"
      on:click|stopPropagation
    >
      <header class="lm-head">
        <div class="lm-title-wrap">
          <span class="lm-title">📚 本地书架 &amp; 跨端传书同步</span>
          {#if $libraryDirStore}
            <span class="lm-path" title={$libraryDirStore}>{$libraryDirStore}</span>
          {/if}
        </div>
        <button type="button" class="lm-close" on:click={closeLibraryModal} aria-label="关闭">×</button>
      </header>

      <nav class="lm-tabs">
        <button type="button" class:active={activeTab === "shelf"} on:click={() => (activeTab = "shelf")}>
          📚 书架 ({$libraryItemsStore.length})
        </button>
        <button type="button" class:active={activeTab === "landrop"} on:click={() => (activeTab = "landrop")}>
          📲 扫码秒传{#if dropInfo.running} ●{/if}
        </button>
        <button type="button" class:active={activeTab === "webdav"} on:click={() => (activeTab = "webdav")}>
          ☁️ WebDAV 同步
        </button>
      </nav>

      {#if toastMsg}
        <div class="lm-toast">{toastMsg}</div>
      {/if}

      <div class="lm-body">
        {#if !isTauri}
          <div class="lm-empty">请在桌面版或 Android 版 VsMReader 中使用本地书架、局域网扫码传书与 WebDAV 同步。</div>
        {:else if activeTab === "shelf"}
          <div class="lm-toolbar">
            <input
              type="text"
              class="lm-input"
              bind:value={searchQuery}
              placeholder="🔍 搜索书名 / 文件名..."
            />
            <div class="lm-actions">
              <button type="button" class="lm-btn primary" disabled={busy} on:click={handleImportExternalFile}>
                + 导入文件
              </button>
              {#if canImportCurrent}
                <button type="button" class="lm-btn" disabled={busy} on:click={handleImportCurrentDoc}>
                  📥 收入当前文档
                </button>
              {/if}
              <button type="button" class="lm-btn" on:click={() => (showNewNote = !showNewNote)}>
                + 新建笔记
              </button>
              <button
                type="button"
                class="lm-btn"
                on:click={() => {
                  closeLibraryModal();
                  openBrainHub("graph");
                }}
              >🧠 图谱</button>
            </div>
          </div>

          {#if showNewNote}
            <form class="lm-new-row" on:submit|preventDefault={handleCreateLibraryNote}>
              <input
                type="text"
                class="lm-input"
                bind:value={newNoteName}
                placeholder="输入笔记名称（如 读书摘要.md）"
              />
              <button type="submit" class="lm-btn primary" disabled={busy}>创建并打开</button>
            </form>
          {/if}

          <div class="lm-chips">
            <button type="button" class="lm-chip" class:active={filterGroup === "all"} on:click={() => (filterGroup = "all")}>全部</button>
            <button type="button" class="lm-chip" class:active={filterGroup === "ebooks"} on:click={() => (filterGroup = "ebooks")}>电子书 / PDF</button>
            <button type="button" class="lm-chip" class:active={filterGroup === "notes"} on:click={() => (filterGroup = "notes")}>Markdown 笔记</button>
            <button type="button" class="lm-chip" class:active={filterGroup === "other"} on:click={() => (filterGroup = "other")}>其他文档</button>
            <span class="lm-spacer"></span>
            <button type="button" class="lm-mini" on:click={() => void refreshLibraryItems()}>↻ 刷新</button>
          </div>

          {#if deleteTarget}
            <div class="lm-confirm">
              <span>确定从书架永久删除 <b>{deleteTarget.name}</b>？</span>
              <div>
                <button type="button" class="lm-btn danger" disabled={busy} on:click={confirmDeleteShelfItem}>删除</button>
                <button type="button" class="lm-btn" on:click={() => (deleteTarget = null)}>取消</button>
              </div>
            </div>
          {/if}

          <div class="lm-list">
            {#if filteredItems.length === 0}
              <div class="lm-empty">
                书架暂时空空如也。<br />
                点击「+ 导入文件」、「📥 收入当前文档」或切换到「📲 扫码秒传」从手机直传书籍。
              </div>
            {:else}
              {#each filteredItems as item (item.path)}
                {@const badge = bookProgressBadge(item)}
                <div class="lm-item">
                  <button type="button" class="lm-item-main" on:click={() => void openShelfItem(item)}>
                    <span class="lm-ico">{getFormatIcon(item.name)}</span>
                    <div class="lm-item-info">
                      <div class="lm-item-title">{item.title}</div>
                      <div class="lm-item-meta">
                        <span>{item.relPath}</span>
                        <span>· {formatSize(item.size)}</span>
                        {#if item.modifiedMs}<span>· {formatTime(item.modifiedMs)}</span>{/if}
                        {#if badge}<span class="lm-prog">{badge}</span>{/if}
                      </div>
                    </div>
                  </button>
                  <button
                    type="button"
                    class="lm-del"
                    title="从书架删除"
                    aria-label="删除 {item.name}"
                    on:click={() => (deleteTarget = item)}
                  >🗑</button>
                </div>
              {/each}
            {/if}
          </div>
        {:else if activeTab === "landrop"}
          <div class="lm-landrop">
            <section class="lm-card">
              <div class="lm-card-head">
                <h4>接收模式（本机生成二维码，用完即关）</h4>
                {#if dropInfo.running}
                  <button type="button" class="lm-btn danger" disabled={busy} on:click={stopLanDrop}>⏹ 停止服务</button>
                {:else}
                  <button type="button" class="lm-btn primary" disabled={busy} on:click={startLanDrop}>▶ 开启扫码传书</button>
                {/if}
              </div>
              <p class="lm-hint">
                同一 Wi-Fi 下启动临时随机 Token 端口（10 分钟自动关闭，零云服务器）。手机相机/微信扫码即可上传 `.epub / .mobi / .md / .pdf` 直入本机书架，或下载本机书架书籍。
              </p>

              {#if dropInfo.running}
                <div class="lm-qr-grid">
                  <div class="lm-qr-box">
                    {#if qrSvgHtml}
                      {@html qrSvgHtml}
                    {:else}
                      <div class="lm-hint">生成二维码中…</div>
                    {/if}
                  </div>
                  <div class="lm-qr-info">
                    {#if dropInfo.urls.length > 1}
                      <label class="lm-field">
                        <span>选择网卡地址</span>
                        <select
                          class="lm-input"
                          bind:value={selectedUrl}
                          on:change={() => void renderQr(selectedUrl)}
                        >
                          {#each dropInfo.urls as u}
                            <option value={u}>{u}</option>
                          {/each}
                        </select>
                      </label>
                    {/if}
                    <div class="lm-url-box">{selectedUrl}</div>
                    <div class="lm-actions">
                      <button type="button" class="lm-btn" on:click={() => void copyUrl(selectedUrl)}>📋 复制链接</button>
                      <span class="lm-stat">已共享 {dropInfo.sharedCount} 项 · 已接收 {dropInfo.receivedCount} 项</span>
                    </div>
                  </div>
                </div>
              {/if}

              {#if recentReceived.length > 0}
                <div class="lm-received">
                  <div class="lm-subhead">最近接收</div>
                  {#each recentReceived as r (r.path)}
                    <button type="button" class="lm-recv-row" on:click={() => void openShelfItem(r)}>
                      <span>{getFormatIcon(r.name)} {r.name}</span>
                      <span class="lm-open-tag">打开 →</span>
                    </button>
                  {/each}
                </div>
              {/if}
            </section>

            <section class="lm-card">
              <h4>App 直连模式（输入对方 `/d/...` 链接）</h4>
              <p class="lm-hint">手机端 VsMReader 粘贴桌面端显示的链接，可一键把桌面书架拉取到手机，或将当前打开的书推送到对方书架。</p>
              <input
                type="url"
                class="lm-input full"
                bind:value={peerUrlInput}
                placeholder="http://192.168.1.10:12345/d/..."
              />
              <div class="lm-actions" style="margin-top:8px;">
                <button type="button" class="lm-btn primary" disabled={busy} on:click={pullFromPeer}>
                  ⬇ 从对方拉取进书架
                </button>
                <button type="button" class="lm-btn" disabled={busy} on:click={pushActiveToPeer}>
                  ⬆ 推送当前文档到对方
                </button>
              </div>
            </section>
          </div>
        {:else if activeTab === "webdav"}
          <div class="lm-webdav">
            <div class="lm-chips">
              {#each WEBDAV_PRESETS as p}
                <button
                  type="button"
                  class="lm-chip"
                  on:click={() => {
                    davConfig = { ...davConfig, baseUrl: p.baseUrl };
                    davError = "";
                    toast(p.hint);
                  }}
                >{p.label}</button>
              {/each}
            </div>

            <label class="lm-field">
              <span>服务器地址（WebDAV Base URL）</span>
              <input type="url" class="lm-input full" bind:value={davConfig.baseUrl} placeholder="https://dav.jianguoyun.com/dav/" />
            </label>
            <div class="lm-row2">
              <label class="lm-field">
                <span>账号</span>
                <input type="text" class="lm-input full" bind:value={davConfig.username} placeholder="邮箱或用户名" />
              </label>
              <label class="lm-field">
                <span>应用专用密码</span>
                <input type="password" class="lm-input full" bind:value={davConfig.password} placeholder="坚果云请使用应用密码" />
              </label>
            </div>
            <label class="lm-field">
              <span>远端同步文件夹</span>
              <input type="text" class="lm-input full" bind:value={davConfig.remoteFolder} placeholder="VsMReader" />
            </label>
            <label class="lm-check">
              <input type="checkbox" bind:checked={davConfig.syncEbooks} />
              <span>同时同步书架电子书与 PDF（≤ 64 MB；关闭则仅同步笔记与阅读/听书进度）</span>
            </label>

            <div class="lm-actions">
              <button type="button" class="lm-btn" disabled={busy} on:click={() => void saveWebDavConfig(davConfig).then(() => toast("已保存 WebDAV 配置"))}>
                💾 保存配置
              </button>
              <button type="button" class="lm-btn" disabled={busy} on:click={handleTestWebDav}>
                🔌 测试连接
              </button>
              <button type="button" class="lm-btn primary" disabled={busy} on:click={handleSyncWebDav}>
                {busy ? "同步中…" : "☁️ 立即同步"}
              </button>
            </div>

            {#if davError}
              <div class="lm-alert err">{davError}</div>
            {/if}
            {#if davTestResult}
              <div class="lm-alert" class:ok={davTestResult.ok} class:err={!davTestResult.ok}>
                {davTestResult.message}
              </div>
            {/if}
            {#if davSummary}
              <div class="lm-alert ok">
                同步完成：上传 {davSummary.uploaded} · 下载 {davSummary.downloaded} · 合并进度 {davSummary.progressMerged} 条 · 跳过 {davSummary.skipped}
                {#if davSummary.conflictsBackedUp > 0}
                  · 冲突备份 {davSummary.conflictsBackedUp} 份
                {/if}
                {#if davSummary.errors.length > 0}
                  <div class="lm-err-list">{davSummary.errors.join("\n")}</div>
                {/if}
              </div>
            {/if}
          </div>
        {/if}
      </div>
    </div>
  </div>
{/if}

<style>
  .lib-modal-backdrop {
    position: fixed;
    inset: 0;
    z-index: 360;
    background: rgba(15, 23, 42, 0.45);
    backdrop-filter: blur(4px);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
  }
  .lib-modal-backdrop.mobile {
    padding: 0;
    align-items: stretch;
  }
  .lib-modal {
    width: min(760px, 94vw);
    max-height: 86vh;
    display: flex;
    flex-direction: column;
    background: var(--bg);
    color: var(--fg);
    border: 1px solid var(--border);
    border-radius: 14px;
    box-shadow: 0 24px 64px rgba(0, 0, 0, 0.32);
    overflow: hidden;
  }
  .lib-modal.mobile {
    width: 100%;
    height: 100%;
    max-height: 100%;
    border: none;
    border-radius: 0;
    padding-top: var(--safe-top);
    padding-bottom: var(--safe-bottom);
  }
  .lm-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 12px 16px;
    border-bottom: 1px solid var(--border-soft);
    flex-shrink: 0;
  }
  .lm-title-wrap {
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .lm-title {
    font-size: 15px;
    font-weight: 700;
  }
  .lm-path {
    font-size: 11px;
    color: var(--fg-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .lm-close {
    width: 34px;
    height: 34px;
    border-radius: 8px;
    font-size: 20px;
    color: var(--fg-muted);
    flex-shrink: 0;
  }
  .lm-close:hover {
    background: var(--bg-soft);
    color: var(--fg);
  }
  .lm-tabs {
    display: flex;
    border-bottom: 1px solid var(--border-soft);
    background: var(--bg-soft);
    flex-shrink: 0;
  }
  .lm-tabs button {
    flex: 1;
    min-height: 40px;
    font-size: 13px;
    color: var(--fg-muted);
    border-bottom: 2px solid transparent;
  }
  .lm-tabs button.active {
    color: var(--accent);
    border-bottom-color: var(--accent);
    font-weight: 600;
    background: var(--bg);
  }
  .lm-toast {
    padding: 7px 14px;
    font-size: 12.5px;
    color: var(--accent);
    background: var(--accent-soft);
    border-bottom: 1px solid var(--border-soft);
    flex-shrink: 0;
  }
  .lm-body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 12px 14px 18px;
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .lm-toolbar,
  .lm-new-row {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
  }
  .lm-input {
    flex: 1 1 180px;
    min-width: 0;
    min-height: 36px;
    padding: 0 10px;
    border-radius: 8px;
    border: 1px solid var(--border);
    background: var(--bg-soft);
    color: var(--fg);
    font-size: 13px;
  }
  .lm-input.full {
    width: 100%;
    flex: none;
  }
  .lm-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  .lm-btn {
    min-height: 36px;
    padding: 0 12px;
    border-radius: 8px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--fg);
    font-size: 12.5px;
    font-weight: 500;
    white-space: nowrap;
  }
  .lm-btn:hover:not(:disabled) {
    border-color: var(--accent);
    color: var(--accent);
  }
  .lm-btn.primary {
    background: var(--accent);
    border-color: var(--accent);
    color: #fff;
  }
  .lm-btn.danger {
    border-color: var(--danger);
    color: var(--danger);
  }
  .lm-btn:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .lm-chips {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  .lm-chip {
    padding: 4px 10px;
    border-radius: 999px;
    border: 1px solid var(--border-soft);
    background: var(--bg-soft);
    color: var(--fg-soft);
    font-size: 12px;
  }
  .lm-chip.active {
    background: var(--accent-soft);
    border-color: var(--accent);
    color: var(--accent);
    font-weight: 600;
  }
  .lm-spacer {
    flex: 1;
  }
  .lm-mini {
    font-size: 12px;
    color: var(--fg-muted);
    padding: 3px 8px;
    border-radius: 6px;
  }
  .lm-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .lm-item {
    display: flex;
    align-items: center;
    border: 1px solid var(--border-soft);
    border-radius: 10px;
    background: var(--bg-elevated);
    overflow: hidden;
  }
  .lm-item-main {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 10px 12px;
    text-align: left;
  }
  .lm-item-main:hover {
    background: var(--bg-soft);
  }
  .lm-ico {
    font-size: 20px;
    flex-shrink: 0;
  }
  .lm-item-info {
    min-width: 0;
    flex: 1;
  }
  .lm-item-title {
    font-size: 13.5px;
    font-weight: 600;
    color: var(--fg);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .lm-item-meta {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    font-size: 11px;
    color: var(--fg-muted);
    margin-top: 2px;
  }
  .lm-prog {
    color: var(--accent);
    font-weight: 600;
  }
  .lm-del {
    width: 40px;
    align-self: stretch;
    color: var(--fg-muted);
    font-size: 14px;
  }
  .lm-del:hover {
    background: color-mix(in srgb, var(--danger) 12%, transparent);
    color: var(--danger);
  }
  .lm-confirm {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
    padding: 10px 12px;
    border-radius: 10px;
    border: 1px solid var(--danger);
    background: color-mix(in srgb, var(--danger) 8%, var(--bg));
    font-size: 13px;
  }
  .lm-empty {
    padding: 28px 16px;
    text-align: center;
    color: var(--fg-muted);
    font-size: 13px;
    line-height: 1.7;
  }
  .lm-landrop,
  .lm-webdav {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .lm-card {
    padding: 14px;
    border-radius: 12px;
    border: 1px solid var(--border-soft);
    background: var(--bg-soft);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .lm-card h4,
  .lm-card-head h4 {
    margin: 0;
    font-size: 14px;
  }
  .lm-card-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
  }
  .lm-hint {
    margin: 0;
    font-size: 12px;
    color: var(--fg-muted);
    line-height: 1.5;
  }
  .lm-qr-grid {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 14px;
    margin-top: 6px;
  }
  .lm-qr-box {
    width: 232px;
    height: 232px;
    padding: 6px;
    border-radius: 12px;
    background: #ffffff;
    border: 1px solid var(--border);
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }
  .lm-qr-info {
    flex: 1 1 220px;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .lm-url-box {
    padding: 8px 10px;
    border-radius: 8px;
    border: 1px solid var(--border);
    background: var(--bg);
    font-family: var(--font-mono);
    font-size: 12px;
    word-break: break-all;
  }
  .lm-stat {
    font-size: 12px;
    color: var(--fg-muted);
  }
  .lm-received {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin-top: 6px;
  }
  .lm-subhead {
    font-size: 12px;
    font-weight: 600;
    color: var(--fg-soft);
  }
  .lm-recv-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 7px 10px;
    border-radius: 8px;
    background: var(--bg);
    border: 1px solid var(--border-soft);
    font-size: 12.5px;
  }
  .lm-open-tag {
    color: var(--accent);
    font-weight: 600;
  }
  .lm-field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 12px;
    color: var(--fg-soft);
  }
  .lm-row2 {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
    gap: 8px;
  }
  .lm-check {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 12.5px;
    color: var(--fg-soft);
  }
  .lm-alert {
    padding: 9px 12px;
    border-radius: 8px;
    font-size: 12.5px;
    border: 1px solid var(--border);
    background: var(--bg-soft);
    white-space: pre-line;
  }
  .lm-alert.ok {
    border-color: #16a34a;
    color: #15803d;
    background: rgba(22, 163, 74, 0.08);
  }
  :global([data-theme="dark"]) .lm-alert.ok {
    color: #4ade80;
  }
  .lm-alert.err {
    border-color: var(--danger);
    color: var(--danger);
    background: color-mix(in srgb, var(--danger) 10%, transparent);
  }
  .lm-err-list {
    margin-top: 6px;
    font-size: 11.5px;
    color: var(--danger);
  }
</style>
