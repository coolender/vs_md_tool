import { extractJsonBlock } from "./client.ts";

export type DocEditMode = "replace" | "prepend" | "append" | "replace_all";

export interface DocEditHunk {
  id: string;
  summary: string;
  mode: DocEditMode;
  search: string;
  replace: string;
}

export interface DocEditPlan {
  summary: string;
  hunks: DocEditHunk[];
  applied?: boolean;
  appliedHunkIds?: string[];
  snapshotBefore?: string;
}

export interface DocEditMatch {
  ok: boolean;
  from: number;
  to: number;
  line0: number;
  reason?: string;
}

export interface DocEditLineDiff {
  kind: "ctx" | "del" | "add";
  text: string;
}

const MAX_DOC_CHARS_FOR_EDIT = 26000;

/** 构建要求 AI 输出结构化文档修改计划的提示词 */
export function buildDocEditPrompt(
  docContent: string,
  docPath: string | null,
  instruction: string,
  selection?: string,
  extraContext?: string,
): string {
  const truncated = docContent.length > MAX_DOC_CHARS_FOR_EDIT;
  const body = truncated
    ? docContent.slice(0, MAX_DOC_CHARS_FOR_EDIT)
    : docContent;

  const parts: string[] = [
    "你现在处于「文档修改模式」。请根据用户的修改要求，直接生成可直接应用到当前 Markdown 文档的结构化修改补丁。",
    `当前文档：${docPath || "未命名.md"}`,
    `修改要求：${instruction.trim()}`,
  ];

  if (selection?.trim()) {
    parts.push(`\n用户聚焦选区：\n"""\n${selection.trim().slice(0, 4000)}\n"""`);
  }

  parts.push(
    `\n当前文档全文${truncated ? `（已截断，仅显示前 ${MAX_DOC_CHARS_FOR_EDIT} 字符，严禁使用 replace_all 覆盖全文）` : ""}：\n\`\`\`markdown\n${body}\n\`\`\``,
  );

  if (extraContext?.trim()) {
    parts.push(`\n附加参考上下文：\n${extraContext.trim().slice(0, 6000)}`);
  }

  parts.push(`
输出格式要求（务必严格遵守）：
1. 先用 1~3 句简明 Markdown 说明你将要做哪些改动；
2. 然后输出一个 \`\`\`vsm-edit 代码块，内容必须是合法 JSON：
\`\`\`vsm-edit
{
  "summary": "一句话总结本次修改",
  "edits": [
    {
      "summary": "具体改动描述",
      "mode": "replace",
      "search": "原文中逐字匹配的连续片段（建议带 1~2 行上下文保证唯一）",
      "replace": "替换后的 Markdown 内容"
    }
  ]
}
\`\`\`
mode 取值说明：
- \`"replace"\`（默认）：精确查找 \`search\` 并替换为 \`replace\`（最安全，优先使用）
- \`"prepend"\`：插入到文档开头（\`search\` 留空字符串）
- \`"append"\`：追加到文档末尾（\`search\` 留空字符串）
- \`"replace_all"\`：仅在未截断且确实需要全局重构时使用（\`search\` 留空字符串）

注意：\`search\` 必须与上方原文逐字一致；不要输出解释性文字在 JSON 块内部。`);

  return parts.join("\n");
}

function tryParseEditObject(raw: string): { summary?: string; edits?: unknown[] } | null {
  const candidates: string[] = [];
  const trimmed = raw.trim();
  if (trimmed) candidates.push(trimmed);

  const firstObj = raw.indexOf("{");
  const lastObj = raw.lastIndexOf("}");
  if (firstObj >= 0 && lastObj > firstObj) {
    candidates.push(raw.slice(firstObj, lastObj + 1));
  }

  for (const c of candidates) {
    try {
      const parsed = JSON.parse(c) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const obj = parsed as { summary?: string; edits?: unknown[] };
        if (Array.isArray(obj.edits)) return obj;
      }
    } catch {
      /* 尝试下一个候选 */
    }
  }

  // 兜底：复用通用 JSON 提取器（若模型直接输出了 edits 数组）
  const fallback = extractJsonBlock<unknown>(raw);
  if (fallback && typeof fallback === "object" && !Array.isArray(fallback)) {
    const obj = fallback as { summary?: string; edits?: unknown[] };
    if (Array.isArray(obj.edits)) return obj;
  } else if (Array.isArray(fallback)) {
    return { edits: fallback };
  }
  return null;
}

/** 从 AI 输出中解析 ```vsm-edit / ```json 修改计划，并从展示文本中剥离原始补丁块 */
export function parseDocEditPlan(rawText: string): {
  displayMarkdown: string;
  plan: DocEditPlan | null;
} {
  const vsmBlockRe = /```vsm-edit\s*([\s\S]*?)```/i;
  const jsonBlockRe = /```json\s*([\s\S]*?)```/i;

  let blockMatch = vsmBlockRe.exec(rawText);
  let rawJson = blockMatch?.[1]?.trim() ?? "";

  if (!blockMatch) {
    const jm = jsonBlockRe.exec(rawText);
    if (jm && /"edits"\s*:/.test(jm[1])) {
      blockMatch = jm;
      rawJson = jm[1].trim();
    }
  }

  const candidate = rawJson
    ? tryParseEditObject(rawJson)
    : tryParseEditObject(rawText);

  if (!candidate || !Array.isArray(candidate.edits) || candidate.edits.length === 0) {
    return { displayMarkdown: rawText.trim(), plan: null };
  }

  const hunks: DocEditHunk[] = [];
  candidate.edits.forEach((rawItem, idx) => {
    if (!rawItem || typeof rawItem !== "object") return;
    const item = rawItem as Record<string, unknown>;
    const rawMode = String(item.mode ?? "replace").toLowerCase();
    const mode: DocEditMode =
      rawMode === "prepend" ||
      rawMode === "append" ||
      rawMode === "replace_all"
        ? rawMode
        : "replace";
    const replace = typeof item.replace === "string" ? item.replace : "";
    const search = typeof item.search === "string" ? item.search : "";
    if (mode === "replace" && !search) return;
    hunks.push({
      id: `h-${idx + 1}`,
      summary:
        typeof item.summary === "string" && item.summary.trim()
          ? item.summary.trim()
          : `修改 #${idx + 1}`,
      mode,
      search,
      replace,
    });
  });

  if (hunks.length === 0) {
    return { displayMarkdown: rawText.trim(), plan: null };
  }

  const displayMarkdown = blockMatch
    ? rawText.replace(blockMatch[0], "").trim()
    : "";

  return {
    displayMarkdown,
    plan: {
      summary:
        typeof candidate.summary === "string" && candidate.summary.trim()
          ? candidate.summary.trim()
          : `共 ${hunks.length} 处文档修改`,
      hunks,
    },
  };
}

function lineNumberAt(doc: string, offset: number): number {
  let line = 0;
  for (let i = 0; i < offset && i < doc.length; i++) {
    if (doc.charCodeAt(i) === 10 /* '\n' */) line++;
  }
  return line;
}

/** 计算归一化换行符后的索引到原文索引的映射 */
function matchNormalizedLineEndings(
  doc: string,
  search: string,
): { from: number; to: number } | null {
  const normSearch = search.replace(/\r\n/g, "\n");
  if (!normSearch) return null;

  const chars: string[] = [];
  const origIdx: number[] = [];
  for (let i = 0; i < doc.length; i++) {
    if (doc.charCodeAt(i) === 13 && doc.charCodeAt(i + 1) === 10) {
      chars.push("\n");
      origIdx.push(i);
      i++;
    } else {
      chars.push(doc[i]);
      origIdx.push(i);
    }
  }
  const normDoc = chars.join("");
  const hit = normDoc.indexOf(normSearch);
  if (hit < 0) return null;

  const from = origIdx[hit] ?? 0;
  const endNorm = hit + normSearch.length;
  const to = endNorm >= origIdx.length ? doc.length : origIdx[endNorm];
  return { from, to };
}

/** 行级 trim 模糊匹配（容忍首尾缩进/空行空格差异） */
function matchTrimmedLines(
  doc: string,
  search: string,
): { from: number; to: number } | null {
  const sLines = search.replace(/\r\n/g, "\n").split("\n").map((l) => l.trim());
  while (sLines.length > 0 && sLines[0] === "") sLines.shift();
  while (sLines.length > 0 && sLines[sLines.length - 1] === "") sLines.pop();
  if (sLines.length === 0) return null;

  const docLines: { start: number; end: number; trimmed: string }[] = [];
  let cursor = 0;
  while (cursor <= doc.length) {
    const nl = doc.indexOf("\n", cursor);
    const rawEnd = nl >= 0 ? nl : doc.length;
    const lineEnd =
      rawEnd > cursor && doc.charCodeAt(rawEnd - 1) === 13 ? rawEnd - 1 : rawEnd;
    docLines.push({
      start: cursor,
      end: lineEnd,
      trimmed: doc.slice(cursor, lineEnd).trim(),
    });
    if (nl < 0) break;
    cursor = nl + 1;
  }

  for (let i = 0; i <= docLines.length - sLines.length; i++) {
    let ok = true;
    for (let j = 0; j < sLines.length; j++) {
      if (docLines[i + j].trimmed !== sLines[j]) {
        ok = false;
        break;
      }
    }
    if (ok) {
      return {
        from: docLines[i].start,
        to: docLines[i + sLines.length - 1].end,
      };
    }
  }
  return null;
}

/** 在当前文档中定位单个修改块 */
export function matchHunkInDoc(doc: string, hunk: DocEditHunk): DocEditMatch {
  if (hunk.mode === "prepend") {
    return { ok: true, from: 0, to: 0, line0: 0 };
  }
  if (hunk.mode === "append") {
    return {
      ok: true,
      from: doc.length,
      to: doc.length,
      line0: lineNumberAt(doc, doc.length),
    };
  }
  if (hunk.mode === "replace_all") {
    return { ok: true, from: 0, to: doc.length, line0: 0 };
  }

  if (!hunk.search) {
    return { ok: false, from: -1, to: -1, line0: 0, reason: "搜索片段为空" };
  }

  // 1. 精确匹配
  const exact = doc.indexOf(hunk.search);
  if (exact >= 0) {
    return {
      ok: true,
      from: exact,
      to: exact + hunk.search.length,
      line0: lineNumberAt(doc, exact),
    };
  }

  // 2. 换行归一化匹配
  const normHit = matchNormalizedLineEndings(doc, hunk.search);
  if (normHit) {
    return {
      ok: true,
      from: normHit.from,
      to: normHit.to,
      line0: lineNumberAt(doc, normHit.from),
    };
  }

  // 3. 行首尾空白模糊匹配
  const fuzzyHit = matchTrimmedLines(doc, hunk.search);
  if (fuzzyHit) {
    return {
      ok: true,
      from: fuzzyHit.from,
      to: fuzzyHit.to,
      line0: lineNumberAt(doc, fuzzyHit.from),
    };
  }

  return { ok: false, from: -1, to: -1, line0: 0, reason: "未在当前文档中找到匹配片段" };
}

/** 批量应用所选修改块（自动跳过重叠或未匹配块，按偏移逆序拼接避免串位） */
export function applyDocEditHunks(
  doc: string,
  hunks: DocEditHunk[],
  selectedIds?: Set<string>,
): { nextDoc: string; appliedIds: string[]; failedIds: string[] } {
  const candidates: { hunk: DocEditHunk; from: number; to: number }[] = [];
  const failedIds: string[] = [];

  for (const hunk of hunks) {
    if (selectedIds && !selectedIds.has(hunk.id)) continue;
    const m = matchHunkInDoc(doc, hunk);
    if (!m.ok) {
      failedIds.push(hunk.id);
      continue;
    }
    candidates.push({ hunk, from: m.from, to: m.to });
  }

  // 按起始位置升序排查重叠
  candidates.sort((a, b) => a.from - b.from || a.to - b.to);
  const nonOverlapping: typeof candidates = [];
  for (const item of candidates) {
    const prev = nonOverlapping[nonOverlapping.length - 1];
    if (prev && item.from < prev.to && prev.to > prev.from) {
      failedIds.push(item.hunk.id);
      continue;
    }
    nonOverlapping.push(item);
  }

  // 按逆序应用
  nonOverlapping.sort((a, b) => b.from - a.from || b.to - a.to);
  let nextDoc = doc;
  const eol = doc.includes("\r\n") ? "\r\n" : "\n";
  const appliedIds: string[] = [];

  for (const { hunk, from, to } of nonOverlapping) {
    let insert = hunk.replace;
    if (hunk.mode === "prepend") {
      insert = `${insert.trimEnd()}${eol}${eol}`;
    } else if (hunk.mode === "append") {
      const prefix = nextDoc.length === 0 ? "" : nextDoc.endsWith("\n") ? eol : `${eol}${eol}`;
      insert = `${prefix}${insert.trimStart()}${eol}`;
    }
    nextDoc = nextDoc.slice(0, from) + insert + nextDoc.slice(to);
    appliedIds.push(hunk.id);
  }

  return { nextDoc, appliedIds, failedIds };
}

/** 轻量行级 Diff（LCS 算法；超大片段自动降级为块级增删） */
export function computeSimpleLineDiff(
  before: string,
  after: string,
): DocEditLineDiff[] {
  const a = before ? before.replace(/\r\n/g, "\n").split("\n") : [];
  const b = after ? after.replace(/\r\n/g, "\n").split("\n") : [];

  if (a.length === 0 && b.length === 0) return [];
  if (a.length === 0) return b.map((text) => ({ kind: "add", text }));
  if (b.length === 0) return a.map((text) => ({ kind: "del", text }));

  if (a.length * b.length > 40000) {
    return [
      ...a.map((text): DocEditLineDiff => ({ kind: "del", text })),
      ...b.map((text): DocEditLineDiff => ({ kind: "add", text })),
    ];
  }

  const m = a.length;
  const n = b.length;
  const dp: Uint16Array[] = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));

  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) dp[i][j] = dp[i + 1][j + 1] + 1;
      else dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const out: DocEditLineDiff[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      out.push({ kind: "ctx", text: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ kind: "del", text: a[i] });
      i++;
    } else {
      out.push({ kind: "add", text: b[j] });
      j++;
    }
  }
  while (i < m) out.push({ kind: "del", text: a[i++] });
  while (j < n) out.push({ kind: "add", text: b[j++] });
  return out;
}
