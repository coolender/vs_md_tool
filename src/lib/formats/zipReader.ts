/**
 * 零依赖按需 ZIP 读取器（与 exportDocx.ts 的零依赖打包器对称）。
 * - STORE (0)：零拷贝切片
 * - DEFLATE (8)：复用 Web 原生 DecompressionStream("deflate-raw")
 */

import { decodeSmartText } from "./encoding.ts";

export interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

export interface ZipArchive {
  listEntries(): string[];
  has(path: string): boolean;
  extractBytes(path: string): Promise<Uint8Array>;
  extractText(path: string): Promise<string>;
}

const EOCD_SIG = 0x06054b50;
const CDH_SIG = 0x02014b50;
const LFH_SIG = 0x04034b50;

function normalizeZipEntryName(raw: string): string {
  return raw.replace(/\\/g, "/").replace(/^\/+/, "");
}

/** 解析 ZIP 目录内的相对路径（自动剥离 #anchor / ?query 并解码 %XX） */
export function resolveZipPath(baseFileOrDir: string, relHref: string): string {
  let cleanHref = relHref.split("#")[0].split("?")[0].trim();
  try {
    cleanHref = decodeURIComponent(cleanHref);
  } catch {
    /* keep raw */
  }
  cleanHref = cleanHref.replace(/\\/g, "/");
  if (!cleanHref) return normalizeZipEntryName(baseFileOrDir);
  if (cleanHref.startsWith("/")) {
    return normalizeZipEntryName(cleanHref);
  }

  const baseNorm = normalizeZipEntryName(baseFileOrDir);
  const slashIdx = baseNorm.lastIndexOf("/");
  const baseParts =
    slashIdx >= 0 ? baseNorm.slice(0, slashIdx).split("/").filter(Boolean) : [];
  for (const seg of cleanHref.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      baseParts.pop();
    } else {
      baseParts.push(seg);
    }
  }
  return baseParts.join("/");
}

async function inflateRaw(compressed: Uint8Array): Promise<Uint8Array> {
  if (compressed.length === 0) return new Uint8Array(0);
  if (typeof DecompressionStream === "undefined") {
    throw new Error("当前运行环境不支持原生 DecompressionStream(\"deflate-raw\") 解压");
  }
  const ds = new DecompressionStream("deflate-raw");
  const writer = ds.writable.getWriter();
  const copy = compressed.slice();
  const [, buf] = await Promise.all([
    writer.write(copy).then(() => writer.close()),
    new Response(ds.readable).arrayBuffer(),
  ]);
  return new Uint8Array(buf);
}

/** 从完整 ZIP 字节数组构建按需读取器 */
export function openZip(bytes: Uint8Array): ZipArchive {
  if (bytes.length < 22) {
    throw new Error("无效的 ZIP 容器：文件过小");
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // 从文件尾部回扫 EOCD（注释最长 65535 字节）
  const minOffset = Math.max(0, bytes.length - 65557);
  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (dv.getUint32(i, true) === EOCD_SIG) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error("无效的 ZIP 容器：未找到 End of Central Directory 签名");
  }

  const totalEntries = dv.getUint16(eocdOffset + 10, true);
  const cdOffset = dv.getUint32(eocdOffset + 16, true);
  if (cdOffset >= bytes.length) {
    throw new Error("无效的 ZIP 容器：Central Directory 偏移越界");
  }

  const exactMap = new Map<string, ZipEntry>();
  const lowerMap = new Map<string, ZipEntry>();
  const names: string[] = [];

  const utf8Decoder = new TextDecoder("utf-8", { fatal: false });
  let pos = cdOffset;
  for (let i = 0; i < totalEntries && pos + 46 <= bytes.length; i++) {
    if (dv.getUint32(pos, true) !== CDH_SIG) break;
    const flags = dv.getUint16(pos + 8, true);
    const method = dv.getUint16(pos + 10, true);
    const compressedSize = dv.getUint32(pos + 20, true);
    const uncompressedSize = dv.getUint32(pos + 24, true);
    const nameLen = dv.getUint16(pos + 28, true);
    const extraLen = dv.getUint16(pos + 30, true);
    const commentLen = dv.getUint16(pos + 32, true);
    const localHeaderOffset = dv.getUint32(pos + 42, true);

    const nameBytes = bytes.subarray(pos + 46, pos + 46 + nameLen);
    const rawName =
      (flags & 0x0800) !== 0 ? utf8Decoder.decode(nameBytes) : decodeSmartText(nameBytes).text;
    const name = normalizeZipEntryName(rawName);
    pos += 46 + nameLen + extraLen + commentLen;

    if (!name || name.endsWith("/")) continue;

    const entry: ZipEntry = {
      name,
      method,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    };
    exactMap.set(name, entry);
    lowerMap.set(name.toLowerCase(), entry);
    names.push(name);
  }

  function findEntry(path: string): ZipEntry | undefined {
    const norm = normalizeZipEntryName(path);
    return exactMap.get(norm) ?? lowerMap.get(norm.toLowerCase());
  }

  async function extractBytes(path: string): Promise<Uint8Array> {
    const entry = findEntry(path);
    if (!entry) {
      throw new Error(`ZIP 内未找到条目：${path}`);
    }
    const lh = entry.localHeaderOffset;
    if (lh + 30 > bytes.length || dv.getUint32(lh, true) !== LFH_SIG) {
      throw new Error(`ZIP 本地文件头损坏：${entry.name}`);
    }
    const nameLen = dv.getUint16(lh + 26, true);
    const extraLen = dv.getUint16(lh + 28, true);
    const dataStart = lh + 30 + nameLen + extraLen;
    const dataEnd = dataStart + entry.compressedSize;
    if (dataEnd > bytes.length) {
      throw new Error(`ZIP 条目数据越界：${entry.name}`);
    }
    const slice = bytes.subarray(dataStart, dataEnd);
    if (entry.method === 0) {
      return slice;
    }
    if (entry.method === 8) {
      return inflateRaw(slice);
    }
    throw new Error(`暂不支持的 ZIP 压缩方式 (${entry.method})：${entry.name}`);
  }

  return {
    listEntries() {
      return names.slice();
    },
    has(path: string) {
      return Boolean(findEntry(path));
    },
    extractBytes,
    async extractText(path: string) {
      const data = await extractBytes(path);
      return decodeSmartText(data).text;
    },
  };
}
