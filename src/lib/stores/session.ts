/**
 * 会话持久化：记住上次正常关闭/切换时已打开的文件标签、当前活动标签与各自模式，
 * 下次启动自动恢复工作现场（跳过不存在的外部文件）。
 */
import { get } from "svelte/store";
import { tabs, activeId, openFileInTab, samePath } from "./doc.ts";
import { mode, getTabMode, saveTabMode, type Mode } from "./mode.ts";
import { isTauri, isMobile, readTextFile } from "../tauri/fs.ts";
import { openDocumentFromPath } from "../formats/loader.ts";
import { isMarkdownPath } from "../formats/detector.ts";

export interface SessionData {
  paths: string[];
  activePath: string | null;
  modes: Record<string, Mode>;
}

const STORAGE_KEY = "vsmreader.session";
let saveTimer: ReturnType<typeof setTimeout> | null = null;
let enabled = false;

async function sessionFilePath(): Promise<string | null> {
  if (!isTauri) return null;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const dir = await invoke<string | null>("app_data_dir");
    if (!dir) return null;
    return dir.replace(/[\\/]+$/, "") + "/session.json";
  } catch {
    return null;
  }
}

export async function loadSession(): Promise<SessionData | null> {
  if (isTauri) {
    const file = await sessionFilePath();
    if (!file) return null;
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const text = await invoke<string>("read_text_file", { path: file });
      const parsed = JSON.parse(text) as SessionData;
      if (parsed && Array.isArray(parsed.paths)) return parsed;
    } catch {
      /* 首次启动尚无 session.json */
    }
    return null;
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SessionData;
    return parsed && Array.isArray(parsed.paths) ? parsed : null;
  } catch {
    return null;
  }
}

export async function saveSessionNow(): Promise<void> {
  if (isMobile) return;
  const list = get(tabs);
  const curId = get(activeId);
  const curMode = get(mode);

  const paths: string[] = [];
  const modes: Record<string, Mode> = {};
  let activePath: string | null = null;

  for (const t of list) {
    if (!t.path) continue;
    paths.push(t.path);
    const m = t.id === curId ? curMode : (getTabMode(t.id) ?? "read");
    modes[t.path] = m;
    if (t.id === curId) activePath = t.path;
  }

  const data: SessionData = { paths, activePath, modes };
  const payload = JSON.stringify(data, null, 2);

  if (isTauri) {
    const file = await sessionFilePath();
    if (!file) return;
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("write_text_file", { path: file, content: payload });
    } catch {
      /* ignore */
    }
  } else {
    try {
      localStorage.setItem(STORAGE_KEY, payload);
    } catch {
      /* ignore */
    }
  }
}

function scheduleSave() {
  if (!enabled) return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    void saveSessionNow();
  }, 400);
}

/** 启动时从磁盘恢复上次打开的标签页与模式 */
export async function restoreSavedSession(): Promise<void> {
  if (!isTauri || isMobile) return;
  const data = await loadSession();
  if (!data || data.paths.length === 0) return;

  let activeTabId: string | null = null;
  for (const p of data.paths) {
    try {
      const id = isMarkdownPath(p)
        ? openFileInTab(p, await readTextFile(p))
        : await openDocumentFromPath(p);
      if (!id) continue;
      const savedMode = data.modes?.[p];
      if (savedMode === "split" || savedMode === "read" || savedMode === "edit") {
        saveTabMode(id, savedMode);
      }
      if (data.activePath && samePath(data.activePath, p)) {
        activeTabId = id;
      }
    } catch {
      /* 已删除或移动的文件静默跳过 */
    }
  }

  if (activeTabId) {
    activeId.set(activeTabId);
    const activeTabObj = get(tabs).find((t) => t.id === activeTabId);
    const m = activeTabObj?.path ? data.modes?.[activeTabObj.path] : undefined;
    if (m === "split" || m === "read" || m === "edit") {
      mode.set(m);
    }
  }
}

/** 在启动恢复完成后启用自动会话保存 */
export function enableSessionPersistence(): void {
  if (enabled) return;
  enabled = true;
  tabs.subscribe(scheduleSave);
  activeId.subscribe(scheduleSave);
  mode.subscribe(scheduleSave);
}
