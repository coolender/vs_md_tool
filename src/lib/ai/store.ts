import { writable, get } from "svelte/store";
import { isTauri } from "../tauri/fs.ts";
import { PROVIDER_PRESETS } from "./presets.ts";
import type {
  AiActionDispatch,
  AiConfig,
  AiPanelMode,
  AiProfile,
  AiScopeMode,
  AiShortcuts,
  ChatMessage,
  ComposerDockMode,
  DiffProposal,
  FloatingPanelRect,
  FloatingRect,
  LinkedDirEntry,
  SelectionPopoverMode,
  XRayItem,
} from "./types.ts";

export const DEFAULT_AI_SHORTCUTS: AiShortcuts = {
  togglePanel: "Ctrl+J",
  inlineEdit: "Ctrl+Shift+A",
  smartPaste: "Ctrl+Shift+V",
  toggleGhost: "Alt+\\",
};

const STORAGE_KEY = "vsmreader.ai";

function createDefaultProfile(): AiProfile {
  const p = PROVIDER_PRESETS[0];
  return {
    id: "default-deepseek",
    name: p.name,
    presetId: p.id,
    baseUrl: p.baseUrl,
    apiKey: "",
    model: p.defaultModel,
    visionModel: "",
  };
}

const DEFAULTS: AiConfig = {
  enabled: false, // 默认完全静默关闭
  activeProfileId: "default-deepseek",
  profiles: [createDefaultProfile()],
  proxyUrl: "",
  selectionPopover: true,
  selectionPopoverMode: "auto",
  ghostCompletion: false,
  sidecarAnnotations: true,
  persistHistory: true,
  panelWidth: 360,
  panelMode: "docked",
  inputHeight: 76,
  composerDock: "bottom",
  aiToolsCollapsed: false,
  customPrompts: [
    {
      id: "cp-summary-bullets",
      name: "提炼 3 条要点",
      prompt: "请将这段内容提炼为 3 条简明核心要点：",
      target: "selection",
    },
  ],
  shortcuts: { ...DEFAULT_AI_SHORTCUTS },
  linkedRepos: {},
  recentLinkedDirs: [],
  defaultScopeMode: "single",
  codingToolReadOnly: true,
};

function syncDomFlag(enabled: boolean) {
  if (typeof document !== "undefined") {
    document.documentElement.dataset.aiEnabled = enabled ? "true" : "false";
  }
}

function mergeConfig(raw: Partial<AiConfig> | null | undefined): AiConfig {
  const profiles =
    raw?.profiles && Array.isArray(raw.profiles) && raw.profiles.length > 0
      ? raw.profiles
      : [createDefaultProfile()];
  const activeProfileId =
    raw?.activeProfileId && profiles.some((p) => p.id === raw.activeProfileId)
      ? raw.activeProfileId
      : profiles[0].id;
  let selectionPopoverMode: SelectionPopoverMode = "auto";
  if (
    raw?.selectionPopoverMode === "auto" ||
    raw?.selectionPopoverMode === "alt" ||
    raw?.selectionPopoverMode === "off"
  ) {
    selectionPopoverMode = raw.selectionPopoverMode;
  } else if (raw?.selectionPopover === false) {
    selectionPopoverMode = "off";
  }
  return {
    ...DEFAULTS,
    ...(raw ?? {}),
    profiles,
    activeProfileId,
    selectionPopoverMode,
    selectionPopover: selectionPopoverMode !== "off",
    customPrompts: Array.isArray(raw?.customPrompts)
      ? raw!.customPrompts
      : DEFAULTS.customPrompts,
    shortcuts: {
      ...DEFAULT_AI_SHORTCUTS,
      ...(raw?.shortcuts ?? {}),
    },
    linkedRepos:
      raw?.linkedRepos && typeof raw.linkedRepos === "object" && !Array.isArray(raw.linkedRepos)
        ? raw.linkedRepos
        : {},
    recentLinkedDirs: Array.isArray(raw?.recentLinkedDirs)
      ? raw!.recentLinkedDirs.filter((x): x is string => typeof x === "string" && x.trim().length > 0).slice(0, 10)
      : [],
    defaultScopeMode:
      raw?.defaultScopeMode === "tabs" || raw?.defaultScopeMode === "folder"
        ? raw.defaultScopeMode
        : ("single" satisfies AiScopeMode),
    panelMode:
      raw?.panelMode === "floating"
        ? "floating"
        : ("docked" satisfies AiPanelMode),
    panelFloatRect:
      raw?.panelFloatRect &&
      typeof raw.panelFloatRect.x === "number" &&
      typeof raw.panelFloatRect.y === "number" &&
      typeof raw.panelFloatRect.width === "number" &&
      typeof raw.panelFloatRect.height === "number"
        ? (raw.panelFloatRect as FloatingPanelRect)
        : undefined,
    composerDock:
      raw?.composerDock === "top" || raw?.composerDock === "float"
        ? raw.composerDock
        : ("bottom" satisfies ComposerDockMode),
    composerFloatPos:
      raw?.composerFloatPos &&
      typeof raw.composerFloatPos.x === "number" &&
      typeof raw.composerFloatPos.y === "number" &&
      typeof raw.composerFloatPos.width === "number"
        ? (raw.composerFloatPos as FloatingRect)
        : undefined,
    aiToolsCollapsed: Boolean(raw?.aiToolsCollapsed),
    codingToolReadOnly: raw?.codingToolReadOnly ?? true,
  };
}

function loadBrowser(): AiConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return mergeConfig(null);
    return mergeConfig(JSON.parse(raw));
  } catch {
    return mergeConfig(null);
  }
}

async function loadTauri(): Promise<AiConfig> {
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const dir = await invoke<string | null>("app_data_dir");
    if (!dir) return loadBrowser();
    const text = await invoke<string>("read_text_file", {
      path: dir.replace(/[\\/]+$/, "") + "/ai.json",
    }).catch(() => null);
    if (!text) return mergeConfig(null);
    return mergeConfig(JSON.parse(text));
  } catch {
    return loadBrowser();
  }
}

async function saveTauri(cfg: AiConfig) {
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const dir = await invoke<string | null>("app_data_dir");
    if (!dir) return;
    await invoke("write_text_file", {
      path: dir.replace(/[\\/]+$/, "") + "/ai.json",
      content: JSON.stringify(cfg, null, 2),
    });
  } catch {
    /* ignore */
  }
}

function saveBrowser(cfg: AiConfig) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    /* ignore */
  }
}

const initial = loadBrowser();
syncDomFlag(initial.enabled);
export const aiConfig = writable<AiConfig>(initial);

let _loaded = false;
export async function loadAiConfig(): Promise<void> {
  if (_loaded) return;
  _loaded = true;
  if (isTauri) {
    const cfg = await loadTauri();
    syncDomFlag(cfg.enabled);
    aiConfig.set(cfg);
  }
  aiConfig.subscribe((cfg) => {
    syncDomFlag(cfg.enabled);
    if (!cfg.enabled) {
      aiPanelOpen.set(false);
      activeXRay.set([]);
      pendingDiff.set(null);
    }
    if (isTauri) void saveTauri(cfg);
    else saveBrowser(cfg);
  });
}

export function updateAiConfig(patch: Partial<AiConfig>): void {
  const normalized: Partial<AiConfig> = { ...patch };
  if ("selectionPopoverMode" in normalized && normalized.selectionPopoverMode) {
    normalized.selectionPopover = normalized.selectionPopoverMode !== "off";
  } else if ("selectionPopover" in normalized && !("selectionPopoverMode" in normalized)) {
    normalized.selectionPopoverMode = normalized.selectionPopover ? "auto" : "off";
  }
  aiConfig.update((c) => mergeConfig({ ...c, ...normalized }));
}

export function getActiveProfile(cfg: AiConfig = get(aiConfig)): AiProfile {
  return (
    cfg.profiles.find((p) => p.id === cfg.activeProfileId) ?? cfg.profiles[0]
  );
}

/** 右侧 AI 抽屉显隐（默认关闭） */
export const aiPanelOpen = writable(false);

/** 三色 X 光导读高亮结果 */
export const activeXRay = writable<XRayItem[]>([]);

/** 编辑区内联 Diff 提案（幽灵/改写确认条） */
export const pendingDiff = writable<DiffProposal | null>(null);

/** 外部操作触发队列（划词浮窗 / 快捷键 → AiPanel） */
export const pendingAiAction = writable<AiActionDispatch | null>(null);

export function dispatchAiAction(action: AiActionDispatch): void {
  aiPanelOpen.set(true);
  pendingAiAction.set(action);
}

/** 按标签独立缓存对话历史 */
const chatStoreMap = new Map<string, ChatMessage[]>();

export function getTabChatHistory(tabId: string): ChatMessage[] {
  return chatStoreMap.get(tabId) ?? [];
}

export function saveTabChatHistory(tabId: string, messages: ChatMessage[]): void {
  if (!tabId) return;
  chatStoreMap.set(tabId, messages);
}

export function clearTabChatHistory(tabId: string): void {
  chatStoreMap.delete(tabId);
}

/** 跨组件请求打开设置弹窗（并定位到 AI 设置锚点） */
export const settingsModalRequest = writable<{ open: boolean; focusAi?: boolean }>({
  open: false,
});

export function openAiSettings(): void {
  settingsModalRequest.set({ open: true, focusAi: true });
}

/** 校验键盘事件是否匹配快捷键字符串（支持 Ctrl/Cmd+Shift+Alt+Key） */
export function matchesShortcut(
  e: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey">,
  combo: string,
): boolean {
  const parts = combo
    .split("+")
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);
  if (parts.length === 0) return false;

  let needMod = false;
  let needShift = false;
  let needAlt = false;
  let targetKey = "";

  for (const part of parts) {
    if (part === "ctrl" || part === "cmd" || part === "meta" || part === "mod") {
      needMod = true;
    } else if (part === "shift") {
      needShift = true;
    } else if (part === "alt" || part === "option") {
      needAlt = true;
    } else {
      targetKey = part;
    }
  }
  if (!targetKey) return false;

  const hasMod = Boolean(e.ctrlKey || e.metaKey);
  if (hasMod !== needMod) return false;
  if (Boolean(e.shiftKey) !== needShift) return false;
  if (Boolean(e.altKey) !== needAlt) return false;

  const pressed = (e.key ?? "").toLowerCase();
  if (targetKey === "space") return pressed === " ";
  return pressed === targetKey;
}

/** 划词浮窗会话内临时静音状态（仅本次启动生效，不写入磁盘设置） */
export interface PopoverMuteState {
  sessionMuted: boolean;
  mutedDocKeys: string[];
}

export const popoverMute = writable<PopoverMuteState>({
  sessionMuted: false,
  mutedDocKeys: [],
});

export function docMuteKey(tabId: string, docPath: string | null): string {
  if (docPath && docPath.trim()) {
    return `path:${docPath.replace(/\\/g, "/").toLowerCase()}`;
  }
  return `tab:${tabId || "default"}`;
}

export function mutePopoverForSession(): void {
  popoverMute.update((m) => ({ ...m, sessionMuted: true }));
}

export function mutePopoverForDoc(tabId: string, docPath: string | null): void {
  const key = docMuteKey(tabId, docPath);
  popoverMute.update((m) =>
    m.mutedDocKeys.includes(key)
      ? m
      : { ...m, mutedDocKeys: [...m.mutedDocKeys, key] },
  );
}

export function unmutePopoverDoc(tabId: string, docPath: string | null): void {
  const key = docMuteKey(tabId, docPath);
  popoverMute.update((m) => ({
    ...m,
    mutedDocKeys: m.mutedDocKeys.filter((k) => k !== key),
  }));
}

export function unmutePopoverAll(): void {
  popoverMute.set({ sessionMuted: false, mutedDocKeys: [] });
}

export function isPopoverAllowed(
  cfg: AiConfig,
  mute: PopoverMuteState,
  tabId: string,
  docPath: string | null,
  altHeld: boolean,
): {
  allowed: boolean;
  reason: "ok" | "ai-off" | "mode-off" | "need-alt" | "session-muted" | "doc-muted";
} {
  if (!cfg.enabled) return { allowed: false, reason: "ai-off" };
  const mode: SelectionPopoverMode =
    cfg.selectionPopoverMode ?? (cfg.selectionPopover ? "auto" : "off");
  if (mode === "off") return { allowed: false, reason: "mode-off" };
  if (mute.sessionMuted) return { allowed: false, reason: "session-muted" };
  if (mute.mutedDocKeys.includes(docMuteKey(tabId, docPath))) {
    return { allowed: false, reason: "doc-muted" };
  }
  if (mode === "alt" && !altHeld) {
    return { allowed: false, reason: "need-alt" };
  }
  return { allowed: true, reason: "ok" };
}

export function normalizeDirPath(dir: string): string {
  return dir.trim().replace(/[\\/]+$/, "");
}

export function repoScopeKey(docPath: string | null): string {
  if (!docPath || !docPath.trim()) return "__global__";
  const norm = docPath.trim().replace(/\\/g, "/");
  const idx = norm.lastIndexOf("/");
  if (idx <= 0) return "__global__";
  return norm.slice(0, idx).toLowerCase();
}

export function getLinkedDirEntriesForDoc(
  cfg: AiConfig,
  docPath: string | null,
): LinkedDirEntry[] {
  const key = repoScopeKey(docPath);
  const rawList = cfg.linkedRepos?.[key];
  if (!Array.isArray(rawList)) return [];
  const out: LinkedDirEntry[] = [];
  const seen = new Set<string>();
  for (const item of rawList) {
    const pathVal =
      typeof item === "string"
        ? normalizeDirPath(item)
        : item && typeof item.path === "string"
          ? normalizeDirPath(item.path)
          : "";
    if (!pathVal) continue;
    const norm = pathVal.replace(/\\/g, "/").toLowerCase();
    if (seen.has(norm)) continue;
    seen.add(norm);
    out.push({
      path: pathVal,
      enabled: typeof item === "string" ? true : item.enabled !== false,
    });
  }
  return out;
}

export function getLinkedReposForDoc(cfg: AiConfig, docPath: string | null): string[] {
  return getLinkedDirEntriesForDoc(cfg, docPath)
    .filter((e) => e.enabled)
    .map((e) => e.path);
}

export function addLinkedRepoForDoc(docPath: string | null, repoDir: string): void {
  const clean = normalizeDirPath(repoDir);
  if (!clean) return;
  const key = repoScopeKey(docPath);
  const cleanLower = clean.replace(/\\/g, "/").toLowerCase();
  aiConfig.update((c) => {
    const map = { ...(c.linkedRepos ?? {}) };
    const entries = getLinkedDirEntriesForDoc(c, docPath);
    const existingIdx = entries.findIndex(
      (x) => x.path.replace(/\\/g, "/").toLowerCase() === cleanLower,
    );
    const nextEntries =
      existingIdx >= 0
        ? entries.map((x, i) => (i === existingIdx ? { ...x, enabled: true } : x))
        : [...entries, { path: clean, enabled: true }];
    map[key] = nextEntries;

    const prevRecent = Array.isArray(c.recentLinkedDirs) ? c.recentLinkedDirs : [];
    const nextRecent = [
      clean,
      ...prevRecent.filter((x) => x.replace(/\\/g, "/").toLowerCase() !== cleanLower),
    ].slice(0, 10);

    return mergeConfig({ ...c, linkedRepos: map, recentLinkedDirs: nextRecent });
  });
}

export function toggleLinkedRepoForDoc(docPath: string | null, repoDir: string): void {
  const key = repoScopeKey(docPath);
  const targetLower = normalizeDirPath(repoDir).replace(/\\/g, "/").toLowerCase();
  aiConfig.update((c) => {
    const map = { ...(c.linkedRepos ?? {}) };
    const entries = getLinkedDirEntriesForDoc(c, docPath);
    map[key] = entries.map((x) =>
      x.path.replace(/\\/g, "/").toLowerCase() === targetLower
        ? { ...x, enabled: !x.enabled }
        : x,
    );
    return mergeConfig({ ...c, linkedRepos: map });
  });
}

export function removeLinkedRepoForDoc(docPath: string | null, repoDir: string): void {
  const key = repoScopeKey(docPath);
  const targetLower = normalizeDirPath(repoDir).replace(/\\/g, "/").toLowerCase();
  aiConfig.update((c) => {
    const map = { ...(c.linkedRepos ?? {}) };
    const entries = getLinkedDirEntriesForDoc(c, docPath);
    const next = entries.filter(
      (x) => x.path.replace(/\\/g, "/").toLowerCase() !== targetLower,
    );
    if (next.length > 0) map[key] = next;
    else delete map[key];
    return mergeConfig({ ...c, linkedRepos: map });
  });
}
