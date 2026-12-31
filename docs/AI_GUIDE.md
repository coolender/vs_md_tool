# VsMReader AI Assistant User Guide

[简体中文](AI_GUIDE_CN.md) | **English** | [Back to README](../README.md)

VsMReader's AI Assistant is an **optional, silent-by-default, scene-based reading and writing workbench**. If you just want a lightweight Markdown reader/editor, it makes zero network requests and stays completely hidden. When you want to digest dense specs, edit docs via structured Diff cards, turn text/tables into vector `<svg>` infocards, run read-only repo investigations, or sync docs from Git diffs, turning it on unlocks everything inside one cohesive panel.

---

## 1. Three Core Safety Guarantees

1. **Silent Until Enabled**: When "Enable AI Assistant" is unchecked, no AI components are loaded, no toolbar buttons appear, and zero network requests are ever made.
2. **Never Blindly Overwrites Your Markdown**: Chat history, Feynman quizzes, 3-color X-Ray scans, and sidecar annotations live in isolated local cache. **Direct AI doc edits**, Audit fixes, Git-to-doc sync patches, and WikiLink weaving always render a **red/green Diff preview card** first — apply per hunk or all at once, fully undoable via **`Ctrl+Z`**.
3. **Codebase Privacy & Read-Only Guardrails**: Repo scanning and the native Rust `get_git_diff_summary` command automatically skip `.env*`, `secrets.*`, private keys, and lockfiles. The Code Deep-Dive Agent enforces strict path-traversal checks and `list_workspace_files` allowlisting. External coding-tool handoff defaults to **🔒 Read-Only Analysis Mode**.

---

## 2. Quick Start in 3 Steps

Open **`⚙ Settings`** (top-right toolbar) → scroll to **AI Assistant** → check **Enable AI Assistant**:

### Option A: Using CC Switch / Claude Code / Codex (Easiest)

1. Click **`🔄 Detect & Sync Local CC Switch`** — VsMReader reads your active Claude Code or Codex provider configuration automatically.
2. Choose how to connect:
   - **Live Follow (`⚡ 实时跟随`, recommended)**: Reads active provider config on every request; switching models or proxies in CC Switch takes effect with no restart (`127.0.0.1` / `localhost` bypasses system proxies automatically).
   - **Import Copy (`📥 导入副本`)**: Saves a static editable copy as an independent profile.
3. Click **`🔌 Test Connection`** — once green, press **`Ctrl+J`** (or click **`✨ AI Assistant`**) to begin!

### Option B: Direct API Key or Local Ollama

1. Pick a **Service Preset**: DeepSeek, OpenAI, Anthropic, Local Ollama, Custom OpenAI-compatible, or Custom Anthropic.
2. Enter your **API Key** and **Model name** (leave API Key blank for local Ollama or `127.0.0.1` proxies; optionally configure a **Vision Model** for `Ctrl+Shift+V` screenshot-to-formula/table).
3. Click **`🔌 Test Connection`** to verify.

> 💡 Use `+` / `−` to keep multiple profiles and switch anytime from the top-left dropdown in the AI panel.

---

## 3. Panel Layout, Multi-Session Tabs, `/compact` & Multi-Window Mode

Press **`Ctrl+J`** (macOS: `Cmd+J`) or click **`✨ AI Assistant`** to open the panel.

### 1. Multi-Session Tabs, Clear History & `/compact`
- **Multi-session tabs**: Maintain multiple independent chat threads per document (click `+` to spawn new threads for reading, rewriting, or debugging separately).
- **Clear history**: Click **`🗑`** in the panel header to wipe the current thread cleanly.
- **`/compact` context compression**: When a thread grows long, type **`/compact`** to summarize prior turns into a concise digest while retaining key facts and decisions.

### 2. Floating Panel ↔ Multiple Independent Floating AI Windows
- **Floating Dialog (`🪟`) ↔ Docked Drawer (`📌`)**: Click **`🪟`** to detach the primary AI panel into a draggable, resizable floating dialog — freeing 100% width for reading/editing. Double-click the title bar or click `⤢` to maximize/restore; click **`📌 停靠`** to re-dock.
- **Multiple independent AI windows**: Spawn additional floating AI windows directly from threads so you can keep a read-only code investigation open beside a writing/editing session (independent window `z-index`, drag, and resize).
- **Movable composer (`⬆` / `⬇` / `🎈`)**: Dock the prompt box at the bottom, top, or float it independently (when docked). Press **`↑` / `↓`** inside the empty composer to recall prompt history.

---

## 4. Scene-Based Workbench & `⊞ Toolbox` (14 Skills, Lazy-Loaded)

The scene bar keeps the workspace calm by showing just 4 context-relevant buttons at a time:

| Scene | Auto-detection / Focus | Default 4 quick skills |
|---|---|---|
| **✨ Auto** | Default mode | Linked repo → `Dev` · Split/Edit → `Write` · Read → `Read` |
| **📖 Read** | Long specs, papers, study notes | `📝 Summary` · `🗺️ Mindmap` · `🖍️ X-Ray` · `🎯 Quiz` |
| **✍️ Write** | Drafting, editing, visuals, review | `✏️ Edit Doc` · `🧹 Audit` · `📊 SVG Chart` · `🎭 Lens` |
| **💻 Dev** | Code reading, review, doc sync | `🕵️ Agent` · `🧐 Review` · `🔄 Git Sync` · `🔍 Verify` |
| **⭐ Custom** | Your pinned favorites (up to 8) | Pin any skill from **`⊞ Toolbox`** |

Click **`⊞`** to open the full toolbox across 4 categories (Reading / Writing & Visuals / Dev & Codebase / Knowledge Base). The **5 heavy flagship skills** (`codeAgent`, `docAudit`, `svgChart`, `gitSync`, `wikiLinker`) are compiled into separate lazy-loaded chunks.

---

## 5. All 14 AI Skills & Slash Commands

### Reading Comprehension
| Skill / Slash | What it does | Tip |
|---|---|---|
| **📝 Summary** (`/summary`) | Structured TL;DR, key takeaways & section jumps | Great for long specs |
| **🗺️ Mindmap** (`/mindmap`) | Clickable Mermaid overview diagram | Click links below the chart to jump to headings |
| **🖍️ X-Ray** (`/xray`) | Red (core) / Yellow (details) / Blue (pitfalls) scan | Click **`✨ 固化标黄`** to write `==highlights==` (undoable) |
| **🎯 Quiz** (`/quiz`) | 4 Feynman-style multiple-choice questions + explanations | Jump straight to the cited source line |
| **🎓 Tutor** (`/tutor [cloze\|socratic\|drill\|elder\|life\|career] [note]`) | All-crowd coach: auto `==cloze==` Diff, Socratic explanation, 3-level drill problems with collapsible answers, elder plain-language summaries, life & STAR career planning | Pairs with **`🎯 Life` (`Ctrl+Shift+L`)** 18 templates, blank worksheet print, elder large print, offline TTS & SVG table charts |

### Writing & Visualization (Structured Diff Edits)
| Skill / Slash | What it does | Tip |
|---|---|---|
| **✏️ Edit Doc** (`/edit <instruction>`) | Generates a structured **`vsm-edit` Diff card** to update the active doc | Apply per hunk or all at once; undo via **`Ctrl+Z`** |
| **🧹 Audit** (`/audit [focus]`) | **Full-Doc Audit Radar**: catches typos, terminology drift & logic gaps | Paired with one-click Diff fixes |
| **📊 SVG Chart** (`/svg [prompt]`) | Turns text/tables into theme-adaptive vector `<svg>` infocards | Also in selection popover (**`🖼 SVG图`**); lightbox zoom & 1-click insert |
| **🎭 Lens** (`/lens`) | Reviews as **Architect / Newcomer / Chief Editor** | Catch blind spots before publishing |
| **💰 Viral** (`/viral [xhs\|wechat\|video\|paid\|thread\|pitch] [note]`) | Rewrites docs into RedNote cards, WeChat articles, 90s video scripts, paid-column sales pages, Threads, or release pitches | Pairs with **`💰 Creator Studio` (`Ctrl+Shift+M`)** for 1080px PNG cards, multi-theme WeChat export & `<!-- paywall -->` splits; `pitch` attaches sanitized Git Diff |
| **🎬 Slides** (`/slides [audience/style]`) | Turns long docs into 16:9 Markdown decks with `---` breaks and `<!-- note: -->` speaker scripts | Replies show a one-click **`🎬 演示影院预览`** button to launch Slide Cinema & export `.slides.html` |

### Dev & Codebase (Desktop Only)
| Skill / Slash | What it does | Tip |
|---|---|---|
| **🕵️ Agent** (`/agent <question>`) | **Read-Only Code Deep-Dive Agent**: multi-step repo search with real line numbers | Strict path-traversal & file-allowlist guardrails |
| **🧐 Review** (`/review [commit|base..target] [focus]`) | Read-only bug, security & performance review on sanitized Git Diffs | Also triggerable from the Diff Workbench |
| **🔍 Verify** (`/verify`) | Cross-checks current doc claims against linked source directories | Flags stale APIs or mismatched behavior |
| **🔄 Git Sync** (`/git [base..target] [note]`) | Reads working tree or cross-version range Git Diff & proposes doc sync patches | Rust backend skips `.env*`, secrets & lockfiles |
| **🚀 Tools** (`/tools`) | Launches Claude Code / Codex / Gemini CLI / OpenCode / Cursor / VS Code | Defaults to **🔒 Read-Only Analysis Mode**; `--goto` line jumps from Code Peek & Workbench |

### Knowledge Base (Desktop Only)
| Skill / Slash | What it does | Tip |
|---|---|---|
| **📑 Guide** (`/guide`) | Generates a folder README guide and runs a **broken-link audit** | Ideal for onboarding onto doc folders |
| **🕸️ WikiLink** (`/wikilink`) | **Smart WikiLink Weaver**: scans sibling notes & proposes `[[WikiLink]]` Diff patches | Works seamlessly with the Backlinks tab |
| **🧠 Synth** (`/synth [brief\|skill\|gaps] [topic]`) | **Cross-Note Synthesis**: generates cited deep briefs, reusable `SKILL.md` specs, or contradiction/gap audits | Pairs with **`🧠 Graph` (`Ctrl+Shift+K`)** local secret/PII redaction shield & token-budgeted compiler |

> Also includes the **`👻 Notes`** pane to manage sidecar annotations and export them as standalone Markdown (`📤`).

---

## 6. Multi-Directory Q&A & Click-to-Peek Source (`Code Peek`)

1. Choose **Document Scope**: **Current Doc** (BM25 section recall on long docs), **Open Tabs**, or **Same Folder Docs**.
2. Click **`📂 + 关联目录`** to bind multiple codebases or doc folders (the repo bar auto-hides when unused — toggle it anytime via **`📂 目录`**). Supports recent-dir reuse (`▾`), click-to-pause chips (`⏸`), and pinning specific **`@file`** items.
3. Click any inline code path (`src/app.py`, `service.ts:42`, `#L18`) or `📎` source chip to open **Code Peek** (**Source / Working Diff / History / Blame**, **`ƒ` symbol jump**, `Shift+Click` line range references, **`🚀 IDE`**, and **Ask AI**).
4. **AI Context Pack (`± Diff → 📦 AI Context Pack`)**: Bundles directory tree, symbol map, sanitized Git Diff, active Markdown doc, and selected source files with live token estimate — copy, open in a new tab, or send straight to AI chat.

---

## 7. Editor Writing Tools & Popover Mute Controls

### 1. Selection AI Popover
Selecting text offers Explain, Translate, Diagram, **`🖼 SVG图`**, Code Check, Follow-up, Deep Dive, 3-color Highlights, Sidecar Note, and Inline Rewrite with red/green Diff preview.

To avoid interruptions when copying text, click **`🔕`** on the popover (or **`🪄 划词`** in the AI header) to pick **Auto Popover**, **Hold `Alt` to Popover** *(recommended)*, **Mute This Doc / Session**, or **Turn Off Permanently**.

### 2. Inline Shortcuts
| Action / Shortcut | Purpose | Details |
|---|---|---|
| **`/ai <instruction>` + Enter** | Generate or rewrite in-place at the cursor | Type on its own line in Editor/Split mode |
| **`Ctrl+Shift+A`** | Prompt-driven inline rewrite | Review red/green Diff card before applying |
| **`Ctrl+Shift+V`** | **AI Smart Paste** | Images → LaTeX/tables/notes (Vision model); messy text → clean Markdown |
| **`Alt+\`** | Toggle Ghost Text completion | Press `Tab` to accept |
| **Mermaid AI Fix/Edit** | Fix syntax or edit diagrams in plain language | Triggered directly on broken or existing diagrams |

---

## 8. Saving Outputs & Managing Local Cache

- **Per-reply actions**: Copy, Append, Prepend as Callout, Open in New Tab, Save as `.md`, plus **`📊 插入图表到文档`** on SVG replies.
- **Full exports**: Export chat (`📤`), quizzes (`📤`), or sidecar notes (`📤`) as clean Markdown.
- **Cache governance**: In **Settings → AI Assistant**, inspect footprint and run **`🧹 Clean Stale Cache`** (removes orphaned files or entries beyond 200 LRU), **`🗑 Clear All AI Cache`**, or **`📋 Copy Data Dir`**.

---

## 9. Quick FAQ

- **Q: Does VsMReader phone home when AI is disabled?** No — zero network requests and zero AI modules loaded.
- **Q: Are AI-generated `<svg>` charts safe to render?** Yes — `preprocessSvgBlocks` prevents CommonMark blank-line/indentation breakage, and the sanitizer strips scripts/dangerous attributes while preserving theme CSS variables and lightbox zoom.
- **Q: Local Ollama or CC Switch localhost proxy fails?** `127.0.0.1` and `localhost` bypass system proxies automatically. Leave "Proxy URL" empty and click `🔌 Test Connection`.
- **Q: Are secret files exposed during `🔍 Verify`, `🕵️ Agent`, or `🔄 Git Sync`?** `.env*`, `secrets.*`, private keys, build artifacts, and lockfiles are excluded automatically. However, any snippet you choose to send to a cloud API still goes to that provider, so use local Ollama for strictly confidential code.
