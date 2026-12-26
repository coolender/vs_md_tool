import type MarkdownIt from "markdown-it";
import type StateBlock from "markdown-it/lib/rules_block/state_block.mjs";
import type StateInline from "markdown-it/lib/rules_inline/state_inline.mjs";
import type StateCore from "markdown-it/lib/rules_core/state_core.mjs";

type ContainerMeta = {
  icon: string;
  label: string;
  kind: string;
};

const CONTAINER_TYPES: Record<string, ContainerMeta> = {
  tip: { icon: "💡", label: "Tip", kind: "tip" },
  info: { icon: "ℹ", label: "Info", kind: "note" },
  note: { icon: "ℹ", label: "Note", kind: "note" },
  important: { icon: "❗", label: "Important", kind: "important" },
  warning: { icon: "⚠", label: "Warning", kind: "warning" },
  warn: { icon: "⚠", label: "Warning", kind: "warning" },
  caution: { icon: "🔥", label: "Caution", kind: "caution" },
  danger: { icon: "🔥", label: "Danger", kind: "caution" },
  success: { icon: "✅", label: "Success", kind: "tip" },
  details: { icon: "▸", label: "Details", kind: "details" },
};

const THINK_OPEN_RE = /<(think|thinking|reasoning|thought)\s*>/i;
const THINK_LABELS: Record<string, { done: string; open: string }> = {
  think: { done: "💭 思考过程", open: "💭 思考中..." },
  thinking: { done: "💭 思考过程", open: "💭 思考中..." },
  reasoning: { done: "🧠 推理过程", open: "🧠 推理中..." },
  thought: { done: "💭 思考过程", open: "💭 思考中..." },
};

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function slugId(raw: string): string {
  return (
    raw
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "fn"
  );
}

/**
 * 预处理 AI / 推理模型标签（<think>、<thinking>、<reasoning>、<thought>）为可折叠卡片。
 * 严格跳过围栏代码块（``` / ~~~）和行内代码（`...`），并兼容流式输出时未闭合的尾部标签。
 */
export function preprocessThinkTags(src: string): string {
  if (!/<(?:think|thinking|reasoning|thought)\s*>/i.test(src)) return src;

  const lines = src.split(/\r?\n/);
  const eol = src.includes("\r\n") ? "\r\n" : "\n";
  const out: string[] = [];

  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;
  let inThinkTag: string | null = null;
  let thinkBuffer: string[] = [];

  const flushThink = (closed: boolean) => {
    if (!inThinkTag) return;
    const labels = THINK_LABELS[inThinkTag] ?? THINK_LABELS.think;
    const label = closed ? labels.done : labels.open;
    const openAttr = closed ? "" : " open";
    const body = thinkBuffer.join(eol).trim();
    out.push(`<details class="vsm-think-block"${openAttr}><summary>${label}</summary>`);
    out.push("");
    out.push(`<div class="vsm-think-body">`);
    out.push("");
    if (body) out.push(body);
    out.push("");
    out.push("</div>");
    out.push("</details>");
    out.push("");
    inThinkTag = null;
    thinkBuffer = [];
  };

  for (const line of lines) {
    // 围栏代码块追踪（仅在未处于 think 标签或在其内部）
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      if (!inFence) {
        inFence = true;
        fenceChar = marker[0];
        fenceLen = marker.length;
      } else if (marker[0] === fenceChar && marker.length >= fenceLen && line.trim() === marker) {
        inFence = false;
        fenceChar = "";
        fenceLen = 0;
      }
      if (inThinkTag) thinkBuffer.push(line);
      else out.push(line);
      continue;
    }

    if (inFence) {
      if (inThinkTag) thinkBuffer.push(line);
      else out.push(line);
      continue;
    }

    if (inThinkTag) {
      const closeRe = new RegExp(`<\\/${inThinkTag}\\s*>`, "i");
      const closeMatch = closeRe.exec(line);
      if (closeMatch) {
        const before = line.slice(0, closeMatch.index);
        const after = line.slice(closeMatch.index + closeMatch[0].length);
        if (before.trim()) thinkBuffer.push(before);
        flushThink(true);
        if (after.trim()) out.push(after);
      } else {
        thinkBuffer.push(line);
      }
      continue;
    }

    // 检查单行内是否同时出现开闭标签（忽略行内代码中的标签）
    const strippedLine = line.replace(/`[^`]*`/g, (m) => " ".repeat(m.length));
    const openMatch = THINK_OPEN_RE.exec(strippedLine);
    if (!openMatch) {
      out.push(line);
      continue;
    }

    const tagName = openMatch[1].toLowerCase();
    const before = line.slice(0, openMatch.index);
    const rest = line.slice(openMatch.index + openMatch[0].length);
    const closeRe = new RegExp(`<\\/${tagName}\\s*>`, "i");
    const closeInRest = closeRe.exec(rest);

    if (before.trim()) out.push(before);
    inThinkTag = tagName;
    thinkBuffer = [];

    if (closeInRest) {
      const inner = rest.slice(0, closeInRest.index);
      const after = rest.slice(closeInRest.index + closeInRest[0].length);
      if (inner.trim()) thinkBuffer.push(inner);
      flushThink(true);
      if (after.trim()) out.push(after);
    } else if (rest.trim()) {
      thinkBuffer.push(rest);
    }
  }

  if (inThinkTag) {
    flushThink(false);
  }

  return out.join(eol);
}

/**
 * 预处理多行 <svg>...</svg> 块（以及 ```svg 围栏内的 <svg>）：
 * 消除空行与 4 空格缩进，并包裹在 Type 6 块标签 <div class="vsm-svg-figure"> 中，
 * 避免 CommonMark Type 7 HTML 块遇空行中断或误解析为代码块。
 */
export function preprocessSvgBlocks(src: string): string {
  if (!/<svg\b/i.test(src)) return src;

  const lines = src.split(/\r?\n/);
  const eol = src.includes("\r\n") ? "\r\n" : "\n";
  const out: string[] = [];

  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;
  let fenceLang = "";
  let fenceBuf: string[] = [];

  let inSvg = false;
  let svgBuf: string[] = [];

  const emitWrappedSvg = (rawSvg: string) => {
    const compactLines = rawSvg
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);
    if (compactLines.length === 0) return;
    out.push("");
    out.push('<div class="vsm-svg-figure">');
    out.push(compactLines.join(eol));
    out.push("</div>");
    out.push("");
  };

  for (const line of lines) {
    if (inSvg) {
      const closeIdx = line.toLowerCase().indexOf("</svg");
      if (closeIdx >= 0) {
        const endGt = line.indexOf(">", closeIdx);
        if (endGt >= 0) {
          svgBuf.push(line.slice(0, endGt + 1));
          const after = line.slice(endGt + 1);
          emitWrappedSvg(svgBuf.join(eol));
          inSvg = false;
          svgBuf = [];
          if (after.trim()) out.push(after);
          continue;
        }
      }
      svgBuf.push(line);
      continue;
    }

    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})\s*([^\s]*)/);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      if (!inFence) {
        inFence = true;
        fenceChar = marker[0];
        fenceLen = marker.length;
        fenceLang = (fenceMatch[2] ?? "").toLowerCase();
        fenceBuf = [line];
        continue;
      } else if (
        marker[0] === fenceChar &&
        marker.length >= fenceLen &&
        line.trim() === marker
      ) {
        const inner = fenceBuf.slice(1).join(eol).trim();
        if (
          fenceLang === "svg" &&
          /^<svg\b[\s\S]*<\/svg\s*>$/i.test(inner)
        ) {
          emitWrappedSvg(inner);
        } else {
          out.push(...fenceBuf, line);
        }
        inFence = false;
        fenceChar = "";
        fenceLen = 0;
        fenceLang = "";
        fenceBuf = [];
        continue;
      }
    }

    if (inFence) {
      fenceBuf.push(line);
      continue;
    }

    // 跳过行内反引号中的 <svg> 示例
    const stripped = line.replace(/`[^`]*`/g, (m) => " ".repeat(m.length));
    const openMatch = /<svg\b/i.exec(stripped);
    if (!openMatch) {
      out.push(line);
      continue;
    }

    // 若已由 vsm-svg-figure 包裹则原样输出
    const prevNonEmpty = [...out].reverse().find((l) => l.trim().length > 0) ?? "";
    if (prevNonEmpty.includes("vsm-svg-figure")) {
      out.push(line);
      continue;
    }

    const before = line.slice(0, openMatch.index);
    const rest = line.slice(openMatch.index);
    const closeMatch = /<\/svg\s*>/i.exec(rest);
    if (before.trim()) out.push(before);
    if (closeMatch) {
      const svgChunk = rest.slice(0, closeMatch.index + closeMatch[0].length);
      const after = rest.slice(closeMatch.index + closeMatch[0].length);
      emitWrappedSvg(svgChunk);
      if (after.trim()) out.push(after);
    } else {
      inSvg = true;
      svgBuf = [rest];
    }
  }

  if (inFence && fenceBuf.length > 0) {
    out.push(...fenceBuf);
  }
  if (inSvg && svgBuf.length > 0) {
    out.push(...svgBuf);
  }

  return out.join(eol);
}

/**
 * 解析自定义容器指令：:::tip [标题] ... ::: / :::details [标题] ... :::
 */
function parseContainer(
  state: StateBlock,
  startLine: number,
  endLine: number,
  silent: boolean,
): boolean {
  const pos = state.bMarks[startLine] + state.tShift[startLine];
  const max = state.eMarks[startLine];
  if (state.sCount[startLine] - state.blkIndent >= 4) return false;
  if (state.src.charCodeAt(pos) !== 0x3a /* ':' */) return false;

  const lineText = state.src.slice(pos, max);
  const openMatch = lineText.match(/^(:{3,})\s*([A-Za-z][\w-]*)(?:[ \t]+(.*))?$/);
  if (!openMatch) return false;

  const markerLen = openMatch[1].length;
  const rawType = openMatch[2].toLowerCase();
  const meta = CONTAINER_TYPES[rawType];
  if (!meta) return false;

  const customTitle = (openMatch[3] ?? "").trim();

  // 查找匹配的闭合 `:::`（支持嵌套同语法容器）
  let depth = 1;
  let nextLine = startLine + 1;
  let foundClose = false;

  while (nextLine < endLine) {
    const lPos = state.bMarks[nextLine] + state.tShift[nextLine];
    const lMax = state.eMarks[nextLine];
    const text = state.src.slice(lPos, lMax);

    const nestedOpen = text.match(/^(:{3,})\s*[A-Za-z][\w-]*/);
    const closeMatch = text.match(/^(:{3,})\s*$/);
    if (closeMatch && closeMatch[1].length >= markerLen) {
      depth--;
      if (depth === 0) {
        foundClose = true;
        break;
      }
    } else if (nestedOpen) {
      depth++;
    }
    nextLine++;
  }

  if (!foundClose) return false;
  if (silent) return true;

  const oldParent = state.parentType;
  const oldLineMax = state.lineMax;
  state.parentType = "container" as unknown as typeof state.parentType;
  state.lineMax = nextLine;

  const title = customTitle || meta.label;
  const isDetails = meta.kind === "details";

  const openTok = state.push("vsm_container_open", isDetails ? "details" : "div", 1);
  openTok.block = true;
  openTok.markup = openMatch[1];
  openTok.meta = { ...meta, title };
  openTok.map = [startLine, nextLine + 1];

  state.md.block.tokenize(state, startLine + 1, nextLine);

  const closeTok = state.push("vsm_container_close", isDetails ? "details" : "div", -1);
  closeTok.block = true;
  closeTok.markup = openMatch[1];
  closeTok.meta = { ...meta, title };

  state.parentType = oldParent;
  state.lineMax = oldLineMax;
  state.line = nextLine + 1;
  return true;
}

interface FootnoteDef {
  id: string;
  slug: string;
  content: string;
}

interface FootnoteEnv {
  vsmFootnotes?: Record<string, FootnoteDef>;
  vsmFootnoteOrder?: { id: string; slug: string; idx: number; refs: number }[];
  vsmFootnoteCounts?: Record<string, number>;
}

/**
 * 脚注定义块级规则：`[^id]: 脚注内容`（支持缩进续行）
 */
function parseFootnoteDef(
  state: StateBlock,
  startLine: number,
  endLine: number,
  silent: boolean,
): boolean {
  const pos = state.bMarks[startLine] + state.tShift[startLine];
  const max = state.eMarks[startLine];
  if (state.sCount[startLine] - state.blkIndent >= 4) return false;

  const firstLine = state.src.slice(pos, max);
  const m = firstLine.match(/^\[\^([^\s\]]+)\]:[ \t]*(.*)$/);
  if (!m) return false;

  if (silent) return true;

  const id = m[1];
  const lines = [m[2]];
  let nextLine = startLine + 1;

  while (nextLine < endLine) {
    const lPos = state.bMarks[nextLine];
    const lMax = state.eMarks[nextLine];
    const raw = state.src.slice(lPos, lMax);
    if (!raw.trim()) break;
    if (state.sCount[nextLine] >= state.blkIndent + 2) {
      lines.push(raw.trim());
      nextLine++;
    } else {
      break;
    }
  }

  const env = state.env as FootnoteEnv;
  if (!env.vsmFootnotes) env.vsmFootnotes = {};
  if (!env.vsmFootnotes[id]) {
    env.vsmFootnotes[id] = {
      id,
      slug: slugId(id),
      content: lines.join(" ").trim(),
    };
  }

  state.line = nextLine;
  return true;
}

/**
 * 脚注引用行内规则：`[^id]`
 */
function parseFootnoteRef(state: StateInline, silent: boolean): boolean {
  const env = state.env as FootnoteEnv;
  if (!env.vsmFootnotes) return false;

  const start = state.pos;
  if (
    start + 3 >= state.posMax ||
    state.src.charCodeAt(start) !== 0x5b /* '[' */ ||
    state.src.charCodeAt(start + 1) !== 0x5e /* '^' */
  ) {
    return false;
  }

  const closeIdx = state.src.indexOf("]", start + 2);
  if (closeIdx < 0 || closeIdx >= state.posMax) return false;
  const id = state.src.slice(start + 2, closeIdx);
  if (!id || /\s/.test(id)) return false;

  const def = env.vsmFootnotes[id];
  if (!def) return false;

  if (!silent) {
    if (!env.vsmFootnoteOrder) env.vsmFootnoteOrder = [];
    if (!env.vsmFootnoteCounts) env.vsmFootnoteCounts = {};

    let entry = env.vsmFootnoteOrder.find((x) => x.id === id);
    if (!entry) {
      entry = { id, slug: def.slug, idx: env.vsmFootnoteOrder.length + 1, refs: 0 };
      env.vsmFootnoteOrder.push(entry);
    }
    entry.refs++;
    env.vsmFootnoteCounts[id] = entry.refs;

    const tok = state.push("vsm_footnote_ref", "", 0);
    tok.meta = {
      idx: entry.idx,
      slug: entry.slug,
      refNum: entry.refs,
    };
  }

  state.pos = closeIdx + 1;
  return true;
}

/**
 * 在文末附加渲染后的脚注列表（支持行内 Markdown 与反向回跳链接）
 */
function appendFootnotesTail(state: StateCore): boolean {
  const env = state.env as FootnoteEnv;
  const order = env.vsmFootnoteOrder;
  const defs = env.vsmFootnotes;
  if (!order || order.length === 0 || !defs) return false;

  const openSec = new state.Token("html_block", "", 0);
  openSec.content = `<section class="footnotes"><hr class="footnotes-sep"><ol class="footnotes-list">\n`;
  state.tokens.push(openSec);

  for (const item of order) {
    const def = defs[item.id];
    if (!def) continue;
    const liOpen = new state.Token("html_block", "", 0);
    liOpen.content = `<li id="fn-${escapeHtml(item.slug)}" class="footnote-item">`;
    state.tokens.push(liOpen);

    const parsed = state.md.parseInline(def.content, {});
    const pTokens = parsed[0]?.children ?? [];
    const wrapInline = new state.Token("inline", "", 0);
    wrapInline.content = def.content;
    wrapInline.children = pTokens;
    state.tokens.push(wrapInline);

    const backrefs = [];
    for (let r = 1; r <= item.refs; r++) {
      backrefs.push(
        `<a href="#fnref-${escapeHtml(item.slug)}-${r}" class="footnote-backref" title="返回正文">↩${item.refs > 1 ? `<sup>${r}</sup>` : ""}</a>`,
      );
    }
    const liClose = new state.Token("html_block", "", 0);
    liClose.content = ` ${backrefs.join(" ")}</li>\n`;
    state.tokens.push(liClose);
  }

  const closeSec = new state.Token("html_block", "", 0);
  closeSec.content = `</ol></section>\n`;
  state.tokens.push(closeSec);
  return false;
}

/**
 * 为 markdown-it 注册丰富标签可视化支持：
 * 1. 自定义容器 `:::tip` / `:::info` / `:::warning` / `:::danger` / `:::details`
 * 2. 脚注 `[^id]` 与 `[^id]: 说明`
 */
export function richTagsPlugin(md: MarkdownIt): void {
  md.block.ruler.before("fence", "vsm_container", parseContainer, {
    alt: ["paragraph", "reference", "blockquote", "list"],
  });
  md.block.ruler.before("reference", "vsm_footnote_def", parseFootnoteDef, {
    alt: ["paragraph", "reference"],
  });
  md.inline.ruler.after("image", "vsm_footnote_ref", parseFootnoteRef);
  md.core.ruler.after("inline", "vsm_footnote_tail", appendFootnotesTail);

  md.renderer.rules.vsm_container_open = (tokens, idx) => {
    const meta = tokens[idx].meta as ContainerMeta & { title: string };
    const lineAttr = tokens[idx].map ? ` data-line="${tokens[idx].map![0]}"` : "";
    if (meta.kind === "details") {
      return `<details class="vsm-details-box"${lineAttr}><summary>${escapeHtml(meta.title)}</summary><div class="vsm-details-body">\n`;
    }
    return `<div class="vsm-container vsm-container-${escapeHtml(meta.kind)}"${lineAttr}><div class="vsm-container-title"><span class="callout-icon">${meta.icon}</span><span>${escapeHtml(meta.title)}</span></div><div class="vsm-container-body">\n`;
  };

  md.renderer.rules.vsm_container_close = (tokens, idx) => {
    const meta = tokens[idx].meta as ContainerMeta;
    if (meta.kind === "details") return `</div></details>\n`;
    return `</div></div>\n`;
  };

  md.renderer.rules.vsm_footnote_ref = (tokens, idx) => {
    const { idx: num, slug, refNum } = tokens[idx].meta as {
      idx: number;
      slug: string;
      refNum: number;
    };
    const s = escapeHtml(slug);
    return `<sup class="footnote-ref"><a href="#fn-${s}" id="fnref-${s}-${refNum}">[${num}]</a></sup>`;
  };
}
