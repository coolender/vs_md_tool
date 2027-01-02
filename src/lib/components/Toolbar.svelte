<script lang="ts">
  import { tick } from "svelte";
  import { mode, cycleMode } from "../stores/mode.ts";
  import { doc, openNew, markSaved } from "../stores/doc.ts";
  import { basename } from "../utils.ts";
  import { theme } from "../theme/theme.ts";
  import { saveFile, saveAsFile, isTauri, isMobile, isWindows } from "../tauri/fs.ts";
  import {
    openDocumentDialog,
    openDocumentFromPath,
    convertTabToEditableMarkdown,
    savePdfCompanionNote,
  } from "../formats/loader.ts";
  import { pushRecent, recentFiles } from "../stores/recent.ts";
  import { settings, updateSettings } from "../stores/settings.ts";
  import {
    themePrefs,
    updateThemePrefs,
    stepFontSize,
    resetFontSize,
    MIN_FONT_SIZE,
    MAX_FONT_SIZE,
  } from "../stores/themePrefs.ts";
  import { t, tr } from "../i18n/index.ts";
  import { editorHistory } from "../editor/editorState.ts";
  import { saveError } from "../stores/fileWatch.ts";
  import { canGoBack, canGoForward } from "../stores/navHistory.ts";
  import { aiConfig, aiPanelOpen, settingsModalRequest } from "../ai/store.ts";
  import { openDocDiffWorkbench } from "../code/gitClient.ts";
  import { openPublishStudio } from "../monetize/profile.ts";
  import { openPersonaStudio } from "../persona/store.ts";
  import { openBrainHub } from "../brain/store.ts";
  import { openSlideDeck } from "../deck/store.ts";
  import { openCommandPalette } from "../command/store.ts";
  import { openEbookConverter } from "../formats/converterStore.ts";
  import { isMobileShell, mobileTocOpen, openLibraryModal } from "../mobile/store.ts";
  import {
    libraryDirStore,
    importActiveTabToLibrary,
    isPathInLibrary,
  } from "../mobile/libraryVault.ts";
  import { ttsBarVisible, ttsState, openTtsBar, closeTtsBar } from "../persona/ttsReader.ts";
  import AiSettingsSection from "../ai/AiSettingsSection.svelte";
  import Bookmarks from "./Bookmarks.svelte";

  // 撤销/重做/前进/后退/导出回调（由 App 注入）
  export let onUndo: () => void = () => {};
  export let onRedo: () => void = () => {};
  export let onBack: () => void = () => {};
  export let onForward: () => void = () => {};
  export let onExportHtml: () => Promise<void> | void = async () => {};
  export let onExportDocx: () => Promise<void> | void = async () => {};
  export let onCopyWechat: () => Promise<void> | void = async () => {};
  export let onPrintPdf: () => void = () => {};

  let busy = false;
  let showOpenMenu = false;
  let showExportMenu = false;
  let showSettings = false;
  let importingShelf = false;

  $: inLibrary = isPathInLibrary($doc.path, $libraryDirStore);

  async function handleQuickImportToLibrary() {
    if (importingShelf || !isTauri) return;
    importingShelf = true;
    try {
      const item = await importActiveTabToLibrary();
      if (item) alert(`已收入本地书架：${item.name}`);
    } catch (e) {
      alert("收入书架失败: " + String(e));
    } finally {
      importingShelf = false;
    }
  }

  $: if ($settingsModalRequest.open) {
    const focusAi = $settingsModalRequest.focusAi;
    settingsModalRequest.set({ open: false });
    showSettings = true;
    if (focusAi) {
      void tick().then(() => {
        document.getElementById("ai-settings-anchor")?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    }
  }

  async function handleOpen() {
    if (busy) return;
    busy = true;
    showOpenMenu = false;
    try {
      await openDocumentDialog();
    } catch (e) {
      alert(tr("dialog.openFailed") + String(e));
    } finally {
      busy = false;
    }
  }

  async function openRecent(path: string) {
    showOpenMenu = false;
    if (!isTauri) return;
    try {
      const opened = await openDocumentFromPath(path);
      if (opened) pushRecent(path);
    } catch (e) {
      alert(`${tr("dialog.fileMissing")}\n${String(e)}`);
    }
  }

  async function handleSave() {
    if (busy) return;
    busy = true;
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
      }
    } catch (e) {
      alert(tr("dialog.saveFailed") + String(e));
    } finally {
      busy = false;
    }
  }

  async function handleSaveAs() {
    if (busy) return;
    busy = true;
    try {
      if ($doc.readOnlySource) {
        await convertTabToEditableMarkdown();
        return;
      }
      const saved = await saveAsFile($doc.content);
      if (saved) {
        markSaved(saved);
        pushRecent(saved);
      }
    } catch (e) {
      alert(tr("dialog.saveAsFailed") + String(e));
    } finally {
      busy = false;
    }
  }

  async function handleExportHtml() {
    if (busy) return;
    showExportMenu = false;
    busy = true;
    try {
      await onExportHtml();
    } finally {
      busy = false;
    }
  }

  function handleExportPdf() {
    showExportMenu = false;
    onPrintPdf();
  }

  async function handleExportDocx() {
    if (busy) return;
    showExportMenu = false;
    busy = true;
    try {
      await onExportDocx();
    } finally {
      busy = false;
    }
  }

  async function handleCopyWechat() {
    if (busy) return;
    showExportMenu = false;
    busy = true;
    try {
      await onCopyWechat();
    } finally {
      busy = false;
    }
  }

  function handleNew() {
    openNew();
  }

  function toggleOpenMenu() {
    showOpenMenu = !showOpenMenu;
  }

  // 点击外部关闭“最近文件”与“导出”下拉
  function handleWindowClick(e: MouseEvent) {
    const el = e.target as HTMLElement | null;
    if (showOpenMenu && el && !el.closest(".open-wrap")) {
      showOpenMenu = false;
    }
    if (showExportMenu && el && !el.closest(".export-wrap")) {
      showExportMenu = false;
    }
  }

  function setMode(m: "split" | "read" | "edit") {
    mode.set(m);
  }

  function toggleTheme() {
    theme.toggle();
  }

  // 中英文快速切换：循环 zh <-> en，放到工具栏方便英文用户
  function toggleLocale() {
    updateSettings({ locale: $settings.locale === "zh" ? "en" : "zh" });
  }

  function splitIconText(label: string): [string, string] {
    const idx = label.indexOf(" ");
    if (idx <= 0) return [label, ""];
    return [label.slice(0, idx), label.slice(idx + 1).trim()];
  }

  // —— Windows 分级无损文件关联（默认仅推荐 .md，按需开启其它格式）——
  interface AssocConfig {
    md: boolean;
    ebook: boolean;
    data: boolean;
    commonOpenWith: boolean;
    txtPrimary: boolean;
  }
  let mdAssocState: "unknown" | "registered" | "not" = "unknown";
  let assocBusy = false;
  let assocCfg: AssocConfig = {
    md: false,
    ebook: false,
    data: false,
    commonOpenWith: false,
    txtPrimary: false,
  };
  let assocStatusMsg = "";
  let lastSettingsOpenForAssoc = false;

  async function refreshAssocStatus() {
    if (!isTauri || !isWindows) return;
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const status = await invoke<AssocConfig>("get_file_associations_status");
      assocCfg = status;
      mdAssocState = status.md ? "registered" : "not";
    } catch {
      mdAssocState = "not";
    }
  }

  async function checkMdAssociation() {
    await refreshAssocStatus();
  }

  $: if (showSettings && !lastSettingsOpenForAssoc) {
    lastSettingsOpenForAssoc = true;
    assocStatusMsg = "";
    if (isTauri && isWindows) void refreshAssocStatus();
  } else if (!showSettings && lastSettingsOpenForAssoc) {
    lastSettingsOpenForAssoc = false;
  }

  async function applyAssocConfig() {
    if (assocBusy || !isTauri || !isWindows) return;
    assocBusy = true;
    assocStatusMsg = "";
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const res = await invoke<AssocConfig>("apply_file_associations", { config: assocCfg });
      assocCfg = res;
      mdAssocState = res.md ? "registered" : "not";
      assocStatusMsg = "✓ 已应用（若双击仍由旧应用打开，请点「系统默认应用」确认一次）";
    } catch (e) {
      assocStatusMsg = `⚠ 应用失败：${String(e)}`;
    } finally {
      assocBusy = false;
    }
  }

  async function clearAllAssoc() {
    if (assocBusy || !isTauri || !isWindows) return;
    if (!confirm("确定清除所有 VsMReader 格式关联并还原备份的默认程序吗？（不会删除系统 .txt 右键新建菜单）")) {
      return;
    }
    assocBusy = true;
    assocStatusMsg = "";
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const ok = await invoke<boolean>("clear_all_file_associations");
      await refreshAssocStatus();
      assocStatusMsg = ok ? "✓ 已无损清除全部关联，恢复绿色无痕" : "⚠ 清除未完全成功";
    } catch (e) {
      assocStatusMsg = `⚠ 清除失败：${String(e)}`;
    } finally {
      assocBusy = false;
    }
  }

  async function openWinDefaultApps() {
    if (!isTauri || !isWindows) return;
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke<boolean>("open_windows_default_apps_settings");
    } catch {
      /* ignore */
    }
  }

  async function toggleMdAssociation() {
    if (assocBusy || mdAssocState === "unknown") return;
    assocBusy = true;
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      if (mdAssocState === "registered") {
        if (!confirm(tr("assoc.confirmUnregister"))) return;
        await invoke<boolean>("unregister_md_association");
        await refreshAssocStatus();
      } else {
        const ok = await invoke<boolean>("register_md_association");
        if (ok) {
          await refreshAssocStatus();
          // Windows UserChoice 保护：程序不能直接抢占"默认应用"，
          // 已注册 ProgID + 打开方式列表。引导用户完成最后一步。
          alert(
            tr("assoc.registered.title") + "\n\n" + tr("assoc.registered.body"),
          );
        } else {
          alert(tr("assoc.registerFailed"));
        }
      }
    } catch (e) {
      alert(tr("assoc.opFailed") + String(e));
    } finally {
      assocBusy = false;
    }
  }

  // 启动时检查一次关联状态（仅 Windows 桌面端；macOS/Linux 无注册表式关联）
  if (isTauri && isWindows) void checkMdAssociation();
</script>

<svelte:window on:click={handleWindowClick} />

{#if $isMobileShell}
  <header class="toolbar mobile-topbar">
    <div class="group">
      <button type="button" class="btn icon mob-btn" on:click={handleOpen} title={tr("toolbar.open")} aria-label={tr("toolbar.open")}>📂</button>
      {#if isTauri && !inLibrary}
        <button
          type="button"
          class="btn mob-chip"
          disabled={importingShelf}
          on:click={() => void handleQuickImportToLibrary()}
          title="将当前文档一键收入内置书架"
        >{importingShelf ? "…" : "📥 入架"}</button>
      {/if}
    </div>

    <button
      type="button"
      class="title mob-title"
      on:click={() => mobileTocOpen.update((v) => !v)}
      title="点击展开目录与书架文件"
    >
      {basename($doc.path ?? tr("doc.untitled"))}{#if $doc.dirty}<span class="dirty">{$t("toolbar.dirty")}</span>{/if}
    </button>

    <div class="group">
      {#if !$doc.readOnlySource && $doc.dirty}
        <button type="button" class="btn primary mob-save" on:click={handleSave} title={tr("toolbar.save")}>保存</button>
      {/if}
      <button
        type="button"
        class="btn icon mob-btn"
        on:click={() => openLibraryModal("landrop")}
        title="局域网扫码传书 / WebDAV 同步"
        aria-label="传书同步"
      >📲</button>
      <button
        type="button"
        class="btn icon mob-btn"
        on:click={() => openCommandPalette("")}
        title={tr("toolbar.palette.title")}
        aria-label={tr("toolbar.palette.title")}
      >⌘</button>
      <button
        type="button"
        class="btn icon mob-btn"
        on:click={() => (showSettings = true)}
        title={tr("toolbar.settings")}
        aria-label={tr("toolbar.settings")}
      >⚙</button>
    </div>
  </header>
{:else}
<header class="toolbar">
  <div class="group">
    <button class="btn" on:click={handleNew} title={tr("toolbar.new")}>{$t("toolbar.new")}</button>
    <div class="open-wrap">
      <button class="btn" on:click={handleOpen} title={tr("toolbar.open")}>{$t("toolbar.open")}</button>
      {#if isTauri && $recentFiles.length > 0}
        <button class="btn open-caret" on:click={toggleOpenMenu} title={tr("toolbar.recent")}>▾</button>
      {/if}
      {#if showOpenMenu}
        <div
          class="open-menu"
          role="menu"
          tabindex="-1"
          on:click|stopPropagation
          on:keydown={(e) => { if (e.key === "Escape") showOpenMenu = false; }}
        >
          <div class="open-menu-head">{$t("toolbar.recent")}</div>
          {#each $recentFiles.slice(0, 15) as f}
            <button class="open-menu-item" role="menuitem" on:click={() => openRecent(f.path)} title={f.path}>
              <span class="open-menu-name">{f.name}</span>
            </button>
          {/each}
        </div>
      {/if}
    </div>
    <button class="btn primary" on:click={handleSave} title={tr("toolbar.save")}>
      {$t("toolbar.save")}{$doc.dirty ? " *" : ""}
    </button>
    <button class="btn" on:click={handleSaveAs} title={tr("toolbar.saveAs")}>{$t("toolbar.saveAs")}</button>
    <div class="open-wrap export-wrap">
      <button class="btn" on:click={handleExportHtml} title={tr("toolbar.exportHtml")}>{$t("toolbar.export")}</button>
      <button class="btn open-caret" on:click={() => (showExportMenu = !showExportMenu)} title={tr("toolbar.export")}>▾</button>
      {#if showExportMenu}
        <div
          class="open-menu"
          role="menu"
          tabindex="-1"
          on:click|stopPropagation
          on:keydown={(e) => { if (e.key === "Escape") showExportMenu = false; }}
        >
          <button class="open-menu-item" role="menuitem" on:click={handleExportHtml}>
            <span class="open-menu-name">{$t("toolbar.exportHtml")}</span>
          </button>
          <button class="open-menu-item" role="menuitem" on:click={handleExportPdf}>
            <span class="open-menu-name">{$t("toolbar.exportPdf")}</span>
          </button>
          <button class="open-menu-item" role="menuitem" on:click={handleExportDocx}>
            <span class="open-menu-name">{$t("toolbar.exportDocx")}</span>
          </button>
          <button
            class="open-menu-item"
            role="menuitem"
            on:click={() => {
              showExportMenu = false;
              openEbookConverter();
            }}
          >
            <span class="open-menu-name">{$t("toolbar.exportEbook")}</span>
          </button>
          <button class="open-menu-item" role="menuitem" on:click={handleCopyWechat}>
            <span class="open-menu-name">{$t("toolbar.copyWechat")}</span>
          </button>
          <button
            class="open-menu-item"
            role="menuitem"
            on:click={() => {
              showExportMenu = false;
              openPublishStudio("cards");
            }}
          >
            <span class="open-menu-name">{$t("toolbar.studio.cards")}</span>
          </button>
          <button
            class="open-menu-item"
            role="menuitem"
            on:click={() => {
              showExportMenu = false;
              openPublishStudio("paywall");
            }}
          >
            <span class="open-menu-name">{$t("toolbar.studio.paywall")}</span>
          </button>
          <button
            class="open-menu-item"
            role="menuitem"
            on:click={() => {
              showExportMenu = false;
              openSlideDeck();
            }}
          >
            <span class="open-menu-name">{$t("toolbar.slides.export")}</span>
          </button>
          <button
            class="open-menu-item"
            role="menuitem"
            on:click={() => {
              showExportMenu = false;
              openPublishStudio("wechat");
            }}
          >
            <span class="open-menu-name">{$t("toolbar.studio.open")}</span>
          </button>
        </div>
      {/if}
    </div>
    <button class="btn icon" on:click={onBack} disabled={!$canGoBack} title={tr("nav.back")} aria-label={tr("nav.back")}>‹</button>
    <button class="btn icon" on:click={onForward} disabled={!$canGoForward} title={tr("nav.forward")} aria-label={tr("nav.forward")}>›</button>
    <button class="btn icon" on:click={onUndo} disabled={!$editorHistory.canUndo} title={tr("toolbar.undo")} aria-label={tr("toolbar.undo")}>↶</button>
    <button class="btn icon" on:click={onRedo} disabled={!$editorHistory.canRedo} title={tr("toolbar.redo")} aria-label={tr("toolbar.redo")}>↷</button>
    {#if $saveError}
      <span class="save-error" title={$saveError}>⚠</span>
    {/if}
  </div>

  <div class="title" title={$doc.path ?? tr("doc.unsaved")}>
    {basename($doc.path ?? tr("doc.untitled"))}
    {#if $doc.dirty}<span class="dirty">{$t("toolbar.dirty")}</span>{/if}
  </div>

  <div class="group">
    <button
      class="btn icon"
      on:click={() => updateSettings({ sidebarVisible: !$settings.sidebarVisible })}
      title={tr("toolbar.toggleSidebar")}
      aria-label={tr("toolbar.toggleSidebar")}
    >
      {#if $settings.sidebarVisible}☰{:else}▦{/if}
    </button>
    <div class="segmented">
      <button
        class="seg {$mode === 'split' ? 'active' : ''}"
        disabled={Boolean($doc.readOnlySource)}
        on:click={() => setMode("split")}
        title={$doc.readOnlySource ? "只读转换视图，点击顶部「转为 .md 编辑」后可编辑" : $doc.formatKind === "pdf" ? "左 PDF · 右伴读笔记" : tr("toolbar.mode.split")}
      >{$t("toolbar.mode.split")}</button>
      <button
        class="seg {$mode === 'read' ? 'active' : ''}"
        on:click={() => setMode("read")}
        title={tr("toolbar.mode.read")}
      >{$t("toolbar.mode.read")}</button>
      <button
        class="seg {$mode === 'edit' ? 'active' : ''}"
        disabled={Boolean($doc.readOnlySource)}
        on:click={() => setMode("edit")}
        title={$doc.readOnlySource ? "只读转换视图，点击顶部「转为 .md 编辑」后可编辑" : tr("toolbar.mode.edit")}
      >{$t("toolbar.mode.edit")}</button>
    </div>
    <div class="segmented font-zoom">
      <button
        type="button"
        class="seg zoom-btn"
        on:click={() => stepFontSize(-1)}
        disabled={$themePrefs.readingFontSize <= MIN_FONT_SIZE}
        title={$t("toolbar.fontZoomOut")}
        aria-label={$t("toolbar.fontZoomOut")}
      >A−</button>
      <button
        type="button"
        class="seg zoom-val"
        on:click={() => resetFontSize()}
        title={$t("toolbar.fontZoomReset")}
        aria-label={$t("toolbar.fontZoomReset")}
      >{$themePrefs.readingFontSize}px</button>
      <button
        type="button"
        class="seg zoom-btn"
        on:click={() => stepFontSize(1)}
        disabled={$themePrefs.readingFontSize >= MAX_FONT_SIZE}
        title={$t("toolbar.fontZoomIn")}
        aria-label={$t("toolbar.fontZoomIn")}
      >A+</button>
    </div>
    <button class="btn icon" on:click={toggleTheme} title={tr("toolbar.toggleTheme")}>
      {$theme === "dark" ? "☀" : $theme === "light" ? "☾" : "◐"}
    </button>
    <button
      class="btn locale"
      on:click={toggleLocale}
      title={tr("toolbar.toggleLocale")}
      aria-label={tr("toolbar.toggleLocale")}
    >
      {$settings.locale === "zh" ? "中" : "En"}
    </button>
    <Bookmarks />
    <button
      type="button"
      class="btn icon tts-toggle"
      class:active={$ttsBarVisible || $ttsState.playing || $ttsState.paused}
      on:click={() => ($ttsBarVisible ? closeTtsBar() : openTtsBar())}
      title={tr("toolbar.tts.title")}
      aria-label={tr("toolbar.tts.title")}
    >{$t("toolbar.tts")}</button>
    <button
      type="button"
      class="btn icon"
      on:click={() => openLibraryModal("shelf")}
      title={tr("toolbar.library.title")}
      aria-label={tr("toolbar.library.title")}
    >📚</button>
    <button
      type="button"
      class="btn icon"
      on:click={() => openCommandPalette("")}
      title={tr("toolbar.palette.title")}
      aria-label={tr("toolbar.palette.title")}
    >⌘</button>
    <button
      type="button"
      class="btn studio-btn"
      on:click={() => openBrainHub("graph")}
      title={tr("toolbar.brain.title")}
    ><span class="btn-ico">{splitIconText($t("toolbar.brain"))[0]}</span>{#if splitIconText($t("toolbar.brain"))[1]}<span class="btn-lbl">{splitIconText($t("toolbar.brain"))[1]}</span>{/if}</button>
    <button
      type="button"
      class="btn studio-btn"
      on:click={() => openSlideDeck()}
      title={tr("toolbar.slides.title")}
    ><span class="btn-ico">{splitIconText($t("toolbar.slides"))[0]}</span>{#if splitIconText($t("toolbar.slides"))[1]}<span class="btn-lbl">{splitIconText($t("toolbar.slides"))[1]}</span>{/if}</button>
    <button
      type="button"
      class="btn studio-btn"
      on:click={() => openPersonaStudio("templates")}
      title={tr("toolbar.persona.title")}
    ><span class="btn-ico">{splitIconText($t("toolbar.persona"))[0]}</span>{#if splitIconText($t("toolbar.persona"))[1]}<span class="btn-lbl">{splitIconText($t("toolbar.persona"))[1]}</span>{/if}</button>
    <button
      type="button"
      class="btn studio-btn"
      on:click={() => openPublishStudio("cards")}
      title={tr("toolbar.monetize.title")}
    ><span class="btn-ico">{splitIconText($t("toolbar.monetize"))[0]}</span>{#if splitIconText($t("toolbar.monetize"))[1]}<span class="btn-lbl">{splitIconText($t("toolbar.monetize"))[1]}</span>{/if}</button>
    {#if isTauri && !isMobile}
      <button
        type="button"
        class="btn studio-btn"
        on:click={() => openDocDiffWorkbench()}
        title={tr("toolbar.diff.title")}
      ><span class="btn-ico">{splitIconText($t("toolbar.diff"))[0]}</span>{#if splitIconText($t("toolbar.diff"))[1]}<span class="btn-lbl">{splitIconText($t("toolbar.diff"))[1]}</span>{/if}</button>
    {/if}
    {#if $aiConfig.enabled}
      <button
        class="btn ai-toggle {$aiPanelOpen ? 'active' : ''}"
        on:click={() => aiPanelOpen.update((v) => !v)}
        title={tr("ai.toggleTitle")}
      >✨ {$t("ai.button")}</button>
    {/if}
    <button class="btn icon" on:click={() => (showSettings = true)} title={tr("toolbar.settings")} aria-label={tr("toolbar.settings")}>⚙</button>
    {#if isTauri && isWindows}
      <button
        class="btn assoc {mdAssocState === 'registered' ? 'active' : ''}"
        on:click={toggleMdAssociation}
        title={mdAssocState === "registered"
          ? tr("toolbar.md.assoc.registered")
          : tr("toolbar.md.assoc")}
        disabled={mdAssocState === "unknown" || assocBusy}
      >
        {mdAssocState === "registered" ? "✓ .md" : ".md"}
      </button>
    {/if}
  </div>
</header>
{/if}

{#if showSettings}
  <div class="overlay" on:click={() => (showSettings = false)} role="presentation">
    <!-- svelte-ignore a11y-no-noninteractive-element-interactions -->
    <div
      class="settings-dialog"
      role="dialog"
      aria-modal="true"
      aria-label={tr("settings.title")}
      tabindex="-1"
      on:click|stopPropagation
      on:keydown={(e) => { if (e.key === "Escape") showSettings = false; }}
    >
      <div class="settings-head">
        <span>{$t("settings.title")}</span>
        <button class="settings-close" on:click={() => (showSettings = false)} aria-label={tr("settings.close")}>×</button>
      </div>
      <label class="settings-row">
        <input type="checkbox" checked={$settings.autoSave} on:change={(e) => updateSettings({ autoSave: e.currentTarget.checked })} />
        <span>{$t("settings.autoSave")}</span>
      </label>
      <label class="settings-row">
        <span>{$t("settings.autoSaveDelay")}</span>
        <input type="number" min="1000" max="600000" step="500" value={$settings.autoSaveDelay} on:change={(e) => updateSettings({ autoSaveDelay: Math.max(1000, Number(e.currentTarget.value) || 300000) })} />
        <span class="hint">{$t("settings.ms")}</span>
      </label>
      <label class="settings-row">
        <input type="checkbox" checked={$settings.watchFiles} on:change={(e) => updateSettings({ watchFiles: e.currentTarget.checked })} />
        <span>{$t("settings.watchFiles")}</span>
      </label>
      <label class="settings-row">
        <span class="label-text">{$t("settings.language")}</span>
        <select
          class="text-input"
          value={$settings.locale}
          on:change={(e) => updateSettings({ locale: e.currentTarget.value as "zh" | "en" })}
        >
          <option value="zh">中文</option>
          <option value="en">English</option>
        </select>
      </label>

      <div class="settings-sep">{$t("settings.layout")}</div>
      <label class="settings-row">
        <span class="label-text">{$t("settings.fontStack")}</span>
        <input
          class="text-input"
          type="text"
          value={$themePrefs.readingFont}
          placeholder={tr("settings.fontStack.placeholder")}
          on:change={(e) => updateThemePrefs({ readingFont: e.currentTarget.value })}
        />
      </label>
      <label class="settings-row">
        <span class="label-text">{$t("settings.fontSize")}</span>
        <input type="number" min={MIN_FONT_SIZE} max={MAX_FONT_SIZE} step="1" value={$themePrefs.readingFontSize} on:change={(e) => updateThemePrefs({ readingFontSize: Math.max(MIN_FONT_SIZE, Math.min(MAX_FONT_SIZE, Number(e.currentTarget.value) || 16)) })} />
        <span class="hint">px</span>
      </label>
      <label class="settings-row">
        <span class="label-text">{$t("settings.lineHeight")}</span>
        <input type="number" min="1.2" max="2.4" step="0.1" value={$themePrefs.readingLineHeight} on:change={(e) => updateThemePrefs({ readingLineHeight: Math.max(1.2, Math.min(2.4, Number(e.currentTarget.value) || 1.7)) })} />
      </label>
      <label class="settings-row">
        <span class="label-text">{$t("settings.maxWidth")}</span>
        <input type="number" min="400" max="1400" step="20" value={$themePrefs.readingMaxWidth} on:change={(e) => updateThemePrefs({ readingMaxWidth: Math.max(400, Math.min(1400, Number(e.currentTarget.value) || 780)) })} />
        <span class="hint">px</span>
      </label>
      <label class="settings-row column">
        <span class="label-text">{$t("settings.customCss")}</span>
        <textarea
          class="css-input"
          rows="4"
          placeholder={tr("settings.customCss.placeholder")}
          value={$themePrefs.customCss}
          on:change={(e) => updateThemePrefs({ customCss: e.currentTarget.value })}
        ></textarea>
      </label>

      {#if isTauri && isWindows}
        <div class="settings-sep">{$t("settings.assoc.title")}</div>
        <div class="assoc-panel">
          <div class="assoc-note">
            默认仅推荐关联 Markdown，不强抢 Word / Excel / 浏览器默认程序。取消关联时无损还原原程序，保留系统右键「新建文本文档」。
          </div>
          <label class="assoc-item">
            <input type="checkbox" bind:checked={assocCfg.md} />
            <span><strong>🟢 Markdown 笔记</strong>（.md · .markdown · .mdx）<em class="assoc-tag">推荐</em></span>
          </label>
          <label class="assoc-item">
            <input type="checkbox" bind:checked={assocCfg.ebook} />
            <span><strong>📚 电子书格式</strong>（.epub · .mobi · .azw3 · .fb2）</span>
          </label>
          <label class="assoc-item">
            <input type="checkbox" bind:checked={assocCfg.data} />
            <span><strong>📊 数据与笔记</strong>（.ipynb · .jsonl · .tsv）</span>
          </label>
          <label class="assoc-item">
            <input type="checkbox" bind:checked={assocCfg.commonOpenWith} />
            <span><strong>📄 通用文档</strong>（.txt · .csv · .pdf · .docx · .html）<em class="assoc-tag safe">仅右键打开方式</em></span>
          </label>
          <label class="assoc-item assoc-sub">
            <input type="checkbox" bind:checked={assocCfg.txtPrimary} />
            <span>同时将 <code>.txt</code> 设为 VsMReader 主关联（重度看 TXT 小说可选）</span>
          </label>
          <div class="assoc-actions">
            <button type="button" class="assoc-btn primary" disabled={assocBusy} on:click={() => void applyAssocConfig()}>
              {assocBusy ? "应用中…" : "应用格式关联"}
            </button>
            <button type="button" class="assoc-btn" disabled={assocBusy} on:click={() => void openWinDefaultApps()}>
              ⚙ 系统默认应用
            </button>
            <button type="button" class="assoc-btn danger" disabled={assocBusy} on:click={() => void clearAllAssoc()}>
              恢复绿色无痕
            </button>
          </div>
          {#if assocStatusMsg}
            <div class="assoc-status">{assocStatusMsg}</div>
          {/if}
        </div>
      {/if}

      <AiSettingsSection />

      <div class="settings-foot">
        {$t("settings.foot")}
      </div>
    </div>
  </div>
{/if}
<style>
  .toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.35rem;
    height: var(--titlebar-h);
    padding: 0 0.45rem;
    background: var(--bg);
    border-bottom: 1px solid var(--border-soft);
    flex-shrink: 0;
  }
  .toolbar.mobile-topbar {
    height: calc(var(--titlebar-h) + var(--safe-top));
    padding-top: var(--safe-top);
    padding-left: 0.4rem;
    padding-right: 0.4rem;
  }
  .mob-btn {
    width: 34px !important;
    height: 34px !important;
    font-size: 16px !important;
  }
  .mob-chip {
    height: 30px;
    padding: 0 8px;
    border-radius: 999px;
    background: var(--accent-soft);
    color: var(--accent);
    font-size: 11.5px;
    font-weight: 600;
  }
  .mob-save {
    height: 30px;
    padding: 0 9px;
    font-size: 12px;
  }
  .mob-title {
    font-weight: 600;
    color: var(--fg);
    min-height: 34px;
    cursor: pointer;
  }
  .group {
    display: flex;
    align-items: center;
    gap: 3px;
    flex-shrink: 0;
    white-space: nowrap;
  }
  .btn {
    height: 28px;
    padding: 0 0.46rem;
    border-radius: var(--radius-sm);
    color: var(--fg);
    font-size: 12px;
    display: inline-flex;
    align-items: center;
    gap: 3px;
    white-space: nowrap;
    flex-shrink: 0;
  }
  .btn:hover {
    background: var(--bg-soft);
  }
  .btn.primary {
    background: var(--accent);
    color: #fff;
  }
  .btn.primary:hover {
    background: var(--accent);
    filter: brightness(1.08);
  }
  .btn.icon {
    width: 26px;
    height: 26px;
    padding: 0;
    justify-content: center;
    font-size: 14.5px;
  }
  .btn.tts-toggle.active {
    color: var(--accent);
    background: var(--accent-soft);
    border: 1px solid color-mix(in srgb, var(--accent) 40%, transparent);
  }
  .studio-btn {
    padding: 0 0.44rem;
    font-size: 11.8px;
    border: 1px solid transparent;
  }
  .studio-btn:hover {
    border-color: var(--border-soft);
  }
  .btn-ico {
    font-size: 12.5px;
    line-height: 1;
  }
  .btn-lbl {
    line-height: 1;
  }
  .btn.assoc {
    padding: 0 0.55rem;
    font-size: 12px;
    font-variant-numeric: tabular-nums;
    color: var(--fg-soft);
    border: 1px solid var(--border-soft);
  }
  .btn.assoc:hover {
    background: var(--bg-soft);
    color: var(--fg);
  }
  .btn.assoc.active {
    color: var(--accent);
    border-color: var(--accent);
  }
  .btn.assoc:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .btn.ai-toggle {
    padding: 0 0.55rem;
    font-size: 12px;
    color: var(--accent);
    border: 1px solid var(--border-soft);
  }
  .btn.ai-toggle.active {
    background: var(--accent-soft);
    border-color: var(--accent);
    font-weight: 600;
  }
  .btn.locale {
    padding: 0 0.55rem;
    font-size: 12px;
    font-weight: 600;
    color: var(--fg-soft);
    border: 1px solid var(--border-soft);
  }
  .btn.locale:hover {
    background: var(--bg-soft);
    color: var(--fg);
  }
  .save-error {
    color: #d33;
    font-size: 14px;
    cursor: help;
    display: inline-flex;
    align-items: center;
  }
  .open-wrap {
    position: relative;
    display: inline-flex;
    align-items: center;
  }
  .open-caret {
    width: 18px;
    padding: 0;
    margin-left: -2px;
    height: 30px;
    border-radius: 0 var(--radius-sm) var(--radius-sm) 0;
    font-size: 11px;
    color: var(--fg-soft);
  }
  .open-caret:hover {
    background: var(--bg-soft);
  }
  .open-menu {
    position: absolute;
    top: 32px;
    left: 0;
    min-width: 260px;
    max-width: 360px;
    max-height: 360px;
    overflow-y: auto;
    background: var(--bg);
    border: 1px solid var(--border-soft);
    border-radius: 6px;
    box-shadow: 0 6px 20px rgba(0, 0, 0, 0.15);
    z-index: 50;
    padding: 4px;
  }
  .open-menu-head {
    padding: 0.3rem 0.7rem;
    font-size: 11px;
    color: var(--fg-muted);
    text-transform: uppercase;
    letter-spacing: 0.05em;
  }
  .open-menu-item {
    display: block;
    width: 100%;
    text-align: left;
    padding: 0.35rem 0.7rem;
    font-size: 12.5px;
    color: var(--fg-soft);
    border-radius: 4px;
  }
  .open-menu-item:hover {
    background: var(--bg-soft);
    color: var(--fg);
  }
  .open-menu-name {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .title {
    flex: 1 1 40px;
    min-width: 0;
    text-align: center;
    font-size: 12.5px;
    color: var(--fg-soft);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    padding: 0 0.35rem;
  }
  .dirty {
    color: var(--accent);
    margin-left: 4px;
  }
  .segmented {
    display: flex;
    background: var(--bg-soft);
    border-radius: var(--radius-sm);
    padding: 2px;
    gap: 1px;
    flex-shrink: 0;
    white-space: nowrap;
  }
  .seg {
    height: 24px;
    padding: 0 0.46rem;
    border-radius: 4px;
    font-size: 11.5px;
    color: var(--fg-soft);
    white-space: nowrap;
    flex-shrink: 0;
  }
  @media (max-width: 1180px) {
    .studio-btn .btn-lbl {
      display: none;
    }
    .studio-btn {
      padding: 0 0.36rem;
    }
  }
  @media (max-width: 1020px) {
    .title {
      display: none;
    }
  }
  .seg:hover {
    color: var(--fg);
  }
  .seg.active {
    background: var(--bg);
    color: var(--fg);
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08);
  }
  .font-zoom .zoom-btn {
    padding: 0 0.45rem;
    font-weight: 600;
  }
  .font-zoom .zoom-btn:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .font-zoom .zoom-val {
    padding: 0 0.35rem;
    font-size: 11px;
    font-variant-numeric: tabular-nums;
    color: var(--fg-muted);
    min-width: 34px;
  }
  .overlay {
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.35);
    z-index: 100;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .settings-dialog {
    width: 480px;
    max-width: 92vw;
    max-height: 88vh;
    overflow-y: auto;
    background: var(--bg);
    border: 1px solid var(--border-soft);
    border-radius: 10px;
    box-shadow: 0 12px 40px rgba(0, 0, 0, 0.25);
    padding: 1.2rem 1.2rem 0.8rem;
    display: flex;
    flex-direction: column;
    gap: 0.7rem;
  }
  .settings-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 15px;
    font-weight: 600;
    color: var(--fg);
    margin-bottom: 0.2rem;
  }
  .settings-close {
    width: 24px;
    height: 24px;
    border-radius: 4px;
    font-size: 16px;
    color: var(--fg-muted);
  }
  .settings-close:hover {
    background: var(--bg-soft);
    color: var(--fg);
  }
  .settings-row {
    display: flex;
    align-items: center;
    gap: 0.6rem;
    font-size: 13px;
    color: var(--fg-soft);
  }
  .settings-row input[type="number"] {
    width: 80px;
    padding: 2px 6px;
    background: var(--bg-soft);
    border: 1px solid var(--border-soft);
    border-radius: 4px;
    color: var(--fg);
    font-size: 12px;
  }
  .settings-row .hint {
    color: var(--fg-muted);
    font-size: 11px;
  }
  .settings-row .label-text {
    width: 64px;
    flex-shrink: 0;
    color: var(--fg-muted);
    font-size: 12px;
  }
  .settings-row .text-input {
    flex: 1;
    min-width: 0;
    padding: 3px 6px;
    background: var(--bg-soft);
    border: 1px solid var(--border-soft);
    border-radius: 4px;
    color: var(--fg);
    font-size: 12px;
  }
  .settings-row.column {
    flex-direction: column;
    align-items: stretch;
    gap: 0.3rem;
  }
  .settings-row.column .label-text {
    width: auto;
  }
  .css-input {
    width: 100%;
    box-sizing: border-box;
    padding: 6px 8px;
    background: var(--bg-soft);
    border: 1px solid var(--border-soft);
    border-radius: 4px;
    color: var(--fg);
    font-family: "JetBrains Mono", "Cascadia Code", Consolas, monospace;
    font-size: 11.5px;
    resize: vertical;
  }
  .settings-sep {
    margin: 0.3rem 0 -0.1rem;
    padding-top: 0.6rem;
    border-top: 1px solid var(--border-soft);
    font-size: 11px;
    color: var(--fg-muted);
    text-transform: uppercase;
    letter-spacing: 0.05em;
  }
  .settings-foot {
    margin-top: 0.3rem;
    font-size: 11px;
    color: var(--fg-muted);
  }
  .assoc-panel {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px 10px;
    border-radius: 7px;
    border: 1px solid var(--border-soft);
    background: var(--bg-soft);
    font-size: 12px;
  }
  .assoc-note {
    font-size: 11.2px;
    color: var(--fg-muted);
    line-height: 1.45;
  }
  .assoc-item {
    display: flex;
    align-items: center;
    gap: 7px;
    color: var(--fg-soft);
    cursor: pointer;
  }
  .assoc-item.assoc-sub {
    padding-left: 20px;
    font-size: 11.5px;
  }
  .assoc-tag {
    margin-left: 5px;
    padding: 0 5px;
    border-radius: 4px;
    font-style: normal;
    font-size: 10.5px;
    background: color-mix(in srgb, var(--accent) 14%, transparent);
    color: var(--accent);
  }
  .assoc-tag.safe {
    background: color-mix(in srgb, #16a34a 14%, transparent);
    color: #15803d;
  }
  :global([data-theme="dark"]) .assoc-tag.safe {
    color: #4ade80;
  }
  .assoc-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 4px;
  }
  .assoc-btn {
    height: 26px;
    padding: 0 10px;
    border-radius: 5px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--fg);
    font-size: 11.5px;
    cursor: pointer;
  }
  .assoc-btn.primary {
    background: var(--accent);
    border-color: var(--accent);
    color: #fff;
    font-weight: 500;
  }
  .assoc-btn.danger:hover:not(:disabled) {
    border-color: #d33;
    color: #d33;
  }
  .assoc-btn:disabled {
    opacity: 0.45;
    cursor: default;
  }
  .assoc-status {
    font-size: 11.2px;
    color: var(--accent);
    line-height: 1.4;
  }
</style>
