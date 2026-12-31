import { redactSensitiveContent } from "../brain/contextCompiler.ts";

export type CommitRefKind = "head" | "remote" | "tag" | "branch";

export interface CommitRefBadge {
  label: string;
  kind: CommitRefKind;
}

/** 解析 git log %D 输出的 refs 字符串为语义化徽标（HEAD / 远程分支 / 标签 / 本地分支） */
export function parseCommitRefs(refs: string): CommitRefBadge[] {
  const raw = (refs || "").trim();
  if (!raw) return [];
  const badges: CommitRefBadge[] = [];
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith("HEAD -> ")) {
      badges.push({ label: trimmed.slice("HEAD -> ".length).trim(), kind: "head" });
    } else if (trimmed === "HEAD") {
      badges.push({ label: "HEAD", kind: "head" });
    } else if (trimmed.startsWith("tag: ")) {
      badges.push({ label: trimmed.slice("tag: ".length).trim(), kind: "tag" });
    } else if (trimmed.endsWith("/HEAD")) {
      continue;
    } else if (/^[A-Za-z0-9._-]+\/.+/.test(trimmed)) {
      badges.push({ label: trimmed, kind: "remote" });
    } else {
      badges.push({ label: trimmed, kind: "branch" });
    }
  }
  return badges;
}

export interface NavigableDiffRow {
  kind: string;
  lineKind?: string;
  left?: { kind: string } | null;
  right?: { kind: string } | null;
}

/** 提取连续改动区块（Difference Block）的起始行索引，用于 PyCharm 风格 ↑ / ↓ 差异跳转 */
export function collectHunkStartIndices(rows: NavigableDiffRow[]): number[] {
  const starts: number[] = [];
  let inChange = false;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    if (r.kind !== "line") {
      inChange = false;
      continue;
    }
    const changed =
      r.lineKind === "add" ||
      r.lineKind === "del" ||
      r.left?.kind === "del" ||
      r.right?.kind === "add";
    if (changed && !inChange) {
      starts.push(i);
      inChange = true;
    } else if (!changed) {
      inChange = false;
    }
  }
  return starts;
}

/** 生成用于 AI 差异解读与风险评估的提示词（自动经本地脱敏盾遮蔽密钥与 Token） */
export function buildAiDiffExplainPrompt(opts: {
  filePath: string;
  oldLabel: string;
  newLabel: string;
  patch: string;
}): string {
  const safe = redactSensitiveContent(opts.patch || "", { maskPii: false });
  const maxChars = 16_000;
  const truncated = safe.text.length > maxChars;
  const body = truncated ? safe.text.slice(0, maxChars) : safe.text;
  return [
    `请帮我用资深工程师视角解读以下 Git 差异（**\`${opts.oldLabel}\` → \`${opts.newLabel}\`**，文件：\`${opts.filePath}\`）：`,
    "",
    "1. **核心改动意图**（2~3 句话说清楚改了什么逻辑）；",
    "2. **行为影响与兼容性风险**（边界条件、空值/NaN、接口契约变化、性能或回退风险）；",
    "3. **推荐自测/回归检查点**（列出 3 条可核验项）。",
    safe.redactedCount > 0
      ? `\n> 注：本地脱敏盾已自动遮蔽 ${safe.redactedCount} 处潜在敏感信息。`
      : "",
    "",
    `\`\`\`diff\n${body}${truncated ? "\n... (差异已截断)" : ""}\n\`\`\``,
  ]
    .filter((s, i, a) => !(s === "" && a[i - 1] === ""))
    .join("\n");
}
