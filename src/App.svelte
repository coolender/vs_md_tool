<script lang="ts">
  import { onMount, onDestroy, tick } from "svelte";
  import Toolbar from "./lib/components/Toolbar.svelte";
  import TabBar from "./lib/components/TabBar.svelte";
  import StatusBar from "./lib/components/StatusBar.svelte";
  import UnsavedCloseDialog from "./lib/components/UnsavedCloseDialog.svelte";
  import EditorPane from "./lib/editor/EditorPane.svelte";
  import Sidebar from "./lib/sidebar/Sidebar.svelte";
  import { mode } from "./lib/stores/mode.ts";
  import {
    doc,
    markSaved,
    openNew,
    openFileInTab,
    closeTab,
    cycleTab,
    anyDirty,
    dirtyTabs,
    saveDirtyTabs,
    activeId,
    tabs,
    switchTab,
    reopenLastClosedTab,
    restoreDrafts,
  } from "./lib/stores/doc.ts";
  import { requestUnsavedConfirm } from "./lib/stores/closeConfirm.ts";
  import { theme } from "./lib/theme/theme.ts";
  import { ensureHighlighter } from "./lib/markdown/parser.ts";
  import { resetMermaidTheme } from "./lib/markdown/render.ts";
  import { saveFile, isTauri, isMobile } from "./lib/tauri/fs.ts";
  import {
    openDocumentDialog,
    openDocumentFromPath,
    convertTabToEditableMarkdown,
    savePdfCompanionNote,
  } from "./lib/formats/loader.ts";
  import { isSupportedDocPath } from "./lib/formats/detector.ts";
  import { pushRecent } from "./lib/stores/recent.ts";
  import { loadSettings, updateSettings, settings } from "./lib/stores/settings.ts";
  import { loadThemePrefs, stepFontSize, resetFontSize } from "./lib/stores/themePrefs.ts";
  import { loadBookmarks } from "./lib/stores/bookmarks.ts";
  import { startFileWatcher } from "./lib/stores/fileWatch.ts";
  import { listDrafts } from "./lib/stores/drafts.ts";
  import {
    restoreSavedSession,
    enableSessionPersistence,
    saveSessionNow,
  } from "./lib/stores/session.ts";
  import { stepNav, runWithNavRestore } from "./lib/stores/navHistory.ts";
  import {
    aiConfig,
    aiPanelOpen,
    aiFloatingWindows,
    spawnAiFloatingWindow,
    bringAiWindowToFront,
    updateAiFloatingWindow,
    closeAiFloatingWindow,
    clampAllAiFloatingWindows,
    loadAiConfig,
    updateAiConfig,
    activeXRay,
    matchesShortcut,
    DEFAULT_AI_SHORTCUTS,
  } from "./lib/ai/store.ts";
  import { solidifyXRayToMarkdown } from "./lib/ai/annotations.ts";
  import { scheduleAutoSave } from "./lib/stores/fileWatch.ts";
  import { setContent, findTabByPath } from "./lib/stores/doc.ts";
  import { parseLocalHref, resolveLocalPath } from "./lib/utils.ts";
  import { codePeekTarget, isCodeFilePath, openCodePeek } from "./lib/ai/codePeek.ts";
  import {
    diffWorkbenchState,
    refreshActiveGitInfo,
    openDocDiffWorkbench,
  } from "./lib/code/gitClient.ts";
  import {
    publishStudioState,
    loadCreatorProfile,
    openPublishStudio,
  } from "./lib/monetize/profile.ts";
  import {
    personaStudioState,
    openPersonaStudio,
  } from "./lib/persona/store.ts";
  import { ttsBarVisible, startTtsForContainer } from "./lib/persona/ttsReader.ts";
  import { activeBooks } from "./lib/formats/bookStore.ts";
  import { ebookConverterOpen } from "./lib/formats/converterStore.ts";
  import {
    isMobileShell,
    libraryModalState,
    mobileTocOpen,
    viewportWidth,
  } from "./lib/mobile/store.ts";
  import { initLibraryVault } from "./lib/mobile/libraryVault.ts";
  import { brainHubState, openBrainHub } from "./lib/brain/store.ts";
  import { slideDeckState, openSlideDeck } from "./lib/deck/store.ts";
  import { commandPaletteState, openCommandPalette } from "./lib/command/store.ts";
  import type { AiPanelMode } from "./lib/ai/types.ts";
  import Lightbox, { type LightboxItem } from "./lib/components/Lightbox.svelte";
  import { get } from "svelte/store";
  import { tr } from "./lib/i18n/index.ts";

  let editorPaneRef: any;
  let sidebarRef: any;
  let sidebarWidth = $settings.sidebarWidth ?? 260;
  let resizingSidebar = false;
  let aiPanelWidth = $aiConfig.panelWidth ?? 360;
  let lastNormalAiWidth = 380;
  let resizingAiPanel = false;
  let aiPanelMode: AiPanelMode = $aiConfig.panelMode ?? "docked";
  let aiFloatW = $aiConfig.panelFloatRect?.width ?? 460;
  let aiFloatH = $aiConfig.panelFloatRect?.height ?? 620;
  let aiFloatX = $aiConfig.panelFloatRect?.x ?? 480;
  let aiFloatY = $aiConfig.panelFloatRect?.y ?? 72;
  let aiFloatRectReady = Boolean($aiConfig.panelFloatRect);
  let aiFloatMaximized = false;
  let preMaxAiRect: { x: number; y: number; width: number; height: number } | null = null;
  let draggingAiFloat = false;
  let resizingAiFloat = false;
  let aiLightboxItem: LightboxItem | null = null;
  let fontZoomHud = "";
  let fontZoomHudTimer: ReturnType<typeof setTimeout> | null = null;
  let wheelAccum = 0;
  let closeGuardBusy = false;
  let detachKeydown: (() => void) | null = null;
  let detachWheel: (() => void) | null = null;
  let detachBeforeUnload: (() => void) | null = null;

  function showFontZoomHud(size: number) {
    fontZoomHud = `${size}px`;
    if (fontZoomHudTimer) clearTimeout(fontZoomHudTimer);
    fontZoomHudTimer = setTimeout(() => {
      fontZoomHud = "";
      fontZoomHudTimer = null;
    }, 900);
  }

  $: if (!resizingSidebar) {
    sidebarWidth = $settings.sidebarWidth ?? 260;
  }
  $: if (!resizingAiPanel) {
    aiPanelWidth = $aiConfig.panelWidth ?? 360;
  }
  $: if (!draggingAiFloat && !resizingAiFloat) {
    if ($aiConfig.panelMode) aiPanelMode = $aiConfig.panelMode;
    if ($aiConfig.panelFloatRect) {
      aiFloatX = $aiConfig.panelFloatRect.x;
      aiFloatY = $aiConfig.panelFloatRect.y;
      aiFloatW = $aiConfig.panelFloatRect.width;
      aiFloatH = $aiConfig.panelFloatRect.height;
      aiFloatRectReady = true;
    }
  }

  // 预加载 Shiki（不阻塞首屏）
  onMount(() => {
    void ensureHighlighter();
    void loadSettings();
    void loadThemePrefs();
    void loadBookmarks();
    void loadCreatorProfile();
    void loadAiConfig().then(() => clampAiFloatRect());
    setupCloseGuard();
    setupShortcuts();
    setupFontWheelZoom();
    setupMouseNav();
    setupSingleInstanceListener();
    setupMobileIntentListener();
    void setupNativeDragDrop();
    void initLibraryVault();
    void initStartupFiles();
    viewportWidth.set(window.innerWidth);
    // 文件外部变动检测：移动端沙盒语义不同，暂不启用轮询
    if (!isMobile) startFileWatcher();
  });

  onDestroy(() => {
    if (fontZoomHudTimer) clearTimeout(fontZoomHudTimer);
    detachKeydown?.();
    detachWheel?.();
    detachBeforeUnload?.();
  });

  function setupFontWheelZoom() {
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest(".lightbox-overlay") || document.querySelector(".lightbox-overlay")) {
        return;
      }
      e.preventDefault();
      if (Math.abs(e.deltaY) >= 40) {
        wheelAccum = 0;
        showFontZoomHud(stepFontSize(e.deltaY < 0 ? 1 : -1));
      } else {
        wheelAccum += -e.deltaY;
        if (Math.abs(wheelAccum) >= 24) {
          const dir = wheelAccum > 0 ? 1 : -1;
          wheelAccum = 0;
          showFontZoomHud(stepFontSize(dir));
        }
      }
    };
    window.addEventListener("wheel", onWheel, { passive: false });
    detachWheel = () => window.removeEventListener("wheel", onWheel);
  }

  async function initStartupFiles() {
    await restoreSavedSession();
    await restoreSession();
    await openStartupFile();
    enableSessionPersistence();
  }

  // 主题变化 -> 重置 Mermaid 主题
  let lastTheme = $theme;
  $: if ($theme !== lastTheme) {
    lastTheme = $theme;
    void resetMermaidTheme();
  }

  // 文档路径变化 -> 刷新 Git 仓库状态（仅桌面端）
  let lastGitDocPath: string | null | undefined = undefined;
  function docDirPath(p: string | null): string | null {
    if (!p) return null;
    const i = Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\"));
    return i > 0 ? p.slice(0, i) : null;
  }
  $: if (isTauri && !isMobile && $doc.path !== lastGitDocPath) {
    lastGitDocPath = $doc.path;
    void refreshActiveGitInfo(docDirPath($doc.path));
  }

  function toggleSidebar() {
    updateSettings({ sidebarVisible: !$settings.sidebarVisible });
  }

  // 关闭前未保存提示：桌面端走 Tauri onCloseRequested（必须同步 preventDefault）；浏览器预览走 beforeunload
  async function setupCloseGuard() {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!isTauri && anyDirty()) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    detachBeforeUnload = () => window.removeEventListener("beforeunload", onBeforeUnload);

    if (!isTauri) return;
    try {
      const { getCurrentWindow } = await import("@tauri-apps/api/window");
      const win = getCurrentWindow();
      await win.onCloseRequested(async (e) => {
        // 关键：必须在任何 await 之前同步阻止默认关闭
        e.preventDefault();
        if (closeGuardBusy) return;
        closeGuardBusy = true;
        try {
          await saveSessionNow();
          if (!anyDirty()) {
            await win.destroy();
            return;
          }
          const dirty = dirtyTabs();
          const choice = await requestUnsavedConfirm({
            title: tr("dialog.closeConfirm.title"),
            subtitle: tr("dialog.closeConfirm.message", dirty.length),
            tabs: dirty.map((t) => ({ id: t.id, name: t.name, path: t.path })),
          });
          if (choice === "cancel") return;
          if (choice === "save") {
            const ok = await saveDirtyTabs(dirty);
            if (!ok) return;
            await saveSessionNow();
          }
          await win.destroy();
        } finally {
          closeGuardBusy = false;
        }
      });
    } catch {
      /* ignore */
    }
  }

  // 全局快捷键
  function isInEditor(target: EventTarget | null): boolean {
    return target instanceof HTMLElement && Boolean(target.closest(".cm-editor"));
  }

  function setupShortcuts() {
    const onKeydown = async (e: KeyboardEvent) => {
      if ($aiConfig.enabled) {
        const sc = $aiConfig.shortcuts ?? DEFAULT_AI_SHORTCUTS;
        if (matchesShortcut(e, sc.togglePanel)) {
          e.preventDefault();
          aiPanelOpen.update((v) => !v);
          return;
        }
        if (matchesShortcut(e, sc.inlineEdit)) {
          e.preventDefault();
          if ($mode === "read") {
            aiPanelOpen.set(true);
          } else {
            const inst = window.prompt("请输入 AI 编辑指令（如：把选中内容转为表格 / 精简表述）：");
            if (inst?.trim()) {
              editorPaneRef?.triggerInlineAi?.(inst.trim());
            }
          }
          return;
        }
        if (matchesShortcut(e, sc.smartPaste) && $mode !== "read") {
          e.preventDefault();
          void editorPaneRef?.triggerSmartPaste?.();
          return;
        }
        if (matchesShortcut(e, sc.toggleGhost)) {
          e.preventDefault();
          updateAiConfig({ ghostCompletion: !$aiConfig.ghostCompletion });
          return;
        }
      }

      if (e.key === "F1") {
        e.preventDefault();
        openCommandPalette("");
        return;
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        if (e.key === "ArrowLeft") {
          e.preventDefault();
          await handleNav(-1);
          return;
        }
        if (e.key === "ArrowRight") {
          e.preventDefault();
          await handleNav(1);
          return;
        }
      }

      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      if (!document.querySelector(".lightbox-overlay")) {
        if (e.key === "=" || e.key === "+") {
          e.preventDefault();
          showFontZoomHud(stepFontSize(1));
          return;
        }
        if (e.key === "-" || e.key === "_") {
          e.preventDefault();
          showFontZoomHud(stepFontSize(-1));
          return;
        }
        if (e.key === "0") {
          e.preventDefault();
          showFontZoomHud(resetFontSize());
          return;
        }
      }
      switch (e.key.toLowerCase()) {
        case "o":
          e.preventDefault();
          await handleOpen();
          break;
        case "s":
          if (e.shiftKey) {
            e.preventDefault();
            await handleSaveAs();
          } else {
            e.preventDefault();
            await handleSave();
          }
          break;
        case "e":
          // Ctrl+E 导出 HTML
          if (e.shiftKey) {
            e.preventDefault();
            await handleExportHtml();
          }
          break;
        case "p":
          e.preventDefault();
          if (e.shiftKey) {
            openCommandPalette("");
          } else {
            await handlePrintPdf();
          }
          break;
        case "k":
          if (e.shiftKey) {
            e.preventDefault();
            openBrainHub("graph");
          } else if (!isInEditor(e.target)) {
            e.preventDefault();
            openCommandPalette("");
          }
          break;
        case "enter":
          if (e.shiftKey) {
            e.preventDefault();
            openSlideDeck();
          }
          break;
        case "d":
          if (e.shiftKey && isTauri && !isMobile) {
            e.preventDefault();
            openDocDiffWorkbench();
          }
          break;
        case "m":
          if (e.shiftKey) {
            e.preventDefault();
            openPublishStudio("cards");
          }
          break;
        case "l":
          if (e.shiftKey) {
            e.preventDefault();
            openPersonaStudio("templates");
          }
          break;
        case "g":
          if (e.shiftKey && isTauri && !isMobile) {
            e.preventDefault();
            if (!$settings.sidebarVisible) {
              updateSettings({ sidebarVisible: true });
              await tick();
            }
            await sidebarRef?.openGitTab?.();
          }
          break;
        case "f":
          if (e.shiftKey) {
            e.preventDefault();
            if (!$settings.sidebarVisible) {
              updateSettings({ sidebarVisible: true });
              await tick();
            }
            await sidebarRef?.openSearchTab?.();
          } else if ($mode === "read" || !isInEditor(e.target)) {
            e.preventDefault();
            editorPaneRef?.openPreviewFind?.();
          }
          break;
        case "n":
          e.preventDefault();
          openNew();
          break;
        case "t":
          if (e.shiftKey && !isInEditor(e.target)) {
            e.preventDefault();
            await reopenLastClosedTab();
          }
          break;
        case "\\":
          // Ctrl+\ 分栏↔编辑；Ctrl+Shift+\ 分栏↔阅读（只读源视图禁止切到编辑态）
          if (get(doc).readOnlySource) break;
          if (e.shiftKey) {
            e.preventDefault();
            mode.update((m) => (m === "split" ? "read" : "split"));
          } else {
            e.preventDefault();
            mode.update((m) => (m === "split" ? "edit" : "split"));
          }
          break;
        case "b":
          // Ctrl+B 在编辑器内部用于加粗，外部或 Ctrl+Shift+B 用于切换侧栏
          if (e.shiftKey || !isInEditor(e.target)) {
            e.preventDefault();
            toggleSidebar();
          }
          break;
        case "tab":
          // Ctrl+Tab / Ctrl+Shift+Tab 循环标签
          e.preventDefault();
          cycleTab(e.shiftKey ? -1 : 1);
          break;
        case "w":
          // Ctrl+W 关闭当前标签
          e.preventDefault();
          await closeTab(get(activeId));
          break;
      }
    };
    window.addEventListener("keydown", onKeydown);
    detachKeydown = () => window.removeEventListener("keydown", onKeydown);
  }

  function setupMouseNav() {
    window.addEventListener("mouseup", (e) => {
      if (e.button === 3) {
        e.preventDefault();
        void handleNav(-1);
      } else if (e.button === 4) {
        e.preventDefault();
        void handleNav(1);
      }
    });
  }

  async function handleNav(dir: -1 | 1) {
    const entry = stepNav(dir);
    if (!entry) return;
    runWithNavRestore(async () => {
      const list = get(tabs);
      const targetTab = list.find((t) => t.id === entry.tabId);
      if (targetTab) {
        switchTab(targetTab.id);
      } else if (entry.path && isTauri) {
        try {
          await openDocumentFromPath(entry.path);
        } catch {
          return;
        }
      } else {
        return;
      }
      if (entry.headingId) {
        await tick();
        setTimeout(() => {
          void editorPaneRef?.scrollToId?.(entry.headingId!);
        }, 60);
      }
    });
  }

  async function handlePrintPdf() {
    if ($mode === "edit") {
      mode.set("read");
      await tick();
      await new Promise((r) => setTimeout(r, 240));
    }
    window.print();
  }

  async function setupNativeDragDrop() {
    if (!isTauri || isMobile) return;
    try {
      const { getCurrentWindow } = await import("@tauri-apps/api/window");
      await getCurrentWindow().onDragDropEvent(async (event) => {
        if (event.payload.type !== "drop") return;
        const paths = event.payload.paths ?? [];
        for (const p of paths) {
          if (isSupportedDocPath(p)) {
            try {
              const opened = await openDocumentFromPath(p);
              if (opened) pushRecent(p);
            } catch (err) {
              alert(`${tr("dialog.openFailed")}${String(err)}`);
            }
          } else if (
            /\.(png|jpe?g|gif|webp|svg|bmp|ico|avif)$/i.test(p) &&
            $mode !== "read"
          ) {
            const norm = p.replace(/\\/g, "/");
            const docPath = $doc.path?.replace(/\\/g, "/") ?? "";
            const docDir = docPath ? docPath.slice(0, docPath.lastIndexOf("/")) : "";
            let ref = norm;
            if (docDir && norm.toLowerCase().startsWith(docDir.toLowerCase() + "/")) {
              ref = norm.slice(docDir.length + 1);
            }
            const name = norm.split("/").pop() ?? "image";
            const alt = name.replace(/\.[^.]+$/, "");
            editorPaneRef?.insertText?.(`![${alt}](${ref})\n`);
          }
        }
      });
    } catch {
      /* ignore */
    }
  }

  function startSidebarResize(e: PointerEvent) {
    if (e.button !== 0) return;
    e.preventDefault();
    resizingSidebar = true;
    document.body.style.userSelect = "none";
    document.body.style.cursor = "col-resize";
    const startX = e.clientX;
    const startW = sidebarWidth;
    const onMove = (ev: PointerEvent) => {
      const maxW = Math.max(480, Math.floor(window.innerWidth * 0.45));
      sidebarWidth = Math.max(180, Math.min(maxW, startW + (ev.clientX - startX)));
    };
    const finish = () => {
      if (!resizingSidebar) return;
      resizingSidebar = false;
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      updateSettings({ sidebarWidth });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
  }

  function resetSidebarWidth() {
    sidebarWidth = 260;
    updateSettings({ sidebarWidth: 260 });
  }

  async function startGlobalTts() {
    if ($mode === "edit") {
      mode.set($doc.readOnlySource ? "read" : "split");
      await tick();
      await new Promise((r) => setTimeout(r, 220));
    }
    const container = editorPaneRef?.getPreviewContainer?.() ?? null;
    if (!container) return;
    const id = get(activeId);
    const bk = get(activeBooks)[id];
    startTtsForContainer(container, {
      tabId: id,
      docPath: bk?.path ?? $doc.path,
      chapterIndex: bk ? bk.chapterIndex : -1,
      resumeBreakpoint: true,
    });
  }

  async function handleOpen() {
    try {
      await openDocumentDialog();
    } catch (e) {
      alert(tr("dialog.openFailed") + String(e));
    }
  }

  async function handleSave() {
    try {
      if ($doc.formatKind === "pdf") {
        await savePdfCompanionNote();
        return;
      }
      if ($doc.readOnlySource) {
        await convertTabToEditableMarkdown();
        return;
      }
      const saved = await saveFile($doc.path, $doc.content);
      if (saved) {
        markSaved(saved);
        pushRecent(saved);
        if (isTauri && !isMobile) {
          void refreshActiveGitInfo(docDirPath(saved));
        }
      }
    } catch (e) {
      alert(tr("dialog.saveFailed") + String(e));
    }
  }

  async function handleSaveAs() {
    try {
      if ($doc.readOnlySource) {
        await convertTabToEditableMarkdown();
        return;
      }
      const { saveAsFile } = await import("./lib/tauri/fs.ts");
      const saved = await saveAsFile($doc.content);
      if (saved) {
        markSaved(saved);
        pushRecent(saved);
        if (isTauri && !isMobile) {
          void refreshActiveGitInfo(docDirPath(saved));
        }
      }
    } catch (e) {
      alert(tr("dialog.saveAsFailed") + String(e));
    }
  }

  async function handleExportHtml() {
    try {
      const { exportHtml } = await import("./lib/markdown/exportHtml.ts");
      const { basename } = await import("./lib/utils.ts");
      const name = $doc.path ? basename($doc.path) : tr("doc.untitled");
      const container = editorPaneRef?.getPreviewContainer?.() ?? null;
      const saved = await exportHtml($doc.content, name, container);
      if (saved) {
        // 不加入 .md 最近文件列表（它是 html）
      }
    } catch (e) {
      alert(tr("dialog.exportFailed") + String(e));
    }
  }

  async function handleExportDocx() {
    try {
      const { exportDocx } = await import("./lib/markdown/exportDocx.ts");
      const { basename } = await import("./lib/utils.ts");
      const name = $doc.path ? basename($doc.path) : tr("doc.untitled");
      await exportDocx($doc.content, name);
    } catch (e) {
      alert(tr("dialog.exportFailed") + String(e));
    }
  }

  async function handleCopyWechat() {
    try {
      const { copyWechatHtml } = await import("./lib/markdown/exportWechat.ts");
      const container = editorPaneRef?.getPreviewContainer?.() ?? null;
      await copyWechatHtml($doc.content, container);
      alert(tr("dialog.wechatCopied"));
    } catch (e) {
      alert(tr("dialog.exportFailed") + String(e));
    }
  }

  /**
   * 启动文件：若系统以 `vsmreader.exe "C:\path\file.md"` 形式启动本程序
   * （例如用户将 .md 关联到本程序后双击 .md），则自动打开该文件。
   * 内容由 Rust 侧直接读取返回，避免 fs 插件 scope 限制导致静默失败。
   */
  async function openStartupFile() {
    if (!isTauri) return;
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const res = await invoke<{ path: string; content: string | null } | null>(
        "startup_file",
      );
      if (res) {
        const opened = await openDocumentFromPath(res.path, res.content);
        if (opened) pushRecent(res.path);
      }
    } catch (e) {
      alert(tr("dialog.openFailed") + String(e));
    }
  }

  /**
   * 崩溃/会话恢复：启动时若存在草稿（上次崩溃/未正常关闭的未命名标签），
   * 静默恢复为脏标签。草稿仅在崩溃/未正常关闭单标签时残留
   * （正常关闭单标签已删草稿），静默恢复符合"防丢失"意图。
   * 恢复后为脏标签（●），用户可保存或关闭。
   */
  async function restoreSession() {
    if (!isTauri || isMobile) return;
    try {
      const drafts = await listDrafts();
      if (drafts.length) restoreDrafts(drafts);
    } catch {
      /* ignore */
    }
  }

  /**
   * 监听 single-instance 事件：当应用已在运行、用户再次双击 .md 时，
   * 已有实例会收到 open-file-request 事件，携带待打开文件的路径。
   * 用 Rust 侧 read_text_file 命令读取内容（绕开 fs 插件 scope 限制）。
   *
   * 移动端无 single-instance 插件，此监听不会收到事件，安全跳过。
   */
  async function setupSingleInstanceListener() {
    if (!isTauri || isMobile) return;
    try {
      const { listen } = await import("@tauri-apps/api/event");
      await listen<string>("open-file-request", async (ev) => {
        const path = ev.payload;
        if (!path) return;
        try {
          const opened = await openDocumentFromPath(path);
          if (opened) pushRecent(path);
        } catch (e) {
          alert(tr("dialog.openFailed") + String(e));
        }
      });
    } catch {
      /* ignore */
    }
  }

  /**
   * 移动端 Intent 文件打开：Android 用户在文件管理器/分享菜单选择 .md
   * 用本应用打开时，系统以 VIEW/SEND intent 携带 content:// URI 启动应用。
   * Rust 侧 RunEvent::Opened 把 URL 暂存到 PendingIntents 并 emit "mobile-opened"。
   *
   * 冷启动：前端 onMount 注册监听前 Opened 已触发，emit 的事件会丢失，
   * 故先调用 take_pending_intents 取走暂存 URL（兜底），再注册监听
   * 覆盖已运行实例被 onNewIntent 唤醒的场景。
   *
   * content URI 必须走 fs 插件 readTextFile（已适配 SAF），
   * Rust 侧 read_text_file 用 std::fs 无法读 content URI。
   */
  async function setupMobileIntentListener() {
    if (!isTauri || !isMobile) return;
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const { listen } = await import("@tauri-apps/api/event");

      const openUrl = async (rawUrl: string) => {
        const url = rawUrl.trim();
        if (!url) return;
        const lower = url.toLowerCase();
        const isAllowed =
          lower.startsWith("content://") ||
          lower.startsWith("file://") ||
          isSupportedDocPath(lower);
        if (!isAllowed) return;
        try {
          const opened = await openDocumentFromPath(url);
          if (opened) pushRecent(url);
        } catch (e) {
          console.error("打开 intent 文件失败:", url, e);
        }
      };

      // 兜底：取走冷启动时暂存的 URL（监听注册前已触发的事件）
      try {
        const pending = await invoke<string[]>("take_pending_intents");
        if (pending && pending.length) {
          for (const u of pending) await openUrl(u);
        }
      } catch {
        /* ignore */
      }

      // 监听已运行实例被 onNewIntent 唤醒
      await listen<string[]>("mobile-opened", (ev) => {
        const urls = ev.payload;
        if (!urls || !urls.length) return;
        for (const u of urls) void openUrl(u);
      });
    } catch {
      /* ignore */
    }
  }

  // 大纲跳转
  function jumpToHeading(id: string) {
    editorPaneRef?.scrollToId?.(id);
    if ($isMobileShell) mobileTocOpen.set(false);
  }

  // 目录全文搜索 / 测验 / 伴生批注点击直达文件某行
  async function jumpToFileLine(path: string, line0: number) {
    if ($isMobileShell) mobileTocOpen.set(false);
    if (isTauri && !isMobile && isCodeFilePath(path)) {
      const ref = line0 >= 0 ? `${path}#L${line0 + 1}` : path;
      await openCodePeek(ref, $doc.path, docDirPath($doc.path) ? [docDirPath($doc.path)!] : []);
      return;
    }
    const existing = findTabByPath(path);
    if (existing) {
      switchTab(existing.id);
    } else if (isTauri) {
      try {
        const opened = await openDocumentFromPath(path);
        if (opened) pushRecent(path);
      } catch {
        return;
      }
    }
    await tick();
    setTimeout(() => {
      void editorPaneRef?.scrollToLine?.(line0);
    }, 80);
  }

  async function openLocalHrefFromAi(href: string) {
    const { path: rawPath, anchor } = parseLocalHref(href);
    const resolved = resolveLocalPath($doc.path, rawPath);
    if (!resolved) return;
    const existing = findTabByPath(resolved);
    if (existing) {
      switchTab(existing.id);
    } else if (isTauri) {
      try {
        const { readTextFile } = await import("./lib/tauri/fs.ts");
        const content = await readTextFile(resolved);
        openFileInTab(resolved, content);
        pushRecent(resolved);
      } catch {
        return;
      }
    }
    if (anchor) {
      await tick();
      setTimeout(() => void editorPaneRef?.scrollToId?.(anchor), 120);
    }
  }

  function applyAiDocEdit(nextContent: string) {
    const ok = editorPaneRef?.applyContentEdit?.(nextContent);
    if (!ok) {
      setContent(nextContent);
      scheduleAutoSave(get(activeId));
    }
  }

  function insertAiIntoDoc(mdText: string, asPrependCallout = false) {
    const cur = $doc.content;
    if (asPrependCallout) {
      const quoted = mdText
        .trim()
        .split(/\r?\n/)
        .map((l) => `> ${l}`)
        .join("\n");
      const block = `> [!NOTE] AI 导读总结\n${quoted}\n\n`;
      applyAiDocEdit(block + cur);
    } else {
      const sep = cur.endsWith("\n") ? "\n" : "\n\n";
      applyAiDocEdit(`${cur}${sep}${mdText.trim()}\n`);
    }
  }

  function solidifyXRayFromPanel() {
    const updated = solidifyXRayToMarkdown($doc.content, $activeXRay);
    if (updated !== $doc.content) {
      applyAiDocEdit(updated);
    }
    activeXRay.set([]);
  }

  function startAiPanelResize(e: PointerEvent) {
    if (e.button !== 0) return;
    e.preventDefault();
    resizingAiPanel = true;
    document.body.style.userSelect = "none";
    document.body.style.cursor = "col-resize";
    const startX = e.clientX;
    const startW = aiPanelWidth;
    const onMove = (ev: PointerEvent) => {
      const maxW = Math.max(560, Math.floor(window.innerWidth * 0.78));
      aiPanelWidth = Math.max(260, Math.min(maxW, startW - (ev.clientX - startX)));
    };
    const finish = () => {
      if (!resizingAiPanel) return;
      resizingAiPanel = false;
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      updateAiConfig({ panelWidth: aiPanelWidth });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
  }

  function resetAiPanelWidth() {
    aiPanelWidth = 380;
    updateAiConfig({ panelWidth: 380 });
  }

  function toggleAiPanelWide() {
    const wideThreshold = Math.min(620, Math.floor(window.innerWidth * 0.48));
    if (aiPanelWidth >= wideThreshold) {
      aiPanelWidth = lastNormalAiWidth >= 260 && lastNormalAiWidth < wideThreshold ? lastNormalAiWidth : 380;
    } else {
      lastNormalAiWidth = aiPanelWidth;
      aiPanelWidth = Math.min(760, Math.floor(window.innerWidth * 0.56));
    }
    updateAiConfig({ panelWidth: aiPanelWidth });
  }

  function clampAiFloatRect() {
    if (typeof window === "undefined") return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (!aiFloatRectReady && !$aiConfig.panelFloatRect) {
      aiFloatW = Math.min(540, Math.max(360, Math.round(vw * 0.36)));
      aiFloatH = Math.min(680, Math.max(420, Math.round(vh * 0.72)));
      aiFloatX = Math.max(16, vw - aiFloatW - 24);
      aiFloatY = Math.max(64, Math.round((vh - aiFloatH) / 2));
      return;
    }
    aiFloatW = Math.max(340, Math.min(vw - 24, aiFloatW));
    aiFloatH = Math.max(320, Math.min(vh - 48, aiFloatH));
    aiFloatX = Math.max(8, Math.min(vw - Math.min(aiFloatW, 200), aiFloatX));
    aiFloatY = Math.max(8, Math.min(vh - 80, aiFloatY));
  }

  function toggleAiPanelMode() {
    const next: AiPanelMode = aiPanelMode === "floating" ? "docked" : "floating";
    aiPanelMode = next;
    aiFloatMaximized = false;
    preMaxAiRect = null;
    if (next === "floating") {
      clampAiFloatRect();
      aiFloatRectReady = true;
      updateAiConfig({
        panelMode: next,
        panelFloatRect: { x: aiFloatX, y: aiFloatY, width: aiFloatW, height: aiFloatH },
      });
    } else {
      updateAiConfig({ panelMode: next });
    }
  }

  function toggleAiFloatMax() {
    if (typeof window === "undefined") return;
    if (aiFloatMaximized && preMaxAiRect) {
      aiFloatX = preMaxAiRect.x;
      aiFloatY = preMaxAiRect.y;
      aiFloatW = preMaxAiRect.width;
      aiFloatH = preMaxAiRect.height;
      aiFloatMaximized = false;
      preMaxAiRect = null;
    } else {
      preMaxAiRect = { x: aiFloatX, y: aiFloatY, width: aiFloatW, height: aiFloatH };
      aiFloatX = 20;
      aiFloatY = 48;
      aiFloatW = Math.max(420, window.innerWidth - 40);
      aiFloatH = Math.max(360, window.innerHeight - 76);
      aiFloatMaximized = true;
    }
    clampAiFloatRect();
    updateAiConfig({
      panelFloatRect: { x: aiFloatX, y: aiFloatY, width: aiFloatW, height: aiFloatH },
    });
  }

  function startAiFloatDrag(e: PointerEvent) {
    if (e.button !== 0) return;
    const el = e.target as HTMLElement | null;
    if (el?.closest("button, select, input, textarea, a, label")) return;
    e.preventDefault();
    draggingAiFloat = true;
    aiFloatMaximized = false;
    preMaxAiRect = null;
    document.body.style.userSelect = "none";
    const offX = e.clientX - aiFloatX;
    const offY = e.clientY - aiFloatY;
    const onMove = (ev: PointerEvent) => {
      aiFloatX = Math.max(
        8,
        Math.min(window.innerWidth - Math.min(aiFloatW, 200), ev.clientX - offX),
      );
      aiFloatY = Math.max(8, Math.min(window.innerHeight - 80, ev.clientY - offY));
    };
    const finish = () => {
      if (!draggingAiFloat) return;
      draggingAiFloat = false;
      document.body.style.userSelect = "";
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      updateAiConfig({
        panelFloatRect: { x: aiFloatX, y: aiFloatY, width: aiFloatW, height: aiFloatH },
      });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
  }

  function startAiFloatResize(edge: "w" | "e" | "s" | "se", e: PointerEvent) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    resizingAiFloat = true;
    aiFloatMaximized = false;
    preMaxAiRect = null;
    document.body.style.userSelect = "none";
    const sx = e.clientX;
    const sy = e.clientY;
    const ix = aiFloatX;
    const iy = aiFloatY;
    const iw = aiFloatW;
    const ih = aiFloatH;
    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - sx;
      const dy = ev.clientY - sy;
      if (edge === "w") {
        const right = ix + iw;
        const nextW = Math.max(340, Math.min(right - 8, Math.round(iw - dx)));
        aiFloatW = nextW;
        aiFloatX = right - nextW;
      } else if (edge === "e" || edge === "se") {
        aiFloatW = Math.max(340, Math.min(window.innerWidth - ix - 8, Math.round(iw + dx)));
      }
      if (edge === "s" || edge === "se") {
        aiFloatH = Math.max(320, Math.min(window.innerHeight - iy - 8, Math.round(ih + dy)));
      }
    };
    const finish = () => {
      if (!resizingAiFloat) return;
      resizingAiFloat = false;
      document.body.style.userSelect = "";
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      updateAiConfig({
        panelFloatRect: { x: aiFloatX, y: aiFloatY, width: aiFloatW, height: aiFloatH },
      });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
  }
  function handleWindowResize() {
    viewportWidth.set(window.innerWidth);
    clampAiFloatRect();
    clampAllAiFloatingWindows();
  }

  function toggleExtraWinMax(windowId: string) {
    if (typeof window === "undefined") return;
    const win = get(aiFloatingWindows).find((w) => w.windowId === windowId);
    if (!win) return;
    if (win.maximized && win.preMaxRect) {
      updateAiFloatingWindow(windowId, {
        ...win.preMaxRect,
        maximized: false,
        preMaxRect: null,
      });
    } else {
      updateAiFloatingWindow(windowId, {
        preMaxRect: { x: win.x, y: win.y, width: win.width, height: win.height },
        x: 20,
        y: 48,
        width: Math.max(420, window.innerWidth - 40),
        height: Math.max(360, window.innerHeight - 76),
        maximized: true,
      });
    }
    clampAllAiFloatingWindows();
  }

  function startExtraWinDrag(windowId: string, e: PointerEvent) {
    if (e.button !== 0) return;
    const el = e.target as HTMLElement | null;
    if (el?.closest("button, select, input, textarea, a, label")) return;
    const win = get(aiFloatingWindows).find((w) => w.windowId === windowId);
    if (!win) return;
    e.preventDefault();
    bringAiWindowToFront(windowId);
    document.body.style.userSelect = "none";
    const offX = e.clientX - win.x;
    const offY = e.clientY - win.y;
    const wWidth = win.width;
    const onMove = (ev: PointerEvent) => {
      updateAiFloatingWindow(windowId, {
        maximized: false,
        preMaxRect: null,
        x: Math.max(8, Math.min(window.innerWidth - Math.min(wWidth, 200), ev.clientX - offX)),
        y: Math.max(8, Math.min(window.innerHeight - 80, ev.clientY - offY)),
      });
    };
    const finish = () => {
      document.body.style.userSelect = "";
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
  }

  function startExtraWinResize(
    windowId: string,
    edge: "w" | "e" | "s" | "se",
    e: PointerEvent,
  ) {
    if (e.button !== 0) return;
    const win = get(aiFloatingWindows).find((w) => w.windowId === windowId);
    if (!win) return;
    e.preventDefault();
    e.stopPropagation();
    bringAiWindowToFront(windowId);
    document.body.style.userSelect = "none";
    const sx = e.clientX;
    const sy = e.clientY;
    const ix = win.x;
    const iy = win.y;
    const iw = win.width;
    const ih = win.height;
    const onMove = (ev: PointerEvent) => {
      const dx = ev.clientX - sx;
      const dy = ev.clientY - sy;
      const patch: Partial<typeof win> = { maximized: false, preMaxRect: null };
      if (edge === "w") {
        const right = ix + iw;
        const nextW = Math.max(340, Math.min(right - 8, Math.round(iw - dx)));
        patch.width = nextW;
        patch.x = right - nextW;
      } else if (edge === "e" || edge === "se") {
        patch.width = Math.max(340, Math.min(window.innerWidth - ix - 8, Math.round(iw + dx)));
      }
      if (edge === "s" || edge === "se") {
        patch.height = Math.max(320, Math.min(window.innerHeight - iy - 8, Math.round(ih + dy)));
      }
      updateAiFloatingWindow(windowId, patch);
    };
    const finish = () => {
      document.body.style.userSelect = "";
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
  }
</script>

<svelte:window on:resize={handleWindowResize} />

<div class="app" class:mobile-shell={$isMobileShell} data-mode={$mode}>
  <Toolbar
    onUndo={() => editorPaneRef?.undo?.()}
    onRedo={() => editorPaneRef?.redo?.()}
    onBack={() => void handleNav(-1)}
    onForward={() => void handleNav(1)}
    onExportHtml={handleExportHtml}
    onExportDocx={handleExportDocx}
    onCopyWechat={handleCopyWechat}
    onPrintPdf={() => void handlePrintPdf()}
  />
  {#if !$isMobileShell}
    <TabBar />
  {/if}

  <div class="body">
    {#if $isMobileShell}
      {#if $mobileTocOpen}
        <!-- svelte-ignore a11y-click-events-have-key-events, a11y-no-static-element-interactions -->
        <div class="mobile-drawer-backdrop" on:click={() => mobileTocOpen.set(false)}>
          <!-- svelte-ignore a11y-click-events-have-key-events, a11y-no-noninteractive-element-interactions -->
          <aside class="sidebar mobile-drawer" on:click|stopPropagation>
            <div class="mobile-drawer-head">
              <span>📑 目录 · 书架文件 · 检索</span>
              <button
                type="button"
                class="mobile-drawer-close"
                on:click={() => mobileTocOpen.set(false)}
                aria-label="关闭抽屉"
              >×</button>
            </div>
            <Sidebar bind:this={sidebarRef} onJump={jumpToHeading} onOpenHit={jumpToFileLine} />
          </aside>
        </div>
      {/if}
    {:else if $settings.sidebarVisible}
      <aside class="sidebar" style="width: {sidebarWidth}px">
        <Sidebar bind:this={sidebarRef} onJump={jumpToHeading} onOpenHit={jumpToFileLine} />
        <button
          class="sidebar-collapse"
          on:click={toggleSidebar}
          title={tr("sidebar.collapse")}
          aria-label={tr("sidebar.collapse")}
        >‹</button>
      </aside>
      <!-- svelte-ignore a11y-no-static-element-interactions -->
      <div
        class="sidebar-resizer"
        class:dragging={resizingSidebar}
        title="左右拖动调整侧栏宽度（双击恢复默认）"
        on:pointerdown={startSidebarResize}
        on:dblclick={resetSidebarWidth}
      ></div>
    {:else}
      <button
        class="sidebar-restore"
        on:click={toggleSidebar}
        title={tr("sidebar.restore")}
        aria-label={tr("sidebar.restore")}
      >›</button>
    {/if}

    <main class="main">
      <EditorPane bind:this={editorPaneRef} />
    </main>

    {#if $aiConfig.enabled && $aiPanelOpen && ($isMobileShell || aiPanelMode === "docked")}
      {#if !$isMobileShell}
        <!-- svelte-ignore a11y-no-static-element-interactions -->
        <div
          class="ai-resizer"
          class:dragging={resizingAiPanel}
          title="左右拖动调整 AI 面板宽度（双击恢复默认）"
          on:pointerdown={startAiPanelResize}
          on:dblclick={resetAiPanelWidth}
        ></div>
      {/if}
      <div
        class="ai-drawer-wrap"
        class:mobile-full={$isMobileShell}
        style={$isMobileShell ? undefined : `width: ${aiPanelWidth}px`}
      >
        {#await import("./lib/ai/AiPanel.svelte") then { default: AiPanel }}
          <AiPanel
            instanceId="primary-docked"
            isPrimary={true}
            isFloating={false}
            onToggleFloat={toggleAiPanelMode}
            isWide={!$isMobileShell && aiPanelWidth >= 560}
            onToggleWide={toggleAiPanelWide}
            onJumpHeading={jumpToHeading}
            onJumpLine={(ln) => void editorPaneRef?.scrollToLine?.(ln)}
            onOpenLocalLink={(href) => void openLocalHrefFromAi(href)}
            onInsertIntoDoc={insertAiIntoDoc}
            onApplyDocEdit={applyAiDocEdit}
            onSolidifyXRay={solidifyXRayFromPanel}
            onSpawnNewWindow={(tid, title) => spawnAiFloatingWindow({ threadId: tid ?? null, title })}
            onOpenLightbox={(svgHtml) => (aiLightboxItem = { kind: "svg", svgHtml })}
          />
        {/await}
      </div>
    {/if}
  </div>
  {#if $isMobileShell}
    {#await import("./lib/components/MobileNavBar.svelte") then { default: MobileNavBar }}
      <MobileNavBar onRequestTtsStart={() => void startGlobalTts()} />
    {/await}
  {:else}
    <StatusBar />
  {/if}

  {#if $aiConfig.enabled && $aiConfig.selectionPopover}
    {#await import("./lib/ai/SelectionPopover.svelte") then { default: SelectionPopover }}
      <SelectionPopover
        onEditorRewrite={(inst, label) => editorPaneRef?.triggerInlineAi?.(inst, label)}
      />
    {/await}
  {/if}

  {#if $aiConfig.enabled && $aiPanelOpen && !$isMobileShell && aiPanelMode === "floating"}
    <div
      class="ai-float-dialog"
      class:maximized={aiFloatMaximized}
      role="dialog"
      aria-label="AI 伴读助手"
      style="left: {aiFloatX}px; top: {aiFloatY}px; width: {aiFloatW}px; height: {aiFloatH}px;"
    >
      <!-- svelte-ignore a11y-no-static-element-interactions -->
      <div
        class="ai-float-bar"
        on:pointerdown={startAiFloatDrag}
        on:dblclick={toggleAiFloatMax}
        title="按住拖动悬浮对话框，双击放大/还原"
      >
        <span class="afb-title">⠿ ✨ AI 伴读助手</span>
        <div class="afb-actions">
          <button
            type="button"
            class="afb-btn"
            on:click={toggleAiPanelMode}
            title="停靠回右侧边栏"
          >📌 停靠</button>
          <button
            type="button"
            class="afb-btn"
            on:click={toggleAiFloatMax}
            title={aiFloatMaximized ? "还原悬浮窗大小" : "放大悬浮窗"}
          >{aiFloatMaximized ? "⤡" : "⤢"}</button>
          <button
            type="button"
            class="afb-btn"
            on:click={() => aiPanelOpen.set(false)}
            title="关闭 AI 助手"
          >×</button>
        </div>
      </div>
      <div class="ai-float-body">
        {#await import("./lib/ai/AiPanel.svelte") then { default: AiPanel }}
          <AiPanel
            instanceId="primary-float"
            isPrimary={true}
            isFloating={true}
            onToggleFloat={toggleAiPanelMode}
            isWide={aiFloatMaximized || aiFloatW >= 560}
            onToggleWide={toggleAiFloatMax}
            onJumpHeading={jumpToHeading}
            onJumpLine={(ln) => void editorPaneRef?.scrollToLine?.(ln)}
            onOpenLocalLink={(href) => void openLocalHrefFromAi(href)}
            onInsertIntoDoc={insertAiIntoDoc}
            onApplyDocEdit={applyAiDocEdit}
            onSolidifyXRay={solidifyXRayFromPanel}
            onSpawnNewWindow={(tid, title) => spawnAiFloatingWindow({ threadId: tid ?? null, title })}
            onOpenLightbox={(svgHtml) => (aiLightboxItem = { kind: "svg", svgHtml })}
          />
        {/await}
      </div>
      <!-- svelte-ignore a11y-no-static-element-interactions -->
      <div class="af-handle af-w" on:pointerdown={(e) => startAiFloatResize("w", e)} title="拖动调整左边界"></div>
      <!-- svelte-ignore a11y-no-static-element-interactions -->
      <div class="af-handle af-e" on:pointerdown={(e) => startAiFloatResize("e", e)} title="拖动调整右边界"></div>
      <!-- svelte-ignore a11y-no-static-element-interactions -->
      <div class="af-handle af-s" on:pointerdown={(e) => startAiFloatResize("s", e)} title="拖动调整底边高度"></div>
      <!-- svelte-ignore a11y-no-static-element-interactions -->
      <div class="af-handle af-se" on:pointerdown={(e) => startAiFloatResize("se", e)} title="拖动右下角缩放"></div>
    </div>
  {/if}

  {#if $aiConfig.enabled}
    {#each $aiFloatingWindows as win (win.windowId)}
      <!-- svelte-ignore a11y-no-static-element-interactions -->
      <div
        class="ai-float-dialog extra-win"
        class:maximized={win.maximized}
        role="dialog"
        aria-label={win.title}
        tabindex="-1"
        style="left: {win.x}px; top: {win.y}px; width: {win.width}px; height: {win.height}px; z-index: {206 + win.zIndex};"
        on:pointerdown={() => bringAiWindowToFront(win.windowId)}
      >
        <!-- svelte-ignore a11y-no-static-element-interactions -->
        <div
          class="ai-float-bar"
          on:pointerdown={(e) => startExtraWinDrag(win.windowId, e)}
          on:dblclick={() => toggleExtraWinMax(win.windowId)}
          title="按住拖动独立对话窗，双击放大/还原"
        >
          <span class="afb-title">⠿ 🪟 {win.title}</span>
          <div class="afb-actions">
            <button
              type="button"
              class="afb-btn"
              on:click={() => toggleExtraWinMax(win.windowId)}
              title={win.maximized ? "还原窗口大小" : "放大窗口"}
            >{win.maximized ? "⤡" : "⤢"}</button>
            <button
              type="button"
              class="afb-btn"
              on:click={() => closeAiFloatingWindow(win.windowId)}
              title="关闭此独立 AI 对话窗"
            >×</button>
          </div>
        </div>
        <div class="ai-float-body">
          {#await import("./lib/ai/AiPanel.svelte") then { default: AiPanel }}
            <AiPanel
              instanceId={win.windowId}
              initialThreadId={win.threadId}
              isPrimary={false}
              isFloating={true}
              isWide={win.maximized || win.width >= 560}
              onToggleWide={() => toggleExtraWinMax(win.windowId)}
              onClose={() => closeAiFloatingWindow(win.windowId)}
              onJumpHeading={jumpToHeading}
              onJumpLine={(ln) => void editorPaneRef?.scrollToLine?.(ln)}
              onOpenLocalLink={(href) => void openLocalHrefFromAi(href)}
              onInsertIntoDoc={insertAiIntoDoc}
              onApplyDocEdit={applyAiDocEdit}
              onSolidifyXRay={solidifyXRayFromPanel}
              onSpawnNewWindow={(tid, title) => spawnAiFloatingWindow({ threadId: tid ?? null, title })}
              onOpenLightbox={(svgHtml) => (aiLightboxItem = { kind: "svg", svgHtml })}
            />
          {/await}
        </div>
        <!-- svelte-ignore a11y-no-static-element-interactions -->
        <div class="af-handle af-w" on:pointerdown={(e) => startExtraWinResize(win.windowId, "w", e)} title="拖动调整左边界"></div>
        <!-- svelte-ignore a11y-no-static-element-interactions -->
        <div class="af-handle af-e" on:pointerdown={(e) => startExtraWinResize(win.windowId, "e", e)} title="拖动调整右边界"></div>
        <!-- svelte-ignore a11y-no-static-element-interactions -->
        <div class="af-handle af-s" on:pointerdown={(e) => startExtraWinResize(win.windowId, "s", e)} title="拖动调整底边高度"></div>
        <!-- svelte-ignore a11y-no-static-element-interactions -->
        <div class="af-handle af-se" on:pointerdown={(e) => startExtraWinResize(win.windowId, "se", e)} title="拖动右下角缩放"></div>
      </div>
    {/each}
  {/if}

  {#if fontZoomHud}
    <div class="font-zoom-hud" aria-live="polite">{fontZoomHud}</div>
  {/if}

  <UnsavedCloseDialog />

  <Lightbox item={aiLightboxItem} onClose={() => (aiLightboxItem = null)} />

  {#if $codePeekTarget}
    {#await import("./lib/components/CodePeekModal.svelte") then { default: CodePeekModal }}
      <CodePeekModal
        onInsertText={(refText) => {
          const cur = $doc.content;
          const sep = cur.endsWith("\n") ? "" : "\n";
          applyAiDocEdit(`${cur}${sep}${refText}\n`);
        }}
      />
    {/await}
  {/if}

  {#if $diffWorkbenchState}
    {#await import("./lib/components/DiffWorkbenchModal.svelte") then { default: DiffWorkbenchModal }}
      <DiffWorkbenchModal />
    {/await}
  {/if}

  {#if $publishStudioState}
    {#await import("./lib/components/PublishStudioModal.svelte") then { default: PublishStudioModal }}
      <PublishStudioModal
        getPreviewContainer={() => editorPaneRef?.getPreviewContainer?.() ?? null}
        onInsertText={(snippet) => {
          const cur = $doc.content;
          const sep = cur.endsWith("\n") ? "" : "\n";
          applyAiDocEdit(`${cur}${sep}${snippet}`);
        }}
      />
    {/await}
  {/if}

  {#if $personaStudioState}
    {#await import("./lib/components/PersonaStudioModal.svelte") then { default: PersonaStudioModal }}
      <PersonaStudioModal
        getPreviewContainer={() => editorPaneRef?.getPreviewContainer?.() ?? null}
        onInsertText={(snippet) => {
          const cur = $doc.content;
          const sep = cur.endsWith("\n") ? "" : "\n";
          applyAiDocEdit(`${cur}${sep}${snippet}`);
        }}
      />
    {/await}
  {/if}

  {#if $brainHubState}
    {#await import("./lib/components/BrainHubModal.svelte") then { default: BrainHubModal }}
      <BrainHubModal onOpenHit={jumpToFileLine} />
    {/await}
  {/if}

  {#if $slideDeckState}
    {#await import("./lib/components/SlideDeckModal.svelte") then { default: SlideDeckModal }}
      <SlideDeckModal />
    {/await}
  {/if}

  {#if $commandPaletteState}
    {#await import("./lib/components/CommandPaletteModal.svelte") then { default: CommandPaletteModal }}
      <CommandPaletteModal
        onJumpHeading={jumpToHeading}
        onOpenFileHit={jumpToFileLine}
        onExportHtml={handleExportHtml}
        onPrintPdf={() => void handlePrintPdf()}
      />
    {/await}
  {/if}

  {#if $ttsBarVisible}
    {#await import("./lib/components/TtsFloatingBar.svelte") then { default: TtsFloatingBar }}
      <TtsFloatingBar onRequestStart={() => void startGlobalTts()} />
    {/await}
  {/if}

  {#if $libraryModalState}
    {#await import("./lib/components/LibrarySyncModal.svelte") then { default: LibrarySyncModal }}
      <LibrarySyncModal />
    {/await}
  {/if}

  {#if $ebookConverterOpen}
    {#await import("./lib/components/EbookConverterModal.svelte") then { default: EbookConverterModal }}
      <EbookConverterModal />
    {/await}
  {/if}
</div>

<style>
  .app {
    display: flex;
    flex-direction: column;
    height: 100%;
    background: var(--bg);
    padding-left: var(--safe-left);
    padding-right: var(--safe-right);
  }
  .app.mobile-shell .body {
    position: relative;
    padding-bottom: calc(var(--mobile-tabbar-h) + var(--safe-bottom));
  }
  .mobile-drawer-backdrop {
    position: fixed;
    inset: 0;
    z-index: 260;
    background: rgba(15, 23, 42, 0.42);
    display: flex;
    align-items: flex-end;
    padding-bottom: calc(var(--mobile-tabbar-h) + var(--safe-bottom));
  }
  .sidebar.mobile-drawer {
    width: 100%;
    height: min(76vh, 620px);
    flex-direction: column;
    border-radius: 16px 16px 0 0;
    border-top: 1px solid var(--border);
    box-shadow: 0 -12px 32px rgba(0, 0, 0, 0.24);
  }
  .mobile-drawer-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 10px 14px;
    font-size: 13.5px;
    font-weight: 600;
    border-bottom: 1px solid var(--border-soft);
    background: var(--bg-soft);
    flex-shrink: 0;
  }
  .mobile-drawer-close {
    width: 30px;
    height: 30px;
    border-radius: 8px;
    font-size: 18px;
    color: var(--fg-muted);
  }
  .ai-drawer-wrap.mobile-full {
    position: fixed;
    top: var(--safe-top);
    left: var(--safe-left);
    right: var(--safe-right);
    bottom: calc(var(--mobile-tabbar-h) + var(--safe-bottom));
    width: 100% !important;
    z-index: 250;
    border-left: none;
    box-shadow: 0 -8px 28px rgba(0, 0, 0, 0.2);
  }
  .body {
    flex: 1;
    display: flex;
    min-height: 0;
  }
  .sidebar {
    width: var(--sidebar-w);
    flex-shrink: 0;
    background: var(--bg);
    overflow: hidden;
    position: relative;
    display: flex;
  }
  /* 折叠按钮：侧栏内右边缘的竖条 */
  .sidebar-collapse {
    width: 20px;
    flex-shrink: 0;
    align-self: stretch;
    background: var(--bg-soft);
    border: none;
    border-left: 1px solid var(--border-soft);
    color: var(--fg-soft);
    font-size: 20px;
    font-weight: 700;
    line-height: 1;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: background 0.12s, color 0.12s;
  }
  .sidebar-collapse:hover {
    background: var(--accent);
    color: #fff;
  }
  .sidebar-resizer {
    position: relative;
    width: 6px;
    flex-shrink: 0;
    cursor: col-resize;
    z-index: 10;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--bg);
  }
  .sidebar-resizer::before {
    content: "";
    position: absolute;
    inset: 0 auto 0 0;
    width: 1px;
    background: var(--border-soft);
  }
  .sidebar-resizer::after {
    content: "";
    width: 2px;
    height: 28px;
    border-radius: 2px;
    background: var(--border);
    opacity: 0;
    transition: opacity 0.15s, background 0.15s;
  }
  .sidebar-resizer:hover::after,
  .sidebar-resizer.dragging::after {
    opacity: 1;
    background: var(--accent);
  }
  .sidebar-resizer:hover,
  .sidebar-resizer.dragging {
    background: color-mix(in srgb, var(--accent) 14%, transparent);
  }
  /* 恢复按钮：侧栏隐藏时贴左缘的竖条 */
  .sidebar-restore {
    width: 20px;
    flex-shrink: 0;
    background: var(--bg-soft);
    border: none;
    border-right: 1px solid var(--border-soft);
    color: var(--fg-soft);
    font-size: 20px;
    font-weight: 700;
    line-height: 1;
    cursor: pointer;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding-top: 8px;
    transition: background 0.12s, color 0.12s;
  }
  .sidebar-restore:hover {
    background: var(--accent);
    color: #fff;
  }
  .main {
    flex: 1;
    min-width: 0;
    overflow: hidden;
  }
  .ai-drawer-wrap {
    position: relative;
    flex-shrink: 0;
    background: var(--bg);
    overflow: hidden;
    display: flex;
    flex-direction: column;
  }
  .ai-resizer {
    position: relative;
    width: 7px;
    flex-shrink: 0;
    cursor: col-resize;
    z-index: 12;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--bg);
  }
  .ai-resizer::before {
    content: "";
    position: absolute;
    inset: 0 0 0 auto;
    width: 1px;
    background: var(--border-soft);
  }
  .ai-resizer::after {
    content: "";
    width: 3px;
    height: 32px;
    border-radius: 3px;
    background: var(--border);
    opacity: 0.75;
    transition: opacity 0.15s, background 0.15s, height 0.15s;
  }
  .ai-resizer:hover::after,
  .ai-resizer.dragging::after {
    opacity: 1;
    height: 44px;
    background: var(--accent);
  }
  .ai-resizer:hover,
  .ai-resizer.dragging {
    background: color-mix(in srgb, var(--accent) 14%, transparent);
  }
  .ai-float-dialog {
    position: fixed;
    z-index: 205;
    display: flex;
    flex-direction: column;
    border-radius: 12px;
    border: 1px solid var(--border);
    background: color-mix(in srgb, var(--bg) 96%, transparent);
    backdrop-filter: blur(12px);
    box-shadow:
      0 18px 48px rgba(0, 0, 0, 0.24),
      0 0 0 1px color-mix(in srgb, var(--accent) 14%, transparent);
    overflow: hidden;
  }
  .ai-float-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 5px 10px;
    background: var(--bg-soft);
    border-bottom: 1px solid var(--border-soft);
    cursor: grab;
    user-select: none;
    flex-shrink: 0;
  }
  .ai-float-bar:active {
    cursor: grabbing;
  }
  .afb-title {
    font-size: 12px;
    font-weight: 600;
    color: var(--fg);
  }
  .afb-actions {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .afb-btn {
    height: 22px;
    padding: 0 7px;
    border-radius: 5px;
    border: 1px solid var(--border-soft);
    background: var(--bg);
    color: var(--fg-soft);
    font-size: 11.5px;
    cursor: pointer;
  }
  .afb-btn:hover {
    color: var(--accent);
    border-color: var(--accent);
  }
  .ai-float-body {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
  }
  .af-handle {
    position: absolute;
    z-index: 4;
  }
  .af-w {
    left: 0;
    top: 28px;
    bottom: 14px;
    width: 6px;
    cursor: ew-resize;
  }
  .af-e {
    right: 0;
    top: 28px;
    bottom: 14px;
    width: 6px;
    cursor: ew-resize;
  }
  .af-s {
    left: 10px;
    right: 14px;
    bottom: 0;
    height: 6px;
    cursor: ns-resize;
  }
  .af-se {
    right: 2px;
    bottom: 2px;
    width: 14px;
    height: 14px;
    cursor: nwse-resize;
    border-radius: 2px;
    background: linear-gradient(135deg, transparent 50%, var(--border) 50%);
    opacity: 0.8;
  }
  .af-se:hover {
    opacity: 1;
    background: linear-gradient(135deg, transparent 50%, var(--accent) 50%);
  }
  .font-zoom-hud {
    position: fixed;
    right: 20px;
    bottom: 42px;
    z-index: 350;
    padding: 5px 12px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--bg-elevated, var(--bg)) 92%, transparent);
    border: 1px solid var(--border);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.2);
    font-size: 12.5px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: var(--fg);
    pointer-events: none;
  }
</style>
