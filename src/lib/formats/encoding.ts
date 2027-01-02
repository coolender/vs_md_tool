/**
 * 零依赖智能文本解码与二进制图片编码工具。
 * 复用 WebView / Node 原生 TextDecoder（支持 UTF-8 / UTF-16LE / UTF-16BE / GB18030）。
 */

export interface DecodedText {
  text: string;
  encoding: string;
  losslessUtf8: boolean;
}

function hasHighNullRatio(bytes: Uint8Array, offset: number): boolean {
  const sampleLen = Math.min(bytes.length, 4096);
  let nulls = 0;
  let total = 0;
  for (let i = offset; i < sampleLen; i += 2) {
    total++;
    if (bytes[i] === 0) nulls++;
  }
  return total >= 4 && nulls / total > 0.35;
}

/** 智能识别 UTF-8 / UTF-16LE / UTF-16BE / GB18030 编码 */
export function decodeSmartText(bytes: Uint8Array): DecodedText {
  if (bytes.length === 0) {
    return { text: "", encoding: "UTF-8", losslessUtf8: true };
  }

  // 1. BOM 检测
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return {
      text: new TextDecoder("utf-8").decode(bytes.subarray(3)),
      encoding: "UTF-8",
      losslessUtf8: true,
    };
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return {
      text: new TextDecoder("utf-16le").decode(bytes.subarray(2)),
      encoding: "UTF-16LE",
      losslessUtf8: false,
    };
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return {
      text: new TextDecoder("utf-16be").decode(bytes.subarray(2)),
      encoding: "UTF-16BE",
      losslessUtf8: false,
    };
  }

  // 2. 严格 UTF-8 解码
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return { text, encoding: "UTF-8", losslessUtf8: true };
  } catch {
    /* 继续探测 */
  }

  // 3. 无 BOM UTF-16 启发式检测
  if (bytes.length >= 8 && bytes.length % 2 === 0) {
    const oddNull = hasHighNullRatio(bytes, 1);
    const evenNull = hasHighNullRatio(bytes, 0);
    if (oddNull && !evenNull) {
      return {
        text: new TextDecoder("utf-16le").decode(bytes),
        encoding: "UTF-16LE",
        losslessUtf8: false,
      };
    }
    if (evenNull && !oddNull) {
      return {
        text: new TextDecoder("utf-16be").decode(bytes),
        encoding: "UTF-16BE",
        losslessUtf8: false,
      };
    }
  }

  // 4. 中文老文档/网文最常见的 GB18030（超集覆盖 GBK / GB2312）
  try {
    const text = new TextDecoder("gb18030", { fatal: false }).decode(bytes);
    return { text, encoding: "GB18030", losslessUtf8: false };
  } catch {
    const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    return { text, encoding: "UTF-8", losslessUtf8: false };
  }
}

/** 按指定编码标签解码字节数组（兼容常见电子书/XML 编码名） */
export function decodeWithLabel(bytes: Uint8Array, label: string): string {
  const norm = label.trim().toLowerCase();
  const mapped =
    norm === "gbk" || norm === "gb2312" || norm === "cp936" || norm === "gb18030"
      ? "gb18030"
      : norm === "cp1252" || norm === "windows-1252" || norm === "latin1" || norm === "iso-8859-1"
        ? "windows-1252"
        : norm === "utf-16" || norm === "utf-16le"
          ? "utf-16le"
          : norm === "utf-16be"
            ? "utf-16be"
            : norm === "big5"
              ? "big5"
              : "utf-8";
  try {
    return new TextDecoder(mapped, { fatal: false }).decode(bytes);
  } catch {
    return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  }
}

/** 通过魔数识别光栅图片 MIME 类型 */
export function detectImageMime(bytes: Uint8Array, fallback = "image/jpeg"): string {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return "image/png";
  }
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38
  ) {
    return "image/gif";
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return "image/bmp";
  }
  return fallback;
}

const B64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** 纯 JS RFC 4648 Base64 编码（零依赖，兼容浏览器与 Node，无参数栈溢出） */
export function bytesToBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  const len = bytes.length;
  for (let i = 0; i < len; i += 3) {
    const b0 = bytes[i];
    const has1 = i + 1 < len;
    const has2 = i + 2 < len;
    const b1 = has1 ? bytes[i + 1] : 0;
    const b2 = has2 ? bytes[i + 2] : 0;
    const n = (b0 << 16) | (b1 << 8) | b2;
    parts.push(
      B64_CHARS[(n >>> 18) & 63],
      B64_CHARS[(n >>> 12) & 63],
      has1 ? B64_CHARS[(n >>> 6) & 63] : "=",
      has2 ? B64_CHARS[n & 63] : "=",
    );
  }
  return parts.join("");
}

/** 将光栅图片转为 Data URL 或可回收的 Blob URL */
export function bytesToDataUrl(bytes: Uint8Array, mime: string): string {
  return `data:${mime};base64,${bytesToBase64(bytes)}`;
}

export function bytesToObjectUrlOrDataUrl(
  bytes: Uint8Array,
  mime: string,
  blobUrls?: string[],
): string {
  if (
    blobUrls &&
    bytes.length > 64 * 1024 &&
    typeof URL !== "undefined" &&
    typeof URL.createObjectURL === "function" &&
    typeof Blob !== "undefined"
  ) {
    const url = URL.createObjectURL(new Blob([bytes.slice()], { type: mime }));
    blobUrls.push(url);
    return url;
  }
  return bytesToDataUrl(bytes, mime);
}
