/**
 * 零依赖 EPUB 2/3 电子书解析器（按需解压章节与图片，复用 zipReader + xmlHelper）。
 */

import { bytesToObjectUrlOrDataUrl, detectImageMime } from "./encoding.ts";
import { openZip, resolveZipPath } from "./zipReader.ts";
import {
  findAll,
  findFirst,
  getAttr,
  getText,
  htmlToCleanMarkdown,
  isXmlNode,
  parseXmlTree,
  type XmlNode,
} from "./xmlHelper.ts";
import type { EbookChapter, ParsedEbook } from "./ebookTxt.ts";

interface ManifestItem {
  id: string;
  href: string;
  absPath: string;
  mediaType: string;
  properties: string;
}

interface TocEntry {
  absPath: string;
  title: string;
  level: number;
}

function guessMimeFromPath(path: string, bytes: Uint8Array): string {
  const lower = path.toLowerCase();
  if (lower.endsWith(".png")) return detectImageMime(bytes, "image/png");
  if (lower.endsWith(".gif")) return detectImageMime(bytes, "image/gif");
  if (lower.endsWith(".webp")) return detectImageMime(bytes, "image/webp");
  if (lower.endsWith(".bmp")) return detectImageMime(bytes, "image/bmp");
  return detectImageMime(bytes, "image/jpeg");
}

function collectNavEntries(olNode: XmlNode, navBasePath: string, level: number, out: TocEntry[]) {
  for (const ch of olNode.children) {
    if (!isXmlNode(ch) || ch.localName !== "li") continue;
    const a = ch.children.find((c): c is XmlNode => isXmlNode(c) && c.localName === "a");
    if (a) {
      const href = getAttr(a, "href") ?? "";
      const title = getText(a).replace(/\s+/g, " ").trim();
      if (href && title) {
        out.push({
          absPath: resolveZipPath(navBasePath, href),
          title,
          level,
        });
      }
    }
    const subOl = ch.children.find((c): c is XmlNode => isXmlNode(c) && c.localName === "ol");
    if (subOl) collectNavEntries(subOl, navBasePath, Math.min(3, level + 1), out);
  }
}

function collectNcxEntries(parent: XmlNode, ncxBasePath: string, level: number, out: TocEntry[]) {
  for (const ch of parent.children) {
    if (!isXmlNode(ch) || ch.localName !== "navpoint") continue;
    const labelNode = findFirst(ch, "text");
    const contentNode = ch.children.find(
      (c): c is XmlNode => isXmlNode(c) && c.localName === "content",
    );
    const title = labelNode ? getText(labelNode).replace(/\s+/g, " ").trim() : "";
    const src = contentNode ? (getAttr(contentNode, "src") ?? "") : "";
    if (title && src) {
      out.push({
        absPath: resolveZipPath(ncxBasePath, src),
        title,
        level,
      });
    }
    collectNcxEntries(ch, ncxBasePath, Math.min(3, level + 1), out);
  }
}

/** 解析 EPUB 二进制字节流，按章懒加载 Markdown */
export async function parseEpub(bytes: Uint8Array, fallbackTitle: string): Promise<ParsedEbook> {
  const zip = openZip(bytes);
  const blobUrls: string[] = [];
  const imageUrlCache = new Map<string, string>();

  // 1. 定位 OPF 文件路径
  let opfPath = "";
  if (zip.has("META-INF/container.xml")) {
    const containerXml = await zip.extractText("META-INF/container.xml");
    const containerTree = parseXmlTree(containerXml);
    const rootfile = findFirst(containerTree, "rootfile");
    opfPath = rootfile ? (getAttr(rootfile, "full-path") ?? "") : "";
  }
  if (!opfPath) {
    opfPath = zip.listEntries().find((p) => p.toLowerCase().endsWith(".opf")) ?? "";
  }
  if (!opfPath) {
    throw new Error("无效的 EPUB 文件：未找到 OPF 书籍清单");
  }

  // 2. 解析 OPF 元数据 / manifest / spine
  const opfXml = await zip.extractText(opfPath);
  const opfTree = parseXmlTree(opfXml);

  const metaNode = findFirst(opfTree, "metadata");
  const titleNode = metaNode ? findFirst(metaNode, "title") : findFirst(opfTree, "title");
  const creatorNode = metaNode ? findFirst(metaNode, "creator") : findFirst(opfTree, "creator");
  const title = (titleNode ? getText(titleNode).replace(/\s+/g, " ").trim() : "") || fallbackTitle;
  const author = creatorNode ? getText(creatorNode).replace(/\s+/g, " ").trim() : undefined;

  const manifestMap = new Map<string, ManifestItem>();
  let navItem: ManifestItem | undefined;
  let ncxItem: ManifestItem | undefined;

  const manifestNode = findFirst(opfTree, "manifest");
  for (const item of manifestNode ? findAll(manifestNode, "item") : []) {
    const id = getAttr(item, "id") ?? "";
    const href = getAttr(item, "href") ?? "";
    const mediaType = (getAttr(item, "media-type") ?? "").toLowerCase();
    const properties = (getAttr(item, "properties") ?? "").toLowerCase();
    if (!id || !href) continue;
    const mi: ManifestItem = {
      id,
      href,
      absPath: resolveZipPath(opfPath, href),
      mediaType,
      properties,
    };
    manifestMap.set(id, mi);
    if (properties.split(/\s+/).includes("nav")) navItem = mi;
    if (mediaType === "application/x-dtbncx+xml" || href.toLowerCase().endsWith(".ncx")) {
      ncxItem = mi;
    }
  }

  const spineNode = findFirst(opfTree, "spine");
  if (!ncxItem && spineNode) {
    const tocId = getAttr(spineNode, "toc");
    if (tocId) ncxItem = manifestMap.get(tocId);
  }

  const spineItems: ManifestItem[] = [];
  for (const itemref of spineNode ? findAll(spineNode, "itemref") : []) {
    const idref = getAttr(itemref, "idref") ?? "";
    const linear = (getAttr(itemref, "linear") ?? "yes").toLowerCase();
    if (linear === "no") continue;
    const mi = manifestMap.get(idref);
    if (mi && zip.has(mi.absPath)) {
      spineItems.push(mi);
    }
  }
  if (spineItems.length === 0) {
    // 兜底：收集所有 XHTML 条目
    for (const mi of manifestMap.values()) {
      if (/xhtml|html/.test(mi.mediaType) && zip.has(mi.absPath)) {
        spineItems.push(mi);
      }
    }
  }
  if (spineItems.length === 0) {
    throw new Error("EPUB 中未找到可阅读的章节内容");
  }

  // 3. 解析目录（优先 EPUB3 nav，其次 EPUB2 NCX）
  const tocByPath = new Map<string, TocEntry>();
  if (navItem && zip.has(navItem.absPath)) {
    try {
      const navTree = parseXmlTree(await zip.extractText(navItem.absPath));
      const navs = findAll(navTree, "nav");
      const tocNav =
        navs.find((n) => (getAttr(n, "type") ?? "").toLowerCase().includes("toc")) ?? navs[0];
      const ol = tocNav ? findFirst(tocNav, "ol") : null;
      if (ol) {
        const list: TocEntry[] = [];
        collectNavEntries(ol, navItem.absPath, 1, list);
        for (const t of list) {
          const key = t.absPath.toLowerCase();
          if (!tocByPath.has(key)) tocByPath.set(key, t);
        }
      }
    } catch {
      /* 忽略损坏导航 */
    }
  }
  if (tocByPath.size === 0 && ncxItem && zip.has(ncxItem.absPath)) {
    try {
      const ncxTree = parseXmlTree(await zip.extractText(ncxItem.absPath));
      const navMap = findFirst(ncxTree, "navmap");
      if (navMap) {
        const list: TocEntry[] = [];
        collectNcxEntries(navMap, ncxItem.absPath, 1, list);
        for (const t of list) {
          const key = t.absPath.toLowerCase();
          if (!tocByPath.has(key)) tocByPath.set(key, t);
        }
      }
    } catch {
      /* 忽略损坏 NCX */
    }
  }

  const chapters: EbookChapter[] = spineItems.map((si, idx) => {
    const hit = tocByPath.get(si.absPath.toLowerCase());
    const fallbackName = si.absPath.split("/").pop()?.replace(/\.[^.]+$/, "") || `Chapter ${idx + 1}`;
    return {
      id: `ebook-ch-${idx}`,
      title: hit?.title || fallbackName,
      level: hit?.level || 1,
    };
  });

  async function resolveChapterImage(chapterPath: string, rawUrl: string): Promise<string> {
    if (!rawUrl || /^(https?:|data:|blob:)/i.test(rawUrl.trim())) {
      return rawUrl;
    }
    const zipTarget = resolveZipPath(chapterPath, rawUrl);
    if (!zip.has(zipTarget)) return "";
    const cacheKey = zipTarget.toLowerCase();
    const cached = imageUrlCache.get(cacheKey);
    if (cached) return cached;
    try {
      const imgBytes = await zip.extractBytes(zipTarget);
      const mime = guessMimeFromPath(zipTarget, imgBytes);
      const url = bytesToObjectUrlOrDataUrl(imgBytes, mime, blobUrls);
      imageUrlCache.set(cacheKey, url);
      return url;
    } catch {
      return "";
    }
  }

  return {
    format: "EPUB",
    title,
    author,
    chapters,
    async loadChapterMarkdown(index: number) {
      const clamped = Math.max(0, Math.min(spineItems.length - 1, index));
      const item = spineItems[clamped];
      const rawHtml = await zip.extractText(item.absPath);
      const md = await htmlToCleanMarkdown(rawHtml, {
        resolveUrl: (u) => resolveChapterImage(item.absPath, u),
      });
      const chTitle = chapters[clamped]?.title ?? "";
      if (!md.trim()) {
        return chTitle ? `# ${chTitle}\n\n*（本节无文本内容）*` : "*（本节无文本内容）*";
      }
      if (chTitle && !/^#{1,3}\s+/.test(md.trimStart())) {
        return `# ${chTitle}\n\n${md}`;
      }
      return md;
    },
    dispose() {
      if (typeof URL !== "undefined" && typeof URL.revokeObjectURL === "function") {
        for (const u of blobUrls) {
          try {
            URL.revokeObjectURL(u);
          } catch {
            /* ignore */
          }
        }
      }
      blobUrls.length = 0;
      imageUrlCache.clear();
    },
  };
}
