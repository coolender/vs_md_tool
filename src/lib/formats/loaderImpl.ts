/**
 * 多格式解析懒加载实现（由 loader.ts 按需 import()，独立打包避免膨胀首屏主包）。
 */

import { openFileInTab, tabs, activeId, samePath } from "../stores/doc.ts";
import { mode, saveTabMode } from "../stores/mode.ts";
import { isTauri, readBinaryFile, readTextFile } from "../tauri/fs.ts";
import { basename } from "../utils.ts";
import { get } from "svelte/store";
import {
  getFileExt,
  getFormatBadge,
  isEbookPath,
  isPdfPath,
} from "./detector.ts";
import { decodeSmartText } from "./encoding.ts";
import { parseTxtEbook, shouldOpenTxtAsEbook, type ParsedEbook } from "./ebookTxt.ts";
import { parseEpub } from "./ebookEpub.ts";
import { parseMobiOrAzw3 } from "./ebookMobi.ts";
import { parseFb2 } from "./ebookFb2.ts";
import {
  transpileCsvOrJsonlToMarkdown,
  transpileDocxToMarkdown,
  transpileHtmlToMarkdown,
  transpileIpynbToMarkdown,
} from "./officeAndData.ts";
import {
  attachBook,
  ensureProgressLoaded,
  getSavedBookProgress,
} from "./bookStore.ts";

function focusIfAlreadyOpen(path: string): string | null {
  const exist = get(tabs).find((t) => t.path && samePath(t.path, path));
  if (exist) {
    activeId.set(exist.id);
    return exist.id;
  }
  return null;
}

function forceReadMode(tabId: string): void {
  saveTabMode(tabId, "read");
  mode.set("read");
}

function defaultPdfNoteContent(path: string): string {
  const name = basename(path);
  return `# ${name} — 伴读笔记\n\n> 左侧为原生 PDF 阅读器，右侧记录你的摘录、问题与双链笔记。\n> 按 \`Ctrl+S\` 自动保存到 \`${name}.notes.md\`。\n\n`;
}

async function openEbookParsed(
  path: string,
  book: ParsedEbook,
  badge: string,
): Promise<string> {
  await ensureProgressLoaded();
  const saved = getSavedBookProgress(path);
  const startIdx =
    saved && saved.chapterIndex >= 0 && saved.chapterIndex < book.chapters.length
      ? saved.chapterIndex
      : 0;
  const firstMd = await book.loadChapterMarkdown(startIdx);
  const tabId = openFileInTab(path, firstMd, {
    formatKind: "ebook",
    formatBadge: badge,
    readOnlySource: true,
  });
  attachBook(tabId, path, book, startIdx);
  forceReadMode(tabId);
  return tabId;
}

/** 从已读取的原始字节打开任意非 Markdown 文档（供浏览器回退与二进制读取复用） */
export async function openDocumentFromBytes(
  path: string,
  bytes: Uint8Array,
): Promise<string> {
  const existing = focusIfAlreadyOpen(path);
  if (existing) return existing;

  const fileName = basename(path);
  const fallbackTitle = fileName.replace(/\.[^.]+$/, "") || fileName;
  const ext = getFileExt(path);

  if (ext === "pdf") {
    let notePath = `${path}.notes.md`;
    let initialNote = defaultPdfNoteContent(path);
    if (isTauri) {
      try {
        initialNote = await readTextFile(notePath);
      } catch {
        /* 尚未创建伴读笔记 */
      }
    }
    const tabId = openFileInTab(path, initialNote, {
      formatKind: "pdf",
      formatBadge: "PDF",
      readOnlySource: false,
      companionNotePath: notePath,
    });
    forceReadMode(tabId);
    return tabId;
  }

  if (ext === "epub") {
    const book = await parseEpub(bytes, fallbackTitle);
    return openEbookParsed(path, book, "EPUB");
  }
  if (ext === "mobi" || ext === "azw3") {
    const book = await parseMobiOrAzw3(bytes, fallbackTitle);
    return openEbookParsed(path, book, book.format);
  }
  if (ext === "fb2") {
    const book = await parseFb2(bytes, fallbackTitle);
    return openEbookParsed(path, book, "FB2");
  }
  if (ext === "docx") {
    const md = await transpileDocxToMarkdown(bytes, fileName);
    const tabId = openFileInTab(path, md, {
      formatKind: "readonly-ir",
      formatBadge: "Word .docx",
      readOnlySource: true,
    });
    forceReadMode(tabId);
    return tabId;
  }

  // 其余均为文本/结构化数据格式：先智能识别 UTF-8 / UTF-16 / GB18030
  const decoded = decodeSmartText(bytes);

  if (ext === "txt") {
    if (shouldOpenTxtAsEbook(decoded.text)) {
      const book = parseTxtEbook(decoded.text, fileName, decoded.encoding);
      return openEbookParsed(path, book, book.format);
    }
    if (!decoded.losslessUtf8) {
      const tabId = openFileInTab(path, decoded.text, {
        formatKind: "readonly-ir",
        formatBadge: `TXT · ${decoded.encoding}`,
        readOnlySource: true,
      });
      forceReadMode(tabId);
      return tabId;
    }
    return openFileInTab(path, decoded.text, { formatKind: "markdown" });
  }

  if (ext === "ipynb") {
    const md = transpileIpynbToMarkdown(decoded.text, fileName);
    const tabId = openFileInTab(path, md, {
      formatKind: "readonly-ir",
      formatBadge: getFormatBadge(path),
      readOnlySource: true,
    });
    forceReadMode(tabId);
    return tabId;
  }

  if (ext === "csv" || ext === "tsv" || ext === "jsonl") {
    const md = transpileCsvOrJsonlToMarkdown(decoded.text, ext, fileName);
    const tabId = openFileInTab(path, md, {
      formatKind: "readonly-ir",
      formatBadge: getFormatBadge(path),
      readOnlySource: true,
    });
    forceReadMode(tabId);
    return tabId;
  }

  if (ext === "html" || ext === "htm") {
    const md = await transpileHtmlToMarkdown(decoded.text, fileName);
    const tabId = openFileInTab(path, md, {
      formatKind: "readonly-ir",
      formatBadge: getFormatBadge(path),
      readOnlySource: true,
    });
    forceReadMode(tabId);
    return tabId;
  }

  return openFileInTab(path, decoded.text, {
    formatKind: decoded.losslessUtf8 ? "markdown" : "readonly-ir",
    formatBadge: decoded.losslessUtf8 ? undefined : decoded.encoding,
    readOnlySource: !decoded.losslessUtf8,
  });
}

/** 根据本地磁盘路径按需读取并打开非 Markdown 文档 */
export async function openDocumentFromPathImpl(
  path: string,
  preloadedText?: string | null,
): Promise<string | null> {
  const existing = focusIfAlreadyOpen(path);
  if (existing) return existing;

  const ext = getFileExt(path);

  // PDF 直接使用原生 asset:// 协议流式渲染，无需把整本 PDF 读入 JS 内存
  if (isPdfPath(path)) {
    const notePath = `${path}.notes.md`;
    let initialNote = defaultPdfNoteContent(path);
    if (isTauri) {
      try {
        initialNote = await readTextFile(notePath);
      } catch {
        /* 尚未创建伴读笔记 */
      }
    }
    const tabId = openFileInTab(path, initialNote, {
      formatKind: "pdf",
      formatBadge: "PDF",
      readOnlySource: false,
      companionNotePath: notePath,
    });
    forceReadMode(tabId);
    return tabId;
  }

  // 二进制容器格式（电子书 / DOCX）
  if (isEbookPath(path) || ext === "docx") {
    const bytes = await readBinaryFile(path);
    return openDocumentFromBytes(path, bytes);
  }

  // 文本格式若已预读 UTF-8 内容则复用；否则走原始字节智能解码以兼容 GB18030
  if (typeof preloadedText === "string") {
    const enc = new TextEncoder().encode(preloadedText);
    return openDocumentFromBytes(path, enc);
  }

  const bytes = await readBinaryFile(path);
  return openDocumentFromBytes(path, bytes);
}
