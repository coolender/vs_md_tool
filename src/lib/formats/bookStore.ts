/**
 * 电子书标签会话管理 + 阅读进度持久化（桌面端 app_data_dir/ebook_progress.json，浏览器回退 localStorage）。
 */

import { writable, get } from "svelte/store";
import { isTauri } from "../tauri/fs.ts";
import { getTab, onTabDisposed, reloadTabContent } from "../stores/doc.ts";
import type { ParsedEbook } from "./ebookTxt.ts";

export interface BookProgressEntry {
  chapterIndex: number;
  scrollRatio: number;
  title: string;
  updatedAt: number;
}

export interface ActiveBookState {
  tabId: string;
  path: string;
  book: ParsedEbook;
  chapterIndex: number;
  loading: boolean;
  error: string;
}

export const activeBooks = writable<Record<string, ActiveBookState>>({});

const PROGRESS_KEY = "vsmreader.ebook_progress";
let progressCache: Record<string, BookProgressEntry> = {};
let progressLoaded = false;
let progressLoadPromise: Promise<void> | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let disposeBound = false;

function normProgressKey(path: string): string {
  return path.replace(/\\/g, "/").toLowerCase();
}

async function progressFilePath(): Promise<string | null> {
  if (!isTauri) return null;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const dir = await invoke<string | null>("app_data_dir");
    if (!dir) return null;
    return dir.replace(/[\\/]+$/, "") + "/ebook_progress.json";
  } catch {
    return null;
  }
}

export async function ensureProgressLoaded(): Promise<void> {
  if (progressLoaded) return;
  if (progressLoadPromise) return progressLoadPromise;
  progressLoadPromise = (async () => {
    try {
      if (isTauri) {
        const file = await progressFilePath();
        if (file) {
          const { invoke } = await import("@tauri-apps/api/core");
          const raw = await invoke<string>("read_text_file", { path: file }).catch(() => "");
          if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === "object") {
              progressCache = parsed as Record<string, BookProgressEntry>;
            }
          }
        }
      } else {
        const raw = localStorage.getItem(PROGRESS_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === "object") {
            progressCache = parsed as Record<string, BookProgressEntry>;
          }
        }
      }
    } catch {
      /* ignore */
    } finally {
      progressLoaded = true;
    }
  })();
  return progressLoadPromise;
}

function scheduleSaveProgress(): void {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    saveTimer = null;
    const payload = JSON.stringify(progressCache, null, 2);
    try {
      if (isTauri) {
        const file = await progressFilePath();
        if (!file) return;
        const { invoke } = await import("@tauri-apps/api/core");
        await invoke("write_text_file", { path: file, content: payload });
      } else {
        localStorage.setItem(PROGRESS_KEY, payload);
      }
    } catch {
      /* ignore */
    }
  }, 400);
}

export function getSavedBookProgress(path: string): BookProgressEntry | null {
  return progressCache[normProgressKey(path)] ?? null;
}

export function recordBookScroll(tabId: string, scrollRatio: number): void {
  const st = get(activeBooks)[tabId];
  if (!st || !st.path) return;
  const clamped = Math.max(0, Math.min(1, scrollRatio));
  const key = normProgressKey(st.path);
  const prev = progressCache[key];
  progressCache[key] = {
    chapterIndex: st.chapterIndex,
    scrollRatio: clamped,
    title: st.book.title,
    updatedAt: Date.now(),
  };
  if (!prev || prev.chapterIndex !== st.chapterIndex || Math.abs(prev.scrollRatio - clamped) > 0.01) {
    scheduleSaveProgress();
  }
}

export function bindBookDisposal(): void {
  if (disposeBound) return;
  disposeBound = true;
  onTabDisposed((id) => {
    disposeBook(id);
  });
}

export function attachBook(
  tabId: string,
  path: string,
  book: ParsedEbook,
  initialChapter = 0,
): void {
  bindBookDisposal();
  const prev = get(activeBooks)[tabId];
  if (prev && prev.book !== book) {
    try {
      prev.book.dispose();
    } catch {
      /* ignore */
    }
  }
  const clamped = Math.max(0, Math.min(book.chapters.length - 1, initialChapter));
  activeBooks.update((map) => ({
    ...map,
    [tabId]: {
      tabId,
      path,
      book,
      chapterIndex: clamped,
      loading: false,
      error: "",
    },
  }));
}

export function disposeBook(tabId: string): void {
  const map = get(activeBooks);
  const entry = map[tabId];
  if (!entry) return;
  try {
    entry.book.dispose();
  } catch {
    /* ignore */
  }
  activeBooks.update((m) => {
    const copy = { ...m };
    delete copy[tabId];
    return copy;
  });
}

export async function switchBookChapter(
  tabId: string,
  targetIndex: number,
): Promise<boolean> {
  const entry = get(activeBooks)[tabId];
  if (!entry) return false;
  const maxIdx = entry.book.chapters.length - 1;
  const clamped = Math.max(0, Math.min(maxIdx, targetIndex));
  if (clamped === entry.chapterIndex && !entry.error) return true;

  activeBooks.update((m) => ({
    ...m,
    [tabId]: { ...m[tabId], loading: true, error: "" },
  }));

  try {
    const md = await entry.book.loadChapterMarkdown(clamped);
    // 确认标签未被关闭或替换为其他书籍
    const latest = get(activeBooks)[tabId];
    if (!latest || latest.book !== entry.book) return false;

    reloadTabContent(tabId, md);
    activeBooks.update((m) => ({
      ...m,
      [tabId]: { ...m[tabId], chapterIndex: clamped, loading: false, error: "" },
    }));

    progressCache[normProgressKey(entry.path)] = {
      chapterIndex: clamped,
      scrollRatio: 0,
      title: entry.book.title,
      updatedAt: Date.now(),
    };
    scheduleSaveProgress();
    return true;
  } catch (e) {
    activeBooks.update((m) => ({
      ...m,
      [tabId]: { ...m[tabId], loading: false, error: String(e) },
    }));
    return false;
  }
}

export async function exportFullBookAsMarkdown(tabId: string): Promise<string> {
  const entry = get(activeBooks)[tabId];
  if (!entry) {
    return getTab(tabId)?.content ?? "";
  }
  const parts: string[] = [];
  const head = [`# ${entry.book.title}`];
  if (entry.book.author) head.push(`> 作者：${entry.book.author}`);
  parts.push(head.join("\n\n"));

  const total = entry.book.chapters.length;
  for (let i = 0; i < total; i++) {
    const chMd = await entry.book.loadChapterMarkdown(i);
    if (chMd.trim()) parts.push(chMd.trim());
  }
  return parts.join("\n\n---\n\n");
}
