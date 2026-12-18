# VsMReader AI Assistant User Guide

[简体中文](AI_GUIDE_CN.md) | **English** | [Back to README](../README.md)

VsMReader's AI Assistant is designed to be an **optional, silent-by-default, non-intrusive reading and writing copilot**. If you only want a fast Markdown reader/editor, it makes zero network requests and stays completely invisible. When you need to digest dense technical specs, cross-check docs against source code, or polish writing inline, turning it on unlocks a full workflow right inside the app.

---

## 1. Three Core Safety Guarantees

1. **Silent Until Enabled**: When "Enable AI Assistant" is unchecked, no AI components are loaded, no toolbar buttons appear, and zero network requests are ever made.
2. **Never Modifies Your Source Markdown Without Consent**: Chat history, Feynman quizzes, 3-color X-Ray scans, and virtual highlighter "sidecar annotations" are all stored in VsMReader's isolated local cache. Your `.md` file is only touched when you explicitly click **Append**, **Prepend**, **Solidify Highlight (`==...==`)**, or **Accept** an inline Diff.
3. **Codebase Privacy & Read-Only Guardrails**: Repository scanning automatically skips `.env`, `secrets.*`, and private key files (`.pem`, `.key`, `.p12`, etc.). Launching external coding tools defaults to **Read-Only Analysis Mode** (`🔒`) so tools cannot accidentally edit or delete code.

---

## 2. Quick Start in 3 Steps

Open **`⚙ Settings`** (top-right toolbar) → scroll to **AI Assistant** → check **Enable AI Assistant**:

### Option A: Using CC Switch / Claude Code / Codex (Easiest)

1. Click **`🔄 Detect & Sync Local CC Switch`** — VsMReader reads your active Claude Code or Codex provider configuration automatically.
2. Choose how to connect:
   - **Live Follow (`⚡ 实时跟随`, recommended)**: Reads `~/.claude/settings.json` or `~/.codex/config.toml` on every request. Whenever you switch providers or toggle the local proxy in CC Switch, VsMReader picks it up immediately with no restart (`127.0.0.1` / `localhost` automatically bypasses system proxies).
   - **Import Copy (`📥 导入副本`)**: Saves a static editable copy of the settings as an independent profile.
3. Click **`🔌 Test Connection`** — once you see green **`✓ Connected`**, press **`Ctrl+J`** (or click **`✨ AI Assistant`** on the toolbar) to begin!

### Option B: Direct API Key or Local Ollama

1. Pick a **Service Preset**: DeepSeek, OpenAI, Anthropic, Local Ollama, Custom OpenAI-compatible, or Custom Anthropic.
2. Enter your **API Key** and **Model name** (leave API Key blank for local Ollama or `127.0.0.1` proxies; optionally set a **Vision Model** for `Ctrl+Shift+V` screenshot-to-formula/table).
3. Click **`🔌 Test Connection`** to verify.

> 💡 Use `+` / `−` to keep multiple profiles (e.g., DeepSeek for quick summaries, local Ollama for private notes, Claude for deep code analysis) and switch anytime from the top-left dropdown in the AI panel.

---

## 3. Panel Layout & Floating Dialog Controls

Press **`Ctrl+J`** (macOS: `Cmd+J`) or click **`✨ AI Assistant`** to open the panel.

### Top Header Controls

```
[ Profile ▾ ]  [ ⌨ Ghost ]  [ 🪄 Selection ]   📤  🗑  ⚙  🪟  ⤢  ×
   Switch         Inline       Popover mode   Exp Clr Set Flt Wide Close
```

- **Floating Dialog (`🪟`) ↔ Docked Drawer (`📌`)**:
  - Click **`🪟`** near the top-right corner to detach the entire AI panel into a **movable, resizable floating dialog** — freeing the main editor/reader to **100% width**.
  - Drag the **`⠿ ✨ AI 伴读助手`** title bar to move it anywhere, drag the **left, right, bottom edge, or bottom-right corner** to resize, or **double-click the title bar** (or click `⤢`) to maximize/restore.
  - Click **`📌 停靠`** in the floating title bar (or `📌` in the panel header) to snap it back to the right sidebar. Position and dimensions are remembered automatically.
- **Resize & Collapse**: In docked mode, drag the left splitter bar (double-click to reset) or click **`⤢`** for wide view. Click **`▴ 收起`** next to the tabs to collapse the toolbar and focus on reading long replies; click **`▾ 工具`** to expand again.
- **Movable Prompt Box (`⬆` / `⬇` / `🎈`)**: Dock the composer at the **bottom (`⬇`)**, **top (`⬆`)**, or float just the input box (`🎈`, when panel is docked). Drag the input border vertically to resize (double-click to reset) and press **`↑` / `↓`** inside the empty box to recall prompt history.

---

## 4. Multi-Directory Q&A & Click-to-Peek Source Code

### 1. Composable Multi-Folder Context (Docs + Codebases)

When reading specs alongside one or more code repositories:

1. Choose your primary **Document Scope**: **Current Doc** (uses query-aware BM25 section recall + heading outline on long docs), **Open Tabs**, or **Same Folder Docs**.
2. Click **`📂 + 关联目录`** to bind **any number of codebases or documentation folders** on top of your doc scope:
   - **One-click Reuse (`▾`)**: Re-attach recently used folders without browsing again.
   - **Click-to-Pause (`⏸`)**: Click a directory chip to temporarily pause it (`⏸`), click again to resume, or `×` to remove.
   - **Attach Specific Files (`@文件`)**: Filter and pin individual source files or Markdown docs directly into your prompt context (shown as removable chips above the input box).

### 2. Clickable Source Attribution & Code Peek

- **📎 Source Attribution**: Replies automatically list the exact sections and code files/line ranges retrieved during the answer (`+N` expands the full list).
- **Click-to-Peek Code Viewer**: Click any code link, inline file reference (`src/app.py`, `service.ts:42`, `#L18`), or `📎` code chip in either Reading view or AI replies to open a draggable, syntax-highlighted **Code Peek** modal with line numbers, target line highlighting, in-file search, copy, and one-click **Ask AI** — without leaving VsMReader.

---

## 5. Eight Built-In Reading & Review Tools

| Tool / Tab | What it does | Tip |
|---|---|---|
| **📝 导读 (TL;DR)** | Structured summary, key takeaways, and reading guide | Great for quickly sizing up long specs |
| **🗺️ 脑图 (Mindmap)** | Interactive Mermaid overview diagram | Click the generated section links below the graph to jump straight to headings |
| **🖍️ X光 (X-Ray)** | Scans the doc in **Red (core) / Yellow (details) / Blue (open questions)** | Click **`✨ 固化标黄`** to persist key phrases into `==highlights==` |
| **🔍 核验 (Code Check)** | Cross-checks claims in the current doc against your linked source directories | Flags stale APIs, missing args, or mismatched behavior |
| **📑 导览 (Folder Guide)** | Summarizes the whole folder and runs a **broken-link audit** | Ideal when onboarding onto a new doc folder |
| **🎭 透镜审阅 (Lenses)** | Critiques the draft as **Architect / Newcomer / Chief Editor** | Spot blind spots before publishing |
| **🎯 自测 (Quiz)** | Generates 4 Feynman-style multiple-choice questions | Click **`📍 跳转到原文依据`** after answering to jump to the exact line |
| **👻 批注 (Sidecar Notes)** | Manages non-intrusive virtual highlights & pinned notes | Export anytime via **`📤 Export Reading Notes (.md)`** |

---

## 6. Editor Writing Tools & Popover Mute Controls

### 1. Selection AI Popover (Zero-Annoyance Controls)

Selecting text pops up quick actions (Explain, Translate, Diagram, Code Check, Follow-up, Deep Dive, 3-color Highlights, Sidecar Note, and Inline Rewrite with red/green Diff preview).

To avoid unwanted popups when copying text, click **`🔕`** on the popover itself or **`🪄 划词`** at the top of the AI panel to choose:
- **Auto Popover**: Shows on selection (dismisses on `Esc`, copy, or scroll).
- **Hold `Alt` to Popover** *(recommended if you select often)*: Normal text selection stays clean; hold `Alt` while selecting to trigger AI actions.
- **Mute This Doc / Mute This Session**: Silences popups temporarily for the current file or current launch.
- **Turn Off Permanently**: Disables the popover completely (re-enable anytime from the header or Settings).

### 2. Inline Writing Shortcuts

| Action / Shortcut | Purpose | Details |
|---|---|---|
| **`/ai <instruction>` + Enter** | Generate or rewrite in-place at the cursor | Type on its own line in Editor/Split mode |
| **`Ctrl+Shift+A`** | Prompt-driven inline rewrite with Diff preview | Choose Replace or Insert Below after reviewing |
| **`Ctrl+Shift+V`** | **AI Smart Paste** | Converts clipboard **images** into LaTeX/tables/notes (using your Vision Model), or cleans up messy pasted text |
| **`Alt+\`** | Toggle Ghost Text completion | Press `Tab` to accept gray inline suggestions |
| **Mermaid AI Fix/Edit** | Fix syntax errors or modify diagrams in plain language | Appears automatically on broken Mermaid blocks or via toolbar |

Custom selection prompts and customizable AI shortcuts live at the bottom of **Settings → AI Assistant**.

---

## 7. External Coding Tool Handoff (`🚀 编程工具` / `🚀 深挖`)

Need heavy interactive exploration or terminal work? Click **`🚀 编程工具 ▾`** (or **`🚀 深挖`** in the selection popover):

1. Lazily detects **Claude Code, Codex CLI, Gemini CLI, OpenCode, Cursor, VS Code, and system terminal**.
2. Pick your primary working folder when multiple folders are bound — all other enabled linked folders are automatically passed as extra context (`--add-dir` for Claude Code, multi-folder args for Cursor/VS Code), and a focused prompt with your active doc, heading, selection, and question is copied to the clipboard.
3. **Read-Only Safety Default**: **🔒 Read-Only Analysis Mode** is checked by default (`--permission-mode plan` for Claude Code, `--sandbox read-only` for Codex, plus prompt guardrails). Uncheck only when you explicitly intend to edit files.

---

## 8. Saving AI Outputs & Managing Local Cache

- **Per-reply Actions**: **Copy**, **Append (`插入文末`)**, **Prepend as Callout (`插为文首`)**, **Open in New Tab (`新标签`)**, and **Save as `.md` (`💾 另存.md`)**.
- **Export Buttons**: Export full chat (`📤`), quizzes (`📤 导出`), or sidecar notes (`📤`) as clean Markdown.
- **Cache Governance**: In **Settings → AI Assistant**, view cache footprint (`AI history`, `annotations`, `drafts`) and run **`🧹 Clean Stale Cache`** (removes entries whose source file no longer exists or trims beyond 200 entries LRU) or **`🗑 Clear All AI Cache`**. In portable Windows mode (`portable.txt` next to exe), everything stays inside `data/`.

---

## 9. Quick FAQ

- **Q: Does VsMReader phone home or scan my folders when AI is turned off?**
  - No. With AI disabled, zero AI UI or network/scanning code runs.
- **Q: What if the floating AI window gets dragged near the edge?**
  - Dragging and window resizing automatically clamp the dialog inside the viewport; click `📌 停靠` anytime to re-dock to the right sidebar.
- **Q: Local Ollama or CC Switch localhost proxy returns a proxy/connection error?**
  - `127.0.0.1` and `localhost` bypass system proxies automatically. Clear the optional "Proxy URL" field in AI Settings, make sure your local service/CC Switch is running, and click `🔌 Test Connection`.
- **Q: Are secret files skipped when linking a codebase?**
  - Yes — `.env`, `secrets.*`, private keys, and build/dependency folders are excluded from repo indexing. However, any snippet you choose to send to a cloud API still goes to that provider, so use local Ollama for strictly confidential code.
