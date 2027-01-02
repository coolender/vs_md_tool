/**
 * 基于已安装的 @codemirror/autocomplete 的零新依赖编辑器智能补全：
 * 1. `[[` 双链笔记与 `#标题` 实时模糊补全（自动避开重复 `]]`）；
 * 2. `](#` 页内锚点补全；
 * 3. 行首 `/` 快捷插入菜单（表格 / Callout / Mermaid / 公式 / 付费墙等）。
 */

import {
  autocompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from "@codemirror/autocomplete";
import { syntaxTree } from "@codemirror/language";
import type { EditorView } from "@codemirror/view";
import { get } from "svelte/store";
import { fuzzyScore } from "../command/paletteEngine.ts";
import { doc, tabs } from "../stores/doc.ts";
import { isTauri, isMobile } from "../tauri/fs.ts";
import { basename, slugify } from "../utils.ts";

interface CachedWorkspaceFile {
  path: string;
  relPath: string;
  title: string;
}

const CODE_NODE_NAMES = new Set(["FencedCode", "CodeBlock", "InlineCode", "CodeText"]);
const WORKSPACE_CACHE_TTL_MS = 10_000;
let _wsCacheDir = "";
let _wsCacheAt = 0;
let _wsCacheItems: CachedWorkspaceFile[] = [];

function isCursorInCode(viewState: CompletionContext["state"], pos: number): boolean {
  let node: { name: string; parent: any } | null = syntaxTree(viewState).resolveInner(pos, -1);
  while (node) {
    if (CODE_NODE_NAMES.has(node.name)) return true;
    node = node.parent;
  }
  return false;
}

function getDocDir(path: string | null): string | null {
  if (!path) return null;
  const i = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return i > 0 ? path.slice(0, i) : null;
}

function stripMdExt(name: string): string {
  return name.replace(/\.(md|markdown|mdx|txt)$/i, "");
}

async function getWorkspaceNotes(): Promise<CachedWorkspaceFile[]> {
  if (!isTauri || isMobile) return [];
  const dir = getDocDir(get(doc).path);
  if (!dir) return [];
  const now = Date.now();
  if (dir === _wsCacheDir && now - _wsCacheAt < WORKSPACE_CACHE_TTL_MS) {
    return _wsCacheItems;
  }
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const files = await invoke<{ path: string; rel_path: string; title: string }[]>(
      "list_workspace_files",
      { dir, includeCode: false, maxFiles: 250 },
    );
    _wsCacheDir = dir;
    _wsCacheAt = now;
    _wsCacheItems = files.map((f) => ({
      path: f.path,
      relPath: f.rel_path.replace(/\\/g, "/"),
      title: f.title || basename(f.path),
    }));
    return _wsCacheItems;
  } catch {
    return [];
  }
}

/** 快速从 Markdown 文本提取标题列表（跳过围栏代码块） */
function extractHeadingsFast(mdText: string): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;
  for (const line of mdText.split(/\r?\n/)) {
    const fm = line.match(/^\s*(`{3,}|~{3,})/);
    if (fm) {
      const mk = fm[1];
      if (!inFence) {
        inFence = true;
        fenceChar = mk[0];
        fenceLen = mk.length;
      } else if (mk[0] === fenceChar && mk.length >= fenceLen && line.trim() === mk) {
        inFence = false;
        fenceChar = "";
        fenceLen = 0;
      }
      continue;
    }
    if (inFence) continue;
    const hm = line.match(/^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/);
    if (hm) {
      const title = hm[1].trim();
      if (title && !seen.has(title)) {
        seen.add(title);
        out.push(title);
      }
    }
  }
  return out;
}

function makeClosingApply(value: string, closer: string) {
  return (view: EditorView, _completion: Completion, from: number, to: number) => {
    const after = view.state.sliceDoc(to, to + closer.length);
    const hasCloser = after === closer;
    const insert = hasCloser ? value : `${value}${closer}`;
    const cursorPos = hasCloser ? from + value.length + closer.length : from + insert.length;
    view.dispatch({
      changes: { from, to, insert },
      selection: { anchor: cursorPos },
    });
  };
}

function makeSnippetApply(snippet: string, cursorMarker = "$CURSOR$") {
  return (view: EditorView, _completion: Completion, from: number, to: number) => {
    const idx = snippet.indexOf(cursorMarker);
    const insert = idx >= 0 ? snippet.replace(cursorMarker, "") : snippet;
    const cursorPos = idx >= 0 ? from + idx : from + insert.length;
    view.dispatch({
      changes: { from, to, insert },
      selection: { anchor: cursorPos },
    });
  };
}

interface SlashTemplate {
  cmd: string;
  label: string;
  detail: string;
  keywords: string;
  snippet: string;
}

const SLASH_TEMPLATES: SlashTemplate[] = [
  {
    cmd: "table",
    label: "/table",
    detail: "📊 插入 3×3 对齐表格",
    keywords: "biaoge 表格 table",
    snippet: "| $CURSOR$列1 | 列2 | 列3 |\n| --- | --- | --- |\n| 内容 | 内容 | 内容 |\n| 内容 | 内容 | 内容 |\n",
  },
  {
    cmd: "note",
    label: "/note",
    detail: "ℹ 插入 NOTE Callout 提示块",
    keywords: "callout note 提示 说明",
    snippet: "> [!NOTE] 提示\n> $CURSOR$",
  },
  {
    cmd: "tip",
    label: "/tip",
    detail: "💡 插入 TIP Callout 技巧块",
    keywords: "callout tip 技巧 建议",
    snippet: "> [!TIP] 小技巧\n> $CURSOR$",
  },
  {
    cmd: "warning",
    label: "/warning",
    detail: "⚠ 插入 WARNING 警告块",
    keywords: "callout warning warn 警告 注意",
    snippet: "> [!WARNING] 注意\n> $CURSOR$",
  },
  {
    cmd: "fold",
    label: "/fold",
    detail: "▸ 插入可折叠 Callout 块",
    keywords: "callout fold zhedie 折叠",
    snippet: "> [!NOTE]- 点击展开\n> $CURSOR$",
  },
  {
    cmd: "mermaid",
    label: "/mermaid",
    detail: "🔀 插入 Mermaid 流程图",
    keywords: "liuchengtu 流程图 flowchart mermaid",
    snippet: "```mermaid\nflowchart TD\n  A[$CURSOR$开始] --> B[处理]\n  B --> C[结束]\n```\n",
  },
  {
    cmd: "seq",
    label: "/seq",
    detail: "🔁 插入 Mermaid 时序图",
    keywords: "shixutu 时序图 sequence mermaid",
    snippet: "```mermaid\nsequenceDiagram\n  participant A as $CURSOR$用户\n  participant B as 系统\n  A->>B: 请求\n  B-->>A: 响应\n```\n",
  },
  {
    cmd: "mindmap",
    label: "/mindmap",
    detail: "🧠 插入 Mermaid 思维导图",
    keywords: "siweidaotu 思维导图 导图 mindmap",
    snippet: "```mermaid\nmindmap\n  root(($CURSOR$主题))\n    分支一\n      要点 A\n    分支二\n      要点 B\n```\n",
  },
  {
    cmd: "math",
    label: "/math",
    detail: "∑ 插入 KaTeX 块级公式",
    keywords: "gongshi 公式 katex latex math",
    snippet: "$$\n$CURSOR$\n$$\n",
  },
  {
    cmd: "paywall",
    label: "/paywall",
    detail: "🔒 插入知识付费试读截断线",
    keywords: "fufei 付费 试读 paywall more",
    snippet: "<!-- paywall -->\n$CURSOR$",
  },
  {
    cmd: "code",
    label: "/code",
    detail: "💻 插入围栏代码块",
    keywords: "daima 代码 code block",
    snippet: "```$CURSOR$\n\n```\n",
  },
  {
    cmd: "todo",
    label: "/todo",
    detail: "☑ 插入任务清单",
    keywords: "daiban 待办 任务 todo task",
    snippet: "- [ ] $CURSOR$",
  },
  {
    cmd: "details",
    label: "/details",
    detail: "📂 插入 :::details 折叠卡片",
    keywords: "details zhedie 折叠 卡片",
    snippet: ":::details 点击展开详情\n$CURSOR$\n:::\n",
  },
];

async function wikiAndHeadingCompletion(
  context: CompletionContext,
): Promise<CompletionResult | null> {
  if (isCursorInCode(context.state, context.pos)) return null;

  // 1. 标准 Markdown 链接页内锚点：[text](#heading)
  const mdAnchorMatch = context.matchBefore(/\]\(#[^)\n]*/);
  if (mdAnchorMatch) {
    const query = mdAnchorMatch.text.slice(3);
    const headings = extractHeadingsFast(context.state.doc.toString());
    const options: Completion[] = [];
    for (const h of headings) {
      const slug = slugify(h);
      const score = fuzzyScore(query, h, slug);
      if (query && score <= 0) continue;
      options.push({
        label: h,
        detail: `#${slug}`,
        type: "keyword",
        boost: score,
        apply: makeClosingApply(slug, ")"),
      });
    }
    if (options.length === 0) return null;
    options.sort((a, b) => (b.boost ?? 0) - (a.boost ?? 0));
    return { from: mdAnchorMatch.from + 3, options, filter: false };
  }

  // 2. 双链 [[...]] 与 [[#标题]] / [[笔记名#标题]]
  const wikiMatch = context.matchBefore(/(?<!!)\[\[[^\]\n]*/);
  if (!wikiMatch) return null;

  const inside = wikiMatch.text.slice(2);
  const hashIdx = inside.indexOf("#");

  if (hashIdx >= 0) {
    const targetNote = inside.slice(0, hashIdx).trim();
    const headingQuery = inside.slice(hashIdx + 1);
    let sourceText = context.state.doc.toString();
    if (targetNote) {
      const norm = stripMdExt(targetNote).toLowerCase();
      const matchedTab = get(tabs).find((t) => {
        const s1 = t.path ? stripMdExt(basename(t.path)).toLowerCase() : "";
        const s2 = stripMdExt(t.name).toLowerCase();
        return s1 === norm || s2 === norm;
      });
      if (matchedTab) sourceText = matchedTab.content;
    }
    const headings = extractHeadingsFast(sourceText);
    const options: Completion[] = [];
    for (const h of headings) {
      const score = fuzzyScore(headingQuery, h);
      if (headingQuery && score <= 0) continue;
      const insertText = targetNote ? `${targetNote}#${h}` : `#${h}`;
      options.push({
        label: `#${h}`,
        detail: targetNote ? `跳转到 ${targetNote}` : "当前文档标题",
        type: "variable",
        boost: score,
        apply: makeClosingApply(insertText, "]]"),
      });
    }
    if (options.length === 0) return null;
    options.sort((a, b) => (b.boost ?? 0) - (a.boost ?? 0));
    return { from: wikiMatch.from + 2, options, filter: false };
  }

  const query = inside.trim();
  const options: Completion[] = [];
  const seenNoteKeys = new Set<string>();

  // 已打开标签
  for (const t of get(tabs)) {
    const nameNoExt = stripMdExt(t.path ? basename(t.path) : t.name);
    if (!nameNoExt) continue;
    const key = nameNoExt.toLowerCase();
    if (seenNoteKeys.has(key)) continue;
    seenNoteKeys.add(key);
    const score = fuzzyScore(query, nameNoExt, t.name);
    if (query && score <= 0) continue;
    options.push({
      label: nameNoExt,
      detail: "已打开标签",
      type: "text",
      boost: score + 10,
      apply: makeClosingApply(nameNoExt, "]]"),
    });
  }

  // 工作区笔记
  const wsNotes = await getWorkspaceNotes();
  for (const f of wsNotes) {
    const relNoExt = stripMdExt(f.relPath);
    const baseNoExt = stripMdExt(basename(f.path));
    const key = relNoExt.toLowerCase();
    if (seenNoteKeys.has(key) || seenNoteKeys.has(baseNoExt.toLowerCase())) continue;
    seenNoteKeys.add(key);
    const score = fuzzyScore(query, baseNoExt, `${f.title} ${relNoExt}`);
    if (query && score <= 0) continue;
    options.push({
      label: baseNoExt,
      detail: f.title !== basename(f.path) ? f.title : relNoExt,
      type: "namespace",
      boost: score,
      apply: makeClosingApply(relNoExt, "]]"),
    });
  }

  // 当前文档标题快捷引用
  for (const h of extractHeadingsFast(context.state.doc.toString())) {
    const score = fuzzyScore(query, h);
    if (query && score <= 0) continue;
    options.push({
      label: `# ${h}`,
      detail: "当前文档标题",
      type: "keyword",
      boost: score - 2,
      apply: makeClosingApply(`#${h}`, "]]"),
    });
  }

  if (options.length === 0) return null;
  options.sort((a, b) => (b.boost ?? 0) - (a.boost ?? 0));
  return {
    from: wikiMatch.from + 2,
    options: options.slice(0, 40),
    filter: false,
  };
}

function slashCommandCompletion(context: CompletionContext): CompletionResult | null {
  if (isCursorInCode(context.state, context.pos)) return null;
  const line = context.state.doc.lineAt(context.pos);
  const before = line.text.slice(0, context.pos - line.from);
  const after = line.text.slice(context.pos - line.from);
  if (after.trim().length > 0) return null;

  const m = before.match(/^(\s*)\/([a-zA-Z0-9\u4e00-\u9fa5_-]*)$/);
  if (!m) return null;

  const query = m[2];
  const from = line.from + m[1].length;
  const options: Completion[] = [];
  for (const tpl of SLASH_TEMPLATES) {
    const score = fuzzyScore(query, tpl.cmd, `${tpl.detail} ${tpl.keywords}`);
    if (query && score <= 0) continue;
    options.push({
      label: tpl.label,
      detail: tpl.detail,
      type: "snippet",
      boost: score,
      apply: makeSnippetApply(tpl.snippet),
    });
  }
  if (options.length === 0) return null;
  options.sort((a, b) => (b.boost ?? 0) - (a.boost ?? 0));
  return { from, options, filter: false };
}

export const markdownAutocompletion = autocompletion({
  override: [slashCommandCompletion, wikiAndHeadingCompletion],
  activateOnTyping: true,
  maxRenderedOptions: 14,
  icons: false,
});
