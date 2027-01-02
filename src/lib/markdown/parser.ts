import MarkdownIt from "markdown-it";
import anchor from "markdown-it-anchor";
import taskLists from "markdown-it-task-lists";
import { createHighlighter, type Highlighter } from "shiki";
import { theme } from "../theme/theme.ts";
import { markPlugin } from "./markPlugin.ts";
import { calloutAndFrontmatterPlugin } from "./calloutPlugin.ts";
import { wikiLinkPlugin } from "./wikiLinkPlugin.ts";
import { richTagsPlugin } from "./richTagsPlugin.ts";
import { mathPlugin } from "./mathPlugin.ts";
import { countFenceDiffStats } from "../code/diffEngine.ts";

/**
 * Markdown 解析器（单例）。
 * 集成：Shiki 语法高亮、KaTeX 数学公式、Mermaid 占位、任务列表、标题锚点。
 */

let highlighter: Highlighter | null = null;
let highlighterPromise: Promise<Highlighter> | null = null;

/** 按需注册的常用语言（控制体积） */
const LANGS = [
  "javascript",
  "typescript",
  "jsx",
  "tsx",
  "python",
  "rust",
  "go",
  "java",
  "c",
  "cpp",
  "csharp",
  "php",
  "ruby",
  "sql",
  "json",
  "yaml",
  "html",
  "css",
  "bash",
  "markdown",
  "shell",
  "docker",
  "toml",
  "diff",
];

/** 是否已完成 Shiki Highlighter 初始化（供渲染管线避免二次全量 DOM 赋值） */
export function isHighlighterReady(): boolean {
  return highlighter !== null;
}

/** 创建 Shiki highlighter（仅一次）。用 createHighlighter 自动选 JS 引擎，免 WASM。 */
export async function ensureHighlighter(): Promise<Highlighter> {
  if (highlighter) return highlighter;
  if (highlighterPromise) return highlighterPromise;

  highlighterPromise = (async () => {
    highlighter = await createHighlighter({
      themes: ["github-light", "github-dark"],
      langs: LANGS,
    });
    return highlighter;
  })();

  return highlighterPromise;
}

function currentThemeName(): "github-light" | "github-dark" {
  return theme.resolved === "dark" ? "github-dark" : "github-light";
}

/** 同步高亮（highlighter 已就绪时）；未就绪或抛错返回转义纯文本兜底 */
function highlight(code: string, lang: string): string {
  if (highlighter) {
    try {
      return highlighter.codeToHtml(code, {
        lang: lang || "text",
        theme: currentThemeName(),
      });
    } catch {
      /* 未知语言，走兜底 */
    }
  }
  return `<pre class="shiki"><code>${escapeHtml(code)}</code></pre>`;
}

/** 按行异步高亮源码（复用 built-in Shiki，供源码速览浮窗展示带行号的语法高亮） */
export async function highlightLinesToHtml(
  code: string,
  lang: string,
): Promise<string[]> {
  try {
    const hl = await ensureHighlighter();
    const res = hl.codeToTokens(code, {
      lang: (lang || "text") as never,
      theme: currentThemeName(),
    });
    return res.tokens.map((lineTokens) => {
      if (!lineTokens.length) return "&nbsp;";
      return lineTokens
        .map((tok) => {
          const styles: string[] = [];
          if (tok.color) styles.push(`color:${tok.color}`);
          if (tok.fontStyle && (tok.fontStyle & 1) !== 0) styles.push("font-style:italic");
          if (tok.fontStyle && (tok.fontStyle & 2) !== 0) styles.push("font-weight:600");
          const safe = escapeHtml(tok.content);
          return styles.length ? `<span style="${styles.join(";")}">${safe}</span>` : safe;
        })
        .join("");
    });
  } catch {
    return code.split(/\r?\n/).map((line) => (line ? escapeHtml(line) : "&nbsp;"));
  }
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/** 转义用于双引号属性的字符串（在 escapeHtml 基础上转义引号）。
 * Mermaid 源码常含双引号（如 A["label"]），若不转义会提前截断 data-source 属性，
 * 导致 mermaid.run() 拿到残缺源码而渲染失败。 */
function escapeAttr(s: string): string {
  return escapeHtml(s).replace(/"/g, "&quot;");
}

const md: MarkdownIt = MarkdownIt({
  html: true, // 允许受控安全 HTML 标签，渲染输出经 htmlSanitize.ts 严格净化防 XSS
  linkify: true,
  breaks: false,
  typographer: true,
  highlight,
});

// 标题锚点（生成 id，供大纲跳转）
md.use(anchor, {
  permalink: false,
  slugify: (s: string) =>
    s
      .toLowerCase()
      .replace(/[^\w一-龥\s-]/g, "")
      .trim()
      .replace(/\s+/g, "-"),
});

// 任务列表
md.use(taskLists, { enabled: true, label: true });

// 高亮标黄（==文本== 与 <mark>文本</mark>）
md.use(markPlugin);

// YAML Frontmatter 与 GitHub/Obsidian Callout 提示块
md.use(calloutAndFrontmatterPlugin);

// 双向链接 [[文档名]] / [[文档名|别名]]
md.use(wikiLinkPlugin);

// 丰富标签可视化（:::tip / :::details 容器、脚注 [^1]）
md.use(richTagsPlugin);

// 为块级元素注入源码行号 data-line（供分栏按行锚点同步与任务列表回写）
const LINE_TOKEN_TYPES = new Set([
  "heading_open",
  "paragraph_open",
  "blockquote_open",
  "bullet_list_open",
  "ordered_list_open",
  "list_item_open",
  "table_open",
  "hr",
  "math_block",
]);
md.core.ruler.push("inject_source_line", (state) => {
  for (const token of state.tokens) {
    if (token.map && LINE_TOKEN_TYPES.has(token.type)) {
      token.attrSet("data-line", String(token.map[0]));
    }
  }
  return false;
});

// KaTeX 数学公式（支持 $...$/$$...$$、\(...\)/\[...\]、\begin{...}、裸 (...)/[...] 及 \text{var_name} 容错）
md.use(mathPlugin, {
  throwOnError: false,
  errorColor: "#cf222e",
});

/**
 * 本地图片路径改写：把 ![](C:\path\img.png) / ![](/abs/path.png) / ![](./rel.png)
 * 转成 Tauri asset 协议 URL（https://asset.localhost/...），让 WebView 能加载本地图片。
 * - 绝对路径（Win 盘符 / POSIX /）→ convertFileSrc
 * - 相对路径（./ ../ 或无前缀）→ 相对当前文档所在目录解析后 convertFileSrc
 * - http(s): / data: / blob: / asset: 开头 → 原样不动
 * 浏览器（非 Tauri）环境回退：仅 http(s)/data/blob 能显示，本地路径保持原样。
 */
function isTauriEnv(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

let _convertFileSrc: ((p: string, protocol?: string) => string) | null = null;
async function convertFileSrcAsync(p: string): Promise<string> {
  if (!_convertFileSrc) {
    const mod = await import("@tauri-apps/api/core");
    _convertFileSrc = mod.convertFileSrc;
  }
  return _convertFileSrc(p);
}

/** 同步判定 + 异步改写：渲染后异步替换 img.src */
const IMAGE_SRC_RE = /^(https?:|data:|blob:|asset:)/i;
function isRemoteOrData(src: string): boolean {
  return IMAGE_SRC_RE.test(src.trim());
}
function isWindowsAbsolute(p: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(p);
}
function isPosixAbsolute(p: string): boolean {
  return p.startsWith("/");
}

// 缓存当前文档所在目录，用于相对路径解析
let currentDocDir: string | null = null;
export function setDocDir(dir: string | null) {
  currentDocDir = dir;
}

// 同步版本：render 时先标记所有需要改写的 img，渲染后异步处理
// 这里用渲染后扫描 DOM 的方式（更稳妥，见 render.ts）

/**
 * Mermaid：把 ```mermaid 代码块渲染为 <div class="mermaid"> 占位，
 * 由 render.ts 在挂载后异步调用 mermaid.run()。
 * 用自定义 fence 规则覆盖默认。
 */
const defaultFence = md.renderer.rules.fence!.bind(md.renderer.rules);
md.renderer.rules.fence = (tokens, idx, options, env, self) => {
  const token = tokens[idx];
  const info = token.info.trim();
  const lineAttr = token.map ? ` data-line="${token.map[0]}"` : "";
  if (info === "mermaid") {
    const source = token.content;
    return `<div class="mermaid"${lineAttr} data-source="${escapeAttr(source)}">${escapeHtml(source)}</div>`;
  }
  const lang = info.split(/\s+/)[0] || "";
  const preHtml = defaultFence(tokens, idx, options, env, self);
  let diffStatHtml = "";
  if (lang === "diff" || lang === "patch") {
    const { additions, deletions } = countFenceDiffStats(token.content);
    if (additions > 0 || deletions > 0) {
      diffStatHtml = `<span class="code-diff-stat"><span class="add">+${additions}</span><span class="del">-${deletions}</span></span>`;
    }
  }
  return `<div class="code-block" data-lang="${escapeAttr(lang)}"${lineAttr}><div class="code-toolbar"><span class="code-lang">${escapeHtml(lang || "text")}</span>${diffStatHtml}<div class="code-actions"><button type="button" class="code-btn code-compare-btn" title="Compare">±</button><button type="button" class="code-btn code-wrap-btn" title="Wrap">↩</button><button type="button" class="code-btn code-copy-btn" title="Copy">Copy</button></div></div>${preHtml}</div>`;
};

export { md };

/** 从 tokens 抽取标题大纲（含源码行号），复用 markdown-it-anchor 生成的唯一 id */
export function extractOutline(src: string) {
  const tokens = md.parse(src, {});
  const items: { level: number; text: string; id: string; line: number }[] = [];
  const seenIds = new Set<string>();
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.type === "heading_open") {
      const level = Number(t.tag.slice(1));
      const inline = tokens[i + 1];
      const text = extractInlinePlainText(inline) || (inline?.content ?? "");
      const line = t.map ? t.map[0] : 0;
      let id = t.attrGet("id") || slugifyHeading(text) || `h-${line}`;
      if (seenIds.has(id)) {
        let suffix = 1;
        while (seenIds.has(`${id}-${suffix}`)) suffix++;
        id = `${id}-${suffix}`;
      }
      seenIds.add(id);
      items.push({ level, text, id, line });
    }
  }
  return items;
}

function extractInlinePlainText(inline?: {
  children?: { type: string; content: string }[] | null;
}): string {
  if (!inline?.children) return "";
  let out = "";
  for (const child of inline.children) {
    if (
      child.type === "text" ||
      child.type === "code_inline" ||
      child.type === "math_inline"
    ) {
      out += child.content;
    } else if (child.type === "softbreak" || child.type === "hardbreak") {
      out += " ";
    }
  }
  return out.trim();
}

function slugifyHeading(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^\w一-龥\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-");
}
