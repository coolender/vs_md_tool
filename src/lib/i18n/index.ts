/**
 * 轻量国际化：中英文，默认中文。
 *
 * 用法：
 *   import { t } from "../i18n/index.ts";
 *   $t("toolbar.new")   // 自动订阅当前 locale，切换语言时 UI 实时更新
 *
 * 字典按命名空间分组（toolbar / tab / sidebar / settings / dialog …）。
 * 缺失 key 时回退到 zh，再缺失则返回 key 本身（便于发现漏译）。
 */
import { derived } from "svelte/store";
import { settings } from "../stores/settings.ts";

export type Locale = "zh" | "en";

type DictEntry = string | ((...args: unknown[]) => string);
type Dict = Record<string, DictEntry>;

const zh: Dict = {
  // toolbar
  "toolbar.new": "新建",
  "toolbar.open": "打开",
  "toolbar.save": "保存",
  "toolbar.saveAs": "另存",
  "toolbar.export": "导出",
  "toolbar.exportHtml": "导出 HTML (Ctrl+Shift+E)",
  "toolbar.exportPdf": "导出 PDF / 打印 (Ctrl+P)",
  "toolbar.exportDocx": "导出 Word (.docx)",
  "toolbar.exportEbook": "📚 导出电子书 (.mobi / .epub)…",
  "settings.assoc.title": "默认打开方式与格式关联（Windows）",
  "toolbar.copyWechat": "复制微信公众号排版",
  "toolbar.recent": "最近打开的文件",
  "toolbar.recent.empty": "无",
  "toolbar.toggleSidebar": "切换侧栏",
  "toolbar.mode.split": "分栏",
  "toolbar.mode.read": "阅读",
  "toolbar.mode.edit": "编辑",
  "toolbar.toggleTheme": "切换主题",
  "toolbar.toggleLocale": "切换中/英文",
  "toolbar.settings": "设置",
  "toolbar.md.assoc": "设为 .md 默认程序（注册到系统）",
  "toolbar.md.assoc.registered": "已设为 .md 默认程序（点击取消）",
  "toolbar.md.assoc.register": "注册 .md 关联",
  "toolbar.md.assoc.unregister": "取消 .md 关联",
  "toolbar.dirty": "●",
  "toolbar.undo": "撤销 (Ctrl+Z)",
  "toolbar.redo": "重做 (Ctrl+Y)",
  "toolbar.fontZoomOut": "缩小字号 (Ctrl+- / Ctrl+滚轮下)",
  "toolbar.fontZoomIn": "放大字号 (Ctrl++ / Ctrl+滚轮上)",
  "toolbar.fontZoomReset": "重置字号为 16px (Ctrl+0)",
  "toolbar.diff": "± Diff",
  "toolbar.diff.title": "打开 Diff 与 Git 工作台 (Ctrl+Shift+D)",
  "toolbar.monetize": "💰 工坊",
  "toolbar.monetize.title": "打开创作者变现工坊 (Ctrl+Shift+M)",
  "toolbar.persona": "🎯 场景",
  "toolbar.persona.title": "打开全人群场景空间：初高中/长辈/女性/男性/家庭模板、挖空背诵、听书与看板 (Ctrl+Shift+L)",
  "toolbar.brain": "🧠 图谱",
  "toolbar.brain.title": "打开第二大脑知识图谱、断链孤岛体检、跨文档待办与脱敏 SKILL.md 编译器 (Ctrl+Shift+K)",
  "toolbar.slides": "🎬 演示",
  "toolbar.slides.title": "进入 16:9 交互演示影院（提词器、激光笔、离线语音联播与导出独立 HTML）(Ctrl+Shift+Enter)",
  "toolbar.slides.export": "🎬 进入演示 / 导出幻灯片 (.slides.html)",
  "toolbar.palette.title": "打开全局全能指令面板 (Ctrl+Shift+P / F1)",
  "toolbar.tts": "🎧",
  "toolbar.tts.title": "打开/关闭全局悬浮听书条（支持点哪读哪、跨章连播、睡眠定时、断点续听与可选 AI 语音）",
  "toolbar.library": "书架",
  "toolbar.library.title": "打开本地书架、局域网扫码秒传与 WebDAV 同步",
  "mobile.tab.shelf": "书架",
  "mobile.tab.read": "阅读",
  "mobile.tab.tts": "听书",
  "mobile.tab.edit": "编辑/闪卡",
  "mobile.tab.ai": "AI",
  "toolbar.studio.open": "💰 创作者变现工坊 (Ctrl+Shift+M)",
  "toolbar.studio.cards": "📕 生成小红书 / 社交套图 (PNG)",
  "toolbar.studio.paywall": "🔒 知识付费试读截断",

  // tab
  "tab.close": "关闭",
  "tab.closeOthers": "关闭其它",
  "tab.closeAll": "关闭所有",
  "tab.reopenClosed": "重新打开已关闭标签",
  "tab.new": "新建标签 (Ctrl+N)",
  "tab.recent": "最近文件",

  // sidebar
  "sidebar.outline": "大纲",
  "sidebar.files": "文件",
  "sidebar.search": "搜索",
  "sidebar.backlinks": "反链",
  "sidebar.git": "Git",
  "sidebar.collapse": "隐藏侧栏 (Ctrl+B)",
  "sidebar.restore": "显示侧栏 (Ctrl+B)",

  // settings dialog
  "settings.title": "设置",
  "settings.close": "关闭",
  "settings.autoSave": "自动保存（编辑后延迟写入原文件）",
  "settings.autoSaveDelay": "自动保存延迟",
  "settings.watchFiles": "检测文件外部变动（磁盘文件被改时提示重载）",
  "settings.ms": "毫秒",
  "settings.layout": "阅读区排版",
  "settings.fontStack": "字体栈",
  "settings.fontStack.placeholder": "留空=默认",
  "settings.fontSize": "字号",
  "settings.lineHeight": "行高",
  "settings.maxWidth": "最大宽度",
  "settings.customCss": "自定义 CSS（注入到全局，可覆盖任意样式）",
  "settings.customCss.placeholder": "例如 .prose 加大字号、改字体等",
  "settings.language": "界面语言",
  "settings.language.zh": "中文",
  "settings.language.en": "English",
  "settings.foot": "设置自动保存到应用数据目录。",

  // dialogs
  "dialog.unsavedClose": "有未保存的修改，确定关闭吗？",
  "dialog.unsavedClose.hint": "确定=丢弃修改并关闭 / 取消=继续编辑",
  "dialog.closeConfirm.title": "未保存的修改",
  "dialog.closeConfirm.message": (n: unknown) =>
    `${n} 个标签有未保存的修改。保存并关闭？`,
  "dialog.closeConfirm.message.hint": "确定=保存并关闭 / 取消=继续选择",
  "dialog.closeConfirm.discardAsk": "不保存直接关闭？（修改将丢失，未命名标签可从草稿恢复）",
  "dialog.closeConfirm.save": "保存并关闭",
  "dialog.closeConfirm.dontSave": "不保存",
  "dialog.closeConfirm.cancel": "取消",
  "dialog.closeConfirm.single": (name: unknown) =>
    `「${name}」有未保存的修改，关闭前是否保存？`,
  "dialog.closeConfirm.untitledBadge": "未命名",
  "dialog.closeConfirm.discardAll": "不保存关闭",
  "dialog.closeConfirm.saveAll": "保存并关闭",
  "dialog.closeOthers": (n: unknown) =>
    `有 ${n} 个标签未保存，确定关闭它们吗？`,
  "dialog.closeOthers.hint": "确定=丢弃修改并关闭 / 取消=保留",
  "dialog.closeAll": (n: unknown) =>
    `有 ${n} 个标签未保存，确定全部关闭吗？`,
  "dialog.closeAll.hint": "确定=丢弃修改并关闭 / 取消=保留",
  "dialog.openFailed": "打开失败: ",
  "dialog.saveFailed": "保存失败: ",
  "dialog.saveAsFailed": "另存失败: ",
  "dialog.exportFailed": "导出失败: ",
  "dialog.fileMissing": "无法打开此文件，可能已被移动或删除。",
  "dialog.relativeLinkUnsaved": "当前文档尚未保存，无法解析相对路径链接。",
  "dialog.localLinkDesktopOnly": "浏览器预览模式不支持打开本地文件链接，请在桌面端使用。",
  "dialog.unsupportedLocalLink": (p: unknown) => `暂不支持在阅读器内打开此类型本地文件：\n${p}`,
  "dialog.wechatCopied": "已复制微信公众号排版，可直接粘贴到公众号后台编辑器。",
  "dialog.confirmClose": "确定关闭吗？",
  "dialog.cancel": "取消",
  "dialog.ok": "确定",

  // file association
  "assoc.confirmUnregister": "取消 .md 关联？取消后双击 .md 将不再用 VsMReader 打开。",
  "assoc.registered.title": "已注册 .md 关联。",
  "assoc.registered.body":
    '接下来有两种方式让双击 .md 直接用 VsMReader 打开：\n\n方式一（推荐）：右键任意 .md 文件 → 打开方式 → 选择其他应用 → 选 VsMReader → 勾选"始终使用此应用打开 .md 文件"。\n\n方式二：设置 → 应用 → 默认应用 → 按文件类型设置 → 找到 .md → 选 VsMReader。\n\n（Windows 不允许程序直接抢默认应用，必须用户在系统设置里确认一次。）',
  "assoc.registerFailed": "注册失败，可能需要管理员权限或不支持的系统。",
  "assoc.opFailed": "操作失败: ",

  // bookmarks
  "bookmark.add": "收藏当前文档",
  "bookmark.remove": "取消收藏",
  "bookmark.menu": "收藏夹",
  "bookmark.filter": "筛选...",
  "bookmark.empty": "暂无收藏",
  "bookmark.defaultGroup": "默认",

  // statusbar
  "status.words": "字",
  "status.chars": "字符",
  "status.lines": "行",
  "status.minutes": "分钟",
  "status.about": "约",
  "status.cycleHint": "点击切换显示项",
  "status.saveFailed": "自动保存失败",
  "status.gitHint": "点击打开 Git 工作区与 Diff 工作台",

  // filetree
  "filetree.mobileHint": "移动端不支持文件树浏览，请用\"打开\"按钮选择文件。",
  "filetree.up": "上级目录",
  "filetree.browse": "文件浏览",
  "filetree.loading": "加载中...",
  "filetree.readFailed": "无法读取目录",
  "filetree.empty": "空目录",
  "filetree.openFailed": "无法打开此文件。",
  "filetree.toggleCode": "显示/隐藏代码文件（点击用源码速览打开）",
  "filetree.filter": "快速过滤文件名…",
  "filetree.newNote": "新建笔记",
  "filetree.newFolder": "新建文件夹",
  "filetree.rename": "重命名",
  "filetree.delete": "删除",
  "filetree.refresh": "刷新目录树",

  // file watch
  "fileWatch.externalChanged": "磁盘上的文件已被外部修改：",
  "fileWatch.dirtyHint": "你有未保存的修改。是否丢弃本地修改并重新加载？",
  "fileWatch.cancelHint": "（取消=保留本地修改）",

  // misc
  "doc.untitled": "未命名.md",
  "doc.emptyHeading": "无标题",
  "doc.emptyBody": "开始书写...",
  "doc.unsaved": "未保存",

  // preview find
  "find.placeholder": "在阅读区查找...",
  "find.prev": "上一个 (Shift+Enter)",
  "find.next": "下一个 (Enter)",
  "find.caseSensitive": "区分大小写",
  "find.close": "关闭 (Esc)",
  "find.noResult": "无匹配",

  // code block & lightbox & nav
  "code.copy": "复制",
  "code.copied": "已复制",
  "code.wrap": "自动折行",
  "code.compare": "设为 Diff 对比基准 A（再点另一代码块 B 即开并排对比）",
  "code.compareClear": "已选为基准 A，再次点击取消",
  "code.comparePickB": (lbl: unknown) => `与基准 ${lbl} 并排对比`,
  "lightbox.zoomIn": "放大",
  "lightbox.zoomOut": "缩小",
  "lightbox.reset": "重置",
  "lightbox.close": "关闭 (Esc)",
  "nav.back": "后退 (Alt+←)",
  "nav.forward": "前进 (Alt+→)",

  // workspace search
  "search.placeholder": "目录全文搜索 (Ctrl+Shift+F)",
  "search.includeCode": "包含代码文件",
  "search.upScope": "扩大到上级目录",
  "search.noDir": "请先打开一个本地文件以确定搜索目录",
  "search.empty": "未找到匹配内容",
  "search.searching": "搜索中...",

  // AI
  "ai.button": "AI 助手",
  "ai.toggleTitle": "打开/关闭 AI 伴读抽屉 (Ctrl+J)",
  "ai.enable": "启用 AI 助手（关闭时完全静默，不联网、不加载 AI 组件）",
  "ai.sectionTitle": "AI 助手（可选 · 默认静默）",
  "ai.testConn": "测试连接",
  "ai.testing": "测试中...",
  "ai.syncCcSwitch": "检测 / 接入本机 CC Switch",
};

const en: Dict = {
  // toolbar
  "toolbar.new": "New",
  "toolbar.open": "Open",
  "toolbar.save": "Save",
  "toolbar.saveAs": "Save As",
  "toolbar.export": "Export",
  "toolbar.exportHtml": "Export HTML (Ctrl+Shift+E)",
  "toolbar.exportPdf": "Export PDF / Print (Ctrl+P)",
  "toolbar.exportDocx": "Export Word (.docx)",
  "toolbar.exportEbook": "📚 Export E-Book (.mobi / .epub)…",
  "settings.assoc.title": "File Associations (Windows)",
  "toolbar.copyWechat": "Copy for WeChat MP",
  "toolbar.recent": "Recently opened files",
  "toolbar.recent.empty": "None",
  "toolbar.toggleSidebar": "Toggle sidebar",
  "toolbar.mode.split": "Split",
  "toolbar.mode.read": "Read",
  "toolbar.mode.edit": "Edit",
  "toolbar.toggleTheme": "Toggle theme",
  "toolbar.toggleLocale": "Toggle Chinese/English",
  "toolbar.settings": "Settings",
  "toolbar.md.assoc": "Set as default .md app (register to system)",
  "toolbar.md.assoc.registered": "Set as default .md app (click to unregister)",
  "toolbar.md.assoc.register": "Register .md association",
  "toolbar.md.assoc.unregister": "Unregister .md association",
  "toolbar.dirty": "●",
  "toolbar.undo": "Undo (Ctrl+Z)",
  "toolbar.redo": "Redo (Ctrl+Y)",
  "toolbar.fontZoomOut": "Decrease font size (Ctrl+- / Ctrl+Wheel down)",
  "toolbar.fontZoomIn": "Increase font size (Ctrl++ / Ctrl+Wheel up)",
  "toolbar.fontZoomReset": "Reset font size to 16px (Ctrl+0)",
  "toolbar.diff": "± Diff",
  "toolbar.diff.title": "Open Diff & Git Workbench (Ctrl+Shift+D)",
  "toolbar.monetize": "💰 Studio",
  "toolbar.monetize.title": "Open Creator & Monetization Studio (Ctrl+Shift+M)",
  "toolbar.persona": "🎯 Life",
  "toolbar.persona.title": "Open All-Crowd Space: Study, Elder-Care, Life Templates, Cloze, TTS & Trackers (Ctrl+Shift+L)",
  "toolbar.brain": "🧠 Graph",
  "toolbar.brain.title": "Open Knowledge Graph, Vault Doctor, Cross-Note Todos & Redacted SKILL.md Compiler (Ctrl+Shift+K)",
  "toolbar.slides": "🎬 Slides",
  "toolbar.slides.title": "Open 16:9 Slide Deck Cinema (Teleprompter, Laser, Offline TTS & .slides.html Export) (Ctrl+Shift+Enter)",
  "toolbar.slides.export": "🎬 Present / Export Slides (.slides.html)",
  "toolbar.palette.title": "Open Omnibar Command Palette (Ctrl+Shift+P / F1)",
  "toolbar.tts": "🎧",
  "toolbar.tts.title": "Toggle floating TTS audiobook bar (click-to-read, auto next chapter, sleep timer, resume & optional AI voice)",
  "toolbar.library": "Shelf",
  "toolbar.library.title": "Open Local Library Vault, LAN Drop QR Transfer & WebDAV Sync",
  "mobile.tab.shelf": "Shelf",
  "mobile.tab.read": "Read",
  "mobile.tab.tts": "Listen",
  "mobile.tab.edit": "Edit/Cloze",
  "mobile.tab.ai": "AI",
  "toolbar.studio.open": "💰 Creator Studio (Ctrl+Shift+M)",
  "toolbar.studio.cards": "📕 Export Social Card PNGs",
  "toolbar.studio.paywall": "🔒 Paid Column Paywall Split",

  // tab
  "tab.close": "Close",
  "tab.closeOthers": "Close Others",
  "tab.closeAll": "Close All",
  "tab.reopenClosed": "Reopen Closed Tab",
  "tab.new": "New tab (Ctrl+N)",
  "tab.recent": "Recent files",

  // sidebar
  "sidebar.outline": "Outline",
  "sidebar.files": "Files",
  "sidebar.search": "Search",
  "sidebar.backlinks": "Backlinks",
  "sidebar.git": "Git",
  "sidebar.collapse": "Hide sidebar (Ctrl+B)",
  "sidebar.restore": "Show sidebar (Ctrl+B)",

  // settings dialog
  "settings.title": "Settings",
  "settings.close": "Close",
  "settings.autoSave": "Auto save (write back to original file after edit, delayed)",
  "settings.autoSaveDelay": "Auto save delay",
  "settings.watchFiles": "Detect external file changes (prompt reload when disk file changes)",
  "settings.ms": "ms",
  "settings.layout": "Reading layout",
  "settings.fontStack": "Font stack",
  "settings.fontStack.placeholder": "empty=default",
  "settings.fontSize": "Font size",
  "settings.lineHeight": "Line height",
  "settings.maxWidth": "Max width",
  "settings.customCss": "Custom CSS (injected globally, overrides any style)",
  "settings.customCss.placeholder": "e.g. enlarge .prose font, change font family",
  "settings.language": "Language",
  "settings.language.zh": "中文",
  "settings.language.en": "English",
  "settings.foot": "Settings are saved to the app data directory.",

  // dialogs
  "dialog.unsavedClose": "There are unsaved changes. Close anyway?",
  "dialog.unsavedClose.hint": "OK = discard changes and close / Cancel = keep editing",
  "dialog.closeConfirm.title": "Unsaved changes",
  "dialog.closeConfirm.message": (n: unknown) =>
    `${n} tab(s) have unsaved changes. Save and close?`,
  "dialog.closeConfirm.message.hint": "OK = save and close / Cancel = choose",
  "dialog.closeConfirm.discardAsk": "Close without saving? (Changes will be lost; untitled tabs can be recovered from drafts)",
  "dialog.closeConfirm.save": "Save and close",
  "dialog.closeConfirm.dontSave": "Don't save",
  "dialog.closeConfirm.cancel": "Cancel",
  "dialog.closeConfirm.single": (name: unknown) =>
    `"${name}" has unsaved changes. Save before closing?`,
  "dialog.closeConfirm.untitledBadge": "Untitled",
  "dialog.closeConfirm.discardAll": "Don't Save",
  "dialog.closeConfirm.saveAll": "Save & Close",
  "dialog.closeOthers": (n: unknown) =>
    `${n} tab(s) have unsaved changes. Close them?`,
  "dialog.closeOthers.hint": "OK = discard changes and close / Cancel = keep",
  "dialog.closeAll": (n: unknown) =>
    `${n} tab(s) have unsaved changes. Close all?`,
  "dialog.closeAll.hint": "OK = discard changes and close / Cancel = keep",
  "dialog.openFailed": "Open failed: ",
  "dialog.saveFailed": "Save failed: ",
  "dialog.saveAsFailed": "Save as failed: ",
  "dialog.exportFailed": "Export failed: ",
  "dialog.fileMissing": "Cannot open this file. It may have been moved or deleted.",
  "dialog.relativeLinkUnsaved": "Current document is not saved yet, so relative links cannot be resolved.",
  "dialog.localLinkDesktopOnly": "Opening local file links is not supported in browser preview mode. Please use the desktop app.",
  "dialog.unsupportedLocalLink": (p: unknown) => `Opening this local file type in the reader is not supported yet:\n${p}`,
  "dialog.wechatCopied": "Copied WeChat-styled rich text. Paste directly into the editor.",
  "dialog.confirmClose": "Close anyway?",
  "dialog.cancel": "Cancel",
  "dialog.ok": "OK",

  // file association
  "assoc.confirmUnregister":
    "Unregister .md association? Double-clicking .md will no longer open VsMReader.",
  "assoc.registered.title": ".md association registered.",
  "assoc.registered.body":
    'There are two ways to make double-clicking .md open VsMReader directly:\n\nOption 1 (recommended): Right-click any .md file → Open with → Choose another app → pick VsMReader → check "Always use this app to open .md files".\n\nOption 2: Settings → Apps → Default apps → Choose default apps by file type → find .md → pick VsMReader.\n\n(Windows does not allow programs to grab the default app directly; the user must confirm once in system settings.)',
  "assoc.registerFailed":
    "Registration failed. Administrator privileges may be required, or the system is unsupported.",
  "assoc.opFailed": "Operation failed: ",

  // bookmarks
  "bookmark.add": "Bookmark current document",
  "bookmark.remove": "Remove bookmark",
  "bookmark.menu": "Bookmarks",
  "bookmark.filter": "Filter...",
  "bookmark.empty": "No bookmarks",
  "bookmark.defaultGroup": "Default",

  // statusbar
  "status.words": "words",
  "status.chars": "chars",
  "status.lines": "lines",
  "status.minutes": "min",
  "status.about": "about",
  "status.cycleHint": "Click to toggle stats",
  "status.saveFailed": "Auto-save failed",
  "status.gitHint": "Click to open Git working tree & Diff workbench",

  // filetree
  "filetree.mobileHint": "File tree browsing is not supported on mobile. Use the \"Open\" button to pick a file.",
  "filetree.up": "Parent directory",
  "filetree.browse": "File browser",
  "filetree.loading": "Loading...",
  "filetree.readFailed": "Cannot read directory",
  "filetree.empty": "Empty directory",
  "filetree.openFailed": "Cannot open this file.",
  "filetree.toggleCode": "Toggle code files (click to peek source)",
  "filetree.filter": "Filter file names…",
  "filetree.newNote": "New Note",
  "filetree.newFolder": "New Folder",
  "filetree.rename": "Rename",
  "filetree.delete": "Delete",
  "filetree.refresh": "Refresh tree",

  // file watch
  "fileWatch.externalChanged": "The file on disk has been modified externally:",
  "fileWatch.dirtyHint": "You have unsaved changes. Discard local changes and reload?",
  "fileWatch.cancelHint": "(Cancel = keep local changes)",

  // misc
  "doc.untitled": "Untitled.md",
  "doc.emptyHeading": "Untitled",
  "doc.emptyBody": "Start writing...",
  "doc.unsaved": "Unsaved",

  // preview find
  "find.placeholder": "Find in preview...",
  "find.prev": "Previous (Shift+Enter)",
  "find.next": "Next (Enter)",
  "find.caseSensitive": "Match case",
  "find.close": "Close (Esc)",
  "find.noResult": "No results",

  // code block & lightbox & nav
  "code.copy": "Copy",
  "code.copied": "Copied",
  "code.wrap": "Wrap lines",
  "code.compare": "Set as Diff base A (click another block B to compare)",
  "code.compareClear": "Selected as base A (click again to clear)",
  "code.comparePickB": (lbl: unknown) => `Compare with base ${lbl}`,
  "lightbox.zoomIn": "Zoom in",
  "lightbox.zoomOut": "Zoom out",
  "lightbox.reset": "Reset",
  "lightbox.close": "Close (Esc)",
  "nav.back": "Back (Alt+←)",
  "nav.forward": "Forward (Alt+→)",

  // workspace search
  "search.placeholder": "Search in folder (Ctrl+Shift+F)",
  "search.includeCode": "Include code files",
  "search.upScope": "Expand to parent folder",
  "search.noDir": "Open a local file first to search its folder",
  "search.empty": "No matches found",
  "search.searching": "Searching...",

  // AI
  "ai.button": "AI",
  "ai.toggleTitle": "Toggle AI Copilot Drawer (Ctrl+J)",
  "ai.enable": "Enable AI Assistant (silent when off: no network, no AI UI loaded)",
  "ai.sectionTitle": "AI Assistant (Optional · Silent by Default)",
  "ai.testConn": "Test Connection",
  "ai.testing": "Testing...",
  "ai.syncCcSwitch": "Detect / Link CC Switch",
};

const DICTS: Record<Locale, Dict> = { zh, en };

/** 翻译函数：支持插值参数（用于带数字的提示） */
export function translate(locale: Locale, key: string, ...args: unknown[]): string {
  const dict = DICTS[locale] ?? zh;
  const fallback = DICTS.zh;
  let val = dict[key] ?? fallback[key] ?? key;
  if (typeof val === "function") {
    val = (val as (...a: unknown[]) => string)(...args);
  }
  return val as string;
}

/** 响应式翻译：订阅 settings.locale，切换语言时自动更新 */
export const t = derived(settings, ($s) => {
  const locale = $s.locale;
  return (key: string, ...args: unknown[]) => translate(locale, key, ...args);
});

/** 非响应式翻译（用于无法使用 store 的地方，如 alert/confirm 内） */
export function tr(key: string, ...args: unknown[]): string {
  // 从 settings store 取当前值
  let locale: Locale = "zh";
  // 临时读取当前值（避免循环依赖：不导入 get）
  const unsub = settings.subscribe((s) => {
    locale = s.locale;
  });
  unsub();
  return translate(locale, key, ...args);
}
