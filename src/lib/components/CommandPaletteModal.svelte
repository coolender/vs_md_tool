<script lang="ts">
  import { onMount, tick } from "svelte";
  import {
    commandPaletteState,
    closeCommandPalette,
  } from "../command/store.ts";
  import {
    rankPaletteItems,
    type PaletteCategory,
    type PaletteItem,
  } from "../command/paletteEngine.ts";
  import { tabs, activeId, doc, switchTab, openNew, openFileInTab } from "../stores/doc.ts";
  import { recentFiles } from "../stores/recent.ts";
  import { mode } from "../stores/mode.ts";
  import { theme } from "../theme/theme.ts";
  import { settings, updateSettings } from "../stores/settings.ts";
  import { stepFontSize, resetFontSize } from "../stores/themePrefs.ts";
  import { isTauri, isMobile, isContentUri, readTextFile } from "../tauri/fs.ts";
  import { openLibraryModal, toggleMobileShellPreview } from "../mobile/store.ts";
  import { libraryDirStore, importActiveTabToLibrary } from "../mobile/libraryVault.ts";
  import { extractOutline } from "../markdown/parser.ts";
  import { PERSONA_TEMPLATES } from "../persona/templates.ts";
  import { openPersonaStudio, toggleClozeMode, setElderCareMode } from "../persona/store.ts";
  import { openTtsBar, pauseOrResumeTts, ttsState } from "../persona/ttsReader.ts";
  import { openPublishStudio } from "../monetize/profile.ts";
  import { openDocDiffWorkbench } from "../code/gitClient.ts";
  import { openBrainHub } from "../brain/store.ts";
  import { openSlideDeck } from "../deck/store.ts";
  import { openEbookConverter } from "../formats/converterStore.ts";
  import { AI_SKILLS, type AiSkillDef } from "../ai/scenes.ts";
  import {
    aiConfig,
    aiPanelOpen,
    dispatchAiAction,
    settingsModalRequest,
  } from "../ai/store.ts";
  import { basename } from "../utils.ts";

  export let onJumpHeading: (id: string) => void = () => {};
  export let onOpenFileHit: (path: string, line0: number) => void = () => {};
  export let onExportHtml: () => Promise<void> | void = () => {};
  export let onPrintPdf: () => void = () => {};

  let inputEl: HTMLInputElement;
  let query = "";
  let selectedIdx = 0;
  let workspaceFiles: { path: string; rel_path: string; title: string; is_code: boolean }[] = [];
  let loadedDir: string | null = null;

  const FILTER_CHIPS: { prefix: string; label: string }[] = [
    { prefix: "", label: "全部" },
    { prefix: "> ", label: "⚡ 命令" },
    { prefix: "# ", label: "📑 大纲/重点" },
    { prefix: "@ ", label: "🗂️ 模板(18)" },
    { prefix: "/ ", label: "🤖 AI(19)" },
  ];

  function docDir(p: string | null): string | null {
    if (!p || isContentUri(p)) return null;
    const i = Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\"));
    return i > 0 ? p.slice(0, i) : null;
  }

  async function loadFolderFilesIfNeeded() {
    if (!isTauri) return;
    const dir = docDir($doc.path) ?? ($libraryDirStore || null);
    if (!dir || dir === loadedDir) return;
    loadedDir = dir;
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      workspaceFiles = await invoke<typeof workspaceFiles>("list_workspace_files", {
        dir,
        includeCode: false,
        maxFiles: 120,
      });
    } catch {
      workspaceFiles = [];
    }
  }

  function runSkill(skill: AiSkillDef) {
    if (!$aiConfig.enabled) {
      settingsModalRequest.set({ open: true, focusAi: true });
      return;
    }
    aiPanelOpen.set(true);
    switch (skill.id) {
      case "editDoc":
        dispatchAiAction({ action: "editDoc" });
        break;
      case "docAudit":
        dispatchAiAction({ action: "docAudit" });
        break;
      case "svgChart":
        dispatchAiAction({ action: "svgChart" });
        break;
      case "viralPack":
        dispatchAiAction({ action: "viralPack" });
        break;
      case "studyTutor":
        dispatchAiAction({ action: "studyTutor" });
        break;
      case "slideMaker":
        dispatchAiAction({ action: "slideMaker" });
        break;
      case "knowledgeSynth":
        dispatchAiAction({ action: "knowledgeSynth" });
        break;
      case "codeAgent":
        dispatchAiAction({ action: "codeAgent" });
        break;
      case "gitReview":
        dispatchAiAction({ action: "gitReview" });
        break;
      case "gitSync":
        dispatchAiAction({ action: "gitSync" });
        break;
      case "docVsCode":
        dispatchAiAction({ action: "docVsCode" });
        break;
      case "wikiLinker":
        dispatchAiAction({ action: "wikiLinker" });
        break;
      case "mindmap":
        dispatchAiAction({ action: "mindmap" });
        break;
      case "xray":
        dispatchAiAction({ action: "xray" });
        break;
      case "quiz":
        dispatchAiAction({ action: "quiz" });
        break;
      case "lens":
        dispatchAiAction({ action: "lens", lens: "architect" });
        break;
      default:
        dispatchAiAction({ action: "ask", prompt: skill.slash });
        break;
    }
  }

  function extractHighlights(md: string): string[] {
    const out: string[] = [];
    const re = /==([^=\n]{2,64})==/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(md)) !== null && out.length < 30) {
      const val = m[1].trim();
      if (val && !out.includes(val)) out.push(val);
    }
    return out;
  }

  $: allItems = (() => {
    const items: PaletteItem[] = [
      {
        id: "cmd-library-shelf",
        category: "command",
        icon: "📚",
        title: "打开本地书架 Vault",
        subtitle: "管理内置书架电子书、笔记与阅读进度（支持移动端离线检索与图谱）",
        keywords: "library shelf vault books 书架 图书 导入",
        priority: 28,
        run: () => openLibraryModal("shelf"),
      },
      {
        id: "cmd-library-import-active",
        category: "command",
        icon: "📥",
        title: "将当前文档收入本地书架",
        subtitle: "复制外部文件或 SAF content:// 文档入 app_data_dir/library/",
        keywords: "import shelf library vault 收入书架 入架",
        priority: 25,
        run: async () => {
          try {
            const item = await importActiveTabToLibrary();
            if (item) alert(`已收入本地书架：${item.name}`);
          } catch (e) {
            alert(`收入书架失败：${String(e)}`);
          }
        },
      },
      {
        id: "cmd-lan-drop",
        category: "command",
        icon: "📲",
        title: "开启局域网扫码秒传（LAN Drop）",
        subtitle: "零云服务器 · 临时随机 Token 二维码 · 手机直传 .epub/.mobi/.md",
        keywords: "lan drop qr wifi transfer 扫码 传书 局域网",
        priority: 27,
        run: () => openLibraryModal("landrop"),
      },
      {
        id: "cmd-webdav-sync",
        category: "command",
        icon: "☁️",
        title: "WebDAV 同步笔记与阅读进度",
        subtitle: "坚果云 / Nextcloud / 群晖 NAS / Alist 双向同步与进度合并",
        keywords: "webdav sync jianguoyun nextcloud nas 同步 坚果云",
        priority: 26,
        run: () => openLibraryModal("webdav"),
      },
      {
        id: "cmd-mobile-preview-toggle",
        category: "command",
        icon: "📱",
        title: "切换移动端拇指 UI 预览",
        subtitle: "在桌面端一键体验底部拇指导航栏与移动端抽屉布局",
        keywords: "mobile thumb ui shell preview 移动端 手机 预览",
        priority: 20,
        run: () => toggleMobileShellPreview(),
      },
      {
        id: "cmd-brain-graph",
        category: "command",
        icon: "🧠",
        title: "打开知识图谱与 AI 上下文编译器",
        subtitle: "交互双链图谱 / 断链孤岛体检 / 跨文档待办 / SKILL.md 编译",
        shortcut: "Ctrl+Shift+K",
        keywords: "graph brain vault doctor skill context redaction 图谱 知识库 脱敏",
        priority: 30,
        run: () => openBrainHub("graph"),
      },
      {
        id: "cmd-tts-toggle",
        category: "command",
        icon: "🎧",
        title: "开启 / 暂停全局沉浸听书（TTS）",
        subtitle: "悬浮听书条 / 点哪读哪 / 跨章连播 / 睡眠定时 / 断点续听 / 可选 AI 语音",
        keywords: "tts audio speech listen audiobook 听书 朗读 语音 睡眠定时 续听",
        priority: 27,
        run: () => {
          openTtsBar();
          if ($ttsState.playing || $ttsState.paused) pauseOrResumeTts();
        },
      },
      {
        id: "cmd-brain-compiler",
        category: "command",
        icon: "🛡️",
        title: "编译脱敏 AI 上下文包 / SKILL.md",
        subtitle: "自动遮蔽密钥与隐私后生成 Context Pack 或规则手册",
        keywords: "compile skill.md context redact agents.md 脱敏 编译 规则",
        priority: 26,
        run: () => openBrainHub("compiler"),
      },
      {
        id: "cmd-slides",
        category: "command",
        icon: "🎬",
        title: "进入 16:9 交互演示影院（Slide Deck）",
        subtitle: "6 款演讲主题 / 提词器 / 激光笔 / 离线语音自动联播 / 导出 .slides.html",
        shortcut: "Ctrl+Shift+Enter",
        keywords: "slides deck presentation keynote ppt 演示 幻灯片 路演 提词器",
        priority: 29,
        run: () => openSlideDeck(),
      },
      {
        id: "cmd-persona",
        category: "command",
        icon: "🎯",
        title: "打开全人群场景空间（18 款离线模板）",
        subtitle: "初高中挖空背诵 / 长辈大字听书 / 女性男性家庭 / SVG 趋势看板",
        shortcut: "Ctrl+Shift+L",
        keywords: "persona life study templates tracker 场景 模板 看板",
        priority: 24,
        run: () => openPersonaStudio("templates"),
      },
      {
        id: "cmd-studio",
        category: "command",
        icon: "💰",
        title: "打开创作者变现工坊",
        subtitle: "1080px 社交套图 / 公众号多主题排版 / 付费墙截断 / brand.json",
        shortcut: "Ctrl+Shift+M",
        keywords: "monetize publish wechat cards paywall 工坊 套图 变现 公众号",
        priority: 23,
        run: () => openPublishStudio("cards"),
      },
      {
        id: "cmd-cloze",
        category: "command",
        icon: "🧠",
        title: "切换挖空背诵遮罩模式",
        subtitle: "点击 ==考点== 逐个揭晓，支持打印空白默写卷",
        keywords: "cloze recall study mask 背诵 挖空 默写",
        run: () => toggleClozeMode(),
      },
      {
        id: "cmd-elder",
        category: "command",
        icon: "👓",
        title: "开启长辈大字暖纸护眼模式",
        subtitle: "20–32px 高对比暖纸排版（独立不污染原设置）",
        keywords: "elder care large font accessible 长辈 大字 护眼",
        run: () => setElderCareMode(true),
      },
      {
        id: "cmd-tts",
        category: "command",
        icon: "🔊",
        title: "打开离线语音听书与课堂专注钟",
        keywords: "tts voice speech timer pomodoro 朗读 听书 专注钟",
        run: () => openPersonaStudio("modes"),
      },
      {
        id: "cmd-ebook-convert",
        category: "command",
        icon: "📚",
        title: "TXT / Markdown 转电子书 (.mobi / .epub)…",
        keywords: "txt mobi epub kindle ebook convert gbk big5 utf8 电子书 转换 导出",
        run: () => openEbookConverter(),
      },
      {
        id: "cmd-mode-split",
        category: "command",
        icon: "◧",
        title: "切换为分栏模式",
        shortcut: "Ctrl+\\",
        keywords: "mode split 分栏",
        run: () => mode.set("split"),
      },
      {
        id: "cmd-mode-read",
        category: "command",
        icon: "📖",
        title: "切换为沉浸阅读模式",
        shortcut: "Ctrl+Shift+\\",
        keywords: "mode read 阅读",
        run: () => mode.set("read"),
      },
      {
        id: "cmd-mode-edit",
        category: "command",
        icon: "✏️",
        title: "切换为专注编辑模式",
        shortcut: "Ctrl+\\",
        keywords: "mode edit 编辑",
        run: () => mode.set("edit"),
      },
      {
        id: "cmd-new",
        category: "command",
        icon: "➕",
        title: "新建空白 Markdown 标签",
        shortcut: "Ctrl+N",
        keywords: "new file untitled 新建",
        run: () => openNew(),
      },
      {
        id: "cmd-theme",
        category: "command",
        icon: "◐",
        title: "切换亮色 / 暗色 / 跟随系统主题",
        keywords: "theme dark light 主题 暗色 亮色",
        run: () => theme.toggle(),
      },
      {
        id: "cmd-locale",
        category: "command",
        icon: "🌐",
        title: "切换界面语言（中文 / English）",
        keywords: "language locale zh en 语言 中文 英文",
        run: () => updateSettings({ locale: $settings.locale === "zh" ? "en" : "zh" }),
      },
      {
        id: "cmd-font-up",
        category: "command",
        icon: "A+",
        title: "放大阅读字号",
        shortcut: "Ctrl++",
        keywords: "font zoom larger 放大 字号",
        run: () => stepFontSize(1),
      },
      {
        id: "cmd-font-down",
        category: "command",
        icon: "A−",
        title: "缩小阅读字号",
        shortcut: "Ctrl+-",
        keywords: "font zoom smaller 缩小 字号",
        run: () => stepFontSize(-1),
      },
      {
        id: "cmd-font-reset",
        category: "command",
        icon: "↺",
        title: "重置阅读字号为 16px",
        shortcut: "Ctrl+0",
        keywords: "font reset 16px 重置 字号",
        run: () => resetFontSize(),
      },
      {
        id: "cmd-export-html",
        category: "command",
        icon: "🌐",
        title: "导出独立单文件 HTML",
        shortcut: "Ctrl+Shift+E",
        keywords: "export html 导出",
        run: () => onExportHtml(),
      },
      {
        id: "cmd-print",
        category: "command",
        icon: "🖨",
        title: "打印 / 导出 PDF",
        shortcut: "Ctrl+P",
        keywords: "print pdf 打印",
        run: () => onPrintPdf(),
      },
      {
        id: "cmd-settings",
        category: "command",
        icon: "⚙",
        title: "打开设置（含 AI 助手开关）",
        keywords: "settings ai config 设置 配置",
        run: () => settingsModalRequest.set({ open: true, focusAi: true }),
      },
    ];

    if (isTauri && !isMobile) {
      items.push({
        id: "cmd-diff",
        category: "command",
        icon: "±",
        title: "打开原生 Diff & Git 工作台",
        shortcut: "Ctrl+Shift+D",
        keywords: "git diff blame history 对比 历史 提交",
        priority: 22,
        run: () => openDocDiffWorkbench(),
      });
    }

    // Open tabs
    for (const t of $tabs) {
      items.push({
        id: `tab-${t.id}`,
        category: "tab",
        icon: t.id === $activeId ? "🟢" : "📄",
        title: t.name,
        subtitle: t.path ?? "未保存草稿",
        keywords: `tab open ${t.name} ${t.path ?? ""}`,
        priority: t.id === $activeId ? 2 : 6,
        run: () => switchTab(t.id),
      });
    }

    // Current doc outline & ==highlights==
    const headings = extractOutline($doc.content);
    for (const h of headings) {
      items.push({
        id: `h-${h.id}`,
        category: "outline",
        icon: "H" + h.level,
        title: h.text,
        subtitle: `跳转到第 ${h.line + 1} 行`,
        keywords: `outline heading 大纲 章节`,
        run: () => onJumpHeading(h.id),
      });
    }
    const marks = extractHighlights($doc.content);
    for (let i = 0; i < marks.length; i++) {
      items.push({
        id: `mk-${i}`,
        category: "outline",
        icon: "🖍️",
        title: marks[i],
        subtitle: "文档高亮考点 ==...==",
        keywords: "highlight mark cloze 高亮 考点 挖空",
        run: () => {
          mode.update((m) => (m === "edit" ? "split" : m));
          if (headings[0]) onJumpHeading(headings[0].id);
        },
      });
    }

    // 18 Persona Templates
    for (const tpl of PERSONA_TEMPLATES) {
      items.push({
        id: `tpl-${tpl.id}`,
        category: "template",
        icon: tpl.icon,
        title: tpl.title,
        subtitle: `${tpl.badge} · ${tpl.desc}`,
        keywords: `template ${tpl.audience} ${tpl.badge} 模板`,
        run: () => {
          openFileInTab(`${tpl.title}.md`, tpl.content);
          if (tpl.recommendedMode === "cloze") toggleClozeMode();
          if (tpl.recommendedMode === "elder") setElderCareMode(true);
        },
      });
    }

    // 19 AI Skills
    for (const sk of AI_SKILLS) {
      if (sk.desktopOnly && (!isTauri || isMobile)) continue;
      items.push({
        id: `sk-${sk.id}`,
        category: "skill",
        icon: sk.icon,
        title: `${sk.slash} · ${sk.name}`,
        subtitle: sk.desc,
        keywords: `${sk.slash} ${sk.category} ${sk.usage} ai skill`,
        run: () => runSkill(sk),
      });
    }

    // Workspace files & recent files
    const seenPaths = new Set<string>($tabs.map((t) => t.path).filter(Boolean) as string[]);
    for (const f of workspaceFiles) {
      if (seenPaths.has(f.path)) continue;
      seenPaths.add(f.path);
      items.push({
        id: `wf-${f.path}`,
        category: "file",
        icon: "📑",
        title: f.title,
        subtitle: f.rel_path,
        keywords: `file ${f.rel_path}`,
        run: () => onOpenFileHit(f.path, 0),
      });
    }
    for (const rf of $recentFiles.slice(0, 12)) {
      if (seenPaths.has(rf.path)) continue;
      seenPaths.add(rf.path);
      items.push({
        id: `rf-${rf.path}`,
        category: "file",
        icon: "🕘",
        title: rf.name || basename(rf.path),
        subtitle: rf.path,
        keywords: `recent ${rf.path}`,
        run: async () => {
          if (!isTauri) return;
          try {
            const content = await readTextFile(rf.path);
            openFileInTab(rf.path, content);
          } catch {
            /* ignore missing */
          }
        },
      });
    }

    return items;
  })();

  $: ranked = rankPaletteItems(allItems, query, 50);
  $: if (selectedIdx >= ranked.items.length) selectedIdx = Math.max(0, ranked.items.length - 1);

  let initRef: object | null = null;
  $: if ($commandPaletteState && $commandPaletteState !== initRef) {
    initRef = $commandPaletteState;
    query = $commandPaletteState.initialQuery ?? "";
    selectedIdx = 0;
    void loadFolderFilesIfNeeded();
    void tick().then(() => inputEl?.focus());
  } else if (!$commandPaletteState) {
    initRef = null;
  }

  onMount(() => {
    void loadFolderFilesIfNeeded();
    void tick().then(() => inputEl?.focus());
  });

  function categoryBadge(cat: PaletteCategory): string {
    switch (cat) {
      case "command": return "命令";
      case "tab": return "标签";
      case "file": return "文件";
      case "outline": return "定位";
      case "template": return "模板";
      case "skill": return "AI";
    }
  }

  async function executeItem(item?: PaletteItem) {
    if (!item?.run) return;
    closeCommandPalette();
    await item.run();
  }

  function handleKeydown(e: KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      closeCommandPalette();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      if (ranked.items.length > 0) selectedIdx = (selectedIdx + 1) % ranked.items.length;
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (ranked.items.length > 0) {
        selectedIdx = (selectedIdx - 1 + ranked.items.length) % ranked.items.length;
      }
    } else if (e.key === "Enter") {
      e.preventDefault();
      void executeItem(ranked.items[selectedIdx]);
    }
  }
</script>

{#if $commandPaletteState}
  <!-- svelte-ignore a11y-no-static-element-interactions -->
  <div class="cp-overlay" on:click={closeCommandPalette} on:keydown={handleKeydown}>
    <!-- svelte-ignore a11y-click-events-have-key-events -->
    <!-- svelte-ignore a11y-no-noninteractive-element-interactions -->
    <div
      class="cp-dialog"
      role="dialog"
      aria-modal="true"
      aria-label="全局全能指令面板"
      tabindex="-1"
      on:click|stopPropagation
    >
      <div class="cp-input-row">
        <span class="cp-mag">⌘</span>
        <input
          bind:this={inputEl}
          bind:value={query}
          class="cp-input"
          placeholder="搜索命令、笔记、大纲、模板或 AI 技能…（前缀: > 命令  # 大纲  @ 模板  / AI）"
          on:keydown={handleKeydown}
        />
        <button type="button" class="cp-esc" on:click={closeCommandPalette}>Esc</button>
      </div>

      <div class="cp-chips">
        {#each FILTER_CHIPS as chip}
          <button
            type="button"
            class="cp-chip"
            class:active={chip.prefix === "" ? ranked.mode === "all" : query.trimStart().startsWith(chip.prefix.trim())}
            on:click={() => {
              query = chip.prefix;
              selectedIdx = 0;
              inputEl?.focus();
            }}
          >{chip.label}</button>
        {/each}
        <span class="cp-count">{ranked.items.length} 项</span>
      </div>

      <div class="cp-list">
        {#if ranked.items.length === 0}
          <div class="cp-empty">未找到匹配项，试试清空筛选或输入关键词（如：图谱 / 演示 / 错题 / review）。</div>
        {:else}
          {#each ranked.items as item, idx (item.id)}
            <button
              type="button"
              class="cp-item"
              class:selected={idx === selectedIdx}
              on:mouseenter={() => (selectedIdx = idx)}
              on:click={() => void executeItem(item)}
            >
              <span class="cp-ico">{item.icon}</span>
              <div class="cp-meta">
                <div class="cp-title">{item.title}</div>
                {#if item.subtitle}
                  <div class="cp-sub">{item.subtitle}</div>
                {/if}
              </div>
              {#if item.shortcut}
                <kbd class="cp-kbd">{item.shortcut}</kbd>
              {/if}
              <span class="cp-badge cat-{item.category}">{categoryBadge(item.category)}</span>
            </button>
          {/each}
        {/if}
      </div>

      <footer class="cp-foot">
        <span>↑↓ 选择</span>
        <span>Enter 执行</span>
        <span>Esc 关闭</span>
        <span class="cp-spacer"></span>
        <span>Ctrl+Shift+P · F1 随时唤醒</span>
      </footer>
    </div>
  </div>
{/if}

<style>
  .cp-overlay {
    position: fixed;
    inset: 0;
    z-index: 420;
    background: rgba(15, 23, 42, 0.42);
    backdrop-filter: blur(4px);
    display: flex;
    align-items: flex-start;
    justify-content: center;
    padding-top: 10vh;
  }
  .cp-dialog {
    width: min(680px, 92vw);
    max-height: 74vh;
    display: flex;
    flex-direction: column;
    background: var(--bg);
    color: var(--fg);
    border: 1px solid var(--border);
    border-radius: 14px;
    box-shadow: 0 24px 64px rgba(0, 0, 0, 0.34);
    overflow: hidden;
  }
  .cp-input-row {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 12px 14px;
    border-bottom: 1px solid var(--border-soft);
  }
  .cp-mag {
    font-size: 16px;
    font-weight: 700;
    color: var(--accent);
  }
  .cp-input {
    flex: 1;
    border: none;
    outline: none;
    background: transparent;
    color: var(--fg);
    font-size: 14.5px;
  }
  .cp-esc {
    padding: 2px 7px;
    border-radius: 5px;
    border: 1px solid var(--border-soft);
    background: var(--bg-soft);
    color: var(--fg-muted);
    font-size: 11px;
    cursor: pointer;
  }
  .cp-chips {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 7px 14px;
    border-bottom: 1px solid var(--border-soft);
    background: var(--bg-soft);
    flex-wrap: wrap;
  }
  .cp-chip {
    padding: 2px 9px;
    border-radius: 999px;
    border: 1px solid var(--border-soft);
    background: var(--bg);
    color: var(--fg-soft);
    font-size: 11.5px;
    cursor: pointer;
  }
  .cp-chip.active {
    border-color: var(--accent);
    background: var(--accent-soft);
    color: var(--accent);
    font-weight: 600;
  }
  .cp-count {
    margin-left: auto;
    font-size: 11px;
    color: var(--fg-muted);
  }
  .cp-list {
    flex: 1;
    overflow-y: auto;
    padding: 6px;
    max-height: 460px;
  }
  .cp-empty {
    padding: 24px 16px;
    text-align: center;
    color: var(--fg-muted);
    font-size: 12.5px;
  }
  .cp-item {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    text-align: left;
    padding: 8px 10px;
    border-radius: 8px;
    cursor: pointer;
    border: 1px solid transparent;
  }
  .cp-item.selected {
    background: var(--accent-soft);
    border-color: color-mix(in srgb, var(--accent) 45%, transparent);
  }
  .cp-ico {
    width: 24px;
    text-align: center;
    font-size: 14px;
    font-weight: 700;
    flex-shrink: 0;
    color: var(--accent);
  }
  .cp-meta {
    flex: 1;
    min-width: 0;
  }
  .cp-title {
    font-size: 13px;
    font-weight: 600;
    color: var(--fg);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .cp-sub {
    font-size: 11px;
    color: var(--fg-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    margin-top: 1px;
  }
  .cp-kbd {
    font-family: var(--font-mono, ui-monospace, monospace);
    font-size: 10.5px;
    padding: 1px 5px;
    border-radius: 4px;
    border: 1px solid var(--border);
    background: var(--bg-soft);
    color: var(--fg-soft);
    flex-shrink: 0;
  }
  .cp-badge {
    font-size: 10.5px;
    padding: 1px 6px;
    border-radius: 999px;
    background: var(--bg-soft);
    color: var(--fg-muted);
    flex-shrink: 0;
  }
  .cp-badge.cat-skill {
    color: #7c3aed;
    background: rgba(124, 58, 237, 0.12);
  }
  .cp-badge.cat-command {
    color: var(--accent);
    background: var(--accent-soft);
  }
  .cp-foot {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 7px 14px;
    border-top: 1px solid var(--border-soft);
    background: var(--bg-soft);
    font-size: 11px;
    color: var(--fg-muted);
  }
  .cp-spacer {
    flex: 1;
  }
</style>
