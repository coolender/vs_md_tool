import type MarkdownIt from "markdown-it";
import type StateBlock from "markdown-it/lib/rules_block/state_block.mjs";
import type StateCore from "markdown-it/lib/rules_core/state_core.mjs";
import type Token from "markdown-it/lib/token.mjs";

type CalloutKind = "note" | "tip" | "important" | "warning" | "caution";

const CALLOUT_META: Record<CalloutKind, { icon: string; label: string }> = {
  note: { icon: "ℹ", label: "Note" },
  tip: { icon: "💡", label: "Tip" },
  important: { icon: "❗", label: "Important" },
  warning: { icon: "⚠", label: "Warning" },
  caution: { icon: "🔥", label: "Caution" },
};

const CALLOUT_HEAD_RE =
  /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:[ \t]+([^\n]*))?(?:\n|$)/i;
const FRONTMATTER_KV_RE = /^[A-Za-z0-9_\-\u4e00-\u9fa5]+\s*:/;

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getLine(state: StateBlock, line: number): string {
  const start = state.bMarks[line] + state.tShift[line];
  const max = state.eMarks[line];
  return state.src.slice(start, max);
}

/**
 * 解析文档顶部 YAML Frontmatter（`---` 包裹且含至少一行 `key: value`）。
 */
function parseFrontmatter(
  state: StateBlock,
  startLine: number,
  endLine: number,
  silent: boolean,
): boolean {
  if (startLine !== 0 || state.sCount[0] - state.blkIndent >= 4) return false;
  if (getLine(state, 0).trim() !== "---") return false;

  const limit = Math.min(endLine, 60);
  let closeLine = -1;
  let hasKeyValue = false;

  for (let line = 1; line < limit; line++) {
    const text = getLine(state, line).trim();
    if (text === "---" || text === "...") {
      closeLine = line;
      break;
    }
    if (FRONTMATTER_KV_RE.test(text)) {
      hasKeyValue = true;
    }
  }

  if (closeLine < 1 || !hasKeyValue) return false;
  if (silent) return true;

  const rawLines: string[] = [];
  for (let line = 1; line < closeLine; line++) {
    rawLines.push(getLine(state, line));
  }

  const token = state.push("frontmatter", "details", 0);
  token.block = true;
  token.content = rawLines.join("\n");
  token.map = [0, closeLine + 1];
  state.line = closeLine + 1;
  return true;
}

/** 从 inline tokens 中剥离首行 `[!TYPE] title` 前缀 */
function stripCalloutPrefix(inline: Token, prefixLen: number): void {
  const children = inline.children;
  if (!children || children.length === 0) return;

  let remaining = prefixLen;
  while (children.length > 0 && remaining > 0) {
    const first = children[0];
    if (first.type === "text") {
      if (first.content.length <= remaining) {
        remaining -= first.content.length;
        children.shift();
      } else {
        first.content = first.content.slice(remaining);
        remaining = 0;
      }
    } else if (first.type === "softbreak" || first.type === "hardbreak") {
      remaining -= 1;
      children.shift();
    } else {
      break;
    }
  }

  // 如果紧接着是换行，一并去掉避免正文顶部多出空行
  if (children.length > 0 && children[0].type === "softbreak") {
    children.shift();
  }
  inline.content = inline.content.slice(prefixLen).replace(/^\n+/, "");
}

/**
 * 解析 GitHub / Obsidian Callout 提示块（`> [!NOTE]` / `TIP` / `IMPORTANT` / `WARNING` / `CAUTION`）。
 */
function transformCallouts(state: StateCore): boolean {
  const tokens = state.tokens;
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].type !== "blockquote_open") continue;
    const openBq = tokens[i];
    const pOpen = tokens[i + 1];
    const inline = tokens[i + 2];
    const pClose = tokens[i + 3];

    if (
      !pOpen ||
      pOpen.type !== "paragraph_open" ||
      !inline ||
      inline.type !== "inline" ||
      !pClose ||
      pClose.type !== "paragraph_close"
    ) {
      continue;
    }

    const match = CALLOUT_HEAD_RE.exec(inline.content);
    if (!match) continue;

    const kind = match[1].toLowerCase() as CalloutKind;
    const customTitle = (match[2] ?? "").trim();

    const existingClass = openBq.attrGet("class");
    openBq.attrSet(
      "class",
      existingClass
        ? `${existingClass} callout callout-${kind}`
        : `callout callout-${kind}`,
    );

    const titleToken = new state.Token("callout_title", "div", 0);
    titleToken.meta = { kind, title: customTitle || CALLOUT_META[kind].label };

    stripCalloutPrefix(inline, match[0].length);
    const isEmptyAfter =
      !inline.children ||
      inline.children.length === 0 ||
      inline.children.every((c) => c.type === "text" && c.content.trim() === "");

    if (isEmptyAfter) {
      // 只有标题行无正文：移除空段落，插入 callout_title
      tokens.splice(i + 1, 3, titleToken);
    } else {
      tokens.splice(i + 1, 0, titleToken);
    }
  }
  return false;
}

/**
 * 为 markdown-it 注册 YAML Frontmatter 折叠卡片与 Callout 提示块支持。
 */
export function calloutAndFrontmatterPlugin(md: MarkdownIt): void {
  md.block.ruler.before("table", "frontmatter", parseFrontmatter, {
    alt: ["paragraph", "reference", "blockquote", "list"],
  });

  md.renderer.rules.frontmatter = (tokens, idx) => {
    const token = tokens[idx];
    const lines = token.content.split(/\r?\n/);
    const pairs: { key: string; val: string }[] = [];
    for (const raw of lines) {
      const m = raw.match(/^\s*([A-Za-z0-9_\-\u4e00-\u9fa5]+)\s*:\s*(.*)$/);
      if (m) {
        pairs.push({ key: m[1], val: m[2].trim() });
      }
    }
    const itemsHtml = pairs.length
      ? pairs
          .map(
            (p) =>
              `<div class="fm-row"><dt>${escapeHtml(p.key)}</dt><dd>${escapeHtml(p.val)}</dd></div>`,
          )
          .join("")
      : `<pre class="fm-raw">${escapeHtml(token.content)}</pre>`;
    const countLabel = pairs.length || lines.filter((l) => l.trim()).length;
    const lineAttr = token.map ? ` data-line="${token.map[0]}"` : "";
    return `<details class="frontmatter"${lineAttr}><summary>YAML Frontmatter (${countLabel})</summary><dl class="fm-list">${itemsHtml}</dl></details>\n`;
  };

  md.core.ruler.push("callout", transformCallouts);

  md.renderer.rules.callout_title = (tokens, idx) => {
    const meta = tokens[idx].meta as { kind: CalloutKind; title: string };
    const icon = CALLOUT_META[meta.kind]?.icon ?? "ℹ";
    return `<div class="callout-title"><span class="callout-icon">${icon}</span><span>${escapeHtml(meta.title)}</span></div>\n`;
  };
}
