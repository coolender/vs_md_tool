/**
 * 移动端 / 跨端内置书架 Vault 管理（app_data_dir/library/）。
 * 将外部文件 / SAF content:// URI 一键收入书架后，可全面解锁 Rust 原生检索、双链与图谱。
 */

import { writable, get } from "svelte/store";
import { activeId, getTab, markSaved, rebindTabPath, type Tab } from "../stores/doc.ts";
import { rebindBookPath } from "../formats/bookStore.ts";
import { pushRecent } from "../stores/recent.ts";
import { isContentUri, isTauri, readBinaryFile } from "../tauri/fs.ts";
import { getFileExt } from "../formats/detector.ts";

export interface LibraryItem {
  path: string;
  relPath: string;
  name: string;
  title: string;
  ext: string;
  size: number;
  modifiedMs: number;
}

export const libraryDirStore = writable<string>("");
export const libraryItemsStore = writable<LibraryItem[]>([]);
export const libraryRevision = writable<number>(0);

const B64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** 纯算法 Uint8Array -> RFC 4648 Base64（避免大文件 btoa 栈溢出及 Node Buffer 依赖） */
export function encodeBytesToBase64(bytes: Uint8Array): string {
  const len = bytes.length;
  if (len === 0) return "";
  const chunks: string[] = [];
  const step = 3 * 4096;
  for (let start = 0; start < len; start += step) {
    const end = Math.min(len, start + step);
    let out = "";
    for (let i = start; i < end; i += 3) {
      const b0 = bytes[i];
      const has1 = i + 1 < len;
      const has2 = i + 2 < len;
      const b1 = has1 ? bytes[i + 1] : 0;
      const b2 = has2 ? bytes[i + 2] : 0;
      const n = (b0 << 16) | (b1 << 8) | b2;
      out += B64_CHARS[(n >> 18) & 0x3f];
      out += B64_CHARS[(n >> 12) & 0x3f];
      out += has1 ? B64_CHARS[(n >> 6) & 0x3f] : "=";
      out += has2 ? B64_CHARS[n & 0x3f] : "=";
    }
    chunks.push(out);
  }
  return chunks.join("");
}

function normSlash(p: string): string {
  return p.replace(/\\/g, "/").replace(/\/+$/, "");
}

export function isPathInLibrary(docPath: string | null | undefined, libDir: string): boolean {
  if (!docPath || !libDir) return false;
  if (isContentUri(docPath)) return false;
  const nd = normSlash(docPath);
  const nl = normSlash(libDir);
  if (!nl) return false;
  const isWin = /^[A-Za-z]:\//.test(nd) || /^[A-Za-z]:\//.test(nl);
  const cd = isWin ? nd.toLowerCase() : nd;
  const cl = isWin ? nl.toLowerCase() : nl;
  return cd === cl || cd.startsWith(`${cl}/`);
}

function safeDecode(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export function deriveImportFileName(tab: Pick<Tab, "path" | "name" | "formatKind">): string {
  let candidate = "";
  if (tab.path) {
    const clean = safeDecode(tab.path.split(/[?#]/)[0]);
    const afterColon = clean.split("/").pop() ?? clean;
    candidate = afterColon.split(/[\\/:]/).pop() ?? afterColon;
  }
  if (!candidate || candidate === "document" || candidate === "primary") {
    candidate = safeDecode(tab.name || "");
  }
  candidate = candidate.trim().replace(/[<>:"/\\|?*]+/g, "_");
  if (!candidate || candidate === "." || candidate === "..") {
    candidate = tab.formatKind === "ebook" ? "book.epub" : "note.md";
  }
  if (!getFileExt(candidate)) {
    candidate += ".md";
  }
  return candidate;
}

export async function initLibraryVault(): Promise<string> {
  if (!isTauri) return "";
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const dir = await invoke<string>("library_dir");
    if (dir) libraryDirStore.set(dir);
    return dir ?? "";
  } catch {
    return "";
  }
}

export async function refreshLibraryItems(): Promise<LibraryItem[]> {
  if (!isTauri) return [];
  const { invoke } = await import("@tauri-apps/api/core");
  const items = await invoke<LibraryItem[]>("library_list_items");
  libraryItemsStore.set(items);
  return items;
}

export function bumpLibraryRevision(): void {
  libraryRevision.update((n) => n + 1);
}

/** 将当前活动标签（本地文件 / Android SAF content:// / 未保存草稿）一键收入本地书架 Vault */
export async function importActiveTabToLibrary(tabId?: string): Promise<LibraryItem | null> {
  if (!isTauri) {
    throw new Error("请在桌面版或移动版 VsMReader 中使用本地书架");
  }
  const id = tabId ?? get(activeId);
  const tab = getTab(id);
  if (!tab) return null;

  const { invoke } = await import("@tauri-apps/api/core");
  const libDir = get(libraryDirStore) || (await initLibraryVault());
  if (tab.path && isPathInLibrary(tab.path, libDir)) {
    const existing = (await refreshLibraryItems()).find(
      (it) => it.path.toLowerCase() === tab.path!.replace(/\\/g, "/").toLowerCase(),
    );
    return existing ?? null;
  }

  let item: LibraryItem;
  if (tab.path && !isContentUri(tab.path) && !/^file:\/\//i.test(tab.path)) {
    item = await invoke<LibraryItem>("library_import_file", {
      sourcePath: tab.path,
      subDir: null,
      overwrite: false,
    });
  } else if (tab.path) {
    const fileName = deriveImportFileName(tab);
    const bytes = await readBinaryFile(tab.path);
    const dataBase64 = encodeBytesToBase64(bytes);
    item = await invoke<LibraryItem>("library_import_base64", {
      fileName,
      dataBase64,
      subDir: null,
      overwrite: false,
    });
  } else {
    const fileName = deriveImportFileName(tab);
    const bytes = new TextEncoder().encode(tab.content);
    const dataBase64 = encodeBytesToBase64(bytes);
    item = await invoke<LibraryItem>("library_import_base64", {
      fileName,
      dataBase64,
      subDir: null,
      overwrite: false,
    });
    markSaved(item.path, id);
  }

  rebindTabPath(id, item.path);
  rebindBookPath(id, item.path);
  pushRecent(item.path);
  await refreshLibraryItems();
  bumpLibraryRevision();
  return item;
}
