/**
 * 可选 AI 拟人语音客户端（OpenAI 兼容 /v1/audio/speech，按需动态 import 懒加载）。
 * 内置双句预取缓冲（DualPrefetchBuffer）实现句间无缝衔接，关闭时零网络请求。
 */

import { get } from "svelte/store";
import { aiConfig, getActiveProfile } from "../ai/store.ts";
import { isTauri } from "../tauri/fs.ts";
import { DualPrefetchBuffer } from "./ttsPrefetch.ts";

interface ResolvedSpeechParams {
  baseUrl: string;
  apiKey: string;
  model: string;
  voice: string;
  responseFormat: "mp3" | "wav" | "opus";
  proxyUrl: string;
  liveSource: string;
}

interface AudioItem {
  url: string;
}

function formatToMime(fmt: "mp3" | "wav" | "opus"): string {
  if (fmt === "wav") return "audio/wav";
  if (fmt === "opus") return "audio/ogg";
  return "audio/mpeg";
}

function normalizeBrowserSpeechEndpoint(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  if (!trimmed) return "https://api.openai.com/v1/audio/speech";
  if (trimmed.endsWith("/audio/speech")) return trimmed;
  for (const suffix of ["/chat/completions", "/messages", "/responses"]) {
    if (trimmed.endsWith(suffix)) {
      return `${trimmed.slice(0, -suffix.length)}/audio/speech`;
    }
  }
  if (
    trimmed.endsWith("/v1") ||
    trimmed.endsWith("/v4") ||
    trimmed.endsWith("/openai") ||
    trimmed.endsWith("/compatible-mode/v1")
  ) {
    return `${trimmed}/audio/speech`;
  }
  return `${trimmed}/v1/audio/speech`;
}

function resolveSpeechParams(): ResolvedSpeechParams {
  const cfg = get(aiConfig);
  const profile = getActiveProfile(cfg);
  const tts = cfg.tts;
  const customBase = (tts?.baseUrl ?? "").trim();
  const customKey = (tts?.apiKey ?? "").trim();
  return {
    baseUrl: customBase || profile.baseUrl || "https://api.openai.com/v1",
    apiKey: customKey || profile.apiKey || "",
    model: (tts?.model ?? "").trim() || "tts-1",
    voice: (tts?.voice ?? "").trim() || "alloy",
    responseFormat:
      tts?.responseFormat === "wav" || tts?.responseFormat === "opus"
        ? tts.responseFormat
        : "mp3",
    proxyUrl: cfg.proxyUrl ?? "",
    liveSource: customBase ? "" : (profile.liveSource ?? ""),
  };
}

async function fetchSpeechBlob(
  text: string,
  speed: number,
  signal?: AbortSignal,
): Promise<Blob> {
  const p = resolveSpeechParams();
  const mime = formatToMime(p.responseFormat);
  if (isTauri) {
    const { invoke } = await import("@tauri-apps/api/core");
    const buf = await invoke<ArrayBuffer | Uint8Array>("ai_tts_speech", {
      req: {
        baseUrl: p.baseUrl,
        apiKey: p.apiKey,
        model: p.model,
        voice: p.voice,
        input: text,
        speed,
        responseFormat: p.responseFormat,
        proxyUrl: p.proxyUrl || null,
        liveSource: p.liveSource || null,
      },
    });
    const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
    const copy = bytes.slice();
    return new Blob([copy], { type: mime });
  }

  const endpoint = normalizeBrowserSpeechEndpoint(p.baseUrl);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (p.apiKey.trim()) {
    headers["Authorization"] = `Bearer ${p.apiKey.trim()}`;
  }
  const resp = await fetch(endpoint, {
    method: "POST",
    headers,
    signal,
    body: JSON.stringify({
      model: p.model,
      input: text,
      voice: p.voice,
      speed,
      response_format: p.responseFormat,
    }),
  });
  if (!resp.ok) {
    const msg = await resp.text().catch(() => "");
    throw new Error(`TTS HTTP ${resp.status}: ${msg.slice(0, 240)}`);
  }
  return resp.blob();
}

let _audioEl: HTMLAudioElement | null = null;
let _buffer: DualPrefetchBuffer<AudioItem> | null = null;
let _sessionKey = "";
let _queueTexts: string[] = [];
let _rate = 1.0;

function ensureAudio(): HTMLAudioElement {
  if (!_audioEl) {
    _audioEl = new Audio();
    _audioEl.preload = "auto";
  }
  return _audioEl;
}

function makeSessionKey(queueTexts: string[], rate: number): string {
  const p = resolveSpeechParams();
  return `${p.baseUrl}|${p.model}|${p.voice}|${p.responseFormat}|${rate}|${queueTexts.length}|${queueTexts[0]?.slice(0, 24) ?? ""}`;
}

export function clearAiTtsBuffer(): void {
  if (_audioEl) {
    try {
      _audioEl.pause();
      _audioEl.onended = null;
      _audioEl.onerror = null;
      _audioEl.removeAttribute("src");
      _audioEl.load();
    } catch {
      /* ignore */
    }
  }
  _buffer?.clear();
  _buffer = null;
  _sessionKey = "";
  _queueTexts = [];
}

export function pauseAiTts(): void {
  if (_audioEl && !_audioEl.paused) {
    try {
      _audioEl.pause();
    } catch {
      /* ignore */
    }
  }
}

export async function resumeAiTts(): Promise<boolean> {
  if (!_audioEl || !_audioEl.src) return false;
  try {
    await _audioEl.play();
    return true;
  } catch {
    return false;
  }
}

export interface PlayAiSegmentOptions {
  queueTexts: string[];
  index: number;
  rate: number;
  isStale: () => boolean;
  onStart?: () => void;
  onEnded: () => void;
  onError: (err: unknown) => void;
}

export async function playAiTtsSegment(opts: PlayAiSegmentOptions): Promise<void> {
  const key = makeSessionKey(opts.queueTexts, opts.rate);
  if (!_buffer || key !== _sessionKey) {
    clearAiTtsBuffer();
    _sessionKey = key;
    _queueTexts = opts.queueTexts.slice();
    _rate = opts.rate;
    _buffer = new DualPrefetchBuffer<AudioItem>({
      maxEntries: 3,
      fetcher: async (idx, signal) => {
        const text = _queueTexts[idx] ?? "";
        if (!text.trim()) throw new Error("Empty TTS segment");
        const blob = await fetchSpeechBlob(text, _rate, signal);
        return { url: URL.createObjectURL(blob) };
      },
      onEvict: (item) => {
        try {
          URL.revokeObjectURL(item.url);
        } catch {
          /* ignore */
        }
      },
    });
  }

  let item: AudioItem;
  try {
    item = await _buffer.playWithNextPrefetch(opts.index, opts.queueTexts.length);
  } catch (err) {
    if (!opts.isStale()) opts.onError(err);
    return;
  }

  if (opts.isStale()) return;
  const audio = ensureAudio();
  audio.onended = null;
  audio.onerror = null;
  audio.src = item.url;
  audio.playbackRate = 1.0; // 已由服务端 speed 控制语速，避免双重变速失真

  audio.onended = () => {
    if (!opts.isStale()) opts.onEnded();
  };
  audio.onerror = () => {
    if (!opts.isStale()) opts.onError(new Error("AI 音频解码或播放失败"));
  };

  try {
    opts.onStart?.();
    await audio.play();
  } catch (err) {
    if (!opts.isStale()) opts.onError(err);
  }
}
