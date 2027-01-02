/**
 * 零依赖 FictionBook (.fb2) XML 电子书解析器。
 */

import { decodeSmartText, decodeWithLabel } from "./encoding.ts";
import {
  directChildren,
  findAll,
  findFirst,
  getAttr,
  getText,
  isXmlNode,
  parseXmlTree,
  type XmlNode,
} from "./xmlHelper.ts";
import type { EbookChapter, ParsedEbook } from "./ebookTxt.ts";

interface Fb2Section {
  title: string;
  level: number;
  node: XmlNode;
}

function decodeFb2Bytes(bytes: Uint8Array): string {
  const headAscii = new TextDecoder("ascii", { fatal: false }).decode(bytes.subarray(0, 200));
  const m = headAscii.match(/encoding\s*=\s*["']([^"']+)["']/i);
  if (m && m[1]) {
    return decodeWithLabel(bytes, m[1]);
  }
  return decodeSmartText(bytes).text;
}

function renderFb2Inline(node: XmlNode, binaries: Map<string, string>): string {
  const parts: string[] = [];
  for (const ch of node.children) {
    if (typeof ch === "string") {
      parts.push(ch);
      continue;
    }
    const tag = ch.localName;
    if (tag === "strong") {
      parts.push(`**${renderFb2Inline(ch, binaries).trim()}**`);
    } else if (tag === "emphasis") {
      parts.push(`*${renderFb2Inline(ch, binaries).trim()}*`);
    } else if (tag === "strikethrough") {
      parts.push(`~~${renderFb2Inline(ch, binaries).trim()}~~`);
    } else if (tag === "code") {
      parts.push(`\`${getText(ch)}\``);
    } else if (tag === "image") {
      const href = (getAttr(ch, "href") ?? "").replace(/^#/, "");
      const dataUrl = binaries.get(href);
      if (dataUrl) parts.push(`![${getAttr(ch, "alt") ?? ""}](${dataUrl})`);
    } else if (tag === "a") {
      const href = getAttr(ch, "href") ?? "";
      const txt = renderFb2Inline(ch, binaries).trim();
      if (href && /^https?:/i.test(href)) parts.push(`[${txt || href}](${href})`);
      else parts.push(txt);
    } else {
      parts.push(renderFb2Inline(ch, binaries));
    }
  }
  return parts.join("");
}

function renderFb2Section(node: XmlNode, binaries: Map<string, string>): string {
  const blocks: string[] = [];
  for (const ch of node.children) {
    if (!isXmlNode(ch)) continue;
    const tag = ch.localName;
    if (tag === "title") {
      const t = getText(ch).replace(/\s+/g, " ").trim();
      if (t) blocks.push(`# ${t}`);
    } else if (tag === "subtitle") {
      const t = getText(ch).replace(/\s+/g, " ").trim();
      if (t) blocks.push(`## ${t}`);
    } else if (tag === "p") {
      const t = renderFb2Inline(ch, binaries).trim();
      if (t) blocks.push(t);
    } else if (tag === "empty-line") {
      /* 段落间已有空行 */
    } else if (tag === "cite" || tag === "epigraph") {
      const inner = renderFb2Section(ch, binaries);
      if (inner) {
        blocks.push(
          inner
            .split("\n")
            .map((l) => (l.trim() ? `> ${l}` : ">"))
            .join("\n"),
        );
      }
    } else if (tag === "image") {
      const href = (getAttr(ch, "href") ?? "").replace(/^#/, "");
      const dataUrl = binaries.get(href);
      if (dataUrl) blocks.push(`![${getAttr(ch, "alt") ?? ""}](${dataUrl})`);
    } else if (tag === "poem") {
      const lines = findAll(ch, "v").map((v) => getText(v).trim()).filter(Boolean);
      if (lines.length) blocks.push(lines.map((l) => `> ${l}`).join("\n"));
    } else if (tag === "section") {
      // 子章节单独作为正文内嵌（当未拆为独立项时）
      const sub = renderFb2Section(ch, binaries);
      if (sub) blocks.push(sub);
    }
  }
  return blocks.join("\n\n");
}

/** 解析 .fb2 电子书 */
export async function parseFb2(bytes: Uint8Array, fallbackTitle: string): Promise<ParsedEbook> {
  const xml = decodeFb2Bytes(bytes);
  const tree = parseXmlTree(xml);

  const bookTitleNode = findFirst(tree, "book-title");
  const title = (bookTitleNode ? getText(bookTitleNode).trim() : "") || fallbackTitle;

  const authorNode = findFirst(tree, "author");
  let author: string | undefined;
  if (authorNode) {
    const parts = [
      findFirst(authorNode, "first-name"),
      findFirst(authorNode, "middle-name"),
      findFirst(authorNode, "last-name"),
    ]
      .map((n) => (n ? getText(n).trim() : ""))
      .filter(Boolean);
    if (parts.length) author = parts.join(" ");
  }

  const binaries = new Map<string, string>();
  for (const bin of findAll(tree, "binary")) {
    const id = getAttr(bin, "id") ?? "";
    const contentType = (getAttr(bin, "content-type") ?? "image/jpeg").toLowerCase();
    const b64 = getText(bin).replace(/\s+/g, "");
    if (id && b64 && /^image\/(?:png|jpeg|jpg|gif|webp|bmp)$/.test(contentType)) {
      const mime = contentType === "image/jpg" ? "image/jpeg" : contentType;
      binaries.set(id, `data:${mime};base64,${b64}`);
    }
  }

  const sections: Fb2Section[] = [];
  const body = findFirst(tree, "body");
  if (body) {
    const topSections = directChildren(body, "section");
    if (topSections.length > 0) {
      topSections.forEach((sec, idx) => {
        const titleEl = directChildren(sec, "title")[0];
        const secTitle =
          (titleEl ? getText(titleEl).replace(/\s+/g, " ").trim() : "") || `第 ${idx + 1} 章`;
        sections.push({ title: secTitle, level: 1, node: sec });
      });
    } else {
      sections.push({ title, level: 1, node: body });
    }
  }

  if (sections.length === 0) {
    sections.push({ title, level: 1, node: tree });
  }

  const chapters: EbookChapter[] = sections.map((s, idx) => ({
    id: `ebook-ch-${idx}`,
    title: s.title,
    level: s.level,
  }));

  return {
    format: "FB2",
    title,
    author,
    chapters,
    async loadChapterMarkdown(index: number) {
      const clamped = Math.max(0, Math.min(sections.length - 1, index));
      const sec = sections[clamped];
      const md = renderFb2Section(sec.node, binaries);
      return md.trim() || `# ${sec.title}\n\n*（本节无文本内容）*`;
    },
    dispose() {
      binaries.clear();
    },
  };
}
