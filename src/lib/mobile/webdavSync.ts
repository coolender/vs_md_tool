/**
 * WebDAV 同步预设与 IPC 封装（按需动态 import() 懒加载）。
 */

import { isTauri } from "../tauri/fs.ts";
import { reloadBookProgressFromDisk } from "../formats/bookStore.ts";
import { bumpLibraryRevision, refreshLibraryItems } from "./libraryVault.ts";

export interface WebDavConfig {
  baseUrl: string;
  username: string;
  password: string;
  remoteFolder: string;
  syncEbooks: boolean;
  proxyUrl?: string | null;
}

export interface WebDavTestResult {
  ok: boolean;
  rootUrl: string;
  status: number;
  entryCount: number;
  message: string;
}

export interface WebDavSyncSummary {
  uploaded: number;
  downloaded: number;
  conflictsBackedUp: number;
  progressMerged: number;
  skipped: number;
  syncedAtMs: number;
  errors: string[];
}

export interface WebDavPreset {
  id: string;
  label: string;
  baseUrl: string;
  hint: string;
}

export const WEBDAV_PRESETS: WebDavPreset[] = [
  {
    id: "jianguoyun",
    label: "坚果云",
    baseUrl: "https://dav.jianguoyun.com/dav/",
    hint: "请填写邮箱账号与「应用专用密码」（勿用登录密码）",
  },
  {
    id: "nextcloud",
    label: "Nextcloud",
    baseUrl: "https://your-nextcloud.example/remote.php/dav/files/USERNAME/",
    hint: "替换域名与 USERNAME 为你的 Nextcloud 账号",
  },
  {
    id: "synology",
    label: "群晖 / NAS",
    baseUrl: "http://192.168.1.10:5005/",
    hint: "需在 NAS 套件中心启用 WebDAV Server（HTTPS 常用端口 5006）",
  },
  {
    id: "alist",
    label: "Alist / OpenList",
    baseUrl: "http://192.168.1.10:5244/dav/",
    hint: "使用 Alist 后台设置的 WebDAV 账号与密码",
  },
];

export function normalizeWebDavBaseInput(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  return trimmed.endsWith("/") ? trimmed : `${trimmed}/`;
}

export function isValidWebDavUrl(raw: string): boolean {
  const trimmed = raw.trim();
  return /^https?:\/\/[^/\s]+/i.test(trimmed);
}

export function defaultWebDavConfig(): WebDavConfig {
  return {
    baseUrl: "https://dav.jianguoyun.com/dav/",
    username: "",
    password: "",
    remoteFolder: "VsMReader",
    syncEbooks: false,
    proxyUrl: null,
  };
}

export async function loadWebDavConfig(): Promise<WebDavConfig> {
  if (!isTauri) return defaultWebDavConfig();
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const loaded = await invoke<WebDavConfig | null>("webdav_load_config");
    return loaded ? { ...defaultWebDavConfig(), ...loaded } : defaultWebDavConfig();
  } catch {
    return defaultWebDavConfig();
  }
}

export async function saveWebDavConfig(config: WebDavConfig): Promise<boolean> {
  if (!isTauri) return false;
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<boolean>("webdav_save_config", {
    config: {
      ...config,
      baseUrl: normalizeWebDavBaseInput(config.baseUrl),
      remoteFolder: config.remoteFolder.trim() || "VsMReader",
    },
  });
}

export async function testWebDavConnection(config: WebDavConfig): Promise<WebDavTestResult> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<WebDavTestResult>("webdav_test_connection", {
    config: {
      ...config,
      baseUrl: normalizeWebDavBaseInput(config.baseUrl),
      remoteFolder: config.remoteFolder.trim() || "VsMReader",
    },
  });
}

export async function runWebDavSync(config: WebDavConfig): Promise<WebDavSyncSummary> {
  const { invoke } = await import("@tauri-apps/api/core");
  const normalized: WebDavConfig = {
    ...config,
    baseUrl: normalizeWebDavBaseInput(config.baseUrl),
    remoteFolder: config.remoteFolder.trim() || "VsMReader",
  };
  await saveWebDavConfig(normalized);
  const summary = await invoke<WebDavSyncSummary>("webdav_sync_now", { config: normalized });
  await reloadBookProgressFromDisk();
  await refreshLibraryItems().catch(() => {});
  bumpLibraryRevision();
  return summary;
}
