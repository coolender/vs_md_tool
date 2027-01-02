<div align="center">

# VsMReader

**~7.8 MB Portable · Native Markdown Reader / Editor / Local Knowledge Base · Optional Scene-Based AI Workbench**

Too fast and light to feel like Electron — too capable to be "just a viewer".<br/>
Open and read instantly, write with full anti-loss safety, and wake up an optional doc + codebase AI copilot only when you want it.

[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](./LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Android%20%7C%20iOS-lightgrey)](https://github.com/coolender/vs_md_tool/releases)
[![Tauri 2](https://img.shields.io/badge/Tauri-2%20%2B%20Svelte%205-orange)](https://tauri.app/)
[![Portable Size](https://img.shields.io/badge/Windows%20Portable-~7.8%20MB-brightgreen)](https://github.com/coolender/vs_md_tool/releases)
[![Privacy](https://img.shields.io/badge/AI-Silent%20by%20Default%20%7C%200%20Requests-success)](docs/AI_GUIDE.md)
[![GitHub Downloads](https://img.shields.io/github/downloads/coolender/vs_md_tool/total)](https://github.com/coolender/vs_md_tool/releases)

[简体中文](README_CN.md) | **English** · [⬇️ GitHub Releases](https://github.com/coolender/vs_md_tool/releases) · [⬇️ Gitee Mirror (China)](https://gitee.com/coolender/vs_md_tool/releases) · [📱 Mobile Build Guide (ZH)](docs/MOBILE_BUILD_GUIDE_CN.md) · [📚 User Manual](docs/USER_MANUAL.md) · [▶️ 90s Video Tutorial (ZH)](docs/media/vsmreader-quickstart.mp4) · [🤖 AI Guide](docs/AI_GUIDE.md)

</div>

---

## ⬇️ Download (Ready to Run, No Build Needed)

Grab the build for your OS from Releases — both mirrors host identical binaries:

| File | Platform | Description |
|------|----------|-------------|
| **`vsmreader.exe`** | **Windows (Recommended)** | 🟢 Single portable `.exe` (~7.8 MB) — double-click to run, no install, no registry bloat |
| `VsMReader_*_x64-setup.exe` | Windows | NSIS installer (no admin rights required) |
| `VsMReader_*_aarch64.dmg` | macOS · Apple Silicon (M1/M2/M3/M4) | Drag into Applications |
| `VsMReader_*_x64.dmg` | macOS · Intel | Drag into Applications |
| `vsmreader_android_arm64.apk` | Android (ARM64) | Sideload APK (~12.3 MB, ~7.6 MB zipped) with local library vault, QR transfer & lock-screen native TTS |
| `vsmreader_ios_arm64*.ipa` | iOS (ARM64) | Signed or unsigned sideload IPA (~6.5 MB) for AltStore / SideStore / Sideloadly |

- **Global / macOS**: [GitHub Releases](https://github.com/coolender/vs_md_tool/releases)
- **Fast mirror in China**: [Gitee Releases](https://gitee.com/coolender/vs_md_tool/releases)
- **Mobile Preview Builds**: Tagged `v*` releases bundle all platforms into Releases automatically. Between tagged releases, sign in to GitHub and download the latest **Artifacts** from [GitHub Actions](https://github.com/coolender/vs_md_tool/actions) (`Build Android APK` / `Build iOS IPA`).

> 💡 **USB-Stick Portable Mode**: Drop an empty `portable.txt` next to `vsmreader.exe` on Windows to keep all settings, bookmarks, drafts, and AI cache inside a local `data/` folder right beside the executable.

---

## 🎬 Visual Tour & Video Quickstart

![VsMReader Animated Visual Tour](docs/media/vsmreader-tour.gif)

- **▶️ [90-Second Narrated Quickstart Video (`vsmreader-quickstart.mp4`, 1280×720 · 1.38 MB, Chinese voiceover)](docs/media/vsmreader-quickstart.mp4)** — Walks through split reading & math, 18 templates, cloze recall, elder-care TTS, SVG charts, social card PNGs, WeChat themes, paywall splitting, and optional AI/Git.
- **📚 [Complete User Manual (v0.6.0, with video timestamps & shortcuts)](docs/USER_MANUAL.md)**

<details>
<summary><b>📸 Click to view 8 real UI screenshots</b></summary>

| Split Reading & KaTeX Math | Cloze Active-Recall Mask |
|---|---|
| ![Split Reading & Math](docs/media/01-split-math.png) | ![Cloze Active Recall](docs/media/02-cloze-recall.png) |

| All-Crowd Space (18 Templates) | Elder-Care Large-Print Mode |
|---|---|
| ![All-Crowd Space](docs/media/03-persona-hub.png) | ![Elder-Care Mode](docs/media/04-elder-care.png) |

| Table & Checklist SVG Trend Chart | Creator Studio (1080px Social Cards) |
|---|---|
| ![SVG Trend Chart](docs/media/05-tracker-svg.png) | ![Creator Studio](docs/media/06-creator-studio.png) |

| Knowledge Graph & Redacted SKILL.md Compiler | 16:9 Slide Deck Cinema & Teleprompter |
|---|---|
| ![Knowledge Graph & Compiler](docs/media/07-knowledge-graph.png) | ![16:9 Slide Cinema](docs/media/08-slide-cinema.png) |

</details>

---

## 🤔 Why VsMReader?

| | **VsMReader** | Typical Electron Markdown Apps | Basic Text Editors / Viewers |
|---|---|---|---|
| **Size & Startup** | **~7.8 MB desktop / ~12.3 MB Android / ~6.5 MB iOS**, launches in milliseconds | Often 150–400 MB, heavier memory footprint | Light, but weak rendering/editing |
| **Privacy & Offline-First** | **Local-first · Zero network calls** (AI & optional voice UI aren't even loaded when off) | Often bundled with cloud sync/telemetry | Offline, but no knowledge base |
| **Formats, E-Books & Rich Tags** | **16 formats (EPUB/MOBI/AZW3/FB2/TXT/PDF/DOCX/HTML/IPYNB/CSV/JSONL)** + Shiki / KaTeX / Mermaid / **multi-line `<svg>`** / callouts / `<think>` / footnotes | Often needs plugins or Markdown-only | Minimal formatting |
| **Audio & Mobile Experience** | **Floating TTS + native lock-screen background TTS** (Android `MediaSession` / iOS `MPNowPlayingInfoCenter`) + thumb nav + **LAN QR Drop & WebDAV sync** | WebView freezes on lock screen | No audiobook or mobile app |
| **Anti-Loss Safety** | Per-tab undo stack + throttled auto-save + crash drafts + atomic writes + **3-way unsaved close dialog** + **tiered non-destructive file associations** | Varies | Easy to lose unsaved edits |
| **Docs + Source Code** | File tree (with code peek toggle), Outline, `[[WikiLinks]]` + Backlinks, native Rust search, **Git sidebar & Diff Workbench (history/range/remotes/blame/AI context pack)**, **PyCharm-grade Code Peek with Compare-with-Local side-by-side Diff** | Usually no native Git history diff | None |
| **AI Workbench** | **Scene-based workbench (19 skills, lazy-loaded)** + Diff doc editing + **Read-only Code Agent** + **AI Code Review (`/review`)** + **Git Range → Doc Sync (`/git`)** + **Viral Monetization (`/viral`)** + **All-Crowd Tutor (`/tutor`)** + **Slides (`/slides`)** + **Synthesis (`/synth`)** | Single chat box or locked-in subscription | None |

---

## 🎯 Built for How You Actually Work

### 📖 Deep Readers
- **Three instant modes**: Split / Read / Edit (`Ctrl+\`, `Ctrl+Shift+\`) — every tab remembers its own mode and scroll position.
- **Effortless font zoom**: Toolbar `− / size / +` buttons, **`Ctrl+Mouse Wheel`**, `Ctrl++` / `Ctrl+-` / `Ctrl+0`, with a clean floating size HUD.
- **Rich tag visualization (strictly XSS-sanitized)**: Shiki highlighting (20+ languages), KaTeX math, Mermaid diagrams, **safe HTML tags** (`<kbd>`, `<mark>`, `<details>`, `<sub>`/`<sup>`, HTML tables, `<img width>`, etc.), **custom containers** (`:::tip`, `:::warning`, `:::details`), **foldable Obsidian callouts** (`> [!tip]-`), **collapsible AI `<think>` blocks**, footnotes `[^1]`, and **zoomable inline/fenced `<svg>` vector figures**.
- **Stay oriented**: Scroll-synced Outline tree, reading progress bar, back-to-top button, `Alt+←` / `Alt+→` tab navigation history, and `#heading` jumps.
- **16-Format & E-Book Engine (Zero Heavy Dependencies)**: Lazy-loaded parsers for **Markdown, TXT (smart UTF-8 / UTF-16 / GB18030 / Big5 detection & manual override), EPUB 2/3, MOBI, AZW3, FB2, native split-view PDF companion notes, DOCX, HTML, IPYNB, CSV, TSV, and JSONL**, with automatic progress persistence and read-only source protection.
- **Large-Doc Performance & Editing Polish**: Top-level block DOM diff + Mermaid SVG LRU cache + adaptive >150 KB debounce; CJK-aligned Markdown table formatting with `Tab`/`Shift+Tab` cell navigation; smart HTML/Excel/KaTeX clipboard paste; `[[WikiLink]]`, `#heading`, and `/` completions; and a **collapsible multi-level file tree** with quick filtering and create/rename/delete actions.

### 🎧 Floating TTS Audiobook & Mobile Library Sync
- **Global Floating TTS Bar**: Draggable collapsible pill supporting click-to-read from any paragraph, `15m`/`30m`/`60m`/end-of-chapter sleep timers, auto next-chapter playback, breakpoint resume (`tts_progress.json`), offline system voices, and optional **OpenAI-compatible AI TTS** with dual-sentence prefetch and automatic offline fallback.
- **Native Lock-Screen Background TTS Plugin (Android & iOS)**: Minimal custom Tauri v2 mobile plugin hands chapter queues directly to native speech engines so playback survives screen lock without WebView suspension — Android uses Kotlin `TextToSpeech` + `MediaSession` foreground notification & Bluetooth controls (auto-pauses on calls/unplug); iOS uses Swift `AVSpeechSynthesizer` + `UIBackgroundModes: audio` + `MPNowPlayingInfoCenter` (with calibrated speech rate and `PrivacyInfo.xcprivacy`).
- **Adaptive Mobile Thumb Shell, LAN Drop & WebDAV Sync**: Bottom thumb navigation bar on narrow viewports/phones, pinch-to-zoom font sizing, swipe & edge-tap chapter turns, built-in **Local Library Vault**, **LAN Drop QR transfer** (ephemeral port + one-time token, zero CDN), and **WebDAV two-way sync** (Jianguoyun / Nextcloud / NAS / Alist with Last-Write-Wins progress merge and `.conflict-*` backups).

### 📚 TXT / Markdown → MOBI & EPUB E-Book Studio
- Convert `.txt` or `.md` directly into **Kindle `.mobi`** and **EPUB 2+3** (uncompressed first `mimetype` entry) with encoding switcher, 4 chapter-splitting modes, hard-wrap joining, 3-palette Canvas cover generator, live chapter preview, hash-accelerated PalmDOC LZ77 compression, and one-click open after export.
- **Tiered Non-Destructive Windows File Associations**: Manage Markdown, e-book, and data extensions independently, backing up previous `ProgId` values and preserving `ShellNew` / third-party entries when unregistering.

### ✍️ Writers & Note-Takers
- **Unmistakable tabs & close safety**: High-contrast active tab styling so multi-file sessions stay readable; closing a dirty tab or the window triggers a clean **3-way unsaved confirmation dialog** (Save & Close / Don't Save / Cancel).
- **Direct AI document editing (Diff preview + `Ctrl+Z` safe)**: Run `/edit <instruction>` or click **`✏️ 改文档`** to inspect a structured red/green Diff card, apply individual hunks or all at once, and undo cleanly with `Ctrl+Z`.
- **Full-Doc Audit Radar (`/audit`)**: Scans typos, terminology drift, and logic gaps — paired with one-click Diff fixes.
- **Text/Table → `<svg>` Vector Infocards (`/svg` & Selection `🖼 SVG图`)**: Generates theme-adaptive SVGs with lightbox zoom and one-click insertion into your doc.
- **Smart WikiLink Weaver (`/wikilink`)**: Scans sibling notes and proposes `[[WikiLink]]` Diff patches, paired with the **Backlinks** sidebar for a lightweight local knowledge base.
- **Creator & Monetization Studio (`💰 Studio` / `Ctrl+Shift+M`)**: **100% offline-capable, zero new dependencies, lazy-loaded chunk**:
  - **📕 Social Card PNGs**: 5 themes × 3 ratios (`3:4` / `4:5` / `9:16`), fence-aware auto-pagination, one-click copy or batch export of **1080px crisp PNGs** (with Cover & QR CTA tail card).
  - **💚 Multi-Theme WeChat Typesetting**: 4 inline CSS themes + automatic external-link-to-footnote conversion + reading-time banner + creator brand card & QR codes; also exports standalone **HTML landing pages** with brand cards.
  - **🔒 Paid Column Paywall Splitter**: Splits cleanly at `<!-- paywall -->` or by ratio (never inside code fences), showing locked chapter/code counts in a ready-to-paste teaser.
  - **📦 Custom Distribution (`brand.json`)**: Export `brand.json` next to `vsmreader.exe` so subscribers/clients automatically see your author card and paid column links.
- **Write once, export anywhere**: Standalone **HTML**, **PDF print**, zero-dependency **Word (`.docx`)**, and **WeChat MP rich-text copy**.

### 🎯 All-Crowd Life & Study Space (`🎯 Life` / `Ctrl+Shift+L` · 100% Offline)
- **Middle & High School Students**: Cornell notes, mistake book, Ebbinghaus flashcards & exam tracker; **`🧠 Cloze Active-Recall Mask`** (click `==key terms==` to reveal) with **blank fill-in-the-blank worksheet printing**, status-bar **`🍅` Pomodoro/Class Timer**, plus `/tutor cloze` & `/tutor drill`.
- **Elder-Care & Accessibility**: Blood pressure/medication log, hospital visit checklist & anti-fraud large-print card; **`👓 Elder-Care Large-Print Mode`** (20–32px warm paper, isolated from saved prefs) and **`🔊 Offline TTS Voice Reader`** (skips code blocks, speaks LaTeX naturally).
- **Women, Men & Family Life**: 18 ready-to-use templates covering cycle/skincare & savings ledgers, capsule travel, strength training PR logs, investment journals, STAR career logs, road-trip gear, renovation budgets & meal prep — paired with **`📊 Checklist & Table SVG Trend Charts`**.

### 🧠 AI-Era Knowledge Operating System (v0.7.0 · 100% Offline, Zero New Dependencies)
- **⌘ Global Omnibar Command Palette (`Ctrl+Shift+P` / `F1` / `Ctrl+K` outside editor)**: Fuzzy launcher across commands (`>`), open tabs, folder files, doc outline & `==highlights==` (`#`), 18 templates (`@`), and **19 AI skills** (`/`).
- **🧠 Second-Brain Knowledge Graph & AI Context / `SKILL.md` Compiler (`Ctrl+Shift+K`)**: Native Rust `scan_knowledge_graph` (symlink-safe, skips `.env`/keys) powers an **interactive SVG force graph**, **broken-link quick-create & orphan Vault Doctor**, **cross-note todo aggregator**, and a token-budgeted compiler with a **local secret/token/PEM & optional PII redaction shield** (export `Context Pack`, `SKILL.md` / `AGENTS.md`, `Deep Research Brief`, or Sprint Plan), wired straight to `/synth`.
- **🎬 16:9 Slide Deck Cinema & `.slides.html` Export (`Ctrl+Shift+Enter`)**: Fence- and `$$`-math-aware splitter (`---` / `##`) with 6 themes, **`N` speaker teleprompter + timer**, **`G` overview grid**, **`L` laser spotlight**, **`🔊` offline TTS auto-advance narration**, and **zero-dependency standalone `.slides.html` export**, paired with `/slides`.

### 💻 Developers & Tech Doc Maintainers
- **Multi-folder doc + code Q&A with PyCharm-grade Code Peek (v0.7.2)**: Bind multiple repos and doc folders at once with a **compact single-row responsive toolbar** (no wrapping at 1280px, auto icon-only pills on narrower screens). Toggle `</>` in the file tree to browse code and open **Code Peek** (**Source / `± 对比 Diff` / `🕰️ 历史` / `Blame`**): searchable **`ƒ` symbol jump**, Shift+Click line ranges, **`🚀 IDE`** (`--goto file:line` in Cursor/VS Code). **`± 对比 Diff`** compares any commit, local/remote branch, tag, or `Local` with `↔` swap, **Side-by-Side (default) / Unified** toggle, `↑/↓` hunk jumps, **`⤢ Full`** context, redacted **`🤖 AI Explain`**, and a quick-compare commit picker on clean HEAD. **`🕰️ 历史`** adds filtering, ref badges, **`⚖ Compare w/ Local`**, **`📌 Set A`**, and Shiki **`📄 Snapshot`** preview (fixing the pre-existing `git_list_refs` `for-each-ref` `%x1f`/`%x1e` delimiter bug).
- **Native Diff & Git Workbench (`± Diff` / `Ctrl+Shift+D` / `Ctrl+Shift+G`)**: Works 100% offline with zero new dependencies — **Document/Tab/Clipboard/Two-Fence side-by-side & unified Diff**, **Git working tree staging/commit (auto-skips `.env*`, secrets & lockfiles)**, **cross-version `Base ↔ Target` history Diff with `.md` restore**, and **Repomix-style AI Context Pack (tree + symbol map + sanitized diff + token estimate)**.
- **Read-Only Code Deep-Dive Agent (`/agent`)**: Multi-step autonomous repo search citing real line numbers (protected by strict path-traversal guards, `list_workspace_files` allowlisting, and `.env`/secret skipping).
- **AI Code Review (`/review`) & Git Range → Doc Sync (`/git [base..target]`)**: Native Rust read-only `git_get_diff` / `get_git_diff_summary` (strips `.env*`, secrets, and lockfiles) to review working changes, commits, or ranges for bugs/security risks, generate Conventional Commits drafts, or sync technical docs via Diff patches.
- **Multi-session AI tabs, `/compact`, & multiple floating windows**: Keep separate conversation threads per document, clear history, compress long context with **`/compact`**, and spawn **multiple independent floating AI windows** side by side.
- **Works with your existing stack**: **CC Switch Live Follow (`⚡ 实时跟随`)** plus default **🔒 Read-Only Analysis Mode** handoff to Claude Code, Codex, Gemini CLI, OpenCode, Cursor, and VS Code.

---

## 🧩 Scene-Based AI Workbench (Silent by Default, Lazy-Loaded)

Instead of cramming every button into one cluttered bar, VsMReader organizes AI tools by **scene** and keeps heavy skills in separate lazy-loaded chunks:

| Scene | When it activates / Focus | Default 4 quick buttons |
|---|---|---|
| **✨ Auto** | Default smart mode | Linked repo → `Dev` · Split/Edit → `Write` · Read → `Read` |
| **📖 Read** | Long specs, papers, study notes | `📝 Summary` · `🗺️ Mindmap` · `🖍️ X-Ray` · `🎯 Quiz` |
| **✍️ Write** | Drafting, editing, visuals, review | `✏️ Edit Doc` · `🧹 Audit` · `📊 SVG Chart` · `🎭 Lens` |
| **💻 Dev** | Code reading, review, doc sync | `🕵️ Agent` · `🧐 Review` · `🔄 Git Sync` · `🔍 Verify` |
| **⭐ Custom** | Your pinned favorites (up to 8) | Pin any skill inside the **`⊞ Toolbox`** |

> Open **`⊞`** to browse all **19 skills** (Reading / Writing & Visuals / Dev & Codebase / Knowledge Base). Heavy skills (`codeAgent`, `gitReview`, `viralPack`, `studyTutor`, `slideMaker`, `knowledgeSynth`, `docAudit`, `svgChart`, `gitSync`, `wikiLinker`) are split into separate on-demand chunks so startup stays instant and disabled AI costs zero requests.

👉 **[Read the Full AI Assistant Guide (3-step setup & workflows)](docs/AI_GUIDE.md)**

---

## ⌨️ Essential Shortcuts

| Shortcut | Action | Shortcut | Action |
|----------|--------|----------|--------|
| `Ctrl+N` / `Ctrl+O` | New / Open | `Ctrl+\` / `Ctrl+Shift+\` | Split↔Edit / Split↔Read |
| `Ctrl+S` / `Ctrl+Shift+S` | Save / Save As | `Ctrl+B` | Toggle sidebar / Bold (editor) |
| `Ctrl+W` / `Ctrl+Shift+T` | Close tab / Reopen closed tab (Table in editor) | `Ctrl+I` / `` Ctrl+` `` / `Ctrl+Shift+H` | Italic / Code / `==Highlight==` |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | Cycle tabs | `Ctrl+K` / `Ctrl+1`~`6` | Link / H1~H6 headings |
| **`Ctrl+Wheel`** / **`Ctrl++`** / **`Ctrl+-`** / **`Ctrl+0`** | **Font zoom / Reset to 16px** | `Ctrl+F` / `Ctrl+Shift+F` | Find / Folder full-text search |
| `Ctrl+Shift+D` / `Ctrl+Shift+G` | Open Diff & Git Workbench / Git sidebar | `Ctrl+Shift+M` / `Ctrl+Shift+L` | Creator Studio / All-Crowd Life Space |
| **`Ctrl+Shift+P`** / **`F1`** | **Global Omnibar Command Palette** | **`Ctrl+Shift+K`** / **`Ctrl+Shift+Enter`** | **Knowledge Graph & Compiler / Slide Cinema** |
| `Ctrl+Shift+E` / `Ctrl+P` | Export HTML / PDF print | `Alt+←` / `Alt+→` | Navigation back / forward |
| `Ctrl+J` | Toggle AI panel (when enabled) | `Ctrl+Shift+A` / `Ctrl+Shift+V` / `Alt+\` | AI rewrite / Smart paste / Ghost text |

> On macOS, `Ctrl` maps to `Cmd`.

---

## 📚 Full User Manual

<details>
<summary><b>1. Install, Portable USB Mode & Windows .md Association</b></summary>

### Option A: Portable (Recommended)
Place `vsmreader.exe` anywhere and **double-click to run** — no registry writes, no background services; delete the file to uninstall.  
Data lives in `%APPDATA%\com.vsmreader.app\` (macOS: `~/Library/Application Support/com.vsmreader.app/`). Drop an empty `portable.txt` next to `vsmreader.exe` to store everything inside a sibling `data/` directory.

### Option B: Installer
Run `VsMReader_*_x64-setup.exe` (no admin rights required) to install with a Start Menu shortcut.

### Make `.md` open with VsMReader (Windows)
1. Click the **`.md`** button on the right side of the toolbar to register VsMReader.
2. Right-click any `.md` → Open with → Choose another app → VsMReader → check "Always use this app" (or configure in Settings → Apps → Default apps).
3. Click the button again (`✓ .md`) to unregister.

> Windows 10/11 requires manual confirmation for default file associations; on macOS, installing the `.dmg` registers `.md` automatically.

</details>

<details>
<summary><b>2. Interface, Three Modes & Editing Enhancements</b></summary>

```
┌────────────────────────────────────────────────────────────────────────────┐
│ New Open▾ Save SaveAs Export ↶ ↷ A- 16px A+ file.md ● Split|Read|Edit ☾ En ⚙ .md │ ← Toolbar
├────────────────────────────────────────────────────────────────────────────┤
│ ActiveTab ●×  OtherTab ×  +  ▾                                           ⚠ │ ← Tab bar
├────────────┬───────────────────────────────────────────────────────────────┤
│ Outline /  │                                                               │
│ Files /    │                     Editor  /  Preview                        │
│ Search /   │                                                               │
│ Backlinks  │                                                               │
├────────────┴───────────────────────────────────────────────────────────────┤
│ 1,234 chars · 56 lines · ~5 min              C:\path\to\file.md  ← Status │
└────────────────────────────────────────────────────────────────────────────┘
```

- **Three modes**: `Split` (scroll-synced), `Read` (default distraction-free), and `Edit`, remembered independently per tab.
- **Wrapping format shortcuts**: `Ctrl+B` bold, `Ctrl+I` italic, `` Ctrl+` `` inline code, `Ctrl+Shift+H` highlight, `Ctrl+K` link, `Ctrl+1`~`6` headings, `Ctrl+8` HR, `Ctrl+Shift+T` table template, `Ctrl+/` comment toggle.
- **Ergonomic editor**: List/task-list continuation (Enter on empty item exits list), bracket/quote auto-pairing & highlight, `Tab`/`Shift+Tab` indent, `Alt+↑/↓` move lines, `Shift+Alt+↑/↓` duplicate lines, `Ctrl+D` delete line.
- **Drag & paste**: Drop images/files to insert links; paste a URL over selected text to create `[text](url)`; paste clipboard images to auto-save under `images/` with relative paths.
- **Links & WikiLinks**: External URLs open in the system browser; `#heading` scrolls in-doc; local `.md`/folders open inside VsMReader; `[[Note]]`, `[[Note|Alias]]`, `[[Note#Heading]]` resolve in-folder or create notes on click, tracked in the **Backlinks** tab.

</details>

<details>
<summary><b>3. Rich Tag Visualization, Rendering & Multi-Format Export</b></summary>

- **Syntax highlighting**: Shiki (VS Code engine) for 20+ languages with language badges, line-wrap toggle, and one-click copy following light/dark theme.
- **Math & diagrams**: KaTeX math (`$...$` / `$$...$$`, `\(...\)` / `\[...\]`, `\begin{equation|align|aligned|cases|...}` environments, heuristically validated bare `(...)` / `[...]` LaTeX formulas, and automatic `\text{var_name}` underscore tolerance); lazy-loaded Mermaid ` ```mermaid ` diagrams with click-to-zoom lightbox.
- **Rich tags (strictly sanitized against XSS)**:
  - Safe HTML tags: `<details>`/`<summary>`, `<kbd>`, `<mark>`, `<sub>`/`<sup>`, aligned `<div>`/`<span>`, `<img width>`, HTML tables, etc.
  - Custom containers: `:::tip`, `:::info`, `:::warning`, `:::caution`, `:::details`, etc.
  - GitHub / Obsidian Callouts: `> [!NOTE]` / `[!TIP]` / `[!IMPORTANT]` / `[!WARNING]` / `[!CAUTION]`, including **foldable** `> [!tip]-` / `> [!warning]+`.
  - AI reasoning tags: `<think>`, `<thinking>`, `<reasoning>`, `<thought>` rendered as collapsible cards (streaming-safe for unclosed tags).
  - Footnotes: `[^1]` / `[^1]: note text` with bidirectional jumps.
  - Multi-line `<svg>` vector figures: fenced ```` ```svg ```` and inline `<svg>` preprocessed so blank lines/indentation never break parsing; supports theme CSS variables and lightbox zoom.
- **Local images & tasks**: Relative/absolute local images render directly; preview checkboxes write back to source on click.
- **Exports**: Standalone **HTML** (inlined CSS/KaTeX/Mermaid SVG/Base64 images), **PDF / Print**, zero-dependency **Word (`.docx`)**, and **WeChat MP rich-text copy**.

</details>

<details>
<summary><b>4. Anti-Loss Protection & Unsaved Close Confirmation</b></summary>

- **Per-tab undo stacks**: Switching tabs never mixes undo/redo history, cursors, or scroll offsets.
- **Throttled auto-save**: Anchored to the most recent save (default 5 min, adjustable 1s–10m) with atomic writes to avoid partial files.
- **Crash-recovery drafts**: Untitled tabs auto-save to `drafts/` and silently restore as dirty tabs after an unexpected exit.
- **Failure indicator & external watch**: Red `⚠` on save errors; 2-second disk-change polling (auto-reloads clean tabs, prompts on dirty tabs, 4s self-write suppression).
- **3-way unsaved close dialog**: Closing either a **single dirty tab** or the **entire window** opens a clear confirmation modal listing affected files (Save & Close / Don't Save / Cancel).

</details>

<details>
<summary><b>5. AI Assistant Quick Start (3 Steps)</b></summary>

1. Open **`⚙ Settings` → enable AI Assistant** (off by default: zero requests, zero AI code loaded).
2. **Connect a model**:
   - **CC Switch / Claude Code / Codex**: click **`🔄 Detect & Sync Local CC Switch`** → select **`⚡ 实时跟随`** for live zero-restart syncing.
   - **Direct API or local Ollama**: pick DeepSeek / OpenAI / Anthropic / Ollama and enter your key & model (leave key blank for local Ollama).
3. Click **`🔌 Test Connection`**, then press **`Ctrl+J`** (or click **`✨ AI Assistant`**).

Supported slash commands: `/summary`, `/mindmap`, `/xray`, `/quiz`, `/tutor`, `/edit`, `/audit`, `/svg`, `/slides`, `/viral`, `/lens`, `/agent`, `/review`, `/verify`, `/git`, `/tools`, `/guide`, `/wikilink`, `/synth`, `/compact`. See the [Full AI Assistant Guide](docs/AI_GUIDE.md).

</details>

<details>
<summary><b>6. FAQ</b></summary>

- **Q: Does VsMReader make network requests when AI is disabled?** No — zero network calls and zero AI modules loaded.
- **Q: Do AI chats, quizzes, or annotations alter my `.md` file?** Never unless you explicitly click Insert, Solidify Highlight, or apply hunks in a Diff card (fully undoable with `Ctrl+Z`).
- **Q: Are `.env` or secret files exposed when scanning linked repos?** No — code search and the Rust `get_git_diff_summary` command automatically skip `.env*`, private keys/credentials, and lockfiles (note: snippets you explicitly send to a cloud API still go to that provider; use local Ollama for confidential code).
- **Q: Laggy on huge files (>100 KB)?** Switch to **Edit** mode while typing, then return to Split preview.
- **Q: How do I stop the selection popover when copying text?** Click **`🔕`** on the popover (or **`🪄 划词`** in the AI header) and switch to **Hold `Alt` to Popover**, mute per-doc/session, or disable permanently.
- **Q: Can I customize fonts and colors?** Yes — switch dark/light/system themes and configure font stack, size, line height, max width, and custom CSS in Settings.

</details>

<details>
<summary><b>7. Build from Source & Automated Cloud Releases</b></summary>

### Requirements
- [Node.js](https://nodejs.org/) 18+ and pnpm
- [Rust](https://www.rust-lang.org/) stable toolchain
- Windows: Visual Studio C++ Build Tools / WebView2 · macOS: Xcode Command Line Tools

### Local Build
```bash
pnpm install        # Install dependencies
pnpm tauri dev      # Dev mode (hot reload)
pnpm tauri build    # Production build (Windows portable exe + NSIS installer; macOS .dmg)
```

### Release Process
- `.github/workflows/build-release.yml` automatically builds Windows (`vsmreader.exe` + NSIS installer), macOS (`aarch64.dmg` + `x64.dmg`), Android (`vsmreader_android_arm64.apk`), and iOS (`vsmreader_ios_arm64*.ipa`) into a GitHub Draft Release whenever a `v*` tag is pushed to GitHub.
- Standalone manual workflows `.github/workflows/build-android.yml` and `.github/workflows/build-ios.yml` support on-demand mobile builds (unsigned sideload IPA by default, or signed IPA / TestFlight upload when signing secrets are configured).
- Run `pnpm mobile:patch` (add `--app-store` for strict ATS) after `tauri android/ios init`; see [Mobile Build & iOS Review Guide (ZH)](docs/MOBILE_BUILD_GUIDE_CN.md).
- After publishing on GitHub, mirror the same release binaries to [Gitee Releases](https://gitee.com/coolender/vs_md_tool/releases).

</details>

---

## ❤️ Support & Commercial

If VsMReader saves you time or helps power your publishing workflow, please consider starring or sharing:
- **GitHub**: [coolender/vs_md_tool](https://github.com/coolender/vs_md_tool)
- **Gitee Mirror**: [coolender/vs_md_tool](https://gitee.com/coolender/vs_md_tool)
- **Custom Editions & Partnerships**: Branded distributions (`brand.json` preloading), custom creator templates, and workflow consulting are welcome via GitHub/Gitee Issues.

## 🛠️ Tech Stack

- **Frontend**: Svelte 5 + TypeScript + Vite · CodeMirror 6 · markdown-it + Shiki + KaTeX + Mermaid
- **Backend**: Tauri 2 (Rust) · single instance, window state, tiered file associations, atomic file I/O, local library vault, LAN Drop QR transfer, WebDAV sync, read-only Git summary, native search, minimal native lock-screen TTS plugin (Kotlin + Swift)

## 📄 License

[MIT License](./LICENSE) — free to use, modify, and distribute.
