/**
 * 渲染后 HTML 安全净化器：
 * 在 markdown-it 开启 html: true 以支持 <details>/<summary>、<kbd>、<sub>/<sup>、
 * <img width>、<div align>、HTML 表格以及 AI <think> 折叠块等丰富标签可视化的同时，
 * 严格移除脚本、危险标签、事件处理器、危险协议与危险内联样式，确保零 XSS。
 */

const FORBIDDEN_SUBTREE_TAGS = new Set([
  "script",
  "style",
  "iframe",
  "frame",
  "frameset",
  "object",
  "embed",
  "applet",
  "form",
  "meta",
  "link",
  "base",
  "foreignobject",
  "animate",
  "animatemotion",
  "animatetransform",
  "set",
  "textarea",
  "select",
  "option",
  "audio",
  "video",
  "canvas",
]);

const ALLOWED_HTML_TAGS = new Set([
  // 文档与布局
  "div", "span", "p", "br", "hr", "section", "article", "header", "footer", "aside", "nav", "main", "center",
  // 标题
  "h1", "h2", "h3", "h4", "h5", "h6",
  // 文本语义与排版
  "a", "strong", "b", "em", "i", "u", "s", "del", "ins", "mark", "small", "big",
  "sub", "sup", "kbd", "samp", "var", "code", "pre", "blockquote", "q", "cite",
  "abbr", "dfn", "time", "font", "ruby", "rt", "rp", "bdi", "bdo", "wbr",
  // 列表
  "ul", "ol", "li", "dl", "dt", "dd",
  // 表格
  "table", "caption", "thead", "tbody", "tfoot", "tr", "th", "td", "colgroup", "col",
  // 折叠与多媒体
  "details", "summary", "figure", "figcaption", "img", "picture",
  // 受控表单/按钮（下方还会二次校验）
  "input", "button", "label",
]);

const ALLOWED_MATHML_TAGS = new Set([
  "math", "semantics", "mrow", "mi", "mo", "mn", "ms", "mtext", "mspace",
  "mfrac", "msqrt", "mroot", "msub", "msup", "msubsup", "mover", "munder",
  "munderover", "mtable", "mtr", "mtd", "mstyle", "mpadded", "mphantom",
  "menclose", "annotation", "mglyph", "mlabeledtr",
]);

const ALLOWED_SVG_TAGS = new Set([
  "svg", "g", "path", "circle", "ellipse", "rect", "line", "polyline", "polygon",
  "text", "tspan", "defs", "lineargradient", "radialgradient", "stop", "marker",
  "clippath", "mask", "pattern", "use", "title", "desc",
]);

const ALLOWED_ATTRS = new Set([
  "class", "id", "title", "alt", "align", "valign", "colspan", "rowspan",
  "width", "height", "open", "start", "reversed", "checked", "disabled",
  "target", "rel", "color", "size", "face", "href", "src", "xlink:href",
  "loading", "decoding", "style", "type", "for", "name", "span", "scope",
  "datetime", "cite", "dir", "lang", "role", "tabindex",
  "aria-hidden", "aria-label", "aria-labelledby", "aria-describedby",
  "data-line", "data-source", "data-lang", "data-wiki-target", "data-wiki-anchor",
  // MathML 常用属性
  "xmlns", "display", "mathvariant", "stretchy", "symmetric", "lspace", "rspace",
  "fence", "separator", "accent", "accentunder", "encoding", "columnalign",
  "rowalign", "columnspacing", "rowspacing", "linethickness", "scriptlevel",
  "minsize", "maxsize", "movablelimits", "voffset", "depth", "mathsize",
  "notation", "displaystyle", "mathcolor", "columnlines", "rowlines",
  // SVG 安全属性（供 KaTeX 公式符号及内联矢量图）
  "viewbox", "preserveaspectratio", "d", "fill", "stroke", "stroke-width",
  "stroke-linecap", "stroke-linejoin", "stroke-dasharray", "stroke-dashoffset",
  "stroke-miterlimit", "x", "y", "x1", "y1", "x2", "y2", "dx", "dy",
  "cx", "cy", "r", "rx", "ry", "points", "transform", "opacity",
  "fill-opacity", "stroke-opacity", "fill-rule", "clip-rule", "clip-path",
  "font-size", "font-family", "font-weight", "font-style", "text-anchor",
  "dominant-baseline", "offset", "stop-color", "stop-opacity", "gradientunits",
  "gradienttransform", "marker-end", "marker-start", "marker-mid", "markerwidth",
  "markerheight", "refx", "refy", "orient", "focusable", "patternunits",
  "alignment-baseline", "letter-spacing", "vector-effect", "markerunits",
  "spreadmethod", "fx", "fy", "paint-order",
]);

const ALLOWED_STYLE_PROPS = new Set([
  "color", "background", "background-color",
  "font-size", "font-weight", "font-style", "font-family", "font-variant",
  "text-align", "text-decoration", "text-transform", "text-indent",
  "border", "border-top", "border-right", "border-bottom", "border-left",
  "border-color", "border-width", "border-style", "border-radius",
  "border-top-width", "border-right-width", "border-bottom-width", "border-left-width",
  "border-top-color", "border-right-color", "border-bottom-color", "border-left-color",
  "border-top-style", "border-right-style", "border-bottom-style", "border-left-style",
  "border-collapse", "border-spacing",
  "padding", "padding-top", "padding-right", "padding-bottom", "padding-left",
  "margin", "margin-top", "margin-right", "margin-bottom", "margin-left",
  "width", "max-width", "min-width", "height", "max-height", "min-height",
  "display", "vertical-align", "opacity", "line-height", "letter-spacing",
  "word-spacing", "white-space", "word-break", "overflow", "overflow-x", "overflow-y",
  "gap", "row-gap", "column-gap", "align-items", "justify-content", "flex-wrap",
  "float", "clear", "list-style", "list-style-type", "box-sizing",
  "top", "left", "right", "bottom", "transform", "transform-origin",
  "position", "visibility",
  "fill", "stroke", "stroke-width",
]);

const DANGEROUS_URL_RE = /^\s*(javascript|vbscript|data\s*:\s*(?!image\/(?:png|jpeg|jpg|gif|webp|avif|bmp);base64,))/i;
const DANGEROUS_CSS_RE = /url\s*\(|expression\s*\(|javascript:|vbscript:|@import|behavior\s*:|-moz-binding/i;
const SAFE_TRANSFORM_RE = /^(?:\s*(?:translate[XYZ]?|scale[XYZ]?|rotate[XYZ]?|skew[XY]?|matrix)\s*\([-0-9.,%\sdegpxemr]+\)\s*)+$/i;

function isTagAllowed(tag: string): boolean {
  return (
    ALLOWED_HTML_TAGS.has(tag) ||
    ALLOWED_MATHML_TAGS.has(tag) ||
    ALLOWED_SVG_TAGS.has(tag)
  );
}

function sanitizeStyleValue(rawStyle: string, insideKatex: boolean): string {
  const safeParts: string[] = [];
  for (const decl of rawStyle.split(";")) {
    const colonIdx = decl.indexOf(":");
    if (colonIdx <= 0) continue;
    const prop = decl.slice(0, colonIdx).trim().toLowerCase();
    const val = decl.slice(colonIdx + 1).trim();
    if (!prop || !val) continue;
    if (!ALLOWED_STYLE_PROPS.has(prop)) continue;
    if (DANGEROUS_CSS_RE.test(val)) continue;
    if (prop === "position") {
      const lv = val.toLowerCase();
      const allowedPos =
        lv === "relative" || lv === "static" || (insideKatex && lv === "absolute");
      if (!allowedPos) continue;
    }
    if (prop === "transform" && !SAFE_TRANSFORM_RE.test(val)) continue;
    safeParts.push(`${prop}: ${val}`);
  }
  return safeParts.join("; ");
}

function sanitizeNode(node: Node, insideKatex: boolean): void {
  const children = Array.from(node.childNodes);
  for (const child of children) {
    if (child.nodeType !== 1 /* ELEMENT_NODE */) continue;
    const el = child as Element;
    const tag = el.tagName.toLowerCase();

    if (FORBIDDEN_SUBTREE_TAGS.has(tag)) {
      el.remove();
      continue;
    }

    if (tag === "input") {
      const type = (el.getAttribute("type") ?? "").toLowerCase();
      if (type !== "checkbox" || !el.classList.contains("task-list-item-checkbox")) {
        el.remove();
        continue;
      }
    }

    if (tag === "button") {
      if (!el.classList.contains("code-btn")) {
        el.remove();
        continue;
      }
    }

    const nextInsideKatex = insideKatex || el.classList.contains("katex");

    if (!isTagAllowed(tag)) {
      // 未知标签解包保留内部文本节点，先递归净化子节点
      sanitizeNode(el, nextInsideKatex);
      const parent = el.parentNode;
      if (parent) {
        while (el.firstChild) parent.insertBefore(el.firstChild, el);
        parent.removeChild(el);
      }
      continue;
    }

    // 属性净化
    for (const attr of Array.from(el.attributes)) {
      const rawName = attr.name;
      const lowerName = rawName.toLowerCase();
      const val = attr.value;

      if (lowerName.startsWith("on") || lowerName === "srcdoc" || lowerName === "formaction") {
        el.removeAttribute(rawName);
        continue;
      }

      if (!ALLOWED_ATTRS.has(lowerName)) {
        el.removeAttribute(rawName);
        continue;
      }

      if (lowerName === "tabindex") {
        if (val !== "0" && val !== "-1") el.removeAttribute(rawName);
        continue;
      }

      if (lowerName === "href" || lowerName === "src" || lowerName === "xlink:href") {
        const compact = val.replace(/[\u0000-\u0020]+/g, "");
        if (tag === "use" && !compact.startsWith("#")) {
          el.removeAttribute(rawName);
          continue;
        }
        if (DANGEROUS_URL_RE.test(compact)) {
          el.removeAttribute(rawName);
          continue;
        }
      }

      if (lowerName === "style") {
        const cleaned = sanitizeStyleValue(val, nextInsideKatex);
        if (cleaned) el.setAttribute(rawName, cleaned);
        else el.removeAttribute(rawName);
      }
    }

    // 外链加固
    if (tag === "a" && el.getAttribute("target") === "_blank") {
      el.setAttribute("rel", "noopener noreferrer");
    }

    sanitizeNode(el, nextInsideKatex);
  }
}

/** 非 DOM 环境（如纯 Node 单测）下的保守正则兜底净化 */
function sanitizeHtmlFallback(html: string): string {
  let out = html;
  for (const tag of [
    "script",
    "style",
    "iframe",
    "object",
    "embed",
    "applet",
    "form",
    "foreignobject",
  ]) {
    const pairRe = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}\\s*>`, "gi");
    const singleRe = new RegExp(`<${tag}\\b[^>]*\\/?>`, "gi");
    out = out.replace(pairRe, "").replace(singleRe, "");
  }
  out = out.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
  out = out.replace(
    /\s+(href|src|xlink:href)\s*=\s*(["'])\s*(?:javascript|vbscript|data:\s*text\/html|data:\s*image\/svg\+xml)[^"']*\2/gi,
    "",
  );
  out = out.replace(
    /\s+style\s*=\s*(["'])[^"']*(?:url\s*\(|expression\s*\(|javascript:|@import|behavior:)[^"']*\1/gi,
    "",
  );
  return out;
}

/** 净化 markdown-it 渲染输出 HTML */
export function sanitizeRenderedHtml(html: string): string {
  if (!html) return "";
  if (typeof DOMParser !== "undefined") {
    const doc = new DOMParser().parseFromString(html, "text/html");
    sanitizeNode(doc.body, false);
    return doc.body.innerHTML;
  }
  return sanitizeHtmlFallback(html);
}
