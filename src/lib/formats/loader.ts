/**
 * 统一文档打开路由器（轻量入口）：
 * - .md / .markdown / .mdx 走现有极速文本路径，绝不加载电子书/办公解析引擎；
 * - 其它扩展名按需 dynamic import("./loaderImpl.ts") 拆入独立 chunk。
 */

import { get } from "svelte/store";
import {
  activeId,
  getTab,
  openFileInTab,
  openNewWithContent,
  saveCompanionNoteForTab,
} from "../stores/doc.ts";
import { mode, saveTabMode } from "../stores/mode.ts";
import { pushRecent } from "../stores/recent.ts";
import { isTauri, pickDocumentForOpen, readTextFile } from "../tauri/fs.ts";
import { isMarkdownPath, stripFileExt } from "./detector.ts";
import { exportFullBookAsMarkdown, activeBooks } from "./bookStore.ts";
import { basename } from "../utils.ts";

/** 通过系统文件选择框打开任意支持格式 */
export async function openDocumentDialog(): Promise<string | null> {
  const picked = await pickDocumentForOpen();
  if (!picked) return null;
  if (picked.bytes) {
    if (isMarkdownPath(picked.name)) {
      const text = new TextDecoder("utf-8").decode(picked.bytes);
      const id = openFileInTab(picked.path, text, { formatKind: "markdown" });
      pushRecent(picked.path);
      return id;
    }
    const impl = await import("./loaderImpl.ts");
    const id = await impl.openDocumentFromBytes(picked.path, picked.bytes);
    if (id && isTauri) pushRecent(picked.path);
    return id;
  }
  return openDocumentFromPath(picked.path, picked.text ?? null);
}

/** 根据本地路径打开任意支持格式（可传入已预读的 UTF-8 文本避免二次读盘） */
export async function openDocumentFromPath(
  path: string,
  preloadedText?: string | null,
): Promise<string | null> {
  if (isMarkdownPath(path)) {
    const content =
      typeof preloadedText === "string" ? preloadedText : await readTextFile(path);
    const id = openFileInTab(path, content, { formatKind: "markdown" });
    return id;
  }
  const impl = await import("./loaderImpl.ts");
  return impl.openDocumentFromPathImpl(path, preloadedText);
}

/** 将当前只读转译标签或电子书（单章/全书）转换为可编辑的新 .md 标签并切到分栏模式 */
export async function convertTabToEditableMarkdown(
  tabId?: string,
  fullBook = false,
): Promise<void> {
  const id = tabId ?? get(activeId);
  const tab = getTab(id);
  if (!tab) return;
  const bookState = get(activeBooks)[id];

  let content = tab.content;
  let suggested = stripFileExt(tab.name || "converted");

  if (bookState) {
    if (fullBook) {
      content = await exportFullBookAsMarkdown(id);
      suggested = stripFileExt(bookState.book.title || tab.name);
    } else {
      const ch = bookState.book.chapters[bookState.chapterIndex];
      suggested = `${stripFileExt(bookState.book.title || tab.name)}-${ch?.title || `ch${bookState.chapterIndex + 1}`}`;
    }
  }

  const safeName = suggested.replace(/[<>:"/\\|?*]+/g, "_").slice(0, 64) + ".md";
  const newId = openNewWithContent(safeName, content);
  saveTabMode(newId, "split");
  mode.set("split");
}

/** 保存 PDF 伴读笔记到 <pdfPath>.notes.md */
export async function savePdfCompanionNote(tabId?: string): Promise<string | null> {
  const id = tabId ?? get(activeId);
  const tab = getTab(id);
  if (!tab || tab.formatKind !== "pdf") return null;
  return saveCompanionNoteForTab(tab);
}

/** 为路径提取文件名（导出给需要轻量引用的调用方） */
export { basename };
