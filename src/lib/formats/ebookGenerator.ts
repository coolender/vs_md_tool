/**
 * 零依赖 TXT / Markdown → MOBI (Mobi 6) & EPUB (EPUB 2+3 双兼容) 电子书生成引擎。
 * - 输出统一标准化为无乱码 UTF-8（MOBI codepage = 65001，EPUB UTF-8 XHTML）
 * - MOBI：UTF-8 字符边界安全的 ≤ 4096 字节切块、3 字节哈希加速 PalmDOC LZ77、
 *         两遍等宽 10 字节 filepos 目录回填、EXTH 元数据/封面与 FLIS/FCIS/EOF 尾记录
 * - EPUB：首条未压缩 STORE mimetype（规范要求）、同时生成 EPUB3 nav.xhtml 与 EPUB2 toc.ncx
 */

import { bytesToBase64, detectImageMime } from "./encoding.ts";
import { isTauri } from "../tauri/fs.ts";

export type ChapterSplitMode = "smart" | "novel-strict" | "markdown" | "custom-regex";

export interface ChapterSplitOptions {
  mode: ChapterSplitMode;
  customRegex?: string;
  cleanSpaces?: boolean;
  unwrapHardWraps?: boolean;
  maxChapterChars?: number;
}

export interface GeneratedChapter {
  title: string;
  paragraphs: string[];
  /** 是否保留 Markdown 简易行内/块级结构（Markdown 分章或源文件为 .md 时） */
  isMarkdown?: boolean;
  rawText: string;
}

export interface EbookBuildInput {
  title: string;
  author?: string;
  publisher?: string;
  language?: string;
  chapters: GeneratedChapter[];
  includeToc?: boolean;
  firstLineIndent?: boolean;
  compress?: boolean;
  coverBytes?: Uint8Array | null;
  coverMime?: string;
}

const NOVEL_STRICT_RE =
  /^(?:第[零一二三四五六七八九十百千万两〇0-9]+[章回节卷集部篇话](?:[\s:：、.\-—·].*)?|(?:序章|序言|序幕|楔子|引子|前言|自序|导读|尾声|后记|番外|附录|结语|跋)(?:[\s:：、.\-—·].*)?|(?:Chapter|Part|Book|Volume|Section|Prologue|Epilogue|Preface)\s+(?:[0-9]+|[IVXLCDM]+)?(?:[\s:：.\-—].*)?)$/i;

const MD_HEADING_RE = /^(#{1,3})\s+(.+?)\s*#*$/;
const SENTENCE_END_RE = /[。！？…”』」.!?;:：]$/;
const LIST_OR_QUOTE_RE = /^(?:[-*+]|\d+\.|>|```|~~~|\|)/;

function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** 从文件名与正文前 40 行智能推断书名与作者 */
export function inferBookMeta(
  fileName: string,
  sampleText: string,
): { title: string; author: string } {
  let title = fileName.replace(/\.[^.]+$/, "").trim();
  let author = "";

  // 从文件名如 "《三体》作者：刘慈欣" 或 "三体 - 刘慈欣" 拆解
  const fnBookMatch = title.match(/《([^》]+)》/);
  if (fnBookMatch) {
    title = fnBookMatch[1].trim();
  }
  const fnAuthorMatch =
    fileName.match(/作者[：:\s]+([^\s.()（）[\]【】]+)/) ??
    fileName.replace(/\.[^.]+$/, "").match(/\s[-—_]\s*([^\s\-—_]+)$/);
  if (fnAuthorMatch && fnAuthorMatch[1]) {
    author = fnAuthorMatch[1].trim();
  }

  const headLines = sampleText
    .replace(/\r\n/g, "\n")
    .split("\n")
    .slice(0, 40)
    .map((l) => l.trim())
    .filter(Boolean);

  for (const line of headLines) {
    if (!author) {
      const am = line.match(/^(?:作\s*者|著|Author)\s*[：:]\s*([^\s，,。；;]{1,30})/i);
      if (am && am[1]) author = am[1].trim();
    }
    const tm = line.match(/^(?:书\s*名|标\s*题|Title)\s*[：:]\s*《?([^》\n]{1,50})》?/i);
    if (tm && tm[1]) title = tm[1].trim();
    const h1 = line.match(/^#\s+(.+)$/);
    if (h1 && h1[1] && (!title || title === "untitled")) title = h1[1].trim();
  }

  return {
    title: title || "未命名电子书",
    author,
  };
}

/** 清洗段落：去除段首杂乱空格、可选合并老式硬折行 */
function normalizeBodyToParagraphs(
  body: string,
  opts: { cleanSpaces: boolean; unwrapHardWraps: boolean; isMarkdown: boolean },
): string[] {
  const lines = body.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  const out: string[] = [];
  let inFence = false;
  let fenceBuf: string[] = [];

  const flushFence = () => {
    if (fenceBuf.length > 0) {
      out.push(fenceBuf.join("\n"));
      fenceBuf = [];
    }
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (opts.isMarkdown && /^(`{3,}|~{3,})/.test(trimmed)) {
      if (inFence) {
        fenceBuf.push(rawLine);
        flushFence();
        inFence = false;
      } else {
        inFence = true;
        fenceBuf = [rawLine];
      }
      continue;
    }
    if (inFence) {
      fenceBuf.push(rawLine);
      continue;
    }

    if (!trimmed) {
      continue;
    }
    const cleaned = opts.cleanSpaces
      ? rawLine.replace(/^[\u3000 \t]+/, "").trimEnd()
      : rawLine.trimEnd();

    if (
      opts.unwrapHardWraps &&
      out.length > 0 &&
      !LIST_OR_QUOTE_RE.test(trimmed) &&
      !LIST_OR_QUOTE_RE.test(out[out.length - 1].trim()) &&
      !MD_HEADING_RE.test(trimmed) &&
      !MD_HEADING_RE.test(out[out.length - 1].trim())
    ) {
      const prev = out[out.length - 1];
      if (!SENTENCE_END_RE.test(prev) && prev.length >= 24 && prev.length <= 90) {
        const joiner =
          /[A-Za-z0-9]$/.test(prev) && /^[A-Za-z0-9]/.test(cleaned) ? " " : "";
        out[out.length - 1] = prev + joiner + cleaned;
        continue;
      }
    }
    out.push(cleaned);
  }
  if (inFence) flushFence();
  return out;
}

function chunkLongChapter(
  title: string,
  paragraphs: string[],
  rawText: string,
  isMarkdown: boolean,
  maxChars: number,
): GeneratedChapter[] {
  if (!maxChars || maxChars <= 0) {
    return [{ title, paragraphs, isMarkdown, rawText }];
  }
  const totalLen = paragraphs.reduce((s, p) => s + p.length, 0);
  if (totalLen <= maxChars * 1.25 || paragraphs.length <= 1) {
    return [{ title, paragraphs, isMarkdown, rawText }];
  }

  const out: GeneratedChapter[] = [];
  let buf: string[] = [];
  let bufLen = 0;
  let part = 1;
  for (const p of paragraphs) {
    if (buf.length > 0 && bufLen + p.length > maxChars) {
      out.push({
        title: `${title} (${part++})`,
        paragraphs: buf,
        isMarkdown,
        rawText: buf.join("\n\n"),
      });
      buf = [];
      bufLen = 0;
    }
    buf.push(p);
    bufLen += p.length;
  }
  if (buf.length > 0) {
    out.push({
      title: part === 1 ? title : `${title} (${part})`,
      paragraphs: buf,
      isMarkdown,
      rawText: buf.join("\n\n"),
    });
  }
  return out;
}

/** 根据所选分章预设或自定义正则将文本切分为干净章节 */
export function splitTextIntoChapters(
  rawText: string,
  opts: ChapterSplitOptions,
  fallbackTitle = "正文",
  sourceIsMarkdown = false,
): { chapters: GeneratedChapter[]; regexError: string } {
  const norm = rawText.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = norm.split("\n");
  const cleanSpaces = opts.cleanSpaces ?? true;
  const unwrapHardWraps = opts.unwrapHardWraps ?? false;
  const maxChapterChars = opts.maxChapterChars ?? 16000;
  const isMarkdown = sourceIsMarkdown || opts.mode === "markdown";

  let regexError = "";
  let customRe: RegExp | null = null;
  if (opts.mode === "custom-regex" && opts.customRegex?.trim()) {
    try {
      customRe = new RegExp(opts.customRegex.trim());
    } catch (e) {
      regexError = `正则语法错误：${String(e)}`;
    }
  }

  const hits: { title: string; lineIdx: number }[] = [];
  let inFence = false;
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (isMarkdown && /^(`{3,}|~{3,})/.test(trimmed)) {
      inFence = !inFence;
      continue;
    }
    if (inFence || !trimmed || trimmed.length > 84) continue;

    let matchedTitle: string | null = null;
    if (opts.mode === "markdown") {
      const hm = trimmed.match(MD_HEADING_RE);
      if (hm) matchedTitle = hm[2].trim();
    } else if (opts.mode === "novel-strict") {
      const endsPunct = /[。！？…”』」]$/.test(trimmed);
      if (!endsPunct && NOVEL_STRICT_RE.test(trimmed)) matchedTitle = trimmed;
    } else if (opts.mode === "custom-regex") {
      if (customRe && customRe.test(trimmed)) matchedTitle = trimmed;
    } else {
      // smart：同时识别 Markdown 标题与中英文章回
      const hm = trimmed.match(MD_HEADING_RE);
      if (hm) {
        matchedTitle = hm[2].trim();
      } else {
        const endsPunct = /[。！？…”』」]$/.test(trimmed);
        const prevEmpty = i === 0 || lines[i - 1].trim() === "";
        const nextEmpty = i === lines.length - 1 || lines[i + 1].trim() === "";
        if (!endsPunct && NOVEL_STRICT_RE.test(trimmed) && (prevEmpty || nextEmpty || trimmed.length <= 36)) {
          matchedTitle = trimmed;
        }
      }
    }

    if (matchedTitle) {
      hits.push({ title: matchedTitle, lineIdx: i });
    }
  }

  const rawChapters: GeneratedChapter[] = [];
  if (hits.length > 0) {
    const preambleBody = lines.slice(0, hits[0].lineIdx).join("\n").trim();
    if (preambleBody.length >= 20) {
      const paras = normalizeBodyToParagraphs(preambleBody, {
        cleanSpaces,
        unwrapHardWraps,
        isMarkdown,
      });
      if (paras.length > 0) {
        rawChapters.push({
          title: "导言 / 简介",
          paragraphs: paras,
          isMarkdown,
          rawText: preambleBody,
        });
      }
    }

    for (let i = 0; i < hits.length; i++) {
      const h = hits[i];
      const nextLine = i + 1 < hits.length ? hits[i + 1].lineIdx : lines.length;
      const body = lines.slice(h.lineIdx + 1, nextLine).join("\n").trim();
      const paras = normalizeBodyToParagraphs(body, {
        cleanSpaces,
        unwrapHardWraps,
        isMarkdown,
      });
      rawChapters.push({
        title: h.title,
        paragraphs: paras,
        isMarkdown,
        rawText: body,
      });
    }
  } else {
    const paras = normalizeBodyToParagraphs(norm, {
      cleanSpaces,
      unwrapHardWraps,
      isMarkdown,
    });
    const chunks = chunkLongChapter(fallbackTitle, paras, norm, isMarkdown, maxChapterChars);
    return { chapters: chunks.length > 0 ? chunks : [{ title: fallbackTitle, paragraphs: [], isMarkdown, rawText: "" }], regexError };
  }

  const finalChapters: GeneratedChapter[] = [];
  for (const ch of rawChapters) {
    if (maxChapterChars > 0 && ch.rawText.length > maxChapterChars * 1.25) {
      finalChapters.push(
        ...chunkLongChapter(ch.title, ch.paragraphs, ch.rawText, Boolean(ch.isMarkdown), maxChapterChars),
      );
    } else {
      finalChapters.push(ch);
    }
  }

  return { chapters: finalChapters, regexError };
}

/** 轻量行内 Markdown → 安全 XHTML/HTML（用于 .md 转电子书） */
function renderInlineToXhtml(text: string, isMarkdown: boolean): string {
  if (!isMarkdown) return escapeXml(text);
  let s = escapeXml(text);
  s = s.replace(/`([^`]+)`/g, "<code>$1</code>");
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/\*([^*]+)\*/g, "<em>$1</em>");
  s = s.replace(/~~([^~]+)~~/g, "<del>$1</del>");
  s = s.replace(/==([^=]+)==/g, "<mark>$1</mark>");
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2">$1</a>');
  return s;
}

function renderParagraphsToHtml(
  paragraphs: string[],
  isMarkdown: boolean,
  firstLineIndent: boolean,
  xhtml: boolean,
): string {
  const parts: string[] = [];
  const pStyleAttr =
    !xhtml && firstLineIndent
      ? ' style="text-indent:2em;margin:0.4em 0;"'
      : "";
  const pClassAttr = xhtml && firstLineIndent ? ' class="indent"' : "";

  for (const p of paragraphs) {
    const trimmed = p.trim();
    if (!trimmed) continue;
    if (isMarkdown && /^(`{3,}|~{3,})/.test(trimmed)) {
      const codeLines = trimmed.split("\n");
      const body = codeLines.slice(1, codeLines[codeLines.length - 1].trim().startsWith("`") || codeLines[codeLines.length - 1].trim().startsWith("~") ? -1 : undefined).join("\n");
      parts.push(`<pre><code>${escapeXml(body)}</code></pre>`);
      continue;
    }
    if (isMarkdown && /^#{1,4}\s+/.test(trimmed)) {
      const hm = trimmed.match(/^(#{1,4})\s+(.+)$/);
      if (hm) {
        const lv = Math.min(4, Math.max(2, hm[1].length));
        parts.push(`<h${lv}>${renderInlineToXhtml(hm[2], true)}</h${lv}>`);
        continue;
      }
    }
    if (isMarkdown && /^>\s?/.test(trimmed)) {
      parts.push(`<blockquote><p>${renderInlineToXhtml(trimmed.replace(/^>\s?/, ""), true)}</p></blockquote>`);
      continue;
    }
    parts.push(`<p${xhtml ? pClassAttr : pStyleAttr}>${renderInlineToXhtml(trimmed, isMarkdown)}</p>`);
  }
  return parts.join("\n");
}

/* ============================ 哈希加速 PalmDOC LZ77 ============================ */

/**
 * 3 字节滚动哈希加速的 PalmDOC LZ77 压缩器：
 * - 5 MB 文本可在数百毫秒内完成压缩
 * - 严格保证 dist ∈ [1, 2047]、len ∈ [3, 10] 与有效前缀编码
 */
export function compressPalmDocFast(src: Uint8Array): Uint8Array {
  const len = src.length;
  if (len === 0) return new Uint8Array(0);
  const out: number[] = [];
  const HASH_SIZE = 4096;
  const head = new Int32Array(HASH_SIZE).fill(-1);

  const hash3 = (pos: number): number =>
    (((src[pos] << 10) ^ (src[pos + 1] << 5) ^ src[pos + 2]) >>> 0) & (HASH_SIZE - 1);

  let i = 0;
  let litStart = -1;
  const flushLit = () => {
    if (litStart < 0) return;
    let p = litStart;
    while (p < i) {
      const count = Math.min(8, i - p);
      out.push(count);
      for (let k = 0; k < count; k++) out.push(src[p + k]);
      p += count;
    }
    litStart = -1;
  };

  while (i < len) {
    // 尝试 3..10 字节 LZ77 反向匹配
    if (i + 3 <= len) {
      const h = hash3(i);
      const cand = head[h];
      head[h] = i;
      if (cand >= 0 && i - cand >= 1 && i - cand <= 2047) {
        const maxLen = Math.min(10, len - i);
        let matchLen = 0;
        while (matchLen < maxLen && src[cand + matchLen] === src[i + matchLen]) {
          matchLen++;
        }
        if (matchLen >= 3) {
          flushLit();
          const dist = i - cand;
          const pair = 0x8000 | (dist << 3) | (matchLen - 3);
          out.push((pair >>> 8) & 0xff, pair & 0xff);
          for (let k = 1; k < matchLen && i + k + 3 <= len; k++) {
            head[hash3(i + k)] = i + k;
          }
          i += matchLen;
          continue;
        }
      }
    }

    const b = src[i];
    // 空格 + 0x40..0x7f 单字节压缩
    if (b === 0x20 && i + 1 < len && src[i + 1] >= 0x40 && src[i + 1] <= 0x7f) {
      flushLit();
      out.push(src[i + 1] ^ 0x80);
      i += 2;
      continue;
    }
    // ASCII 直接输出
    if (b === 0x00 || (b >= 0x09 && b <= 0x7f)) {
      flushLit();
      out.push(b);
      i++;
      continue;
    }
    // 0x01..0x08 与 >= 0x80（含 UTF-8 中文多字节）合并进 1..8 字面量块
    if (litStart < 0) litStart = i;
    i++;
    if (i - litStart >= 8) {
      flushLit();
    }
  }
  flushLit();
  return Uint8Array.from(out);
}

/** 按 UTF-8 字符边界切分 <= 4096 字节的文本记录（绝不劈开多字节中文） */
export function splitUtf8Records(htmlBytes: Uint8Array, maxBytes = 4096): Uint8Array[] {
  const chunks: Uint8Array[] = [];
  let pos = 0;
  while (pos < htmlBytes.length) {
    let end = Math.min(htmlBytes.length, pos + maxBytes);
    if (end < htmlBytes.length) {
      while (end > pos && (htmlBytes[end] & 0xc0) === 0x80) {
        end--;
      }
      if (end === pos) {
        end = Math.min(htmlBytes.length, pos + maxBytes);
      }
    }
    chunks.push(htmlBytes.subarray(pos, end));
    pos = end;
  }
  return chunks.length > 0 ? chunks : [new Uint8Array(0)];
}

function findByteSubsequence(haystack: Uint8Array, needle: Uint8Array, from = 0): number {
  const limit = haystack.length - needle.length;
  for (let i = from; i <= limit; i++) {
    let ok = true;
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) {
        ok = false;
        break;
      }
    }
    if (ok) return i;
  }
  return -1;
}

function pushExthStr(records: Uint8Array[], type: number, value: string, enc: TextEncoder) {
  if (!value) return;
  const valBytes = enc.encode(value);
  const rec = new Uint8Array(8 + valBytes.length);
  const dv = new DataView(rec.buffer);
  dv.setUint32(0, type, false);
  dv.setUint32(4, rec.length, false);
  rec.set(valBytes, 8);
  records.push(rec);
}

function pushExthU32(records: Uint8Array[], type: number, value: number) {
  const rec = new Uint8Array(12);
  const dv = new DataView(rec.buffer);
  dv.setUint32(0, type, false);
  dv.setUint32(4, 12, false);
  dv.setUint32(8, value >>> 0, false);
  records.push(rec);
}

function buildFlisRecord(): Uint8Array {
  const rec = new Uint8Array(36);
  rec.set([0x46, 0x4c, 0x49, 0x53], 0); // FLIS
  const dv = new DataView(rec.buffer);
  dv.setUint32(4, 8, false);
  dv.setUint16(8, 65, false);
  dv.setUint32(16, 0xffffffff, false);
  dv.setUint16(20, 1, false);
  dv.setUint16(22, 3, false);
  dv.setUint32(24, 3, false);
  dv.setUint32(28, 1, false);
  dv.setUint32(32, 0xffffffff, false);
  return rec;
}

function buildFcisRecord(textLength: number): Uint8Array {
  const rec = new Uint8Array(44);
  rec.set([0x46, 0x43, 0x49, 0x53], 0); // FCIS
  const dv = new DataView(rec.buffer);
  dv.setUint32(4, 20, false);
  dv.setUint32(8, 16, false);
  dv.setUint32(12, 1, false);
  dv.setUint32(16, 0, false);
  dv.setUint32(20, textLength >>> 0, false);
  dv.setUint32(24, 0, false);
  dv.setUint32(28, 32, false);
  dv.setUint32(32, 8, false);
  dv.setUint16(36, 1, false);
  dv.setUint16(38, 1, false);
  dv.setUint32(40, 0, false);
  return rec;
}

/** 生成硬件级兼容的无 DRM .mobi 二进制字节流 */
export function generateMobiBytes(book: EbookBuildInput): Uint8Array {
  const enc = new TextEncoder();
  const title = book.title.trim() || "未命名电子书";
  const author = (book.author ?? "").trim();
  const lang = book.language || "zh-CN";
  const includeToc = book.includeToc !== false && book.chapters.length > 1;
  const firstLineIndent = book.firstLineIndent ?? true;
  const compress = book.compress !== false;
  const hasCover = Boolean(book.coverBytes && book.coverBytes.length > 0);

  // 1. 拼装完整 HTML（第一遍插入等宽 10 字节 filepos 占位符）
  const htmlParts: string[] = [
    `<html><head><meta charset="utf-8"/><title>${escapeXml(title)}</title></head><body>`,
    `<div style="text-align:center;margin:2em 0;">`,
    `<h1>${escapeXml(title)}</h1>`,
    author ? `<p>${escapeXml(author)}</p>` : "",
    `</div>`,
    `<mbp:pagebreak/>`,
  ];

  if (includeToc) {
    htmlParts.push(`<div><h2>目录</h2>`);
    book.chapters.forEach((ch, idx) => {
      const token = `FP${String(idx).padStart(8, "0")}`;
      htmlParts.push(`<p><a filepos="${token}">${escapeXml(ch.title)}</a></p>`);
    });
    htmlParts.push(`</div><mbp:pagebreak/>`);
  }

  book.chapters.forEach((ch, idx) => {
    htmlParts.push(`<a id="ch_${idx}"></a>`);
    htmlParts.push(`<h1>${escapeXml(ch.title)}</h1>`);
    htmlParts.push(
      renderParagraphsToHtml(ch.paragraphs, Boolean(ch.isMarkdown), firstLineIndent, false),
    );
    if (idx < book.chapters.length - 1) {
      htmlParts.push(`<mbp:pagebreak/>`);
    }
  });
  htmlParts.push(`</body></html>`);

  const htmlBytes = enc.encode(htmlParts.filter(Boolean).join("\n"));

  // 2. 第二遍：计算每章精确 UTF-8 字节偏移并原位替换 10 字节 filepos 占位符
  if (includeToc) {
    let searchFrom = 0;
    for (let idx = 0; idx < book.chapters.length; idx++) {
      const anchor = enc.encode(`<a id="ch_${idx}"></a>`);
      const anchorOff = findByteSubsequence(htmlBytes, anchor, searchFrom);
      if (anchorOff < 0) continue;
      searchFrom = anchorOff + anchor.length;
      const token = enc.encode(`FP${String(idx).padStart(8, "0")}`);
      const tokPos = findByteSubsequence(htmlBytes, token, 0);
      if (tokPos >= 0) {
        const padded = enc.encode(String(anchorOff).padStart(10, "0"));
        htmlBytes.set(padded, tokPos);
      }
    }
  }

  // 3. UTF-8 安全切块（<= 4096 字节）并可选 PalmDOC LZ77 压缩
  const rawChunks = splitUtf8Records(htmlBytes, 4096);
  const textRecords = rawChunks.map((chunk) =>
    compress ? compressPalmDocFast(chunk) : chunk,
  );

  // 4. 构建 Record 0（PalmDOC 16B + MOBI 232B + EXTH + FullName）
  const exthRecords: Uint8Array[] = [];
  if (author) pushExthStr(exthRecords, 100, author, enc);
  pushExthStr(exthRecords, 101, book.publisher || "VsMReader", enc);
  pushExthStr(exthRecords, 106, new Date().toISOString().slice(0, 10), enc);
  pushExthStr(exthRecords, 503, title, enc);
  pushExthStr(exthRecords, 524, lang, enc);
  if (hasCover) {
    pushExthU32(exthRecords, 201, 0); // CoverOffset
    pushExthU32(exthRecords, 202, 0); // ThumbOffset
  }

  const exthBodyLen = exthRecords.reduce((s, r) => s + r.length, 0);
  const exthPad = (4 - ((12 + exthBodyLen) % 4)) % 4;
  const exthTotalLen = 12 + exthBodyLen + exthPad;

  const titleBytes = enc.encode(title);
  const mobiHeaderLen = 232;
  const nameOffset = 16 + mobiHeaderLen + exthTotalLen;
  const namePad = 2 + ((4 - ((titleBytes.length + 2) % 4)) % 4);
  const rec0 = new Uint8Array(nameOffset + titleBytes.length + namePad);
  const r0 = new DataView(rec0.buffer);

  const firstNonBookIndex = 1 + textRecords.length;
  const firstImageIndex = hasCover ? firstNonBookIndex : 0xffffffff;
  const flisRecIdx = firstNonBookIndex + (hasCover ? 1 : 0);
  const fcisRecIdx = flisRecIdx + 1;

  // PalmDOC header
  r0.setUint16(0, compress ? 2 : 1, false);
  r0.setUint32(4, htmlBytes.length >>> 0, false); // 未压缩总长度
  r0.setUint16(8, textRecords.length, false);
  r0.setUint16(10, 4096, false);
  r0.setUint16(12, 0, false); // 无 DRM

  // MOBI header
  rec0.set(enc.encode("MOBI"), 16);
  r0.setUint32(20, mobiHeaderLen, false);
  r0.setUint32(24, 2, false); // BOOK
  r0.setUint32(28, 65001, false); // UTF-8
  r0.setUint32(32, (Date.now() & 0x7fffffff) >>> 0, false);
  r0.setUint32(36, 6, false); // MOBI 6

  // 未使用索引槽全部填 0xFFFFFFFF（防止真机 Kindle 误读）
  for (let off = 40; off < 80; off += 4) {
    r0.setUint32(off, 0xffffffff, false);
  }
  r0.setUint32(80, firstNonBookIndex, false);
  r0.setUint32(84, nameOffset, false);
  r0.setUint32(88, titleBytes.length, false);
  r0.setUint32(92, /^zh/i.test(lang) ? 0x0804 : 0x0409, false);
  r0.setUint32(104, 6, false); // min version
  r0.setUint32(108, firstImageIndex, false);
  // Huffman 字段未使用置 0xFFFFFFFF
  for (let off = 112; off < 128; off += 4) {
    r0.setUint32(off, 0xffffffff, false);
  }
  r0.setUint32(128, 0x40, false); // EXTH flag
  // DRM 槽位严格置 0xFFFFFFFF
  r0.setUint32(168, 0xffffffff, false);
  r0.setUint32(172, 0xffffffff, false);
  r0.setUint32(176, 0, false);
  r0.setUint32(180, 0, false);

  r0.setUint16(192, 1, false); // first content record
  r0.setUint16(194, firstNonBookIndex - 1 + (hasCover ? 1 : 0), false); // last content record
  r0.setUint32(196, 1, false);
  r0.setUint32(200, fcisRecIdx, false);
  r0.setUint32(204, 1, false);
  r0.setUint32(208, flisRecIdx, false);
  r0.setUint32(212, 1, false);
  r0.setUint32(224, 0xffffffff, false);
  r0.setUint32(232, 0xffffffff, false);
  r0.setUint32(236, 0xffffffff, false);
  r0.setUint16(242, 0, false); // extra_data_flags = 0

  // EXTH
  const exthStart = 16 + mobiHeaderLen;
  rec0.set(enc.encode("EXTH"), exthStart);
  r0.setUint32(exthStart + 4, exthTotalLen, false);
  r0.setUint32(exthStart + 8, exthRecords.length, false);
  let ep = exthStart + 12;
  for (const r of exthRecords) {
    rec0.set(r, ep);
    ep += r.length;
  }
  rec0.set(titleBytes, nameOffset);

  // 5. 组装所有 Record 与 PalmDB 文件头
  const allRecords: Uint8Array[] = [rec0, ...textRecords];
  if (hasCover && book.coverBytes) allRecords.push(book.coverBytes);
  allRecords.push(
    buildFlisRecord(),
    buildFcisRecord(htmlBytes.length),
    Uint8Array.from([0xe9, 0x8e, 0x0d, 0x0a]), // EOF
  );

  const nowPalmEpoch = Math.floor(Date.now() / 1000) + 2082844800;
  const headerSize = 78 + allRecords.length * 8 + 2;
  const totalSize = headerSize + allRecords.reduce((s, r) => s + r.length, 0);
  const out = new Uint8Array(totalSize);
  const dv = new DataView(out.buffer);

  // PalmDB name (32 bytes, ASCII-safe fallback)
  const pdbName = enc.encode(title).subarray(0, 31);
  out.set(pdbName, 0);
  dv.setUint32(36, nowPalmEpoch >>> 0, false);
  dv.setUint32(40, nowPalmEpoch >>> 0, false);
  out.set(enc.encode("BOOKMOBI"), 60);
  dv.setUint32(72, allRecords.length * 2 + 1, false);
  dv.setUint16(76, allRecords.length, false);

  let dataOff = headerSize;
  for (let i = 0; i < allRecords.length; i++) {
    dv.setUint32(78 + i * 8, dataOff, false);
    dv.setUint32(78 + i * 8 + 4, (i * 2) & 0x00ffffff, false);
    out.set(allRecords[i], dataOff);
    dataOff += allRecords[i].length;
  }
  return out;
}

/* ============================ 标准 EPUB 2+3 双兼容生成器 ============================ */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

async function deflateRaw(input: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream === "undefined") return null;
  try {
    const cs = new CompressionStream("deflate-raw");
    const writer = cs.writable.getWriter();
    const copy = input.slice();
    const [, buf] = await Promise.all([
      writer.write(copy).then(() => writer.close()),
      new Response(cs.readable).arrayBuffer(),
    ]);
    return new Uint8Array(buf);
  } catch {
    return null;
  }
}

async function buildEpubZip(
  entries: { name: string; data: Uint8Array; storeOnly?: boolean }[],
): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const e of entries) {
    const nameBytes = enc.encode(e.name);
    const crc = crc32(e.data);
    let method = 0;
    let payload = e.data;
    if (!e.storeOnly && e.data.length > 64) {
      const deflated = await deflateRaw(e.data);
      if (deflated && deflated.length < e.data.length) {
        method = 8;
        payload = deflated;
      }
    }

    const lfh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lfh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8
    lv.setUint16(8, method, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, payload.length, true);
    lv.setUint32(22, e.data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lfh.set(nameBytes, 30);
    localParts.push(lfh, payload);

    const cdh = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cdh.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, method, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, payload.length, true);
    cv.setUint32(24, e.data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    cdh.set(nameBytes, 46);
    centralParts.push(cdh);

    offset += lfh.length + payload.length;
  }

  let cdSize = 0;
  for (const c of centralParts) cdSize += c.length;

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);

  const all = [...localParts, ...centralParts, eocd];
  const total = all.reduce((s, a) => s + a.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const a of all) {
    out.set(a, pos);
    pos += a.length;
  }
  return out;
}

/** 生成符合 EPUB 3.0 + EPUB 2 NCX 双兼容规范的 .epub 字节流 */
export async function generateEpubBytes(book: EbookBuildInput): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const title = book.title.trim() || "未命名电子书";
  const author = (book.author ?? "").trim();
  const lang = book.language || "zh-CN";
  const uid = `urn:vsmreader:${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const modified = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const firstLineIndent = book.firstLineIndent ?? true;

  const entries: { name: string; data: Uint8Array; storeOnly?: boolean }[] = [
    // EPUB 规范铁律：mimetype 必须为第 1 个条目且 STORE 无压缩、无 extra 字段
    { name: "mimetype", data: enc.encode("application/epub+zip"), storeOnly: true },
    {
      name: "META-INF/container.xml",
      data: enc.encode(`<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`),
    },
  ];

  const css = `body { font-family: serif; line-height: 1.75; margin: 1.2em; color: #1f2328; }
h1, h2, h3 { line-height: 1.35; margin: 1.2em 0 0.7em; }
p { margin: 0.45em 0; }
p.indent { text-indent: 2em; }
pre { background: #f6f8fa; padding: 0.7em; overflow-x: auto; border-radius: 4px; font-size: 0.9em; }
blockquote { border-left: 3px solid #d0d7de; padding-left: 0.9em; color: #57606a; margin: 0.8em 0; }
.cover-page { text-align: center; margin: 0; padding: 0; }
.cover-page img { max-width: 100%; max-height: 100vh; }
`;
  entries.push({ name: "OEBPS/styles.css", data: enc.encode(css) });

  const manifestItems: string[] = [
    `<item id="css" href="styles.css" media-type="text/css"/>`,
    `<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>`,
    `<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>`,
  ];
  const spineItems: string[] = [];

  if (book.coverBytes && book.coverBytes.length > 0) {
    const mime = book.coverMime || detectImageMime(book.coverBytes, "image/png");
    const ext = mime === "image/jpeg" ? "jpg" : mime === "image/webp" ? "webp" : mime === "image/gif" ? "gif" : "png";
    const imgRel = `images/cover.${ext}`;
    entries.push({ name: `OEBPS/${imgRel}`, data: book.coverBytes, storeOnly: true });
    manifestItems.push(`<item id="cover-img" href="${imgRel}" media-type="${mime}" properties="cover-image"/>`);
    manifestItems.push(`<item id="cover-page" href="cover.xhtml" media-type="application/xhtml+xml"/>`);
    spineItems.push(`<itemref idref="cover-page"/>`);
    entries.push({
      name: "OEBPS/cover.xhtml",
      data: enc.encode(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="${escapeXml(lang)}">
<head><meta charset="utf-8"/><title>${escapeXml(title)}</title><link rel="stylesheet" href="styles.css"/></head>
<body class="cover-page"><img src="${imgRel}" alt="${escapeXml(title)}"/></body>
</html>`),
    });
  }

  const navLis: string[] = [];
  const ncxPoints: string[] = [];

  book.chapters.forEach((ch, idx) => {
    const id = `ch_${String(idx + 1).padStart(4, "0")}`;
    const rel = `text/${id}.xhtml`;
    manifestItems.push(`<item id="${id}" href="${rel}" media-type="application/xhtml+xml"/>`);
    spineItems.push(`<itemref idref="${id}"/>`);
    navLis.push(`<li><a href="${rel}">${escapeXml(ch.title)}</a></li>`);
    ncxPoints.push(
      `<navPoint id="np_${idx + 1}" playOrder="${idx + 1}"><navLabel><text>${escapeXml(ch.title)}</text></navLabel><content src="${rel}"/></navPoint>`,
    );

    const bodyHtml = renderParagraphsToHtml(
      ch.paragraphs,
      Boolean(ch.isMarkdown),
      firstLineIndent,
      true,
    );
    const xhtml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="${escapeXml(lang)}">
<head><meta charset="utf-8"/><title>${escapeXml(ch.title)}</title><link rel="stylesheet" href="../styles.css"/></head>
<body>
<h1>${escapeXml(ch.title)}</h1>
${bodyHtml}
</body>
</html>`;
    entries.push({ name: `OEBPS/${rel}`, data: enc.encode(xhtml) });
  });

  const navXhtml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${escapeXml(lang)}">
<head><meta charset="utf-8"/><title>目录</title><link rel="stylesheet" href="styles.css"/></head>
<body>
<nav epub:type="toc" id="toc"><h1>目录</h1><ol>${navLis.join("\n")}</ol></nav>
</body>
</html>`;
  entries.push({ name: "OEBPS/nav.xhtml", data: enc.encode(navXhtml) });

  const ncxXml = `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head><meta name="dtb:uid" content="${escapeXml(uid)}"/></head>
  <docTitle><text>${escapeXml(title)}</text></docTitle>
  <navMap>${ncxPoints.join("\n")}</navMap>
</ncx>`;
  entries.push({ name: "OEBPS/toc.ncx", data: enc.encode(ncxXml) });

  const opfXml = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="uid">${escapeXml(uid)}</dc:identifier>
    <dc:title>${escapeXml(title)}</dc:title>
    <dc:language>${escapeXml(lang)}</dc:language>
    ${author ? `<dc:creator>${escapeXml(author)}</dc:creator>` : ""}
    <dc:publisher>${escapeXml(book.publisher || "VsMReader")}</dc:publisher>
    <meta property="dcterms:modified">${modified}</meta>
  </metadata>
  <manifest>${manifestItems.join("\n    ")}</manifest>
  <spine toc="ncx">${spineItems.join("\n    ")}</spine>
</package>`;
  entries.push({ name: "OEBPS/content.opf", data: enc.encode(opfXml) });

  return buildEpubZip(entries);
}

/** 保存生成的电子书文件（桌面端走 Base64 原子写盘，浏览器回退 Blob 下载） */
export async function saveGeneratedEbookFile(
  bytes: Uint8Array,
  suggestedTitle: string,
  ext: "mobi" | "epub",
): Promise<string | null> {
  const safeBase =
    suggestedTitle
      .replace(/[<>:"/\\|?*\x00-\x1f]+/g, "_")
      .trim()
      .slice(0, 72) || "ebook";
  const fileName = `${safeBase}.${ext}`;

  if (isTauri) {
    const { save } = await import("@tauri-apps/plugin-dialog");
    const { invoke } = await import("@tauri-apps/api/core");
    const target = await save({
      defaultPath: fileName,
      filters: [
        ext === "mobi"
          ? { name: "MOBI E-Book", extensions: ["mobi"] }
          : { name: "EPUB E-Book", extensions: ["epub"] },
      ],
    });
    if (!target) return null;
    await invoke<string>("write_binary_file_base64", {
      path: target,
      dataBase64: bytesToBase64(bytes),
    });
    return target;
  }

  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const mime = ext === "mobi" ? "application/x-mobipocket-ebook" : "application/epub+zip";
  const blob = new Blob([copy.buffer], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
  return fileName;
}
