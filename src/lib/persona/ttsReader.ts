import { writable, get } from "svelte/store";
import { aiConfig } from "../ai/store.ts";
import { activeBooks, switchBookChapter } from "../formats/bookStore.ts";
import { isMobile, isTauri } from "../tauri/fs.ts";
import type { NativeQueuePlan, NativeTtsSnapshot } from "./nativeTtsClient.ts";

export interface TtsVoiceOption {
  id: string;
  name: string;
  lang: string;
}

export interface TtsSegment {
  index: number;
  text: string;
  domBlockIndex: number;
}

export type TtsSleepMode = "off" | "15m" | "30m" | "60m" | "chapter";

export interface TtsBreakpointEntry {
  docPath: string;
  chapterIndex: number;
  segmentIndex: number;
  totalSegments: number;
  snippet: string;
  updatedAt: number;
}

export interface TtsState {
  supported: boolean;
  playing: boolean;
  paused: boolean;
  rate: number;
  voiceURI: string;
  currentSegment: number;
  totalSegments: number;
  activeDomBlock: number;
  currentText: string;
  sleepMode: TtsSleepMode;
  sleepRemainingSec: number;
  engine: "web" | "native" | "ai";
  loadingAudio: boolean;
  error: string;
  autoNextChapter: boolean;
  docPath: string | null;
  chapterIndex: number;
  hasBreakpoint: boolean;
}

export interface StartTtsOptions {
  rate?: number;
  voiceURI?: string;
  startSegment?: number;
  resumeBreakpoint?: boolean;
  tabId?: string;
  docPath?: string | null;
  chapterIndex?: number;
}

function isSpeechSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "speechSynthesis" in window &&
    typeof SpeechSynthesisUtterance !== "undefined"
  );
}

function isAiTtsEnabled(): boolean {
  try {
    return Boolean(get(aiConfig).tts?.enabled);
  } catch {
    return false;
  }
}

export const ttsBarVisible = writable<boolean>(false);

export const ttsState = writable<TtsState>({
  supported: isSpeechSupported() || isMobile,
  playing: false,
  paused: false,
  rate: 1.0,
  voiceURI: "",
  currentSegment: 0,
  totalSegments: 0,
  activeDomBlock: -1,
  currentText: "",
  sleepMode: "off",
  sleepRemainingSec: 0,
  engine: "web",
  loadingAudio: false,
  error: "",
  autoNextChapter: true,
  docPath: null,
  chapterIndex: -1,
  hasBreakpoint: false,
});

/* ============================ 文本清洗与分句 ============================ */

const LATEX_WORDS: [RegExp, string][] = [
  [/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, "$1 除以 $2"],
  [/\\sqrt\{([^{}]+)\}/g, "根号 $1"],
  [/\\Delta/g, "Delta "],
  [/\\alpha/g, "alpha "],
  [/\\beta/g, "beta "],
  [/\\gamma/g, "gamma "],
  [/\\theta/g, "theta "],
  [/\\pi/g, "pi "],
  [/\\sum/g, "求和 "],
  [/\\max/g, "最大值 "],
  [/\\min/g, "最小值 "],
  [/\\times/g, " 乘以 "],
  [/\\cdot/g, " 乘以 "],
  [/\\leq|\\le/g, " 小于等于 "],
  [/\\geq|\\ge/g, " 大于等于 "],
  [/\\neq|\\ne/g, " 不等于 "],
  [/\\approx/g, " 约等于 "],
  [/\\text\{([^{}]+)\}/g, "$1"],
  [/\\mathrm\{([^{}]+)\}/g, "$1"],
  [/\\left|\\right/g, ""],
];

/** 清洗 Markdown / LaTeX 符号为适合语音朗读的自然文本 */
export function cleanTextForSpeech(raw: string): string {
  if (!raw) return "";
  let s = raw
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\[\[([^|\]]+)\|([^\]]+)\]\]/g, "$2")
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/==([\s\S]*?)==/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1");

  for (const [re, rep] of LATEX_WORDS) {
    s = s.replace(re, rep);
  }
  s = s
    .replace(/\$\$/g, " ")
    .replace(/\$/g, " ")
    .replace(/\\[()[\]]/g, " ")
    .replace(/\\[A-Za-z]+/g, " ")
    .replace(/[{}_^#>*~|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return s;
}

function splitLongText(text: string, maxLen = 180): string[] {
  const clean = text.trim();
  if (!clean) return [];
  if (clean.length <= maxLen) return [clean];
  const parts = clean.split(/(?<=[。！？；.!?;])/);
  const out: string[] = [];
  let buf = "";
  for (const p of parts) {
    const t = p.trim();
    if (!t) continue;
    if (buf.length > 0 && buf.length + t.length > maxLen) {
      out.push(buf);
      buf = t;
    } else {
      buf += (buf ? " " : "") + t;
    }
  }
  if (buf) out.push(buf);
  return out;
}

/** 纯函数：从 Markdown 提取可朗读句段（忽略 Frontmatter 与代码块），供单元测试直接验证 */
export function extractSpeakableFromMarkdown(md: string): string[] {
  if (!md) return [];
  const norm = md
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/^---\n[\s\S]*?\n---\n?/, "");
  const out: string[] = [];
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;

  for (const rawLine of norm.split("\n")) {
    const trim = rawLine.trim();
    if (inFence) {
      if (new RegExp(`^${fenceChar}{${fenceLen},}\\s*$`).test(trim)) {
        inFence = false;
      }
      continue;
    }
    const fm = rawLine.match(/^\s*(`{3,}|~{3,})/);
    if (fm) {
      inFence = true;
      fenceChar = fm[1][0];
      fenceLen = fm[1].length;
      continue;
    }
    if (!trim || /^(-{3,}|\*{3,}|_{3,})$/.test(trim) || /^<!--.*-->$/.test(trim)) {
      continue;
    }
    if (/^\|[-:\s|]+\|$/.test(trim)) continue;
    const cleaned = cleanTextForSpeech(trim.replace(/^\s*(?:[-*+]|\d+\.)\s+(?:\[[ xX]\]\s+)?/, ""));
    if (!cleaned) continue;
    out.push(...splitLongText(cleaned, 180));
  }
  return out;
}

const SPEAKABLE_SELECTOR = "h1, h2, h3, h4, h5, h6, p, li, blockquote";

function isExcludedSpeakable(el: HTMLElement): boolean {
  if (
    el.closest(".code-block") ||
    el.closest(".mermaid") ||
    el.closest("details.frontmatter") ||
    el.closest(".footnotes")
  ) {
    return true;
  }
  if (el.tagName === "P" && el.parentElement?.tagName === "BLOCKQUOTE") return true;
  if (el.tagName === "P" && el.parentElement?.tagName === "LI") return true;
  return false;
}

/** 向上定位容器内可朗读段落元素（与 extractSpeakableFromContainer 口径完全一致） */
export function findSpeakableBlock(
  target: HTMLElement | null,
  container: HTMLElement | null,
): HTMLElement | null {
  if (!target || !container || !container.contains(target)) return null;
  let cur: HTMLElement | null = target;
  while (cur && cur !== container) {
    if (cur.matches(SPEAKABLE_SELECTOR) && !isExcludedSpeakable(cur)) {
      const cleaned = cleanTextForSpeech(cur.textContent ?? "");
      if (cleaned) return cur;
    }
    cur = cur.parentElement;
  }
  return null;
}

/** 从已渲染的 prose 容器提取可朗读段落，并标记 data-tts-block 以实现逐段同步高亮 */
export function extractSpeakableFromContainer(container: HTMLElement): TtsSegment[] {
  const segments: TtsSegment[] = [];
  container.querySelectorAll("[data-tts-block]").forEach((el) => el.removeAttribute("data-tts-block"));
  const blocks = container.querySelectorAll<HTMLElement>(SPEAKABLE_SELECTOR);
  let domIdx = 0;

  blocks.forEach((el) => {
    if (isExcludedSpeakable(el)) return;
    const raw = el.textContent ?? "";
    const cleaned = cleanTextForSpeech(raw);
    if (!cleaned) return;
    const currentDom = domIdx++;
    el.setAttribute("data-tts-block", String(currentDom));
    for (const chunk of splitLongText(cleaned, 180)) {
      segments.push({
        index: segments.length,
        text: chunk,
        domBlockIndex: currentDom,
      });
    }
  });

  return segments;
}

/* ============================ 睡眠定时纯函数 ============================ */

export function computeSleepDeadline(mode: TtsSleepMode, nowMs = Date.now()): number | null {
  if (mode === "15m") return nowMs + 15 * 60 * 1000;
  if (mode === "30m") return nowMs + 30 * 60 * 1000;
  if (mode === "60m") return nowMs + 60 * 60 * 1000;
  return null;
}

export function getSleepRemainingSec(deadlineMs: number | null, nowMs = Date.now()): number {
  if (deadlineMs === null || !Number.isFinite(deadlineMs)) return 0;
  return Math.max(0, Math.ceil((deadlineMs - nowMs) / 1000));
}

export function formatSleepCountdown(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}

/* ============================ 断点续听纯函数与持久化 ============================ */

export function normalizeTtsDocKey(docPath: string): string {
  return docPath.replace(/\\/g, "/").trim().toLowerCase();
}

export function upsertTtsBreakpoint(
  map: Record<string, TtsBreakpointEntry>,
  entry: TtsBreakpointEntry,
  maxEntries = 200,
): Record<string, TtsBreakpointEntry> {
  if (!entry.docPath.trim()) return map;
  const key = normalizeTtsDocKey(entry.docPath);
  const next: Record<string, TtsBreakpointEntry> = {
    ...map,
    [key]: {
      ...entry,
      segmentIndex: Math.max(0, Math.floor(entry.segmentIndex)),
      totalSegments: Math.max(0, Math.floor(entry.totalSegments)),
      snippet: entry.snippet.slice(0, 80),
      updatedAt: entry.updatedAt || Date.now(),
    },
  };
  const keys = Object.keys(next);
  if (keys.length > maxEntries) {
    keys.sort((a, b) => (next[b].updatedAt ?? 0) - (next[a].updatedAt ?? 0));
    const trimmed: Record<string, TtsBreakpointEntry> = {};
    for (const k of keys.slice(0, maxEntries)) {
      trimmed[k] = next[k];
    }
    return trimmed;
  }
  return next;
}

export function getTtsBreakpointFromMap(
  map: Record<string, TtsBreakpointEntry>,
  docPath: string | null | undefined,
  chapterIndex = -1,
): TtsBreakpointEntry | null {
  if (!docPath || !docPath.trim()) return null;
  const entry = map[normalizeTtsDocKey(docPath)];
  if (!entry) return null;
  if (chapterIndex >= 0 && entry.chapterIndex !== chapterIndex) return null;
  if (entry.segmentIndex <= 0) return null;
  return entry;
}

const TTS_PROGRESS_KEY = "vsmreader.tts_progress";
let _progressCache: Record<string, TtsBreakpointEntry> = {};
let _progressLoaded = false;
let _progressLoadPromise: Promise<void> | null = null;
let _progressSaveTimer: ReturnType<typeof setTimeout> | null = null;

async function progressFilePath(): Promise<string | null> {
  if (!isTauri) return null;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const dir = await invoke<string | null>("app_data_dir");
    if (!dir) return null;
    return dir.replace(/[\\/]+$/, "") + "/tts_progress.json";
  } catch {
    return null;
  }
}

export async function ensureTtsProgressLoaded(): Promise<void> {
  if (_progressLoaded) return;
  if (_progressLoadPromise) return _progressLoadPromise;
  _progressLoadPromise = (async () => {
    try {
      if (isTauri) {
        const file = await progressFilePath();
        if (file) {
          const { invoke } = await import("@tauri-apps/api/core");
          const raw = await invoke<string>("read_text_file", { path: file }).catch(() => "");
          if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === "object") {
              _progressCache = parsed as Record<string, TtsBreakpointEntry>;
            }
          }
        }
      } else if (typeof localStorage !== "undefined") {
        const raw = localStorage.getItem(TTS_PROGRESS_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === "object") {
            _progressCache = parsed as Record<string, TtsBreakpointEntry>;
          }
        }
      }
    } catch {
      /* ignore */
    } finally {
      _progressLoaded = true;
    }
  })();
  return _progressLoadPromise;
}

function scheduleSaveProgress(): void {
  if (_progressSaveTimer) clearTimeout(_progressSaveTimer);
  _progressSaveTimer = setTimeout(async () => {
    _progressSaveTimer = null;
    const payload = JSON.stringify(_progressCache, null, 2);
    try {
      if (isTauri) {
        const file = await progressFilePath();
        if (!file) return;
        const { invoke } = await import("@tauri-apps/api/core");
        await invoke("write_text_file", { path: file, content: payload });
      } else if (typeof localStorage !== "undefined") {
        localStorage.setItem(TTS_PROGRESS_KEY, payload);
      }
    } catch {
      /* ignore */
    }
  }, 400);
}

export function getSavedTtsBreakpoint(
  docPath: string | null | undefined,
  chapterIndex = -1,
): TtsBreakpointEntry | null {
  return getTtsBreakpointFromMap(_progressCache, docPath, chapterIndex);
}

function persistCurrentBreakpoint(overrideSegIndex?: number): void {
  if (!_currentDocPath || _queue.length === 0) return;
  const idx = Math.max(0, Math.min(_queue.length - 1, overrideSegIndex ?? _cursor));
  const seg = _queue[idx];
  _progressCache = upsertTtsBreakpoint(_progressCache, {
    docPath: _currentDocPath,
    chapterIndex: _currentChapterIndex,
    segmentIndex: idx,
    totalSegments: _queue.length,
    snippet: seg?.text ?? "",
    updatedAt: Date.now(),
  });
  scheduleSaveProgress();
}

/* ============================ 播放引擎运行时 ============================ */

let _queue: TtsSegment[] = [];
let _cursor = 0;
let _stoppedByUser = true;
let _runToken = 0;
let _activeTabId = "";
let _currentDocPath: string | null = null;
let _currentChapterIndex = -1;
let _lastContainer: HTMLElement | null = null;
let _sleepDeadlineMs: number | null = null;
let _sleepInterval: ReturnType<typeof setInterval> | null = null;
let _pendingChapterWait: {
  tabId: string;
  targetChapter: number;
  emptySkipsLeft: number;
  timer: ReturnType<typeof setTimeout>;
} | null = null;
let _aiModPromise: Promise<typeof import("./aiTtsClient.ts")> | null = null;
let _nativeModPromise: Promise<typeof import("./nativeTtsClient.ts")> | null = null;
let _nativeUnlisten: (() => Promise<void>) | null = null;
let _nativePlan: NativeQueuePlan | null = null;
let _nativeAvailCache: boolean | null = null;
let _nativeVisibilityBound = false;
let _usingAiEngine = false;
let _usingNativeEngine = false;

function loadAiTtsClient(): Promise<typeof import("./aiTtsClient.ts")> {
  if (!_aiModPromise) {
    _aiModPromise = import("./aiTtsClient.ts");
  }
  return _aiModPromise;
}

function loadNativeTtsClient(): Promise<typeof import("./nativeTtsClient.ts")> {
  if (!_nativeModPromise) {
    _nativeModPromise = import("./nativeTtsClient.ts");
  }
  return _nativeModPromise;
}

function clearPendingChapterWait(): void {
  if (_pendingChapterWait) {
    clearTimeout(_pendingChapterWait.timer);
    _pendingChapterWait = null;
  }
}

function clearSleepInterval(): void {
  if (_sleepInterval) {
    clearInterval(_sleepInterval);
    _sleepInterval = null;
  }
}

function cancelAllPlayback(): void {
  if (isSpeechSupported()) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      /* ignore */
    }
  }
  if (_aiModPromise) {
    void _aiModPromise.then((m) => m.clearAiTtsBuffer()).catch(() => {});
  }
  if (_usingNativeEngine && _nativeModPromise) {
    void _nativeModPromise.then((m) => m.stopNativeTts()).catch(() => {});
  }
}

export function listAvailableVoices(): SpeechSynthesisVoice[] {
  if (!isSpeechSupported()) return [];
  const voices = window.speechSynthesis.getVoices();
  return [...voices].sort((a, b) => {
    const aZh = /^zh/i.test(a.lang) ? 0 : 1;
    const bZh = /^zh/i.test(b.lang) ? 0 : 1;
    if (aZh !== bZh) return aZh - bZh;
    return a.name.localeCompare(b.name);
  });
}

export async function listAvailableVoiceOptions(): Promise<TtsVoiceOption[]> {
  if (isMobile) {
    try {
      const mod = await loadNativeTtsClient();
      const avail = await mod.isNativeTtsAvailable();
      _nativeAvailCache = avail.available;
      if (avail.available) {
        const nativeVoices = await mod.listNativeTtsVoices();
        if (nativeVoices.length > 0) return nativeVoices;
      }
    } catch {
      /* ignore and fall back to web speech */
    }
  }
  return listAvailableVoices().map((v) => ({
    id: v.voiceURI,
    name: `${v.name} (${v.lang})`,
    lang: v.lang,
  }));
}

async function ensureNativeListenerBound(mod: typeof import("./nativeTtsClient.ts")): Promise<void> {
  if (!_nativeUnlisten) {
    try {
      _nativeUnlisten = await mod.subscribeNativeTtsState((snap) => {
        applyNativeSnapshot(mod, snap);
      });
    } catch {
      /* ignore */
    }
  }
  if (!_nativeVisibilityBound && typeof document !== "undefined" && typeof window !== "undefined") {
    _nativeVisibilityBound = true;
    const resync = () => {
      if (!_usingNativeEngine) return;
      if (document.visibilityState && document.visibilityState !== "visible") return;
      void mod.getNativeTtsState().then((snap) => {
        if (snap) applyNativeSnapshot(mod, snap);
      });
    };
    document.addEventListener("visibilitychange", resync);
    window.addEventListener("focus", resync);
  }
}

function applyNativeSnapshot(
  mod: typeof import("./nativeTtsClient.ts"),
  snap: NativeTtsSnapshot,
): void {
  if (!_usingNativeEngine || _stoppedByUser) return;
  if (snap.status === "sleep_timeout") {
    clearSleepInterval();
    _sleepDeadlineMs = null;
    stopTts({ preserveBreakpoint: true });
    ttsState.update((s) => ({ ...s, sleepMode: "off", sleepRemainingSec: 0 }));
    return;
  }
  if (snap.status === "completed") {
    const st = get(ttsState);
    if (st.sleepMode === "chapter") {
      stopTts({ preserveBreakpoint: false });
      ttsState.update((s) => ({ ...s, sleepMode: "off", sleepRemainingSec: 0 }));
      return;
    }
    stopTts({ preserveBreakpoint: false });
    return;
  }
  if (snap.status === "stopped") {
    stopTts({ preserveBreakpoint: true });
    return;
  }

  const plan = _nativePlan;
  if (!plan) return;
  const pos = mod.resolveNativeQueuePosition(plan, snap.currentIndex, _currentChapterIndex);
  if (!pos) return;

  _cursor = pos.localIndex;
  if (pos.chapterChanged && _activeTabId) {
    _currentChapterIndex = pos.chapterIndex;
    void switchBookChapter(_activeTabId, pos.chapterIndex);
  } else {
    _currentChapterIndex = pos.chapterIndex;
  }
  persistCurrentBreakpoint(pos.localIndex);

  ttsState.update((s) => ({
    ...s,
    playing: snap.playing,
    paused: snap.paused,
    engine: "native",
    loadingAudio: false,
    currentSegment: pos.localIndex,
    totalSegments: pos.chapterTotal,
    activeDomBlock: pos.chapterChanged ? -1 : pos.domBlockIndex,
    currentText: pos.text || snap.currentText,
    chapterIndex: pos.chapterIndex,
    error: snap.error ?? s.error,
  }));
}

async function prefetchUpcomingChaptersForNative(
  token: number,
  mod: typeof import("./nativeTtsClient.ts"),
  tabId: string,
  startChapterIdx: number,
): Promise<void> {
  if (!tabId || startChapterIdx < 0) return;
  const bk = get(activeBooks)[tabId];
  if (!bk) return;
  const st = get(ttsState);
  if (!st.autoNextChapter || st.sleepMode === "chapter") return;

  const limit = Math.min(
    bk.book.chapters.length,
    startChapterIdx + 1 + mod.NATIVE_PREFETCH_MAX_CHAPTERS,
  );
  for (let nextIdx = startChapterIdx + 1; nextIdx < limit; nextIdx++) {
    if (token !== _runToken || _stoppedByUser || !_usingNativeEngine || !_nativePlan) return;
    const latestState = get(ttsState);
    if (!latestState.autoNextChapter || latestState.sleepMode === "chapter") return;
    try {
      const md = await bk.book.loadChapterMarkdown(nextIdx);
      if (token !== _runToken || _stoppedByUser || !_usingNativeEngine || !_nativePlan) return;
      const texts = extractSpeakableFromMarkdown(md);
      if (texts.length === 0) continue;
      const chTitle = bk.book.chapters[nextIdx]?.title ?? `第 ${nextIdx + 1} 章`;
      const appended = mod.appendChapterToNativePlan(_nativePlan, {
        chapterIndex: nextIdx,
        chapterTitle: chTitle,
        texts,
      });
      if (appended.addedTexts.length === 0) break;
      _nativePlan = appended.plan;
      await mod.appendNativeTtsQueue(
        appended.addedTexts,
        mod.formatLockScreenSubtitle(chTitle, bk.book.title),
      );
    } catch {
      break;
    }
  }
}

async function tryStartNativeSpeech(token: number): Promise<boolean> {
  if (!isMobile || _nativeAvailCache === false) return false;
  try {
    const mod = await loadNativeTtsClient();
    const avail = await mod.isNativeTtsAvailable();
    _nativeAvailCache = avail.available;
    if (!avail.available) return false;
    if (token !== _runToken || _stoppedByUser) return true;

    await ensureNativeListenerBound(mod);
    const st = get(ttsState);
    const bk = _activeTabId ? get(activeBooks)[_activeTabId] : undefined;
    const docTitle =
      bk?.book.title ||
      (_currentDocPath ? _currentDocPath.split(/[\\/]/).pop() ?? "VsMReader 听书" : "VsMReader 听书");
    const chapterTitle =
      bk && _currentChapterIndex >= 0
        ? bk.book.chapters[_currentChapterIndex]?.title ?? `第 ${_currentChapterIndex + 1} 章`
        : "";

    _nativePlan = mod.createNativeQueuePlan({
      docPath: _currentDocPath,
      docTitle,
      chapterIndex: _currentChapterIndex,
      chapterTitle,
      texts: _queue.map((q) => q.text),
      domBlocks: _queue.map((q) => q.domBlockIndex),
    });
    _usingNativeEngine = true;
    _usingAiEngine = false;

    const subtitle = mod.formatLockScreenSubtitle(chapterTitle, docTitle);
    const snap = await mod.startNativeTtsQueue({
      segments: _queue.map((q) => q.text),
      startIndex: _cursor,
      rate: st.rate,
      voiceId: st.voiceURI || null,
      title: docTitle,
      subtitle,
      sleepDeadlineMs: _sleepDeadlineMs,
    });
    if (token !== _runToken || _stoppedByUser) return true;

    ttsState.update((s) => ({
      ...s,
      supported: true,
      playing: true,
      paused: false,
      engine: "native",
      loadingAudio: false,
      currentSegment: _cursor,
      totalSegments: _queue.length,
      activeDomBlock: _queue[_cursor]?.domBlockIndex ?? -1,
      currentText: _queue[_cursor]?.text ?? snap.currentText,
      error: snap.error ?? "",
    }));

    if (bk && st.autoNextChapter && st.sleepMode !== "chapter" && _currentChapterIndex >= 0) {
      void prefetchUpcomingChaptersForNative(token, mod, _activeTabId, _currentChapterIndex);
    }
    return true;
  } catch {
    _usingNativeEngine = false;
    return false;
  }
}

export function openTtsBar(): void {
  void ensureTtsProgressLoaded();
  ttsBarVisible.set(true);
}

export function closeTtsBar(): void {
  stopTts({ preserveBreakpoint: true });
  ttsBarVisible.set(false);
}

export function setTtsAutoNextChapter(enabled: boolean): void {
  ttsState.update((s) => ({ ...s, autoNextChapter: enabled }));
  if (_usingNativeEngine && _nativeModPromise && _nativePlan) {
    if (!enabled) {
      const curCh = _currentChapterIndex;
      const plan = _nativePlan;
      void _nativeModPromise.then((mod) => {
        const res = mod.truncateNativePlanToChapter(plan, curCh);
        if (res.truncated) {
          _nativePlan = res.plan;
          void mod.truncateNativeTtsQueue(res.maxLength).catch(() => {});
        }
      });
    } else if (_activeTabId && _currentChapterIndex >= 0) {
      const token = _runToken;
      const tabId = _activeTabId;
      const chIdx = _currentChapterIndex;
      void _nativeModPromise.then((mod) => {
        void prefetchUpcomingChaptersForNative(token, mod, tabId, chIdx);
      });
    }
  }
}

export function setTtsSleepTimer(mode: TtsSleepMode): void {
  clearSleepInterval();
  _sleepDeadlineMs = computeSleepDeadline(mode);
  if (_usingNativeEngine && _nativeModPromise) {
    const dl = _sleepDeadlineMs;
    void _nativeModPromise.then((mod) => {
      void mod.setNativeTtsSleepDeadline(dl).catch(() => {});
      if (mode === "chapter" && _nativePlan) {
        const res = mod.truncateNativePlanToChapter(_nativePlan, _currentChapterIndex);
        if (res.truncated) {
          _nativePlan = res.plan;
          void mod.truncateNativeTtsQueue(res.maxLength).catch(() => {});
        }
      }
    });
  }
  if (mode === "off" || mode === "chapter") {
    ttsState.update((s) => ({
      ...s,
      sleepMode: mode,
      sleepRemainingSec: 0,
    }));
    return;
  }
  ttsState.update((s) => ({
    ...s,
    sleepMode: mode,
    sleepRemainingSec: getSleepRemainingSec(_sleepDeadlineMs),
  }));
  _sleepInterval = setInterval(() => {
    const rem = getSleepRemainingSec(_sleepDeadlineMs);
    if (rem <= 0) {
      clearSleepInterval();
      _sleepDeadlineMs = null;
      stopTts({ preserveBreakpoint: true });
      ttsState.update((s) => ({ ...s, sleepMode: "off", sleepRemainingSec: 0 }));
      return;
    }
    ttsState.update((s) => ({ ...s, sleepRemainingSec: rem }));
  }, 1000);
}

async function advanceToNextChapterOrStop(emptySkipsLeft = 3): Promise<void> {
  const st = get(ttsState);
  if (st.sleepMode === "chapter") {
    stopTts({ preserveBreakpoint: false });
    ttsState.update((s) => ({ ...s, sleepMode: "off", sleepRemainingSec: 0 }));
    return;
  }
  if (!st.autoNextChapter || !_activeTabId) {
    stopTts({ preserveBreakpoint: false });
    return;
  }
  const bk = get(activeBooks)[_activeTabId];
  if (!bk || bk.chapterIndex + 1 >= bk.book.chapters.length) {
    stopTts({ preserveBreakpoint: false });
    return;
  }

  const nextIdx = bk.chapterIndex + 1;
  clearPendingChapterWait();
  const waitTabId = _activeTabId;
  ttsState.update((s) => ({
    ...s,
    loadingAudio: true,
    error: "",
    currentText: `正在切换至第 ${nextIdx + 1} 章…`,
  }));

  const timer = setTimeout(() => {
    if (
      _pendingChapterWait &&
      _pendingChapterWait.tabId === waitTabId &&
      _pendingChapterWait.targetChapter === nextIdx
    ) {
      _pendingChapterWait = null;
      stopTts({ preserveBreakpoint: true });
    }
  }, 4500);

  _pendingChapterWait = {
    tabId: waitTabId,
    targetChapter: nextIdx,
    emptySkipsLeft,
    timer,
  };

  const ok = await switchBookChapter(waitTabId, nextIdx);
  if (!ok) {
    clearPendingChapterWait();
    stopTts({ preserveBreakpoint: true });
  }
}

/** 预览区每次渲染完成后调用，用于电子书跨章自动连播无缝衔接 */
export function notifyPreviewRendered(tabId: string, container: HTMLElement): void {
  _lastContainer = container;
  const wait = _pendingChapterWait;
  if (!wait || wait.tabId !== tabId || _stoppedByUser) return;
  const bk = get(activeBooks)[tabId];
  if (!bk || bk.chapterIndex !== wait.targetChapter) return;
  clearPendingChapterWait();

  const started = startTtsForContainer(container, {
    tabId,
    docPath: bk.path,
    chapterIndex: bk.chapterIndex,
    startSegment: 0,
    resumeBreakpoint: false,
  });
  if (!started && wait.emptySkipsLeft > 0) {
    void advanceToNextChapterOrStop(wait.emptySkipsLeft - 1);
  } else if (!started) {
    stopTts({ preserveBreakpoint: true });
  }
}

function speakWithWebSpeech(token: number, seg: TtsSegment): void {
  if (!isSpeechSupported()) {
    ttsState.update((s) => ({
      ...s,
      playing: false,
      paused: false,
      loadingAudio: false,
      error: "当前环境不支持 Web Speech 离线语音",
    }));
    return;
  }
  const st = get(ttsState);
  _usingAiEngine = false;
  _usingNativeEngine = false;
  const utter = new SpeechSynthesisUtterance(seg.text);
  utter.rate = st.rate;
  utter.lang = /[\u4e00-\u9fff]/.test(seg.text) ? "zh-CN" : "en-US";
  if (st.voiceURI) {
    const found = window.speechSynthesis.getVoices().find((v) => v.voiceURI === st.voiceURI);
    if (found) utter.voice = found;
  }

  ttsState.update((s) => ({
    ...s,
    playing: true,
    paused: false,
    engine: "web",
    loadingAudio: false,
    currentSegment: _cursor,
    totalSegments: _queue.length,
    activeDomBlock: seg.domBlockIndex,
    currentText: seg.text,
  }));

  utter.onend = () => {
    if (token !== _runToken || _stoppedByUser) return;
    _cursor++;
    persistCurrentBreakpoint();
    speakCurrent(token);
  };
  utter.onerror = () => {
    if (token !== _runToken || _stoppedByUser) return;
    _cursor++;
    speakCurrent(token);
  };

  window.speechSynthesis.speak(utter);
}

function speakCurrent(token: number): void {
  if (token !== _runToken || _stoppedByUser) return;
  if (_cursor < 0 || _cursor >= _queue.length) {
    void advanceToNextChapterOrStop();
    return;
  }
  const seg = _queue[_cursor];
  persistCurrentBreakpoint();

  if (isAiTtsEnabled()) {
    const st = get(ttsState);
    _usingAiEngine = true;
    ttsState.update((s) => ({
      ...s,
      playing: true,
      paused: false,
      engine: "ai",
      loadingAudio: true,
      error: "",
      currentSegment: _cursor,
      totalSegments: _queue.length,
      activeDomBlock: seg.domBlockIndex,
      currentText: seg.text,
    }));
    void loadAiTtsClient()
      .then((mod) =>
        mod.playAiTtsSegment({
          queueTexts: _queue.map((q) => q.text),
          index: _cursor,
          rate: st.rate,
          isStale: () => token !== _runToken || _stoppedByUser,
          onStart: () => {
            if (token !== _runToken || _stoppedByUser) return;
            ttsState.update((s) => ({ ...s, loadingAudio: false, error: "" }));
          },
          onEnded: () => {
            if (token !== _runToken || _stoppedByUser) return;
            _cursor++;
            persistCurrentBreakpoint();
            speakCurrent(token);
          },
          onError: (err) => {
            if (token !== _runToken || _stoppedByUser) return;
            const msg = err instanceof Error ? err.message : String(err);
            ttsState.update((s) => ({
              ...s,
              loadingAudio: false,
              error: `AI 语音异常，已回退系统离线朗读：${msg.slice(0, 80)}`,
            }));
            if (isMobile && _nativeAvailCache !== false) {
              void tryStartNativeSpeech(token).then((used) => {
                if (!used && token === _runToken && !_stoppedByUser) speakWithWebSpeech(token, seg);
              });
            } else {
              speakWithWebSpeech(token, seg);
            }
          },
        }),
      )
      .catch((err) => {
        if (token !== _runToken || _stoppedByUser) return;
        const msg = err instanceof Error ? err.message : String(err);
        ttsState.update((s) => ({
          ...s,
          loadingAudio: false,
          error: `AI 语音模块加载失败，已回退系统朗读：${msg.slice(0, 80)}`,
        }));
        if (isMobile && _nativeAvailCache !== false) {
          void tryStartNativeSpeech(token).then((used) => {
            if (!used && token === _runToken && !_stoppedByUser) speakWithWebSpeech(token, seg);
          });
        } else {
          speakWithWebSpeech(token, seg);
        }
      });
    return;
  }

  if (isMobile && _nativeAvailCache !== false) {
    ttsState.update((s) => ({
      ...s,
      playing: true,
      paused: false,
      engine: "native",
      loadingAudio: true,
      error: "",
      currentSegment: _cursor,
      totalSegments: _queue.length,
      activeDomBlock: seg.domBlockIndex,
      currentText: seg.text,
    }));
    void tryStartNativeSpeech(token).then((used) => {
      if (!used && token === _runToken && !_stoppedByUser) {
        speakWithWebSpeech(token, seg);
      }
    });
    return;
  }

  speakWithWebSpeech(token, seg);
}

function beginQueue(
  segs: TtsSegment[],
  startIndex: number,
  opts?: StartTtsOptions,
): boolean {
  if (segs.length === 0) return false;
  if (!isSpeechSupported() && !isAiTtsEnabled() && !isMobile) return false;

  stopTts({ preserveBreakpoint: true });
  _runToken++;
  const token = _runToken;
  _stoppedByUser = false;
  _queue = segs;
  _cursor = Math.max(0, Math.min(segs.length - 1, startIndex));
  _activeTabId = opts?.tabId ?? _activeTabId;
  _currentDocPath = opts?.docPath !== undefined ? opts.docPath : _currentDocPath;
  _currentChapterIndex = opts?.chapterIndex !== undefined ? opts.chapterIndex : _currentChapterIndex;

  ttsBarVisible.set(true);
  ttsState.update((s) => ({
    ...s,
    supported: isSpeechSupported() || isAiTtsEnabled() || isMobile,
    rate: opts?.rate ?? s.rate,
    voiceURI: opts?.voiceURI ?? s.voiceURI,
    totalSegments: segs.length,
    currentSegment: _cursor,
    error: "",
    docPath: _currentDocPath,
    chapterIndex: _currentChapterIndex,
    hasBreakpoint: _cursor > 0,
  }));
  speakCurrent(token);
  return true;
}

export function startTtsForContainer(
  container: HTMLElement | null,
  opts?: StartTtsOptions,
): boolean {
  if (!container) return false;
  _lastContainer = container;
  const segs = extractSpeakableFromContainer(container);
  if (segs.length === 0) return false;

  let startIdx = 0;
  const docPath = opts?.docPath !== undefined ? opts.docPath : _currentDocPath;
  const chIdx = opts?.chapterIndex !== undefined ? opts.chapterIndex : -1;
  if (typeof opts?.startSegment === "number" && Number.isFinite(opts.startSegment)) {
    startIdx = opts.startSegment;
  } else if (opts?.resumeBreakpoint !== false && docPath) {
    const bp = getSavedTtsBreakpoint(docPath, chIdx);
    if (bp && bp.segmentIndex > 0 && bp.segmentIndex < segs.length) {
      startIdx = bp.segmentIndex;
    }
  }
  return beginQueue(segs, startIdx, { ...opts, docPath, chapterIndex: chIdx });
}

/** 点哪读哪：从指定段落元素开始朗读 */
export function startTtsFromElement(
  container: HTMLElement | null,
  blockEl: HTMLElement | null,
  opts?: StartTtsOptions,
): boolean {
  if (!container || !blockEl) return false;
  _lastContainer = container;
  const segs = extractSpeakableFromContainer(container);
  if (segs.length === 0) return false;

  const targetBlockAttr = blockEl.getAttribute("data-tts-block");
  const domIdx = targetBlockAttr != null ? Number(targetBlockAttr) : -1;
  const matchSeg = segs.find((s) => s.domBlockIndex === domIdx);
  const startIdx = matchSeg ? matchSeg.index : 0;
  return beginQueue(segs, startIdx, { ...opts, resumeBreakpoint: false, startSegment: startIdx });
}

/** 从头重读当前文档/章节 */
export function restartTtsFromBeginning(container?: HTMLElement | null): boolean {
  const target = container ?? _lastContainer;
  if (target) {
    return startTtsForContainer(target, {
      tabId: _activeTabId,
      docPath: _currentDocPath,
      chapterIndex: _currentChapterIndex,
      startSegment: 0,
      resumeBreakpoint: false,
    });
  }
  if (_queue.length > 0) {
    _runToken++;
    cancelAllPlayback();
    _cursor = 0;
    _stoppedByUser = false;
    persistCurrentBreakpoint(0);
    speakCurrent(_runToken);
    return true;
  }
  return false;
}

export function pauseOrResumeTts(): void {
  const st = get(ttsState);
  if (!st.playing && !st.paused) return;
  if (st.paused) {
    if (_usingAiEngine && _aiModPromise) {
      void _aiModPromise.then(async (m) => {
        const ok = await m.resumeAiTts();
        if (!ok) {
          _runToken++;
          speakCurrent(_runToken);
        }
      });
    } else if (_usingNativeEngine && _nativeModPromise) {
      void _nativeModPromise.then((m) => m.resumeNativeTts()).catch(() => {});
    } else if (isSpeechSupported()) {
      window.speechSynthesis.resume();
    }
    ttsState.update((s) => ({ ...s, playing: true, paused: false }));
  } else {
    persistCurrentBreakpoint();
    if (_usingAiEngine && _aiModPromise) {
      void _aiModPromise.then((m) => m.pauseAiTts());
    } else if (_usingNativeEngine && _nativeModPromise) {
      void _nativeModPromise.then((m) => m.pauseNativeTts()).catch(() => {});
    } else if (isSpeechSupported()) {
      window.speechSynthesis.pause();
    }
    ttsState.update((s) => ({ ...s, playing: false, paused: true }));
  }
}

export function stepTts(delta: number): void {
  if (_usingNativeEngine && _nativeModPromise) {
    void _nativeModPromise
      .then((m) => m.stepNativeTts(delta))
      .then((snap) => {
        if (_nativeModPromise) {
          void _nativeModPromise.then((m) => applyNativeSnapshot(m, snap));
        }
      })
      .catch(() => {});
    return;
  }
  if (_queue.length === 0) return;
  _runToken++;
  const token = _runToken;
  cancelAllPlayback();
  _cursor = Math.max(0, Math.min(_queue.length - 1, _cursor + delta));
  _stoppedByUser = false;
  persistCurrentBreakpoint();
  speakCurrent(token);
}

export function setTtsRate(rate: number): void {
  const clamped = Math.max(0.6, Math.min(2.0, Number(rate.toFixed(2))));
  ttsState.update((s) => ({ ...s, rate: clamped }));
  if (_usingNativeEngine && _nativeModPromise && (get(ttsState).playing || get(ttsState).paused)) {
    void _nativeModPromise.then((m) => m.setNativeTtsRate(clamped)).catch(() => {});
    return;
  }
  if (get(ttsState).playing && _queue.length > 0) {
    stepTts(0);
  }
}

export function setTtsVoice(voiceURI: string): void {
  ttsState.update((s) => ({ ...s, voiceURI }));
}

export function stopTts(opts?: { preserveBreakpoint?: boolean }): void {
  const preserve = opts?.preserveBreakpoint ?? true;
  if (preserve && _queue.length > 0 && !_stoppedByUser) {
    persistCurrentBreakpoint();
  }
  _stoppedByUser = true;
  _runToken++;
  clearPendingChapterWait();
  cancelAllPlayback();
  _queue = [];
  _cursor = 0;
  _usingAiEngine = false;
  _usingNativeEngine = false;
  _nativePlan = null;
  ttsState.update((s) => ({
    ...s,
    playing: false,
    paused: false,
    loadingAudio: false,
    currentSegment: 0,
    totalSegments: 0,
    activeDomBlock: -1,
    currentText: "",
    hasBreakpoint: Boolean(getSavedTtsBreakpoint(_currentDocPath, _currentChapterIndex)),
  }));
}
