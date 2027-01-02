import { isTauri } from "../tauri/fs.ts";
import type {
  AiProfile,
  AiResponseMeta,
  CcSwitchDetectResult,
  DetectedLocalProvider,
} from "./types.ts";

export type AiContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

export interface AiWireMessage {
  role: "system" | "user" | "assistant";
  content: string | AiContentPart[];
}

export interface StreamCallOptions {
  profile: AiProfile;
  proxyUrl?: string;
  messages: AiWireMessage[];
  temperature?: number;
  maxTokens?: number;
  useVisionModel?: boolean;
  onDelta?: (delta: string, full: string) => void;
  onMeta?: (meta: AiResponseMeta) => void;
}

interface StreamListenerEntry {
  onDelta: (delta: string) => void;
  onMeta?: (meta: AiResponseMeta) => void;
  onDone: () => void;
  onError: (err: string) => void;
}

const listeners = new Map<string, StreamListenerEntry>();
let tauriListenPromise: Promise<void> | null = null;
let reqSeq = 0;

async function ensureStreamListener(): Promise<void> {
  if (!isTauri) return;
  if (!tauriListenPromise) {
    tauriListenPromise = (async () => {
      const { listen } = await import("@tauri-apps/api/event");
      await listen<{ request_id: string; kind: string; text: string }>(
        "ai-stream",
        (ev) => {
          const { request_id, kind, text } = ev.payload;
          const entry = listeners.get(request_id);
          if (!entry) return;
          if (kind === "delta") {
            entry.onDelta(text);
          } else if (kind === "meta") {
            try {
              const parsed = JSON.parse(text) as AiResponseMeta;
              entry.onMeta?.(parsed);
            } catch {
              /* ignore malformed meta */
            }
          } else if (kind === "done") {
            listeners.delete(request_id);
            entry.onDone();
          } else if (kind === "error") {
            listeners.delete(request_id);
            entry.onError(text || "AI 请求失败");
          }
        },
      );
    })();
  }
  return tauriListenPromise;
}

function normalizeBrowserEndpoint(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  if (!trimmed) return "https://api.openai.com/v1/chat/completions";
  if (trimmed.endsWith("/chat/completions")) return trimmed;
  if (
    trimmed.endsWith("/v1") ||
    trimmed.endsWith("/v4") ||
    trimmed.endsWith("/openai") ||
    trimmed.endsWith("/compatible-mode/v1")
  ) {
    return `${trimmed}/chat/completions`;
  }
  return `${trimmed}/v1/chat/completions`;
}

function pickModel(profile: AiProfile, useVision?: boolean): string {
  if (useVision && profile.visionModel?.trim()) {
    return profile.visionModel.trim();
  }
  return profile.model.trim();
}

export function isLoopbackBaseUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim().toLowerCase();
  if (!trimmed) return false;
  const afterScheme = trimmed.replace(/^https?:\/\//, "");
  const authority = afterScheme.split(/[/?#]/)[0] ?? "";
  const hostPort = authority.includes("@")
    ? (authority.split("@").pop() ?? "")
    : authority;
  if (hostPort.startsWith("[")) {
    const end = hostPort.indexOf("]");
    if (end < 0) return false;
    const inside = hostPort.slice(1, end);
    return inside === "::1" || inside === "0:0:0:0:0:0:0:1";
  }
  if (hostPort === "::1") return true;
  const host = hostPort.split(":")[0] ?? "";
  if (host === "localhost" || host === "0.0.0.0" || host === "127.0.0.1") {
    return true;
  }
  return /^127\.[0-9.]+$/.test(host);
}

export function isProfileReady(profile: AiProfile): boolean {
  if (profile.liveSource === "claude" || profile.liveSource === "codex") {
    return isTauri;
  }
  if (!profile.baseUrl.trim() || !profile.model.trim()) return false;
  if (
    profile.presetId !== "ollama" &&
    !isLoopbackBaseUrl(profile.baseUrl) &&
    !profile.apiKey.trim()
  ) {
    return false;
  }
  return true;
}

export function assertProfileReady(profile: AiProfile): void {
  if (profile.liveSource === "claude" || profile.liveSource === "codex") {
    if (!isTauri) {
      throw new Error("浏览器预览模式无法读取本机 CC Switch 配置，请在桌面端使用");
    }
    return;
  }
  if (!profile.baseUrl.trim()) {
    throw new Error("请先在设置中填写 API Base URL");
  }
  if (!profile.model.trim()) {
    throw new Error("请先在设置中填写模型名称");
  }
  if (
    profile.presetId !== "ollama" &&
    !isLoopbackBaseUrl(profile.baseUrl) &&
    !profile.apiKey.trim()
  ) {
    throw new Error("请先在设置中填写 API Key");
  }
}

export async function detectCcSwitchConfigs(): Promise<CcSwitchDetectResult> {
  if (!isTauri) {
    throw new Error("仅桌面端支持读取本机 ~/.cc-switch / ~/.claude / ~/.codex 配置");
  }
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<CcSwitchDetectResult>("detect_cc_switch_configs");
}

function normalizeBrowserModelsEndpoint(baseUrl: string): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  if (!trimmed) return "https://api.openai.com/v1/models";
  if (trimmed.endsWith("/models")) return trimmed;
  const cleaned = trimmed
    .replace(/\/chat\/completions$/, "")
    .replace(/\/responses$/, "")
    .replace(/\/messages$/, "")
    .replace(/\/+$/, "");
  if (
    cleaned.endsWith("/v1") ||
    cleaned.endsWith("/v4") ||
    cleaned.endsWith("/openai") ||
    cleaned.endsWith("/compatible-mode/v1")
  ) {
    return `${cleaned}/models`;
  }
  return `${cleaned}/v1/models`;
}

export async function fetchAvailableModels(
  profile: AiProfile,
  proxyUrl?: string,
): Promise<string[]> {
  if (!isTauri) {
    const endpoint = normalizeBrowserModelsEndpoint(profile.baseUrl);
    const headers: Record<string, string> = {};
    if (profile.apiKey.trim()) {
      if (profile.protocol === "anthropic") {
        headers["x-api-key"] = profile.apiKey.trim();
        headers["anthropic-version"] = "2023-06-01";
      } else {
        headers.Authorization = `Bearer ${profile.apiKey.trim()}`;
      }
    }
    const res = await fetch(endpoint, { headers });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const list: string[] = Array.isArray(data?.data)
      ? data.data.map((x: { id?: string }) => String(x?.id ?? "").replace(/^models\//, ""))
      : Array.isArray(data?.models)
        ? data.models.map((x: { name?: string; id?: string }) =>
            String(x?.name ?? x?.id ?? "").replace(/^models\//, ""),
          )
        : [];
    return [...new Set(list.filter(Boolean))].sort().slice(0, 150);
  }

  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<string[]>("ai_list_models", {
    req: {
      base_url: profile.baseUrl,
      api_key: profile.apiKey,
      proxy_url: proxyUrl ?? null,
      protocol: profile.protocol ?? "openai",
      auth_mode: profile.authMode ?? "auto",
      live_source: profile.liveSource ?? "",
    },
  });
}

export async function detectLocalAiProviders(): Promise<DetectedLocalProvider[]> {
  if (!isTauri) return [];
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<DetectedLocalProvider[]>("ai_detect_local_providers");
}

export function streamAiChat(opts: StreamCallOptions): {
  requestId: string;
  promise: Promise<string>;
  cancel: () => Promise<void>;
} {
  assertProfileReady(opts.profile);
  const requestId = `ai-${Date.now().toString(36)}-${++reqSeq}`;
  const model = pickModel(opts.profile, opts.useVisionModel);

  if (!isTauri) {
    const ac = new AbortController();
    const promise = (async () => {
      const endpoint = normalizeBrowserEndpoint(opts.profile.baseUrl);
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (opts.profile.apiKey.trim()) {
        headers.Authorization = `Bearer ${opts.profile.apiKey.trim()}`;
      }
      const res = await fetch(endpoint, {
        method: "POST",
        headers,
        signal: ac.signal,
        body: JSON.stringify({
          model,
          messages: opts.messages,
          stream: false,
          temperature: opts.temperature,
          max_tokens: opts.maxTokens,
        }),
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}: ${await res.text()}`);
      }
      const json = await res.json();
      const text: string = json?.choices?.[0]?.message?.content ?? "";
      if (text) opts.onDelta?.(text, text);
      return text;
    })();
    return {
      requestId,
      promise,
      cancel: async () => ac.abort(),
    };
  }

  let settled = false;
  const promise = new Promise<string>((resolve, reject) => {
    let full = "";
    listeners.set(requestId, {
      onDelta(delta) {
        full += delta;
        opts.onDelta?.(delta, full);
      },
      onMeta(meta) {
        opts.onMeta?.(meta);
      },
      onDone() {
        if (!settled) {
          settled = true;
          resolve(full);
        }
      },
      onError(err) {
        if (!settled) {
          settled = true;
          reject(new Error(err));
        }
      },
    });

    void (async () => {
      try {
        await ensureStreamListener();
        const { invoke } = await import("@tauri-apps/api/core");
        await invoke("ai_chat_stream", {
          req: {
            request_id: requestId,
            base_url: opts.profile.baseUrl,
            api_key: opts.profile.apiKey,
            model,
            messages: opts.messages,
            temperature: opts.temperature ?? null,
            max_tokens: opts.maxTokens ?? null,
            proxy_url: opts.proxyUrl ?? null,
            protocol: opts.profile.protocol ?? "openai",
            auth_mode: opts.profile.authMode ?? "auto",
            live_source: opts.profile.liveSource ?? "",
          },
        });
      } catch (e) {
        listeners.delete(requestId);
        if (!settled) {
          settled = true;
          reject(e instanceof Error ? e : new Error(String(e)));
        }
      }
    })();
  });

  const cancel = async () => {
    listeners.delete(requestId);
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("ai_cancel_stream", { requestId });
    } catch {
      /* ignore */
    }
  };

  return { requestId, promise, cancel };
}

export async function completeAiChat(
  opts: Omit<StreamCallOptions, "onDelta">,
): Promise<string> {
  assertProfileReady(opts.profile);
  const model = pickModel(opts.profile, opts.useVisionModel);

  if (!isTauri) {
    const endpoint = normalizeBrowserEndpoint(opts.profile.baseUrl);
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (opts.profile.apiKey.trim()) {
      headers.Authorization = `Bearer ${opts.profile.apiKey.trim()}`;
    }
    const res = await fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model,
        messages: opts.messages,
        stream: false,
        temperature: opts.temperature,
        max_tokens: opts.maxTokens,
      }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${await res.text()}`);
    const json = await res.json();
    return json?.choices?.[0]?.message?.content ?? "";
  }

  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<string>("ai_chat_complete", {
    req: {
      base_url: opts.profile.baseUrl,
      api_key: opts.profile.apiKey,
      model,
      messages: opts.messages,
      temperature: opts.temperature ?? null,
      max_tokens: opts.maxTokens ?? null,
      proxy_url: opts.proxyUrl ?? null,
      protocol: opts.profile.protocol ?? "openai",
      auth_mode: opts.profile.authMode ?? "auto",
      live_source: opts.profile.liveSource ?? "",
    },
  });
}

/** 从模型输出中容错提取 JSON（支持 ```json 代码块或裸数组/对象） */
export function extractJsonBlock<T>(raw: string): T | null {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidates: string[] = [];
  if (fenced?.[1]) candidates.push(fenced[1].trim());

  const firstArr = raw.indexOf("[");
  const lastArr = raw.lastIndexOf("]");
  if (firstArr >= 0 && lastArr > firstArr) {
    candidates.push(raw.slice(firstArr, lastArr + 1));
  }

  const firstObj = raw.indexOf("{");
  const lastObj = raw.lastIndexOf("}");
  if (firstObj >= 0 && lastObj > firstObj) {
    candidates.push(raw.slice(firstObj, lastObj + 1));
  }

  candidates.push(raw.trim());

  for (const c of candidates) {
    if (!c) continue;
    try {
      return JSON.parse(c) as T;
    } catch {
      /* 尝试下一个候选 */
    }
  }
  return null;
}

/** 剥离模型可能误加的 ```mermaid ... ``` 外壳 */
export function stripCodeFence(raw: string): string {
  const m = raw.trim().match(/^```[a-zA-Z0-9_-]*\s*\r?\n([\s\S]*?)\r?\n```$/);
  return m ? m[1].trim() : raw.trim();
}
