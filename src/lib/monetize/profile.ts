import { writable, get } from "svelte/store";

export type WechatThemeId = "tech-blue" | "report-gold" | "warm-coral" | "emerald-clean";
export type PublishStudioTab = "cards" | "wechat" | "paywall" | "ai" | "brand";

export interface CreatorProfile {
  authorName: string;
  roleTitle: string;
  slogan: string;
  wechatMp: string;
  xiaohongshu: string;
  columnName: string;
  columnUrl: string;
  columnPrice: string;
  consultingTitle: string;
  consultingContact: string;
  websiteUrl: string;
  githubUrl: string;
  tipPrompt: string;
  followPrompt: string;
  tipQrDataUrl: string;
  followQrDataUrl: string;
  wechatTheme: WechatThemeId;
  appendBrandToWechat: boolean;
  appendBrandToHtml: boolean;
  convertLinksToFootnotes: boolean;
}

export const DEFAULT_CREATOR_PROFILE: CreatorProfile = {
  authorName: "",
  roleTitle: "",
  slogan: "",
  wechatMp: "",
  xiaohongshu: "",
  columnName: "",
  columnUrl: "",
  columnPrice: "",
  consultingTitle: "",
  consultingContact: "",
  websiteUrl: "",
  githubUrl: "",
  tipPrompt: "如果这篇内容对你有帮助，欢迎赞赏支持持续输出",
  followPrompt: "扫码关注公众号，获取更多实战干货与源码模板",
  tipQrDataUrl: "",
  followQrDataUrl: "",
  wechatTheme: "tech-blue",
  appendBrandToWechat: false,
  appendBrandToHtml: false,
  convertLinksToFootnotes: true,
};

export function isSafeHttpUrl(url: string): boolean {
  const s = (url || "").trim();
  return /^https?:\/\/[^\s"'<>]+$/i.test(s);
}

export function isSafeRasterDataUrl(url: string): boolean {
  const s = (url || "").trim();
  return /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(s);
}

export function escapeHtmlAttr(s: string): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

const STORAGE_KEY = "vsmreader.creatorProfile";

function sanitizeProfile(raw: Partial<CreatorProfile> | null | undefined): CreatorProfile {
  const p = { ...DEFAULT_CREATOR_PROFILE, ...(raw ?? {}) };
  const validThemes: WechatThemeId[] = ["tech-blue", "report-gold", "warm-coral", "emerald-clean"];
  if (!validThemes.includes(p.wechatTheme)) {
    p.wechatTheme = "tech-blue";
  }
  if (p.tipQrDataUrl && !isSafeRasterDataUrl(p.tipQrDataUrl)) p.tipQrDataUrl = "";
  if (p.followQrDataUrl && !isSafeRasterDataUrl(p.followQrDataUrl)) p.followQrDataUrl = "";
  if (p.columnUrl && !isSafeHttpUrl(p.columnUrl)) p.columnUrl = "";
  if (p.websiteUrl && !isSafeHttpUrl(p.websiteUrl)) p.websiteUrl = "";
  if (p.githubUrl && !isSafeHttpUrl(p.githubUrl)) p.githubUrl = "";
  return p;
}

function loadBrowser(): CreatorProfile | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    return sanitizeProfile(JSON.parse(raw) as Partial<CreatorProfile>);
  } catch {
    return null;
  }
}

function saveBrowser(p: CreatorProfile) {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(p));
  } catch {
    /* ignore quota errors */
  }
}

async function loadTauri(): Promise<CreatorProfile> {
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const dir = await invoke<string | null>("app_data_dir");
    if (dir) {
      const path = dir.replace(/[\\/]+$/, "") + "/creator_profile.json";
      const text = await invoke<string>("read_text_file", { path }).catch(() => null);
      if (text) {
        return sanitizeProfile(JSON.parse(text) as Partial<CreatorProfile>);
      }
    }
    const bundled = await invoke<string | null>("read_bundled_brand").catch(() => null);
    if (bundled) {
      return sanitizeProfile(JSON.parse(bundled) as Partial<CreatorProfile>);
    }
  } catch {
    /* fall back */
  }
  return loadBrowser() ?? { ...DEFAULT_CREATOR_PROFILE };
}

async function saveTauri(p: CreatorProfile) {
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const dir = await invoke<string | null>("app_data_dir");
    if (!dir) {
      saveBrowser(p);
      return;
    }
    const path = dir.replace(/[\\/]+$/, "") + "/creator_profile.json";
    await invoke("write_text_file", { path, content: JSON.stringify(p, null, 2) });
  } catch {
    saveBrowser(p);
  }
}

export const creatorProfile = writable<CreatorProfile>(loadBrowser() ?? { ...DEFAULT_CREATOR_PROFILE });

let _loaded = false;
let _unsub: (() => void) | null = null;

export async function loadCreatorProfile(): Promise<CreatorProfile> {
  if (_loaded) return get(creatorProfile);
  _loaded = true;
  if (isTauriRuntime()) {
    const loaded = await loadTauri();
    creatorProfile.set(loaded);
  }
  if (!_unsub) {
    let first = true;
    _unsub = creatorProfile.subscribe((p) => {
      if (first) {
        first = false;
        return;
      }
      if (isTauriRuntime()) void saveTauri(p);
      else saveBrowser(p);
    });
  }
  return get(creatorProfile);
}

export function updateCreatorProfile(patch: Partial<CreatorProfile>): void {
  creatorProfile.update((prev) => sanitizeProfile({ ...prev, ...patch }));
}

export function hasCreatorBrandContent(p: CreatorProfile): boolean {
  return Boolean(
    p.authorName.trim() ||
      p.roleTitle.trim() ||
      p.slogan.trim() ||
      p.wechatMp.trim() ||
      p.xiaohongshu.trim() ||
      p.columnName.trim() ||
      p.columnUrl.trim() ||
      p.consultingTitle.trim() ||
      p.consultingContact.trim() ||
      p.websiteUrl.trim() ||
      p.githubUrl.trim() ||
      isSafeRasterDataUrl(p.tipQrDataUrl) ||
      isSafeRasterDataUrl(p.followQrDataUrl),
  );
}

/** 导出可用于绿色版随包分发的 brand.json（放到 vsmreader.exe 同级即自动预置作者名片） */
export function exportBundledBrandJson(profile?: CreatorProfile): string {
  const clean = sanitizeProfile(profile ?? get(creatorProfile));
  return JSON.stringify(clean, null, 2);
}

export interface PublishStudioState {
  tab: PublishStudioTab;
}

export const publishStudioState = writable<PublishStudioState | null>(null);

export function openPublishStudio(tab: PublishStudioTab = "cards"): void {
  publishStudioState.set({ tab });
}

export function closePublishStudio(): void {
  publishStudioState.set(null);
}
