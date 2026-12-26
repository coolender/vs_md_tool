import { completeAiChat, streamAiChat } from "../client.ts";
import { buildSingleDocContext } from "../context.ts";
import { buildCopilotSystemPrompt } from "../presets.ts";
import { basename } from "../../utils.ts";
import type { AiProfile, AiResponseMeta } from "../types.ts";

export interface IndexedCodeFile {
  absPath: string;
  relPath: string;
  rootName: string;
  key: string; // e.g. "[repo] src/app.ts"
  isCode: boolean;
}

export type AgentAction =
  | { tool: "search_code"; query: string }
  | { tool: "read_lines"; file: string; start?: number; end?: number };

export interface AgentPlan {
  done: boolean;
  thought: string;
  actions: AgentAction[];
}

const MAX_STEPS = 3;
const MAX_ACTIONS_PER_STEP = 3;
const MAX_EVIDENCE_CHARS = 12000;

/** 从模型输出中稳健解析 JSON 对象（优先提取 {...}，避免数组抢占） */
export function parseAgentPlan(raw: string): AgentPlan | null {
  const candidates: string[] = [];
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) candidates.push(fenced[1].trim());
  const firstObj = raw.indexOf("{");
  const lastObj = raw.lastIndexOf("}");
  if (firstObj >= 0 && lastObj > firstObj) {
    candidates.push(raw.slice(firstObj, lastObj + 1));
  }
  candidates.push(raw.trim());

  for (const c of candidates) {
    if (!c) continue;
    try {
      const obj = JSON.parse(c) as Record<string, unknown>;
      if (!obj || typeof obj !== "object" || Array.isArray(obj)) continue;
      const done = Boolean(obj.done);
      const thought = typeof obj.thought === "string" ? obj.thought.trim() : "";
      const rawActions = Array.isArray(obj.actions) ? obj.actions : [];
      const actions: AgentAction[] = [];
      for (const a of rawActions) {
        if (!a || typeof a !== "object") continue;
        const rec = a as Record<string, unknown>;
        const tool = String(rec.tool ?? "").toLowerCase();
        if (tool === "search_code" && typeof rec.query === "string" && rec.query.trim()) {
          actions.push({ tool: "search_code", query: rec.query.trim().slice(0, 80) });
        } else if (tool === "read_lines" && typeof rec.file === "string" && rec.file.trim()) {
          const start =
            typeof rec.start === "number" && Number.isFinite(rec.start)
              ? Math.max(1, Math.floor(rec.start))
              : 1;
          const end =
            typeof rec.end === "number" && Number.isFinite(rec.end)
              ? Math.max(start, Math.min(start + 119, Math.floor(rec.end)))
              : start + 80;
          actions.push({ tool: "read_lines", file: rec.file.trim(), start, end });
        }
        if (actions.length >= MAX_ACTIONS_PER_STEP) break;
      }
      return { done, thought, actions };
    } catch {
      /* continue */
    }
  }
  return null;
}

/** 仅允许读取预先由 Rust list_workspace_files 返回且已脱敏的白名单文件 */
export function resolveAllowedFile(
  requested: string,
  fileIndex: Map<string, IndexedCodeFile>,
): IndexedCodeFile | null {
  const cleaned = requested.trim().replace(/^`+|`+$/g, "").replace(/\\/g, "/");
  if (!cleaned || cleaned.includes("\0")) return null;
  // 严格拒绝路径穿越与绝对路径
  if (cleaned.includes("..") || /^[A-Za-z]:\//.test(cleaned) || cleaned.startsWith("/")) {
    return null;
  }

  let repoHint: string | undefined;
  let pathPart = cleaned;
  const repoMatch = cleaned.match(/^\[([^\]]+)\]\s+(.+)$/);
  if (repoMatch) {
    repoHint = repoMatch[1].trim().toLowerCase();
    pathPart = repoMatch[2].trim();
  }
  // 剥离尾部行号（如 file.ts:42）
  pathPart = pathPart.replace(/:\d+(?:-\d+)?$/, "").replace(/^\.\//, "");
  const pathLower = pathPart.toLowerCase();
  if (!pathLower || pathLower.includes("..")) return null;

  // 1. 精确 key 匹配
  if (repoHint) {
    const exactKey = `[${repoHint}] ${pathLower}`;
    const hit = fileIndex.get(exactKey);
    if (hit) return hit;
  }

  const all = Array.from(fileIndex.values());
  const pool = repoHint
    ? all.filter((f) => f.rootName.toLowerCase() === repoHint)
    : all;

  // 2. relPath 精确匹配
  const exactRel = pool.find((f) => f.relPath.toLowerCase() === pathLower);
  if (exactRel) return exactRel;

  // 3. 后缀或文件名匹配
  const suffixHit = pool.find((f) => f.relPath.toLowerCase().endsWith(`/${pathLower}`));
  if (suffixHit) return suffixHit;

  const base = basename(pathLower).toLowerCase();
  return pool.find((f) => basename(f.relPath).toLowerCase() === base) ?? null;
}

function buildPlannerPrompt(opts: {
  question: string;
  docContext: string;
  fileManifest: string;
  evidenceSummary: string;
  step: number;
}): string {
  return [
    `你是只读代码库检索规划器（第 ${opts.step}/${MAX_STEPS} 步）。你的任务是围绕用户问题决定下一步要执行的只读检索工具，或在证据充足时结束检索。`,
    "可用工具（仅限这两个只读工具）：",
    '1. `{"tool": "search_code", "query": "关键词或符号名"}` — 在工作区全文检索（自动跳过敏感文件）',
    '2. `{"tool": "read_lines", "file": "文件相对路径或 [仓库名] 相对路径", "start": 1, "end": 90}` — 读取白名单文件指定行号（单次最多 120 行）',
    "",
    "严格只输出一个 JSON 对象（不要额外解释）：",
    '```json\n{"done": false, "thought": "一句话说明为什么要搜什么", "actions": [{"tool": "search_code", "query": "retry"}]}\n```',
    "规则：若当前证据已足够准确回答用户问题，将 `done` 设为 `true` 且 `actions` 设为 `[]`。",
    "",
    `【用户问题】\n${opts.question}`,
    opts.docContext ? `\n【当前文档摘要】\n${opts.docContext.slice(0, 3200)}` : "",
    `\n【可访问的工作区文件清单（节选）】\n${opts.fileManifest}`,
    opts.evidenceSummary ? `\n【已收集到的证据】\n${opts.evidenceSummary.slice(0, 6500)}` : "\n【已收集到的证据】\n（尚未检索）",
  ]
    .filter(Boolean)
    .join("\n");
}

function formatTraceBlock(traceLines: string[], closed: boolean): string {
  if (traceLines.length === 0) return "";
  const body = traceLines.join("\n");
  return closed ? `<think>\n${body}\n</think>\n\n` : `<think>\n${body}\n`;
}

export async function runCodeDeepResearch(opts: {
  question: string;
  docPath: string | null;
  docContent: string;
  activeHeadingId: string | null;
  linkedRepos: string[];
  profile: AiProfile;
  proxyUrl?: string;
  locale: "zh" | "en";
  onProgress: (partialMarkdown: string) => void;
  onMeta?: (meta: AiResponseMeta) => void;
  registerCancel?: (fn: () => Promise<void>) => void;
}): Promise<{ content: string; sources: string[]; meta: AiResponseMeta }> {
  const t0 = performance.now();
  const { invoke } = await import("@tauri-apps/api/core");

  let cancelled = false;
  let innerCancel: (() => Promise<void>) | null = null;
  opts.registerCancel?.(async () => {
    cancelled = true;
    if (innerCancel) await innerCancel();
  });

  // 1. 收集允许访问的只读根目录
  const roots: string[] = [];
  const seenRoot = new Set<string>();
  const addRoot = (dir: string | null | undefined) => {
    const clean = dir?.trim().replace(/[\\/]+$/, "") ?? "";
    if (!clean) return;
    const k = clean.replace(/\\/g, "/").toLowerCase();
    if (!seenRoot.has(k)) {
      seenRoot.add(k);
      roots.push(clean);
    }
  };
  for (const r of opts.linkedRepos) addRoot(r);
  if (roots.length === 0 && opts.docPath) {
    const docDir = await invoke<string | null>("dir_of", { path: opts.docPath }).catch(() => null);
    if (docDir) {
      let root = docDir;
      for (let i = 0; i < 2; i++) {
        const parent = await invoke<string | null>("parent_dir", { path: root }).catch(() => null);
        if (!parent) break;
        root = parent;
      }
      addRoot(root);
    }
  }
  if (roots.length === 0) {
    throw new Error("代码深潜需要关联代码目录，或先打开一个本地文档。请点击「📂 + 关联目录」。");
  }

  const traceLines: string[] = [];
  const sources: string[] = [];
  const sourceSeen = new Set<string>();
  const addSource = (label: string) => {
    if (label && !sourceSeen.has(label)) {
      sourceSeen.add(label);
      sources.push(label);
    }
  };

  // 2. 构建 Rust 脱敏后的白名单文件索引
  interface RawWsFile {
    path: string;
    rel_path: string;
    is_code: boolean;
  }
  const fileIndex = new Map<string, IndexedCodeFile>();
  const manifestLines: string[] = [];
  for (const root of roots) {
    const rootName = basename(root);
    const list = await invoke<RawWsFile[]>("list_workspace_files", {
      dir: root,
      includeCode: true,
      maxFiles: 350,
    }).catch(() => []);
    for (const f of list) {
      const relNorm = f.rel_path.replace(/\\/g, "/");
      const key = `[${rootName.toLowerCase()}] ${relNorm.toLowerCase()}`;
      if (!fileIndex.has(key)) {
        fileIndex.set(key, {
          absPath: f.path,
          relPath: relNorm,
          rootName,
          key,
          isCode: f.is_code,
        });
        if (manifestLines.length < 180) {
          manifestLines.push(`[${rootName}] ${relNorm}`);
        }
      }
    }
  }

  traceLines.push(
    `- 📂 已建立只读白名单索引：${roots.map((r) => basename(r)).join("、")}（${fileIndex.size} 个安全文件，自动跳过敏感凭据）`,
  );
  opts.onProgress(`${formatTraceBlock(traceLines, false)}\n\n正在规划检索步骤...`);

  const docContext = buildSingleDocContext(
    opts.docContent,
    opts.docPath,
    opts.activeHeadingId,
    4000,
    opts.question,
  );
  const evidenceBlocks: string[] = [];
  let evidenceChars = 0;
  const seenReads = new Set<string>();
  const seenQueries = new Set<string>();

  // 3. 多步只读检索循环（最多 3 步）
  for (let step = 1; step <= MAX_STEPS; step++) {
    if (cancelled) throw new Error("已取消检索");
    const planRaw = await completeAiChat({
      profile: opts.profile,
      proxyUrl: opts.proxyUrl,
      messages: [
        {
          role: "user",
          content: buildPlannerPrompt({
            question: opts.question,
            docContext,
            fileManifest: manifestLines.join("\n"),
            evidenceSummary: evidenceBlocks.join("\n\n"),
            step,
          }),
        },
      ],
      temperature: 0.1,
      maxTokens: 480,
    }).catch(() => "");

    if (cancelled) throw new Error("已取消检索");
    const plan = parseAgentPlan(planRaw);
    if (!plan) break;
    if (plan.thought) {
      traceLines.push(`- 🧭 第 ${step} 步思路：${plan.thought}`);
    }
    if (plan.done || plan.actions.length === 0) {
      traceLines.push(`- ✅ 证据已充足，进入综合解答`);
      break;
    }

    let stepMadeProgress = false;
    for (const act of plan.actions) {
      if (cancelled) throw new Error("已取消检索");
      if (evidenceChars >= MAX_EVIDENCE_CHARS) break;

      if (act.tool === "search_code") {
        const qKey = act.query.toLowerCase();
        if (seenQueries.has(qKey)) continue;
        seenQueries.add(qKey);
        stepMadeProgress = true;

        interface RawHit {
          path: string;
          rel_path: string;
          line: number;
          snippet: string;
        }
        const collected: string[] = [];
        let hitCount = 0;
        for (const root of roots) {
          const rootName = basename(root);
          const hits = await invoke<RawHit[]>("search_in_dir", {
            dir: root,
            query: act.query,
            caseSensitive: false,
            includeCode: true,
            maxResults: 12,
          }).catch(() => []);
          for (const h of hits.slice(0, 6)) {
            hitCount++;
            const relNorm = h.rel_path.replace(/\\/g, "/");
            collected.push(`[${rootName}] ${relNorm}:${h.line} | ${h.snippet}`);
            addSource(`[${rootName}] ${relNorm}`);
          }
        }
        traceLines.push(`- 🔎 搜索 \`${act.query}\` → 命中 ${hitCount} 处`);
        if (collected.length > 0) {
          const block = `### 搜索结果：\`${act.query}\`\n${collected.slice(0, 12).join("\n")}`;
          evidenceBlocks.push(block);
          evidenceChars += block.length;
        }
      } else if (act.tool === "read_lines") {
        const file = resolveAllowedFile(act.file, fileIndex);
        if (!file) {
          traceLines.push(`- ⛔ 跳过不在安全白名单中的路径：\`${act.file}\``);
          continue;
        }
        const start = Math.max(1, act.start ?? 1);
        const end = Math.max(start, Math.min(start + 119, act.end ?? start + 80));
        const rKey = `${file.key}:${start}-${end}`;
        if (seenReads.has(rKey)) continue;
        seenReads.add(rKey);
        stepMadeProgress = true;

        const snippet = await invoke<string>("read_file_lines", {
          path: file.absPath,
          startLine: start,
          endLine: end,
        }).catch(() => "");
        if (snippet) {
          const label = `[${file.rootName}] ${file.relPath}`;
          addSource(label);
          traceLines.push(`- 📖 读取 \`${label}:${start}-${end}\``);
          const block = `### 源码片段：${label} (L${start}-L${end})\n\`\`\`\n${snippet}\n\`\`\``;
          evidenceBlocks.push(block);
          evidenceChars += block.length;
        }
      }
    }

    opts.onProgress(`${formatTraceBlock(traceLines, false)}\n\n正在收集源码证据（已完成第 ${step} 步）...`);
    if (!stepMadeProgress) break;
  }

  // 4. 基于真实源码证据流式生成最终回答
  const tracePrefix = formatTraceBlock(traceLines, true);
  let streamMeta: AiResponseMeta = {};
  const synthPrompt = [
    `请严格依据下方多步只读检索收集到的真实源码证据与当前文档上下文，精准回答用户问题。`,
    "引用要求：",
    "- 引用具体源码位置时，务必使用行内代码格式 `` `相对路径:行号` ``（如 `` `src/lib/stores/doc.ts:115` ``），方便用户点击直接弹出源码速览窗；",
    "- 若检索到的代码不足以确认某细节，请明确指出未知部分，严禁猜测或编造未见代码。",
    "",
    `【用户问题】\n${opts.question}`,
    docContext ? `\n【当前文档参考】\n${docContext}` : "",
    evidenceBlocks.length > 0
      ? `\n【真实源码检索证据】\n${evidenceBlocks.join("\n\n").slice(0, MAX_EVIDENCE_CHARS)}`
      : "\n【真实源码检索证据】\n（未命中直接代码片段，请结合现有文档诚实说明）",
  ]
    .filter(Boolean)
    .join("\n");

  const { promise, cancel } = streamAiChat({
    profile: opts.profile,
    proxyUrl: opts.proxyUrl,
    messages: [
      { role: "system", content: buildCopilotSystemPrompt(opts.locale) },
      { role: "user", content: synthPrompt },
    ],
    temperature: 0.25,
    onMeta(meta) {
      streamMeta = { ...streamMeta, ...meta };
      opts.onMeta?.(streamMeta);
    },
    onDelta(_d, full) {
      opts.onProgress(`${tracePrefix}${full}`);
    },
  });
  innerCancel = cancel;

  const finalBody = await promise;
  const elapsedMs = Math.round(performance.now() - t0);
  const meta: AiResponseMeta = {
    ...streamMeta,
    model: streamMeta.model || opts.profile.model.trim(),
    elapsedMs,
  };
  return {
    content: `${tracePrefix}${finalBody}`,
    sources,
    meta,
  };
}
