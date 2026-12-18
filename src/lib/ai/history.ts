import { isTauri } from "../tauri/fs.ts";
import { basename } from "../utils.ts";
import type {
  ChatMessage,
  DocAiSession,
  QuizQuestion,
  XRayItem,
} from "./types.ts";

const MAX_MESSAGES = 60;
const BROWSER_PREFIX = "vsmreader.ai_hist.";
let saveCountSincePrune = 0;

/** 按文档路径或未命名标签 ID 缓存（即使关闭后切标签也能无损恢复） */
const memorySessions = new Map<string, DocAiSession>();

function fnv1a32(str: string, seed = 0x811c9dc5): string {
  let h = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/** 兼容旧版 32-bit FNV-1a 路径哈希（8 位十六进制） */
export function legacyHashPath(path: string): string {
  const norm = path.replace(/\\/g, "/").toLowerCase();
  return fnv1a32(norm, 0x811c9dc5);
}

/** 64-bit 双路 FNV-1a 路径哈希（16 位十六进制，消除 32 位哈希碰撞风险） */
export function hashPath(path: string): string {
  const norm = path.replace(/\\/g, "/").toLowerCase();
  return `${fnv1a32(norm, 0x811c9dc5)}${fnv1a32(`\u0000${norm}`, 0x9e3779b9)}`;
}

function sessionMemoryKey(tabId: string, docPath: string | null): string {
  if (docPath && docPath.trim()) {
    return `path:${docPath.replace(/\\/g, "/").toLowerCase()}`;
  }
  return `tab:${tabId || "default"}`;
}

function browserKey(docPath: string, useLegacy = false): string {
  return `${BROWSER_PREFIX}${useLegacy ? legacyHashPath(docPath) : hashPath(docPath)}`;
}

function matchesDocPath(savedDocPath: string | undefined, expectedDocPath: string): boolean {
  if (!savedDocPath || !savedDocPath.trim()) return true;
  return (
    savedDocPath.trim().replace(/\\/g, "/").toLowerCase() ===
    expectedDocPath.trim().replace(/\\/g, "/").toLowerCase()
  );
}

async function tauriHistoryDir(): Promise<string | null> {
  if (!isTauri) return null;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const dir = await invoke<string | null>("app_data_dir");
    if (!dir) return null;
    return `${dir.replace(/[\\/]+$/, "")}/ai_history`;
  } catch {
    return null;
  }
}

async function tauriHistoryPath(docPath: string, useLegacy = false): Promise<string | null> {
  const dir = await tauriHistoryDir();
  return dir ? `${dir}/${useLegacy ? legacyHashPath(docPath) : hashPath(docPath)}.json` : null;
}

export function sanitizeSession(
  raw: Partial<DocAiSession> | null | undefined,
): DocAiSession {
  const messages: ChatMessage[] = Array.isArray(raw?.messages)
    ? raw!.messages
        .filter((m): m is ChatMessage => {
          if (!m || typeof m !== "object") return false;
          const hasText = typeof m.content === "string" && m.content.trim().length > 0;
          const hasErr = typeof m.error === "string" && m.error.trim().length > 0;
          return hasText || hasErr;
        })
        .slice(-MAX_MESSAGES)
        .map((m) => ({
          ...m,
          streaming: false,
        }))
    : [];

  const quizItems: QuizQuestion[] = Array.isArray(raw?.quizItems)
    ? raw!.quizItems.filter(
        (q): q is QuizQuestion =>
          Boolean(q) &&
          typeof q.question === "string" &&
          Array.isArray(q.options),
      )
    : [];

  const quizAnswers: Record<number, number> = {};
  if (raw?.quizAnswers && typeof raw.quizAnswers === "object") {
    for (const [k, v] of Object.entries(raw.quizAnswers)) {
      const idx = Number(k);
      if (Number.isInteger(idx) && idx >= 0 && typeof v === "number") {
        quizAnswers[idx] = v;
      }
    }
  }

  const xrayItems: XRayItem[] = Array.isArray(raw?.xrayItems)
    ? raw!.xrayItems.filter(
        (x): x is XRayItem =>
          Boolean(x) &&
          typeof x.quote === "string" &&
          x.quote.trim().length > 0 &&
          (x.category === "conclusion" ||
            x.category === "definition" ||
            x.category === "pitfall"),
      )
    : [];

  return {
    version: 1,
    docPath: typeof raw?.docPath === "string" ? raw.docPath : undefined,
    updatedAt: typeof raw?.updatedAt === "number" ? raw.updatedAt : Date.now(),
    messages,
    quizItems,
    quizAnswers,
    xrayItems,
  };
}

function isSessionEmpty(s: DocAiSession): boolean {
  return (
    s.messages.length === 0 &&
    s.quizItems.length === 0 &&
    s.xrayItems.length === 0
  );
}

export async function loadDocAiSession(
  tabId: string,
  docPath: string | null,
  persistEnabled: boolean,
): Promise<DocAiSession> {
  const memKey = sessionMemoryKey(tabId, docPath);
  const cached = memorySessions.get(memKey);
  if (cached) {
    return sanitizeSession(cached);
  }

  if (docPath && persistEnabled) {
    if (isTauri) {
      const { invoke } = await import("@tauri-apps/api/core");
      for (const useLegacy of [false, true]) {
        const file = await tauriHistoryPath(docPath, useLegacy);
        if (!file) continue;
        try {
          const raw = await invoke<string>("read_text_file", { path: file });
          const clean = sanitizeSession(JSON.parse(raw));
          if (!matchesDocPath(clean.docPath, docPath)) continue;
          if (!isSessionEmpty(clean)) {
            memorySessions.set(memKey, clean);
          }
          return clean;
        } catch {
          /* 继续尝试兼容路径 */
        }
      }
    } else if (typeof localStorage !== "undefined") {
      for (const useLegacy of [false, true]) {
        try {
          const raw = localStorage.getItem(browserKey(docPath, useLegacy));
          if (!raw) continue;
          const clean = sanitizeSession(JSON.parse(raw));
          if (!matchesDocPath(clean.docPath, docPath)) continue;
          if (!isSessionEmpty(clean)) {
            memorySessions.set(memKey, clean);
          }
          return clean;
        } catch {
          /* ignore */
        }
      }
    }
  }

  return sanitizeSession({ docPath: docPath ?? undefined });
}

export async function saveDocAiSession(
  tabId: string,
  docPath: string | null,
  session: Omit<DocAiSession, "version" | "updatedAt">,
  persistEnabled: boolean,
): Promise<void> {
  const memKey = sessionMemoryKey(tabId, docPath);
  const clean = sanitizeSession({
    ...session,
    docPath: docPath ?? undefined,
    updatedAt: Date.now(),
  });

  if (isSessionEmpty(clean)) {
    memorySessions.delete(memKey);
  } else {
    memorySessions.set(memKey, clean);
  }

  if (!docPath || !persistEnabled) return;

  if (isTauri) {
    const file = await tauriHistoryPath(docPath, false);
    const legacyFile = await tauriHistoryPath(docPath, true);
    if (!file) return;
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      if (isSessionEmpty(clean)) {
        await invoke("delete_file", { path: file });
        if (legacyFile && legacyFile !== file) {
          await invoke("delete_file", { path: legacyFile }).catch(() => false);
        }
      } else {
        await invoke("write_text_file", {
          path: file,
          content: JSON.stringify(clean, null, 2),
        });
        if (legacyFile && legacyFile !== file) {
          await invoke("delete_file", { path: legacyFile }).catch(() => false);
        }
        saveCountSincePrune++;
        if (saveCountSincePrune >= 20) {
          saveCountSincePrune = 0;
          void invoke("prune_ai_cache", { removeOrphans: false, maxKeep: 200 }).catch(() => null);
        }
      }
    } catch {
      /* ignore */
    }
    return;
  }

  if (typeof localStorage !== "undefined") {
    try {
      if (isSessionEmpty(clean)) {
        localStorage.removeItem(browserKey(docPath, false));
        localStorage.removeItem(browserKey(docPath, true));
      } else {
        localStorage.setItem(browserKey(docPath, false), JSON.stringify(clean));
        localStorage.removeItem(browserKey(docPath, true));
      }
    } catch {
      /* ignore */
    }
  }
}

export async function clearDocAiSession(
  tabId: string,
  docPath: string | null,
): Promise<void> {
  const memKey = sessionMemoryKey(tabId, docPath);
  memorySessions.delete(memKey);

  if (!docPath) return;
  if (isTauri) {
    const { invoke } = await import("@tauri-apps/api/core");
    for (const useLegacy of [false, true]) {
      const file = await tauriHistoryPath(docPath, useLegacy);
      if (file) {
        await invoke("delete_file", { path: file }).catch(() => false);
      }
    }
    return;
  }
  if (typeof localStorage !== "undefined") {
    try {
      localStorage.removeItem(browserKey(docPath, false));
      localStorage.removeItem(browserKey(docPath, true));
    } catch {
      /* ignore */
    }
  }
}

export interface StorageStats {
  data_dir: string;
  portable: boolean;
  ai_history_files: number;
  ai_history_bytes: number;
  annotation_files: number;
  annotation_bytes: number;
  draft_files: number;
  draft_bytes: number;
  total_bytes: number;
}

export interface PruneResult {
  removed_orphans: number;
  removed_overflow: number;
  freed_bytes: number;
}

export async function getStorageStats(): Promise<StorageStats | null> {
  if (!isTauri) return null;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    return await invoke<StorageStats>("get_storage_stats");
  } catch {
    return null;
  }
}

export async function pruneAiCache(
  removeOrphans = true,
  maxKeep = 200,
): Promise<PruneResult | null> {
  if (!isTauri) return null;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    return await invoke<PruneResult>("prune_ai_cache", {
      removeOrphans,
      maxKeep,
    });
  } catch {
    return null;
  }
}

export async function clearAllAiHistory(): Promise<number> {
  memorySessions.clear();
  let deleted = 0;

  if (isTauri) {
    const dir = await tauriHistoryDir();
    if (!dir) return 0;
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const entries = await invoke<{ name: string; is_dir: boolean }[]>(
        "list_dir",
        { path: dir },
      ).catch(() => []);
      for (const ent of entries) {
        if (!ent.is_dir && ent.name.endsWith(".json")) {
          const ok = await invoke<boolean>("delete_file", {
            path: `${dir}/${ent.name}`,
          }).catch(() => false);
          if (ok) deleted++;
        }
      }
    } catch {
      /* ignore */
    }
    return deleted;
  }

  if (typeof localStorage !== "undefined") {
    const toRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(BROWSER_PREFIX)) toRemove.push(k);
    }
    for (const k of toRemove) {
      localStorage.removeItem(k);
      deleted++;
    }
  }
  return deleted;
}

export function formatSingleAiReplyAsNote(
  content: string,
  docPath: string | null,
  label = "AI 伴读笔记",
): string {
  const title = docPath ? basename(docPath) : "当前文档";
  const now = new Date().toLocaleString();
  return [
    `# 《${title}》${label}`,
    "",
    `> 生成时间：${now}`,
    docPath ? `> 来源文档：\`${docPath}\`` : "",
    "",
    content.trim(),
    "",
  ]
    .filter((line, idx, arr) => !(line === "" && arr[idx - 1] === ""))
    .join("\n");
}

export function formatChatHistoryToMarkdown(
  docPath: string | null,
  messages: ChatMessage[],
): string {
  const title = docPath ? basename(docPath) : "未命名文档";
  const now = new Date().toLocaleString();
  const blocks: string[] = [
    `# 《${title}》AI 伴读对话记录`,
    "",
    `> 导出时间：${now}`,
  ];
  if (docPath) {
    blocks.push(`> 来源文档：\`${docPath}\``);
  }
  blocks.push("");

  for (const m of messages) {
    if (m.error) continue;
    const text = m.content?.trim();
    if (!text) continue;
    if (m.role === "user") {
      blocks.push(`## 🙋 提问`, "", text, "");
    } else if (m.role === "assistant") {
      const metaParts = [
        m.meta?.model ? basename(m.meta.model) : "",
        m.meta?.elapsedMs != null
          ? `${(m.meta.elapsedMs / 1000).toFixed(1)}s`
          : "",
        m.meta?.totalTokens ? `${m.meta.totalTokens} tok` : "",
      ].filter(Boolean);
      const heading = metaParts.length
        ? `## 🤖 AI 回答（${metaParts.join(" · ")}）`
        : "## 🤖 AI 回答";
      blocks.push(heading, "", text, "");
    }
  }

  return blocks.join("\n");
}

export function formatQuizToMarkdown(
  docPath: string | null,
  items: QuizQuestion[],
  answers: Record<number, number>,
): string {
  const title = docPath ? basename(docPath) : "未命名文档";
  const now = new Date().toLocaleString();
  const answeredCount = Object.keys(answers).length;
  const score = items.reduce(
    (acc, q, i) => (answers[i] === q.answerIndex ? acc + 1 : acc),
    0,
  );

  const lines: string[] = [
    `# 《${title}》费曼自测与解析`,
    "",
    `> 导出时间：${now}`,
  ];
  if (docPath) {
    lines.push(`> 来源文档：\`${docPath}\``);
  }
  if (answeredCount > 0) {
    lines.push(`> 答题得分：${score} / ${items.length}（已答 ${answeredCount} 题）`);
  }
  lines.push("");

  items.forEach((q, idx) => {
    const picked = answers[idx];
    const correctOpt = q.options[q.answerIndex] ?? `#${q.answerIndex + 1}`;
    const pickedOpt =
      picked !== undefined ? (q.options[picked] ?? `#${picked + 1}`) : "未作答";

    lines.push(`## ${idx + 1}. ${q.question}`, "");
    for (const opt of q.options) {
      lines.push(`- ${opt}`);
    }
    lines.push("");
    lines.push(`- **正确答案**：${correctOpt}`);
    lines.push(`- **我的选择**：${pickedOpt}`);
    if (q.line && q.line > 0) {
      lines.push(`- **原文依据**：第 ${q.line} 行`);
    }
    lines.push(`- **解析**：${q.explanation}`, "");
  });

  return lines.join("\n");
}
