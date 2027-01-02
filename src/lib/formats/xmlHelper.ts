/**
 * 零依赖宽容 XML/HTML 解析器与纯净 HTML → Markdown 转换器。
 * 兼容浏览器 WebView 与 Node 24 单测环境，忽略命名空间前缀差异并容忍第三方电子书里的未转义符号。
 */

export interface XmlNode {
  tag: string;
  localName: string;
  attrs: Record<string, string>;
  children: (XmlNode | string)[];
}

const VOID_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
  "pagebreak",
]);

const RAW_TEXT_TAGS = new Set(["script", "style"]);

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ensp: " ",
  emsp: " ",
  copy: "©",
  reg: "®",
  trade: "™",
  mdash: "—",
  ndash: "–",
  hellip: "…",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  middot: "·",
  times: "×",
  divide: "÷",
  plusmn: "±",
  laquo: "«",
  raquo: "»",
};

export function decodeXmlEntities(input: string): string {
  if (!input || !input.includes("&")) return input;
  return input.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (full, ent: string) => {
    if (ent[0] === "#") {
      const code =
        ent[1] === "x" || ent[1] === "X"
          ? parseInt(ent.slice(2), 16)
          : parseInt(ent.slice(1), 10);
      if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
        try {
          return String.fromCodePoint(code);
        } catch {
          return full;
        }
      }
      return full;
    }
    return NAMED_ENTITIES[ent.toLowerCase()] ?? full;
  });
}

function getLocalName(tag: string): string {
  const idx = tag.indexOf(":");
  return (idx >= 0 ? tag.slice(idx + 1) : tag).toLowerCase();
}

function parseAttributes(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  let i = 0;
  const len = raw.length;
  while (i < len) {
    while (i < len && /\s/.test(raw[i])) i++;
    if (i >= len || raw[i] === "/") break;
    const nameStart = i;
    while (i < len && !/[\s=/>]/.test(raw[i])) i++;
    const name = raw.slice(nameStart, i).trim();
    if (!name) {
      i++;
      continue;
    }
    while (i < len && /\s/.test(raw[i])) i++;
    let value = "";
    if (raw[i] === "=") {
      i++;
      while (i < len && /\s/.test(raw[i])) i++;
      const ch = raw[i];
      if (ch === '"' || ch === "'") {
        i++;
        const vStart = i;
        while (i < len && raw[i] !== ch) i++;
        value = decodeXmlEntities(raw.slice(vStart, i));
        if (i < len) i++;
      } else {
        const vStart = i;
        while (i < len && !/[\s>]/.test(raw[i])) i++;
        value = decodeXmlEntities(raw.slice(vStart, i));
      }
    } else {
      value = name;
    }
    attrs[name.toLowerCase()] = value;
  }
  return attrs;
}

/** 宽容解析 XML/XHTML/HTML 为统一树形结构 */
export function parseXmlTree(raw: string): XmlNode {
  const root: XmlNode = { tag: "#root", localName: "#root", attrs: {}, children: [] };
  const stack: XmlNode[] = [root];
  const src = raw.replace(/^\uFEFF/, "");
  const len = src.length;
  let i = 0;

  while (i < len) {
    const lt = src.indexOf("<", i);
    if (lt < 0) {
      const tail = decodeXmlEntities(src.slice(i));
      if (tail) stack[stack.length - 1].children.push(tail);
      break;
    }
    if (lt > i) {
      const text = decodeXmlEntities(src.slice(i, lt));
      if (text) stack[stack.length - 1].children.push(text);
    }

    // 注释
    if (src.startsWith("<!--", lt)) {
      const end = src.indexOf("-->", lt + 4);
      i = end >= 0 ? end + 3 : len;
      continue;
    }
    // CDATA
    if (src.startsWith("<![CDATA[", lt)) {
      const end = src.indexOf("]]>", lt + 9);
      const data = end >= 0 ? src.slice(lt + 9, end) : src.slice(lt + 9);
      if (data) stack[stack.length - 1].children.push(data);
      i = end >= 0 ? end + 3 : len;
      continue;
    }
    // XML 声明 / DOCTYPE / 处理指令
    if (src.startsWith("<?", lt)) {
      const end = src.indexOf("?>", lt + 2);
      i = end >= 0 ? end + 2 : len;
      continue;
    }
    if (src.startsWith("<!", lt)) {
      const end = src.indexOf(">", lt + 2);
      i = end >= 0 ? end + 1 : len;
      continue;
    }

    // 结束标签
    if (src[lt + 1] === "/") {
      const end = src.indexOf(">", lt + 2);
      if (end < 0) break;
      const closeTag = src.slice(lt + 2, end).trim().toLowerCase();
      const closeLocal = getLocalName(closeTag);
      i = end + 1;
      for (let s = stack.length - 1; s >= 1; s--) {
        if (stack[s].tag === closeTag || stack[s].localName === closeLocal) {
          stack.length = s;
          break;
        }
      }
      continue;
    }

    // 开始标签：避免属性值内含 '>' 提前截断
    let p = lt + 1;
    let quote: string | null = null;
    while (p < len) {
      const c = src[p];
      if (quote) {
        if (c === quote) quote = null;
      } else if (c === '"' || c === "'") {
        quote = c;
      } else if (c === ">") {
        break;
      }
      p++;
    }
    if (p >= len) {
      const rest = decodeXmlEntities(src.slice(lt));
      if (rest) stack[stack.length - 1].children.push(rest);
      break;
    }

    const inner = src.slice(lt + 1, p);
    const trimmed = inner.trim();
    if (!trimmed || !/^[A-Za-z_]/.test(trimmed)) {
      stack[stack.length - 1].children.push("<");
      i = lt + 1;
      continue;
    }

    const selfClosing = trimmed.endsWith("/");
    const body = selfClosing ? trimmed.slice(0, -1).trim() : trimmed;
    const spIdx = body.search(/\s/);
    const tagRaw = (spIdx >= 0 ? body.slice(0, spIdx) : body).toLowerCase();
    const attrRaw = spIdx >= 0 ? body.slice(spIdx + 1) : "";
    const localName = getLocalName(tagRaw);

    const node: XmlNode = {
      tag: tagRaw,
      localName,
      attrs: attrRaw ? parseAttributes(attrRaw) : {},
      children: [],
    };
    stack[stack.length - 1].children.push(node);
    i = p + 1;

    if (!selfClosing && RAW_TEXT_TAGS.has(localName)) {
      const closeRe = new RegExp(`</\\s*${tagRaw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*>`, "gi");
      closeRe.lastIndex = i;
      const m = closeRe.exec(src);
      if (m) {
        i = m.index + m[0].length;
      } else {
        i = len;
      }
      continue;
    }

    if (!selfClosing && !VOID_TAGS.has(localName)) {
      stack.push(node);
    }
  }

  return root;
}

export function isXmlNode(child: XmlNode | string): child is XmlNode {
  return typeof child !== "string";
}

export function getAttr(node: XmlNode, name: string): string | undefined {
  const lower = name.toLowerCase();
  if (lower in node.attrs) return node.attrs[lower];
  const localTarget = getLocalName(lower);
  for (const [k, v] of Object.entries(node.attrs)) {
    if (getLocalName(k) === localTarget) return v;
  }
  return undefined;
}

export function getText(node: XmlNode | string): string {
  if (typeof node === "string") return node;
  let out = "";
  for (const child of node.children) {
    if (typeof child === "string") out += child;
    else if (child.localName === "br") out += "\n";
    else out += getText(child);
  }
  return out;
}

export function findFirst(node: XmlNode, localName: string): XmlNode | null {
  const target = localName.toLowerCase();
  for (const child of node.children) {
    if (!isXmlNode(child)) continue;
    if (child.localName === target || child.tag === target) return child;
    const nested = findFirst(child, target);
    if (nested) return nested;
  }
  return null;
}

export function findAll(node: XmlNode, localName: string, out: XmlNode[] = []): XmlNode[] {
  const target = localName.toLowerCase();
  for (const child of node.children) {
    if (!isXmlNode(child)) continue;
    if (child.localName === target || child.tag === target) out.push(child);
    findAll(child, target, out);
  }
  return out;
}

export function directChildren(node: XmlNode, localName?: string): XmlNode[] {
  const target = localName?.toLowerCase();
  const res: XmlNode[] = [];
  for (const child of node.children) {
    if (!isXmlNode(child)) continue;
    if (!target || child.localName === target || child.tag === target) res.push(child);
  }
  return res;
}

export interface HtmlToMdOptions {
  resolveUrl?: (raw: string) => string | Promise<string>;
}

const SKIP_HTML_TAGS = new Set([
  "script",
  "style",
  "noscript",
  "head",
  "iframe",
  "object",
  "embed",
  "form",
  "meta",
  "link",
  "template",
]);

function collapseInlineSpaces(s: string): string {
  return s.replace(/[ \t\r\n]+/g, " ");
}

function escapeMdAlt(alt: string): string {
  return alt.replace(/[\[\]\r\n]+/g, " ").trim();
}

function escapeTableCell(s: string): string {
  return s.replace(/\r?\n+/g, " ").replace(/\|/g, "\\|").replace(/\s+/g, " ").trim();
}

/** 清理不安全 URL（保留 http/https/data:image/blob:/相对路径） */
function isSafeLinkOrImgUrl(url: string): boolean {
  const compact = url.replace(/[\u0000-\u0020]+/g, "");
  if (!compact) return false;
  if (/^(javascript|vbscript):/i.test(compact)) return false;
  if (/^data:/i.test(compact) && !/^data:image\/(?:png|jpeg|jpg|gif|webp|avif|bmp);base64,/i.test(compact)) {
    return false;
  }
  return true;
}

async function renderChildrenInline(
  node: XmlNode,
  opts: HtmlToMdOptions,
): Promise<string> {
  const parts: string[] = [];
  for (const ch of node.children) {
    if (typeof ch === "string") {
      parts.push(collapseInlineSpaces(ch));
    } else {
      parts.push(await renderNodeInline(ch, opts));
    }
  }
  return parts.join("");
}

async function renderNodeInline(
  node: XmlNode,
  opts: HtmlToMdOptions,
): Promise<string> {
  const tag = node.localName;
  if (SKIP_HTML_TAGS.has(tag)) return "";

  if (tag === "br") return "\n";
  if (tag === "annotation") {
    const enc = (getAttr(node, "encoding") ?? "").toLowerCase();
    if (enc.includes("tex")) {
      const tex = getText(node).trim();
      return tex ? `$${tex}$` : "";
    }
    return "";
  }
  if (tag === "math") {
    const dataTex =
      getAttr(node, "data-latex") ?? getAttr(node, "data-tex") ?? getAttr(node, "data-formula");
    if (dataTex?.trim()) {
      const tex = dataTex.trim();
      const isDisplay = (getAttr(node, "display") ?? "").toLowerCase() === "block";
      return isDisplay ? `\n\n$$\n${tex}\n$$\n\n` : `$${tex}$`;
    }
    const ann = findAll(node, "annotation").find((a) =>
      (getAttr(a, "encoding") ?? "").toLowerCase().includes("tex"),
    );
    if (ann) {
      const tex = getText(ann).trim();
      const isDisplay = (getAttr(node, "display") ?? "").toLowerCase() === "block";
      return tex ? (isDisplay ? `\n\n$$\n${tex}\n$$\n\n` : `$${tex}$`) : "";
    }
    return collapseInlineSpaces(getText(node));
  }
  // KaTeX / MathJax / 飞书 / 语雀 公式容器防重影还原
  {
    const cls = (getAttr(node, "class") ?? "").toLowerCase();
    const isAriaHidden = (getAttr(node, "aria-hidden") ?? "").toLowerCase() === "true";
    if (
      isAriaHidden &&
      (/\bkatex-html\b/.test(cls) || /\bmjx-chtml\b/.test(cls) || /\bmathjax\b/.test(cls))
    ) {
      return "";
    }
    if (/\bkatex-html\b/.test(cls) || /\bmjx-assistive-mml\b/.test(cls)) {
      return "";
    }
    const dataTex =
      getAttr(node, "data-latex") ?? getAttr(node, "data-tex") ?? getAttr(node, "data-formula");
    const isFormulaContainer =
      tag === "mjx-container" ||
      /\bkatex-display\b/.test(cls) ||
      /\bkatex\b/.test(cls) ||
      /\bformula\b/.test(cls) ||
      /\blatex\b/.test(cls);
    if (dataTex?.trim()) {
      const tex = dataTex.trim();
      const isDisplay =
        /\bkatex-display\b/.test(cls) ||
        (getAttr(node, "display") ?? "").toLowerCase() === "true" ||
        (getAttr(node, "display") ?? "").toLowerCase() === "block" ||
        (getAttr(node, "data-display") ?? "").toLowerCase() === "block";
      return isDisplay ? `\n\n$$\n${tex}\n$$\n\n` : `$${tex}$`;
    }
    if (isFormulaContainer) {
      const ann = findAll(node, "annotation").find((a) =>
        (getAttr(a, "encoding") ?? "").toLowerCase().includes("tex"),
      );
      if (ann) {
        const tex = getText(ann).trim();
        const isDisplay =
          /\bkatex-display\b/.test(cls) ||
          (getAttr(node, "display") ?? "").toLowerCase() === "true" ||
          (getAttr(node, "display") ?? "").toLowerCase() === "block";
        return tex ? (isDisplay ? `\n\n$$\n${tex}\n$$\n\n` : `$${tex}$`) : "";
      }
    }
  }
  if (tag === "img" || tag === "image") {
    const rawSrc =
      getAttr(node, "src") ??
      getAttr(node, "data-src") ??
      getAttr(node, "xlink:href") ??
      getAttr(node, "href") ??
      "";
    if (!rawSrc) return "";
    const resolved = opts.resolveUrl ? await opts.resolveUrl(rawSrc) : rawSrc;
    if (!resolved || !isSafeLinkOrImgUrl(resolved)) return "";
    const alt = escapeMdAlt(getAttr(node, "alt") ?? "");
    return `![${alt}](${resolved})`;
  }
  if (tag === "a") {
    const href = getAttr(node, "href") ?? "";
    const inner = (await renderChildrenInline(node, opts)).trim();
    if (!href || href.startsWith("#") || !isSafeLinkOrImgUrl(href)) return inner;
    return inner ? `[${inner}](${href})` : "";
  }
  if (tag === "strong" || tag === "b") {
    const inner = (await renderChildrenInline(node, opts)).trim();
    return inner ? `**${inner}**` : "";
  }
  if (tag === "em" || tag === "i") {
    const inner = (await renderChildrenInline(node, opts)).trim();
    return inner ? `*${inner}*` : "";
  }
  if (tag === "del" || tag === "s" || tag === "strike") {
    const inner = (await renderChildrenInline(node, opts)).trim();
    return inner ? `~~${inner}~~` : "";
  }
  if (tag === "mark") {
    const inner = (await renderChildrenInline(node, opts)).trim();
    return inner ? `==${inner}==` : "";
  }
  if (tag === "code" || tag === "kbd") {
    const txt = getText(node);
    if (!txt) return "";
    if (tag === "kbd") return `<kbd>${txt}</kbd>`;
    return txt.includes("`") ? `\`\` ${txt} \`\`` : `\`${txt}\``;
  }
  if (tag === "sup") {
    const inner = (await renderChildrenInline(node, opts)).trim();
    return inner ? `<sup>${inner}</sup>` : "";
  }
  if (tag === "sub") {
    const inner = (await renderChildrenInline(node, opts)).trim();
    return inner ? `<sub>${inner}</sub>` : "";
  }
  if (tag === "svg") {
    // 电子书中常见 <svg><image xlink:href="cover.jpg"/></svg>
    const img = findFirst(node, "image");
    if (img) return renderNodeInline(img, opts);
    return "";
  }
  return renderChildrenInline(node, opts);
}

async function renderTable(node: XmlNode, opts: HtmlToMdOptions): Promise<string> {
  const rowNodes = findAll(node, "tr").filter((tr) => {
    // 仅收集当前表格自身的 tr（忽略嵌套表重复计数）
    return findAll(node, "table").every((sub) => sub === node || !findAll(sub, "tr").includes(tr));
  });
  if (rowNodes.length === 0) return "";
  const rows: string[][] = [];
  for (const tr of rowNodes) {
    const cells: string[] = [];
    for (const child of tr.children) {
      if (!isXmlNode(child)) continue;
      if (child.localName === "th" || child.localName === "td") {
        cells.push(escapeTableCell(await renderChildrenInline(child, opts)));
      }
    }
    if (cells.length > 0) rows.push(cells);
  }
  if (rows.length === 0) return "";
  const colCount = Math.max(...rows.map((r) => r.length));
  const pad = (r: string[]) => {
    const out = r.slice();
    while (out.length < colCount) out.push("");
    return out;
  };
  const header = pad(rows[0]);
  const sep = header.map(() => "---");
  const lines = [
    `| ${header.join(" | ")} |`,
    `| ${sep.join(" | ")} |`,
    ...rows.slice(1).map((r) => `| ${pad(r).join(" | ")} |`),
  ];
  return lines.join("\n");
}

function detectCodeLang(node: XmlNode): string {
  const cls = getAttr(node, "class") ?? "";
  const m = cls.match(/(?:language|lang)-([a-zA-Z0-9_+-]+)/i);
  if (m) return m[1].toLowerCase();
  const code = findFirst(node, "code");
  if (code) {
    const cCls = getAttr(code, "class") ?? "";
    const cm = cCls.match(/(?:language|lang)-([a-zA-Z0-9_+-]+)/i);
    if (cm) return cm[1].toLowerCase();
  }
  return "";
}

async function renderBlock(
  node: XmlNode,
  opts: HtmlToMdOptions,
  listDepth = 0,
): Promise<string> {
  const tag = node.localName;
  if (SKIP_HTML_TAGS.has(tag)) return "";

  if (/^h[1-6]$/.test(tag)) {
    const lv = Number(tag[1]);
    const text = (await renderChildrenInline(node, opts)).replace(/\s+/g, " ").trim();
    return text ? `${"#".repeat(lv)} ${text}` : "";
  }
  if (tag === "hr" || tag === "pagebreak") return "---";
  if (tag === "pre") {
    // 优先提取内部 <code> 节点文本，自动剥离 ChatGPT/网页代码块顶栏语言标签与 Copy code 按钮噪点
    const codeNode = findFirst(node, "code");
    const rawCode = codeNode ? getText(codeNode) : getText(node);
    const code = rawCode.replace(/\r\n/g, "\n").replace(/\n$/, "");
    const lang = detectCodeLang(node);
    const fence = code.includes("```") ? "````" : "```";
    return `${fence}${lang}\n${code}\n${fence}`;
  }
  if (tag === "table") {
    return renderTable(node, opts);
  }
  if (tag === "blockquote") {
    const inner = await renderBlocksOfChildren(node, opts, listDepth);
    if (!inner) return "";
    return inner
      .split("\n")
      .map((line) => (line.trim() ? `> ${line}` : ">"))
      .join("\n");
  }
  if (tag === "ul" || tag === "ol") {
    const ordered = tag === "ol";
    const lines: string[] = [];
    let idx = Number(getAttr(node, "start") ?? 1) || 1;
    for (const ch of node.children) {
      if (!isXmlNode(ch) || ch.localName !== "li") continue;
      const checkbox = findFirst(ch, "input");
      const isTaskCheckbox =
        checkbox && (getAttr(checkbox, "type") ?? "").toLowerCase() === "checkbox";
      const dataTask = getAttr(ch, "data-task-checked");
      let taskPrefix = "";
      if (isTaskCheckbox) {
        const checked = "checked" in checkbox.attrs && checkbox.attrs.checked !== "false";
        taskPrefix = checked ? "[x] " : "[ ] ";
      } else if (dataTask === "true" || dataTask === "false") {
        taskPrefix = dataTask === "true" ? "[x] " : "[ ] ";
      }
      const prefix = `${"  ".repeat(listDepth)}${ordered ? `${idx++}.` : "-"} ${taskPrefix}`;
      const textParts: string[] = [];
      const subBlocks: string[] = [];
      for (const lc of ch.children) {
        if (isXmlNode(lc) && (lc.localName === "ul" || lc.localName === "ol")) {
          const nested = await renderBlock(lc, opts, listDepth + 1);
          if (nested) subBlocks.push(nested);
        } else if (typeof lc === "string") {
          const t = collapseInlineSpaces(lc);
          if (t) textParts.push(t);
        } else {
          const inline = await renderNodeInline(lc, opts);
          if (inline) textParts.push(inline);
        }
      }
      const lineText = textParts.join("").replace(/[ \t]+/g, " ").trim();
      if (lineText) lines.push(prefix + lineText);
      for (const sb of subBlocks) lines.push(sb);
    }
    return lines.join("\n");
  }
  if (tag === "img" || tag === "image") {
    return renderNodeInline(node, opts);
  }
  if (tag === "math") {
    return (await renderNodeInline(node, opts)).trim();
  }
  {
    const cls = (getAttr(node, "class") ?? "").toLowerCase();
    const isBlockFormula =
      /\bkatex-display\b/.test(cls) ||
      (tag === "mjx-container" && (getAttr(node, "display") ?? "").toLowerCase() === "true");
    if (isBlockFormula) {
      return (await renderNodeInline(node, opts)).trim();
    }
  }
  if (tag === "p") {
    const inner = (await renderChildrenInline(node, opts)).trim();
    return inner;
  }
  if (tag === "svg") {
    const img = findFirst(node, "image");
    if (img) return renderNodeInline(img, opts);
    return "";
  }
  if (tag === "figure") {
    const blocks = await renderBlocksOfChildren(node, opts, listDepth);
    return blocks;
  }

  // div / section / article / body / main 等容器：若含子块级标签则按块拆分，否则按内联聚合
  const hasBlockChild = node.children.some(
    (c) =>
      isXmlNode(c) &&
      /^(h[1-6]|p|div|section|article|main|header|footer|aside|nav|blockquote|pre|ul|ol|table|hr|figure|dl|details|pagebreak)$/.test(
        c.localName,
      ),
  );
  if (hasBlockChild) {
    return renderBlocksOfChildren(node, opts, listDepth);
  }
  const inline = (await renderChildrenInline(node, opts)).trim();
  return inline;
}

async function renderBlocksOfChildren(
  container: XmlNode,
  opts: HtmlToMdOptions,
  listDepth = 0,
): Promise<string> {
  const blocks: string[] = [];
  let inlineBuf: string[] = [];

  const flushInline = () => {
    const joined = inlineBuf.join("").replace(/[ \t]+/g, " ").trim();
    inlineBuf = [];
    if (joined) blocks.push(joined);
  };

  for (const ch of container.children) {
    if (typeof ch === "string") {
      const t = collapseInlineSpaces(ch);
      if (t.trim() || inlineBuf.length > 0) inlineBuf.push(t);
      continue;
    }
    if (SKIP_HTML_TAGS.has(ch.localName)) continue;
    const isBlock =
      /^(h[1-6]|p|div|section|article|main|header|footer|aside|nav|blockquote|pre|ul|ol|table|hr|figure|dl|details|pagebreak|math|mjx-container)$/.test(
        ch.localName,
      );
    if (isBlock) {
      flushInline();
      const rendered = await renderBlock(ch, opts, listDepth);
      if (rendered.trim()) blocks.push(rendered.trim());
    } else {
      const inline = await renderNodeInline(ch, opts);
      if (inline) inlineBuf.push(inline);
    }
  }
  flushInline();
  return blocks.join("\n\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** 将 HTML/XHTML 片段转换为纯净 Markdown */
export async function htmlToCleanMarkdown(
  html: string,
  opts: HtmlToMdOptions = {},
): Promise<string> {
  const tree = parseXmlTree(html);
  const root =
    findFirst(tree, "body") ?? findFirst(tree, "article") ?? findFirst(tree, "main") ?? tree;
  return renderBlocksOfChildren(root, opts);
}

/** 选择 HTML 主体内容区域（供 .html 净版阅读模式） */
export function extractHtmlArticleInfo(html: string): { title: string; bodyHtmlNode: XmlNode } {
  const tree = parseXmlTree(html);
  const titleNode = findFirst(tree, "title");
  const h1Node = findFirst(tree, "h1");
  const title = (titleNode ? getText(titleNode) : h1Node ? getText(h1Node) : "")
    .replace(/\s+/g, " ")
    .trim();
  const bodyHtmlNode =
    findFirst(tree, "article") ?? findFirst(tree, "main") ?? findFirst(tree, "body") ?? tree;
  return { title, bodyHtmlNode };
}

export async function xmlNodeToCleanMarkdown(
  node: XmlNode,
  opts: HtmlToMdOptions = {},
): Promise<string> {
  return renderBlocksOfChildren(node, opts);
}
