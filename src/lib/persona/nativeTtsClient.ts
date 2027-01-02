/**
 * 原生锁屏后台 TTS 客户端与跨章队列规划器。
 * 本模块仅由 ttsReader.ts 在需要时通过动态 import("./nativeTtsClient.ts") 按需懒加载，
 * 绝不得被主包静态引入；同时不含 DOM / node:* 依赖，可在 Node 环境下直接单测。
 */

export interface NativeTtsAvailability {
  available: boolean;
  platform: string;
  supportsBackground: boolean;
}

export interface NativeVoiceInfo {
  id: string;
  name: string;
  lang: string;
}

export interface NativeTtsSnapshot {
  available: boolean;
  playing: boolean;
  paused: boolean;
  currentIndex: number;
  totalSegments: number;
  currentText: string;
  rate: number;
  status: string;
  error?: string | null;
}

export interface StartNativeQueueParams {
  segments: string[];
  startIndex: number;
  rate: number;
  voiceId?: string | null;
  title?: string | null;
  subtitle?: string | null;
  sleepDeadlineMs?: number | null;
}

export interface NativeChapterSpan {
  chapterIndex: number;
  chapterTitle: string;
  globalStart: number;
  globalEnd: number;
  domBlocks: number[];
  texts: string[];
}

export interface NativeQueuePlan {
  docPath: string | null;
  docTitle: string;
  spans: NativeChapterSpan[];
  totalSegments: number;
}

export interface ResolvedNativePosition {
  chapterIndex: number;
  chapterTitle: string;
  localIndex: number;
  chapterTotal: number;
  domBlockIndex: number;
  text: string;
  chapterChanged: boolean;
}

export const NATIVE_PREFETCH_MAX_CHAPTERS = 2;
export const NATIVE_PREFETCH_MAX_SEGMENTS = 500;

export function createNativeQueuePlan(opts: {
  docPath: string | null;
  docTitle: string;
  chapterIndex: number;
  chapterTitle: string;
  texts: string[];
  domBlocks?: number[];
}): NativeQueuePlan {
  const texts = opts.texts.map((t) => t.trim()).filter(Boolean);
  const domBlocks =
    opts.domBlocks && opts.domBlocks.length === texts.length
      ? [...opts.domBlocks]
      : texts.map(() => -1);
  if (texts.length === 0) {
    return {
      docPath: opts.docPath,
      docTitle: opts.docTitle.trim() || "VsMReader 听书",
      spans: [],
      totalSegments: 0,
    };
  }
  return {
    docPath: opts.docPath,
    docTitle: opts.docTitle.trim() || "VsMReader 听书",
    spans: [
      {
        chapterIndex: opts.chapterIndex,
        chapterTitle: opts.chapterTitle.trim(),
        globalStart: 0,
        globalEnd: texts.length,
        domBlocks,
        texts,
      },
    ],
    totalSegments: texts.length,
  };
}

export function appendChapterToNativePlan(
  plan: NativeQueuePlan,
  chapter: { chapterIndex: number; chapterTitle: string; texts: string[] },
  maxSegments = NATIVE_PREFETCH_MAX_SEGMENTS,
): { plan: NativeQueuePlan; addedTexts: string[] } {
  const cleaned = chapter.texts.map((t) => t.trim()).filter(Boolean);
  if (cleaned.length === 0) return { plan, addedTexts: [] };
  if (plan.spans.some((s) => s.chapterIndex === chapter.chapterIndex)) {
    return { plan, addedTexts: [] };
  }
  const remain = maxSegments - plan.totalSegments;
  if (remain <= 0 || cleaned.length > remain) {
    return { plan, addedTexts: [] };
  }
  const start = plan.totalSegments;
  const end = start + cleaned.length;
  const span: NativeChapterSpan = {
    chapterIndex: chapter.chapterIndex,
    chapterTitle: chapter.chapterTitle.trim(),
    globalStart: start,
    globalEnd: end,
    domBlocks: cleaned.map(() => -1),
    texts: cleaned,
  };
  return {
    plan: {
      ...plan,
      spans: [...plan.spans, span],
      totalSegments: end,
    },
    addedTexts: cleaned,
  };
}

export function truncateNativePlanToChapter(
  plan: NativeQueuePlan,
  chapterIndex: number,
): { plan: NativeQueuePlan; maxLength: number; truncated: boolean } {
  const idx = plan.spans.findIndex((s) => s.chapterIndex === chapterIndex);
  if (idx < 0) {
    return { plan, maxLength: plan.totalSegments, truncated: false };
  }
  const kept = plan.spans.slice(0, idx + 1);
  const maxLength = kept[kept.length - 1].globalEnd;
  const truncated = maxLength < plan.totalSegments;
  if (!truncated) {
    return { plan, maxLength: plan.totalSegments, truncated: false };
  }
  return {
    plan: {
      ...plan,
      spans: kept,
      totalSegments: maxLength,
    },
    maxLength,
    truncated: true,
  };
}

export function resolveNativeQueuePosition(
  plan: NativeQueuePlan,
  globalIndex: number,
  prevChapterIndex = -1,
): ResolvedNativePosition | null {
  if (plan.spans.length === 0 || plan.totalSegments === 0) return null;
  const safeGlobal = Math.max(0, Math.min(plan.totalSegments - 1, Math.floor(globalIndex)));
  const span =
    plan.spans.find((s) => safeGlobal >= s.globalStart && safeGlobal < s.globalEnd) ??
    plan.spans[plan.spans.length - 1];
  const localIndex = Math.max(0, Math.min(span.texts.length - 1, safeGlobal - span.globalStart));
  const chapterTotal = span.texts.length;
  const domBlockIndex = span.domBlocks[localIndex] ?? -1;
  const text = span.texts[localIndex] ?? "";
  return {
    chapterIndex: span.chapterIndex,
    chapterTitle: span.chapterTitle,
    localIndex,
    chapterTotal,
    domBlockIndex,
    text,
    chapterChanged: prevChapterIndex >= 0 && span.chapterIndex !== prevChapterIndex,
  };
}

/** 将前端 0.6x–2.0x 语速映射为 iOS AVSpeechUtterance 校准预览值（1.0x → 0.5） */
export function mapUserRateToIosPreview(userRate: number): number {
  const clamped = Number.isFinite(userRate) ? Math.max(0.6, Math.min(2.0, userRate)) : 1.0;
  const def = 0.5;
  const mapped = clamped <= 1.0 ? def * clamped : def + (clamped - 1.0) * 0.22;
  return Number(Math.max(0.0, Math.min(1.0, mapped)).toFixed(4));
}

export function formatLockScreenSubtitle(chapterTitle: string, docTitle: string): string {
  const ch = chapterTitle.trim();
  const doc = docTitle.trim();
  if (ch && doc && ch !== doc) return `${doc} · ${ch}`;
  return ch || doc || "离线后台朗读";
}

/* ============================ Tauri Plugin IPC 封装 ============================ */

const PLUGIN_NAME = "native-tts";

async function invokeNative<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(`plugin:${PLUGIN_NAME}|${command}`, args);
}

export async function isNativeTtsAvailable(): Promise<NativeTtsAvailability> {
  try {
    return await invokeNative<NativeTtsAvailability>("is_available");
  } catch {
    return { available: false, platform: "unknown", supportsBackground: false };
  }
}

export async function listNativeTtsVoices(): Promise<NativeVoiceInfo[]> {
  try {
    const res = await invokeNative<{ voices?: NativeVoiceInfo[] }>("list_voices");
    return Array.isArray(res?.voices) ? res.voices : [];
  } catch {
    return [];
  }
}

export async function startNativeTtsQueue(
  params: StartNativeQueueParams,
): Promise<NativeTtsSnapshot> {
  return invokeNative<NativeTtsSnapshot>("start_queue", { payload: params });
}

export async function appendNativeTtsQueue(
  segments: string[],
  subtitle?: string | null,
): Promise<NativeTtsSnapshot> {
  return invokeNative<NativeTtsSnapshot>("append_queue", {
    payload: { segments, subtitle: subtitle ?? null },
  });
}

export async function truncateNativeTtsQueue(maxLength: number): Promise<NativeTtsSnapshot> {
  return invokeNative<NativeTtsSnapshot>("truncate_queue", {
    payload: { maxLength },
  });
}

export async function pauseNativeTts(): Promise<NativeTtsSnapshot> {
  return invokeNative<NativeTtsSnapshot>("pause");
}

export async function resumeNativeTts(): Promise<NativeTtsSnapshot> {
  return invokeNative<NativeTtsSnapshot>("resume");
}

export async function stopNativeTts(): Promise<NativeTtsSnapshot> {
  return invokeNative<NativeTtsSnapshot>("stop");
}

export async function stepNativeTts(delta: number): Promise<NativeTtsSnapshot> {
  return invokeNative<NativeTtsSnapshot>("step", { payload: { delta } });
}

export async function setNativeTtsRate(rate: number): Promise<NativeTtsSnapshot> {
  return invokeNative<NativeTtsSnapshot>("set_rate", { payload: { rate } });
}

export async function setNativeTtsSleepDeadline(
  sleepDeadlineMs: number | null,
): Promise<NativeTtsSnapshot> {
  return invokeNative<NativeTtsSnapshot>("set_sleep_deadline", {
    payload: { sleepDeadlineMs },
  });
}

export async function getNativeTtsState(): Promise<NativeTtsSnapshot | null> {
  try {
    return await invokeNative<NativeTtsSnapshot>("get_state");
  } catch {
    return null;
  }
}

export async function subscribeNativeTtsState(
  cb: (snapshot: NativeTtsSnapshot) => void,
): Promise<() => Promise<void>> {
  const { addPluginListener } = await import("@tauri-apps/api/core");
  const listener = await addPluginListener<NativeTtsSnapshot>(PLUGIN_NAME, "stateChange", cb);
  return () => listener.unregister();
}
