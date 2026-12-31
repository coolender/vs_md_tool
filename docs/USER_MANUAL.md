# VsMReader v0.7.0 Complete User Manual

> **~7.9 MB Portable · Native Markdown Reader / Editor / Study & Life Space / Creator Studio / Git Workbench**
>
> [简体中文手册](USER_MANUAL_CN.md) · [🤖 AI Assistant Guide](AI_GUIDE.md) · [🎬 90s Narrated Quickstart Video (ZH)](media/vsmreader-quickstart.mp4) · [Back to README](../README.md)

![VsMReader Animated Visual Tour](media/vsmreader-tour.gif)

---

## 🎬 90-Second Video Quickstart

Watch or download the HD narrated walkthrough (`vsmreader-quickstart.mp4`, 1280×720, 94.6s, **1.38 MB**, H.264/AAC, Chinese voiceover with clean subtitles):

👉 **[▶️ Play `vsmreader-quickstart.mp4`](media/vsmreader-quickstart.mp4)**

| Timestamp | Chapter | Entry / Shortcut |
|---|---|---|
| `00:00` | Intro: VsMReader v0.6.0 overview | Double-click `vsmreader.exe` |
| `00:10` | 01 · Fast reading, 3 modes & KaTeX math | `Split` / `Read` / `Edit` · `Ctrl+\` |
| `00:21` | 02 · All-Crowd Space (18 offline templates) | `🎯 Life` · `Ctrl+Shift+L` |
| `00:31` | 03 · Students: Cloze recall & blank worksheet | Status bar `🧠 背诵` · click `==term==` |
| `00:40` | 04 · Elder-Care: 20–32px warm paper & offline TTS | `👓` Elder mode · Status bar `🔊 朗读` |
| `00:48` | 05 · Checklist & table SVG trend charts | `📊` Tracker tab |
| `00:57` | 06 · Creator Studio: 1080px social card PNGs | `💰 Studio` · `Ctrl+Shift+M` |
| `01:06` | 07 · WeChat MP themes, footnotes & brand card | WeChat tab |
| `01:15` | 08 · Paywall teaser splitter & `brand.json` | Paywall tab · `<!-- paywall -->` |
| `01:24` | 09 · Optional AI copilot & native Git / Diff | `⚙ Settings` · `Ctrl+J` · `± Diff` |

---

## 1. Install, Portable USB Mode & `.md` File Association

### Choose Your Build
| File | Platform | Notes |
|---|---|---|
| **`vsmreader.exe`** | Windows (Recommended) | ~7.9 MB single portable binary — no install, no registry bloat, delete to uninstall |
| `VsMReader_*_x64-setup.exe` | Windows | NSIS installer (no admin rights required) |
| `VsMReader_*_aarch64.dmg` | macOS Apple Silicon | M1/M2/M3/M4 — drag into `Applications` |
| `VsMReader_*_x64.dmg` | macOS Intel | Intel Mac — drag into `Applications` |

- **GitHub Releases (global + MP4 video asset)**: [GitHub Releases](https://github.com/coolender/vs_md_tool/releases)
- **Gitee Mirror (fast in China)**: [Gitee Releases](https://gitee.com/coolender/vs_md_tool/releases)

### Portable USB Mode
Drop an empty file named **`portable.txt`** next to `vsmreader.exe`. All settings, bookmarks, recent files, crash drafts, creator brand profile, and AI cache are stored in a sibling `data/` directory.

Default data folders (non-portable):
- Windows: `%APPDATA%\com.vsmreader.app\`
- macOS: `~/Library/Application Support/com.vsmreader.app/`

### Windows `.md` Association
1. Click the **`.md`** button on the far right of the toolbar (`✓ .md` once registered).
2. Right-click any `.md` file → **Open with** → **Choose another app** → select **VsMReader** → check **Always use this app**.
3. Click **`✓ .md`** again to unregister.

---

## 2. 5-Minute Basics: Reading, Writing & Anti-Loss Safety

![Split Reading and Math Formulas](media/01-split-math.png)

### Three Modes & Zoom
- Switch **`Split`** / **`Read`** / **`Edit`** via toolbar or `Ctrl+\` / `Ctrl+Shift+\`. Each tab remembers its mode, cursor, and scroll position.
- Zoom with **`A− / 16px / A+`**, **`Ctrl+Mouse Wheel`**, or `Ctrl++` / `Ctrl+-` / `Ctrl+0`.

### Rich Rendering (Strictly XSS-Sanitized)
- **KaTeX math**: `$...$`, `$$...$$`, `\(...\)`, `\[...\]`, `\begin{equation|align|aligned|cases|...}`, heuristic bare formulas, and automatic `\text{var_name}` underscore tolerance.
- **Code & diagrams**: Shiki syntax highlighting (20+ languages with wrap toggle & copy), lazy-loaded Mermaid diagrams, and multi-line fenced/inline `<svg>` vector figures with lightbox zoom.
- **Knowledge graph**: `[[Note]]`, `[[Note|Alias]]`, and `[[Note#Heading]]` open or create sibling notes, indexed in the **Backlinks** sidebar.
- **Extended blocks**: Foldable Obsidian callouts (`> [!tip]-`), custom containers (`:::tip`, `:::warning`, `:::details`), collapsible AI `<think>` reasoning cards, footnotes `[^1]`, writable task checkboxes, and safe HTML (`<kbd>`, `<mark>`, `<details>`, `<sub>`, `<sup>`, tables).

### Anti-Loss Protection
- **Per-tab undo stacks**: Switching tabs never mixes undo history.
- **Throttled auto-save + atomic writes**: Anchored to last save (default 5 min, adjustable 1s–10m) with temp-file-then-rename safety.
- **Crash-recovery drafts**: Untitled tabs auto-save to `drafts/` and restore silently after unexpected exits.
- **Disk watch**: Polls every 2s (auto-reloads clean tabs, prompts on dirty tabs).
- **3-way unsaved close modal**: Closing a dirty tab or the window asks Save & Close / Don't Save / Cancel with an explicit file list.

### Multi-Format Export (`Export ▾`)
- **Standalone HTML**: Inlined CSS, KaTeX, Mermaid SVG, and Base64 local images.
- **PDF / Print**: Clean print stylesheet (plus blank worksheet and large-print variants).
- **Word (`.docx`)**: Zero-dependency client-side export.
- **WeChat MP rich text**: Inline-styled HTML copied straight to the clipboard.

---

## 3. Students: Cloze Active Recall, Blank Worksheets & Focus Timer

![Cloze Active Recall Mask](media/02-cloze-recall.png)

### 4 Built-in Study Templates (`🎯 Life` → Students)
- Cornell Study Notes & Cloze Self-Test (auto-enables Cloze mode)
- Math/Physics/Chemistry Mistake Book
- Ebbinghaus Spaced-Repetition Flashcard Sheet
- Exam Score Trend Tracker (auto-opens the SVG Tracker tab)

### Cloze Active-Recall Mask (`🧠 背诵`)
1. Highlight key terms or formulas with `==key term==` (`Ctrl+Shift+H` in the editor).
2. Click **`🧠 背诵`** in the bottom status bar.
3. Highlights become blue dashed masks. **Click any mask to reveal** one at a time while tracking progress (`1/5`), or click **Reveal All**.
4. Click **`打印空白默写卷`** (Print Blank Worksheet) to print clean write-in blanks for paper self-tests.

### Focus / Pomodoro Timer (`🍅`)
Start a study/exam countdown from **`🎯 Life` → Modes** tab. A live `🍅 MM:SS` pill appears in the status bar (click to pause/resume).

### Optional AI Study Tutor (`/tutor`)
- `/tutor cloze`: Proposes `==key term==` masks via a reviewable Diff card.
- `/tutor socratic`: Analogy-first explanation + LaTeX derivation + exam traps.
- `/tutor drill`: Generates 3 tiered practice problems with collapsed answers.

---

## 4. Elder-Care Mode & Offline Voice Reader

![Elder-Care Large-Print Mode](media/04-elder-care.png)

- Open **`🎯 Life` → Elder-Care** to launch blood pressure/medication logs, hospital visit checklists, or large-print anti-fraud cards — automatically switching to **20–32px warm-paper high-contrast mode**.
- Elder-care settings are completely isolated from your normal reading preferences; click **Exit** on the floating bar to restore instantly.
- Click **`🔊 朗读`** in the status bar (or the elder bar) to read documents aloud using the **OS built-in offline TTS engine** (zero network, skips code blocks, reads common math naturally, adjustable speed & voice).

---

## 5. All-Crowd 18 Templates & Automatic SVG Tracker Charts

![All-Crowd Life and Study Space](media/03-persona-hub.png)

Press **`Ctrl+Shift+L`** (or click **`🎯 Life`**) to filter and search **18 offline templates** across 6 groups:
- **Students (4)**: Cornell notes, mistake book, Ebbinghaus sheet, exam tracker
- **Elder-Care (3)**: BP/glucose/medication log, hospital visit checklist, anti-fraud card
- **Women (4)**: Cycle/skincare & mood log, savings & cashflow ledger, capsule wardrobe & travel, prenatal/parenting log
- **Men (4)**: Strength training PR log, investment decision journal, STAR career review, road-trip / EDC gear checklist
- **Family (2)**: Renovation budget ledger, weekly meal prep & shopping list
- **Creator Monetization (1)**: Digital pack master template (auto-cards + `<!-- paywall -->`)

### Checklist & Table SVG Trend Charts

![Automatic SVG Trend Chart](media/05-tracker-svg.png)

Inside the **Tracker** tab, VsMReader automatically parses:
- **Checklist completion** (`- [x]` / `- [ ]` ignoring code fences) with a live progress bar.
- **Numeric Markdown tables** (exam scores, blood pressure, cashflow, lifting volume) computing **sum, mean, max, min, and first-to-last delta**.
- **One-click `<svg>` insertion**: Toggle **Line** or **Bar** chart and insert a theme-adaptive vector chart directly into your document (click to zoom in lightbox).

---

## 6. Creator & Monetization Studio (100% Offline)

![Creator Studio Social Cards](media/06-creator-studio.png)

Press **`Ctrl+Shift+M`** or click **`💰 Studio`** to open 5 monetization tabs:
1. **Social Card PNGs**: 5 themes × 3 aspect ratios (`3:4` `1080×1440`, `4:5`, `9:16`), fence-aware pagination on `---` / `##`, optional Cover & QR CTA tail card, one-click copy or batch PNG export.
2. **WeChat MP Multi-Theme Typesetting**: 4 inline CSS themes, optional external-link-to-footnote conversion, reading-time bar, author brand card, and standalone HTML landing-page export.
3. **Paid Column Paywall Splitter**: Splits cleanly at `<!-- paywall -->` or by ratio (`25% / 35% / 50%`, never inside code blocks) with locked chapter/code/word counts.
4. **AI Viral Matrix (`/viral`)**: Turns a draft into Xiaohongshu posts, WeChat articles, 90s video scripts, paid landing pages, community threads, release pitches, or an all-channel pack.
5. **Creator Brand Card & `brand.json`**: Configure bio, column link, pricing, and raster QR images (max 4 MB, SVG rejected). Export **`brand.json`** beside `vsmreader.exe` to distribute pre-branded editions to subscribers or clients.

---

## 7. AI-Era Trio: Omnibar, Knowledge Graph Compiler & Slide Deck Cinema (v0.7.0)

### 1. Global Omnibar Command Palette (`Ctrl+Shift+P` / `F1` / `Ctrl+K` outside editor)
Prefix routing: `>` commands & modes, `#` outline headings & `==highlights==`, `@` 18 templates, `/` **19 AI skills**, or no prefix to fuzzy-search tabs, workspace notes, and recent files.

### 2. Knowledge Graph & Redacted `SKILL.md` Compiler (`Ctrl+Shift+K`)

![Knowledge Graph and SKILL.md Compiler](media/07-knowledge-graph.png)

- **Interactive SVG Force Graph**: Desktop scans folders via symlink-safe Rust `scan_knowledge_graph` (skipping `.env`/keys); browser falls back to open tabs. Filter by `#tag`, zoom/pan, highlight 1-hop neighbors, double-click to open.
- **Vault Doctor & Cross-Note Todos**: Finds broken `[[WikiLink]]`/relative `.md` links (1-click jump or create note), lists orphan notes, and aggregates all `- [ ]`/`- [x]` tasks across notes.
- **Context & `SKILL.md` Compiler**: Local secret/token/PEM & optional PII redaction shield with `4K/16K/32K/64K` token budgeting for `Context Pack`, `SKILL.md`/`AGENTS.md`, `Deep Research Brief`, or `Action Plan` — connects directly to `/synth`.

### 3. 16:9 Slide Deck Cinema & Standalone `.slides.html` (`Ctrl+Shift+Enter`)

![16:9 Slide Deck Cinema and Teleprompter](media/08-slide-cinema.png)

- Fence- & `$$`-math-safe splitter (`---` / `##`) extracting `<!-- note: ... -->` / `:::notes` / `> Note:` speaker notes.
- 6 Keynote themes, `←/→/Space` nav, `G` overview grid, `N` teleprompter + timer, `L` laser pointer, `🔊` offline TTS auto-advance narration, and zero-dependency `.slides.html` export (with `</script>` breakout & script stripping), paired with `/slides`.

---

## 8. Developer Workbench: Git, Diff, Code Peek & AI Review

> Native Git and filesystem code features run in the **Windows / macOS desktop builds**, 100% offline with zero new dependencies.

- **Code Peek (PyCharm-grade History & Compare with Local)**: Toggle `</>` in the Files sidebar to browse source code (the main toolbar also stays on a single compact responsive row at 1280px, collapsing studio pills to icons on narrow windows). Tabs: **Source / `± 对比 Diff` / `🕰️ 历史` / `Blame`**, plus searchable **`ƒ` symbol jump**, Shift+Click line ranges, and **`🚀 IDE`** (`--goto file:line` in Cursor / VS Code).
  - **`± 对比 Diff`**: Pick any commit, local/remote branch (`refs/remotes`, excluding `*/HEAD`), tag, or **`Local`** in `Base` / `Target` selectors with `↔` swap, **Side-by-Side (default) / Unified** view, `↑/↓` hunk jumps, **`⤢ Full`** context toggle, patch copy, redacted **`🤖 AI Explain`** (when AI is enabled), and a quick-compare commit picker on clean HEAD.
  - **`🕰️ 历史`**: Filter commits, view branch/remote/tag badges, click **`⚖ Compare w/ Local`** or **`📌 Set A` / `⚖ Compare w/ A`**, and toggle **`± Patch`** / **`📄 Snapshot`** Shiki preview.
  - Fixed the pre-existing `git_list_refs` bug where `git for-each-ref` received `%x1f`/`%x1e` instead of `%1f`/`%1e`, causing empty ref dropdowns.
- **Diff & Git Workbench (`± Diff` / `Ctrl+Shift+D` / `Ctrl+Shift+G`)**: Compare docs, tabs, clipboard, or two code fences; stage/commit working changes (auto-skips `.env*`, private keys, and lockfiles); diff any `Base ↔ Target` commits/tags with `.md` restore; generate Repomix-style AI Context Packs with token estimates.
- **AI Engineering Skills** (see [AI Guide](AI_GUIDE.md)): `/agent` read-only multi-folder deep-dive agent, `/review` bug/security diff reviewer, `/git [base..target]` doc-sync + Conventional Commits generator, and **CC Switch Live Follow (`⚡ 实时跟随`)**.

---

## 9. Shortcuts & FAQ

### Essential Shortcuts (`Ctrl` = `Cmd` on macOS)

| Shortcut | Action | Shortcut | Action |
|---|---|---|---|
| `Ctrl+N` / `Ctrl+O` | New / Open | `Ctrl+\` / `Ctrl+Shift+\` | Split↔Edit / Split↔Read |
| `Ctrl+S` / `Ctrl+Shift+S` | Save / Save As | `Ctrl+Tab` / `Ctrl+Shift+Tab` | Cycle tabs |
| `Ctrl+W` / `Ctrl+Shift+T` | Close tab / Reopen (Table in editor) | `Ctrl+F` / `Ctrl+Shift+F` | Find / Folder search |
| **`Ctrl+Wheel`** / **`Ctrl++`** / **`Ctrl+-`** / **`Ctrl+0`** | **Font zoom / Reset 16px** | `Alt+←` / `Alt+→` | Back / Forward |
| `Ctrl+B` / `Ctrl+I` | Bold (or Sidebar) / Italic | `` Ctrl+` `` / `Ctrl+Shift+H` | Inline code / `==Highlight==` |
| `Ctrl+K` / `Ctrl+1`~`6` | Link / H1–H6 | `Ctrl+8` / `Ctrl+/` | HR / Comment toggle |
| **`Ctrl+Shift+L`** | **All-Crowd Life Space** | **`Ctrl+Shift+M`** | **Creator Studio** |
| **`Ctrl+Shift+P` / `F1`** | **Global Omnibar Command Palette** | **`Ctrl+Shift+K` / `Ctrl+Shift+Enter`** | **Knowledge Graph / Slide Cinema** |
| **`Ctrl+Shift+D`** | **Diff & Git Workbench** | **`Ctrl+Shift+G`** | **Git Sidebar** |
| `Ctrl+Shift+E` / `Ctrl+P` | Export HTML / Print PDF | `Ctrl+J` | Toggle AI panel |
| `Ctrl+Shift+A` / `Ctrl+Shift+V` / `Alt+\` | AI rewrite / Smart paste / Ghost text | `Esc` | Close active modal |

### FAQ
- **Does it phone home when AI is off?** No — zero network requests and zero AI modules loaded. All offline modes (18 templates, cloze, worksheets, elder-care, TTS, SVG charts, card PNGs, WeChat themes, paywall splitter, Git/Diff) work fully offline.
- **Can AI overwrite my file silently?** Never — edits appear as reviewable Diff cards and undo cleanly with `Ctrl+Z`.
- **Does elder-care mode alter my regular font settings?** No — it stays isolated until you click **Exit**.
- **Are `.env` or secret files exposed in Git/code features?** No — search, staging, and diff summaries automatically skip `.env*`, credential/key files, and lockfiles (note: snippets you explicitly send to a cloud AI still go to that provider; use local Ollama for confidential repos).
- **Large files (>100 KB) feel slower?** Switch to **Edit** mode while typing, then back to Split/Read.
