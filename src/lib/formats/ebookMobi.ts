/**
 * 零依赖 MOBI (Mobi 6) / AZW3 (KF8) 电子书解析器。
 * - 解析 PalmDB 容器与 Record 偏移表
 * - 严格拦截 DRM 加密书籍（encryption_type != 0）
 * - 支持 PalmDOC LZ77 解压 + extraDataFlags 尾部字节剥离 + EXTH 作者/KF8 分区探测
 * - 先合并全部文本记录字节再统一解码，彻底杜绝 UTF-8 中文跨 4096 字节边界乱码
 */

import { bytesToObjectUrlOrDataUrl, decodeSmartText, decodeWithLabel, detectImageMime } from "./encoding.ts";
import { findFirst, getText, htmlToCleanMarkdown, parseXmlTree } from "./xmlHelper.ts";
import type { EbookChapter, ParsedEbook } from "./ebookTxt.ts";

interface PdbRecord {
  offset: number;
  end: number;
}

interface MobiHeader {
  compression: number;
  textRecordCount: number;
  encryptionType: number;
  encodingLabel: string;
  fullName: string;
  author?: string;
  firstImageIndex: number;
  extraDataFlags: number;
  kf8BoundaryIndex: number | null;
  isKf8: boolean;
}

function readAscii(bytes: Uint8Array, start: number, len: number): string {
  let out = "";
  const end = Math.min(bytes.length, start + len);
  for (let i = start; i < end; i++) {
    const c = bytes[i];
    if (c === 0) break;
    out += String.fromCharCode(c);
  }
  return out;
}

function encodingCodeToLabel(code: number): string {
  if (code === 65001) return "utf-8";
  if (code === 936 || code === 54936) return "gb18030";
  if (code === 1252) return "windows-1252";
  if (code === 950) return "big5";
  return "utf-8";
}

function parseMobiRecord0(
  bytes: Uint8Array,
  rec: PdbRecord,
  dv: DataView,
): MobiHeader {
  const rec0 = rec.offset;
  const recLen = rec.end - rec.offset;
  if (recLen < 16) {
    throw new Error("无效的 MOBI/AZW3 文件：Record 0 长度不足");
  }

  const compression = dv.getUint16(rec0, false);
  const textRecordCount = dv.getUint16(rec0 + 8, false);
  const encryptionType = dv.getUint16(rec0 + 12, false);

  if (encryptionType !== 0) {
    throw new Error(
      "该电子书受 DRM 加密保护，VsMReader 仅支持无 DRM 的 EPUB / MOBI / AZW3 / TXT 书籍。",
    );
  }

  let encodingLabel = "utf-8";
  let fullName = "";
  let author: string | undefined;
  let firstImageIndex = -1;
  let extraDataFlags = 0;
  let kf8BoundaryIndex: number | null = null;
  let isKf8 = false;

  const hasMobiMagic = recLen >= 20 && readAscii(bytes, rec0 + 16, 4) === "MOBI";
  if (hasMobiMagic) {
    const headerLen = dv.getUint32(rec0 + 20, false);
    const encodingCode = recLen >= 32 ? dv.getUint32(rec0 + 28, false) : 65001;
    encodingLabel = encodingCodeToLabel(encodingCode);

    if (recLen >= 124) {
      const firstImg = dv.getUint32(rec0 + 108, false);
      if (firstImg !== 0xffffffff) firstImageIndex = firstImg;
    }

    if (recLen >= 104) {
      const nameOff = dv.getUint32(rec0 + 84, false);
      const nameLen = dv.getUint32(rec0 + 88, false);
      if (nameLen > 0 && nameOff + nameLen <= recLen) {
        fullName = decodeWithLabel(
          bytes.subarray(rec0 + nameOff, rec0 + nameOff + nameLen),
          encodingLabel,
        ).trim();
      }
    }

    // MOBI version >= 8 代表 KF8 / AZW3
    const mobiVersion = recLen >= 40 ? dv.getUint32(rec0 + 36, false) : 0;
    if (mobiVersion >= 8) isKf8 = true;

    // extra_data_flags 位于 rec0 + 242（即 MOBI 头内偏移 0xE2）
    if (headerLen >= 0xe4 && recLen >= 244) {
      extraDataFlags = dv.getUint16(rec0 + 242, false);
    }

    // EXTH 元数据块
    const exthFlags = recLen >= 132 ? dv.getUint32(rec0 + 128, false) : 0;
    const exthOff = 16 + headerLen;
    if ((exthFlags & 0x40) !== 0 && exthOff + 12 <= recLen) {
      if (readAscii(bytes, rec0 + exthOff, 4) === "EXTH") {
        const exthCount = dv.getUint32(rec0 + exthOff + 8, false);
        let p = rec0 + exthOff + 12;
        const limit = rec.end;
        for (let i = 0; i < exthCount && p + 8 <= limit; i++) {
          const rType = dv.getUint32(p, false);
          const rLen = dv.getUint32(p + 4, false);
          if (rLen < 8 || p + rLen > limit) break;
          const valBytes = bytes.subarray(p + 8, p + rLen);
          if (rType === 100 && valBytes.length > 0 && !author) {
            author = decodeWithLabel(valBytes, encodingLabel).trim();
          } else if (rType === 503 && valBytes.length > 0) {
            const updated = decodeWithLabel(valBytes, encodingLabel).trim();
            if (updated) fullName = updated;
          } else if (rType === 121 && valBytes.length === 4) {
            const v = new DataView(valBytes.buffer, valBytes.byteOffset, 4).getUint32(0, false);
            if (v !== 0xffffffff && v > 0) kf8BoundaryIndex = v;
          }
          p += rLen;
        }
      }
    }
  }

  return {
    compression,
    textRecordCount,
    encryptionType,
    encodingLabel,
    fullName,
    author,
    firstImageIndex,
    extraDataFlags,
    kf8BoundaryIndex,
    isKf8,
  };
}

/** 剥离 MOBI 文本 Record 末尾的附加数据字节（multibyte / extraDataFlags） */
function stripExtraData(rec: Uint8Array, flags: number): Uint8Array {
  let end = rec.length;
  if (!flags || end === 0) return rec;
  for (let mask = 0x8000; mask > 1; mask >>>= 1) {
    if ((flags & mask) !== 0) {
      let size = 0;
      let shift = 0;
      let pos = end;
      while (pos > 0) {
        pos--;
        const b = rec[pos];
        size |= (b & 0x7f) << shift;
        shift += 7;
        if ((b & 0x80) !== 0) break;
      }
      if (size > 0 && size <= end) {
        end -= size;
      }
    }
  }
  if ((flags & 1) !== 0 && end > 0) {
    const overlap = (rec[end - 1] & 0x03) + 1;
    if (overlap <= end) {
      end -= overlap;
    }
  }
  return rec.subarray(0, end);
}

/** PalmDOC LZ77 解压算法 */
export function decompressPalmDocLz77(src: Uint8Array): Uint8Array {
  const out: number[] = [];
  let i = 0;
  const len = src.length;

  while (i < len) {
    const c = src[i++];
    if (c === 0x00 || (c >= 0x09 && c <= 0x7f)) {
      out.push(c);
    } else if (c >= 0x01 && c <= 0x08) {
      const count = c;
      for (let k = 0; k < count && i < len; k++) {
        out.push(src[i++]);
      }
    } else if (c >= 0x80 && c <= 0xbf) {
      if (i >= len) break;
      const next = src[i++];
      const pair = ((c << 8) | next) & 0x3fff;
      const dist = pair >>> 3;
      const copyLen = (pair & 0x07) + 3;
      if (dist === 0 || dist > out.length) continue;
      for (let k = 0; k < copyLen; k++) {
        out.push(out[out.length - dist]);
      }
    } else {
      // 0xc0..0xff：空格 + (byte ^ 0x80)
      out.push(0x20, c ^ 0x80);
    }
  }

  return Uint8Array.from(out);
}

function isLikelyImageRecord(bytes: Uint8Array, rec: PdbRecord): boolean {
  if (rec.end - rec.offset < 12) return false;
  const slice = bytes.subarray(rec.offset, rec.end);
  const detected = detectImageMime(slice, "");
  return Boolean(detected);
}

function splitHtmlIntoChapters(
  rawHtml: string,
  fallbackTitle: string,
): { title: string; html: string }[] {
  // 1. 优先按 Kindle 分页标记 <mbp:pagebreak/> 切分
  const pageBreakParts = rawHtml
    .split(/<mbp:pagebreak\b[^>]*\/?>/gi)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

  let chunks = pageBreakParts.length >= 2 ? pageBreakParts : [rawHtml];

  // 2. 若未含 pagebreak，尝试按 <h1> / <h2> 标题切分
  if (chunks.length === 1) {
    const headingParts = rawHtml
      .split(/(?=<h[12]\b[^>]*>)/gi)
      .map((p) => p.trim())
      .filter((p) => p.length > 0);
    if (headingParts.length >= 2) {
      chunks = headingParts;
    }
  }

  // 3. 若依然是超长单流（> 80KB），按段落边界切分防卡顿
  if (chunks.length === 1 && rawHtml.length > 80_000) {
    const auto: string[] = [];
    let pos = 0;
    while (pos < rawHtml.length) {
      let end = Math.min(rawHtml.length, pos + 40_000);
      if (end < rawHtml.length) {
        const pEnd = rawHtml.indexOf("</p>", end);
        if (pEnd >= 0 && pEnd - end < 4000) end = pEnd + 4;
      }
      auto.push(rawHtml.slice(pos, end));
      pos = end;
    }
    chunks = auto;
  }

  const chapters: { title: string; html: string }[] = [];
  for (let i = 0; i < chunks.length; i++) {
    const html = chunks[i];
    const tree = parseXmlTree(html);
    const plain = getText(tree).replace(/\s+/g, " ").trim();
    if (!plain && !/<img\b/i.test(html)) continue;
    const h =
      findFirst(tree, "h1") ??
      findFirst(tree, "h2") ??
      findFirst(tree, "h3") ??
      findFirst(tree, "p");
    const rawHeading = h ? getText(h).replace(/\s+/g, " ").trim() : "";
    const title =
      rawHeading && rawHeading.length <= 60
        ? rawHeading
        : rawHeading
          ? rawHeading.slice(0, 40) + "…"
          : `${fallbackTitle} · ${chapters.length + 1}`;
    chapters.push({ title, html });
  }

  return chapters.length > 0 ? chapters : [{ title: fallbackTitle, html: rawHtml }];
}

/** 解析无 DRM 的 MOBI / AZW3 (KF8) 电子书字节流 */
export async function parseMobiOrAzw3(
  bytes: Uint8Array,
  fallbackTitle: string,
): Promise<ParsedEbook> {
  if (bytes.length < 86) {
    throw new Error("无效的 MOBI/AZW3 文件：文件长度过小");
  }

  const pdbMagic = readAscii(bytes, 60, 8);
  if (pdbMagic !== "BOOKMOBI" && pdbMagic !== "TEXtREAd") {
    throw new Error("暂不支持该电子书格式（未检测到 BOOKMOBI / TEXtREAd 文件头）");
  }

  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const numRecords = dv.getUint16(76, false);
  if (numRecords === 0 || 78 + numRecords * 8 > bytes.length) {
    throw new Error("无效的 MOBI/AZW3 文件：Record 目录表损坏");
  }

  const records: PdbRecord[] = [];
  for (let i = 0; i < numRecords; i++) {
    const off = dv.getUint32(78 + i * 8, false);
    const nextOff = i + 1 < numRecords ? dv.getUint32(78 + (i + 1) * 8, false) : bytes.length;
    if (off > bytes.length || nextOff < off) {
      throw new Error("无效的 MOBI/AZW3 文件：Record 偏移异常");
    }
    records.push({ offset: off, end: Math.min(bytes.length, nextOff) });
  }

  // 解析主 Record 0，若存在 KF8 boundary record 则优先切换到 KF8 (AZW3) 分区
  let headerIdx = 0;
  let header = parseMobiRecord0(bytes, records[0], dv);
  let title = header.fullName || fallbackTitle;
  let author = header.author;

  if (
    header.kf8BoundaryIndex !== null &&
    header.kf8BoundaryIndex + 1 < records.length
  ) {
    const kf8RecIdx = header.kf8BoundaryIndex + 1;
    const kf8Rec = records[kf8RecIdx];
    if (
      kf8Rec.end - kf8Rec.offset >= 20 &&
      readAscii(bytes, kf8Rec.offset + 16, 4) === "MOBI"
    ) {
      try {
        const kf8Header = parseMobiRecord0(bytes, kf8Rec, dv);
        if (kf8Header.compression === 1 || kf8Header.compression === 2) {
          headerIdx = kf8RecIdx;
          header = kf8Header;
          header.isKf8 = true;
          if (kf8Header.fullName) title = kf8Header.fullName;
          if (kf8Header.author) author = kf8Header.author;
        }
      } catch (e) {
        if (String(e).includes("DRM")) throw e;
      }
    }
  }

  if (header.compression === 17480) {
    throw new Error("暂不支持旧版 HUFF/CDIC 压缩的 MOBI 文件，建议先转为 EPUB");
  }
  if (header.compression !== 1 && header.compression !== 2) {
    throw new Error(`暂不支持的 MOBI/AZW3 压缩算法 (${header.compression})`);
  }

  // 逐记录解压并拼接为完整字节流（防止多字节 UTF-8 跨记录截断）
  const textParts: Uint8Array[] = [];
  let totalBytes = 0;
  const startRec = headerIdx + 1;
  const endRec = Math.min(records.length, startRec + header.textRecordCount);

  for (let idx = startRec; idx < endRec; idx++) {
    const rec = records[idx];
    const stripped = stripExtraData(
      bytes.subarray(rec.offset, rec.end),
      header.extraDataFlags,
    );
    const decoded =
      header.compression === 2 ? decompressPalmDocLz77(stripped) : stripped;
    textParts.push(decoded);
    totalBytes += decoded.length;
  }

  const merged = new Uint8Array(totalBytes);
  let writeOff = 0;
  for (const part of textParts) {
    merged.set(part, writeOff);
    writeOff += part.length;
  }

  const fullHtml =
    header.encodingLabel === "utf-8"
      ? decodeSmartText(merged).text
      : decodeWithLabel(merged, header.encodingLabel);

  // 计算图片记录起始基址（兼容 combo 文件相对/绝对索引）
  let imgBase = -1;
  if (header.firstImageIndex >= 0) {
    if (
      header.firstImageIndex < records.length &&
      isLikelyImageRecord(bytes, records[header.firstImageIndex])
    ) {
      imgBase = header.firstImageIndex;
    } else if (
      headerIdx + header.firstImageIndex < records.length &&
      isLikelyImageRecord(bytes, records[headerIdx + header.firstImageIndex])
    ) {
      imgBase = headerIdx + header.firstImageIndex;
    }
  }

  const blobUrls: string[] = [];
  const imgCache = new Map<number, string>();
  function resolveImageByRecIndex(oneBasedIdx: number): string {
    if (imgBase < 0 || oneBasedIdx < 1) return "";
    const targetRecIdx = imgBase + oneBasedIdx - 1;
    if (targetRecIdx < 0 || targetRecIdx >= records.length) return "";
    const cached = imgCache.get(targetRecIdx);
    if (cached) return cached;
    const rec = records[targetRecIdx];
    const slice = bytes.subarray(rec.offset, rec.end);
    const mime = detectImageMime(slice, "");
    if (!mime) return "";
    const url = bytesToObjectUrlOrDataUrl(slice, mime, blobUrls);
    imgCache.set(targetRecIdx, url);
    return url;
  }

  // 把 MOBI/KF8 特有的 recindex 与 kindle:embed:XXXX 图片标记重写为可识别占位符
  const normalizedHtml = fullHtml
    .replace(
      /<img\b([^>]*?)\brecindex\s*=\s*["']?(\d+)["']?([^>]*)>/gi,
      (_m, pre: string, idxStr: string, post: string) => {
        const url = resolveImageByRecIndex(parseInt(idxStr, 10));
        return url ? `<img src="${url}"${pre}${post}>` : "";
      },
    )
    .replace(/kindle:embed:([0-9a-fA-F]+)/gi, (_m, hex: string) => {
      return resolveImageByRecIndex(parseInt(hex, 16));
    });

  const sections = splitHtmlIntoChapters(normalizedHtml, title);
  const chapters: EbookChapter[] = sections.map((s, idx) => ({
    id: `ebook-ch-${idx}`,
    title: s.title,
    level: 1,
  }));

  return {
    format: header.isKf8 ? "AZW3" : "MOBI",
    title,
    author,
    encoding: header.encodingLabel.toUpperCase(),
    chapters,
    async loadChapterMarkdown(index: number) {
      const clamped = Math.max(0, Math.min(sections.length - 1, index));
      const sec = sections[clamped];
      const md = await htmlToCleanMarkdown(sec.html);
      if (!md.trim()) return `# ${sec.title}\n\n*（本节无文本内容）*`;
      if (!/^#{1,3}\s+/.test(md.trimStart())) {
        return `# ${sec.title}\n\n${md}`;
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
      imgCache.clear();
    },
  };
}
