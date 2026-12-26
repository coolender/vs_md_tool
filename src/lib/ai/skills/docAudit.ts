const MAX_AUDIT_CHARS = 24000;

/** 构建全文 AI 审校体检雷达提示词（输出体检总览 + 可逐条一键修复的 vsm-edit 补丁） */
export function buildDocAuditPrompt(
  docContent: string,
  docPath: string | null,
  focus?: string,
  locale: "zh" | "en" = "zh",
): string {
  const truncated = docContent.length > MAX_AUDIT_CHARS;
  const body = truncated ? docContent.slice(0, MAX_AUDIT_CHARS) : docContent;
  const focusHint = focus?.trim()
    ? `\n本次重点关注方向：${focus.trim()}`
    : "";

  if (locale === "en") {
    return [
      "You are a precision technical document auditor. Audit the Markdown document below for:",
      "1. Typos, grammar issues, and awkward phrasing (`🔴 Fix`)",
      "2. Terminology/naming inconsistencies and formatting flaws (`🟡 Consistency`)",
      "3. Unclear/ambiguous wording, broken logic, or stale TODO placeholders (`🔵 Polish`)",
      focusHint,
      `\nDocument: ${docPath || "Untitled.md"}${truncated ? ` (truncated to first ${MAX_AUDIT_CHARS} chars)` : ""}`,
      `\`\`\`markdown\n${body}\n\`\`\``,
      "",
      "Output format (strict):",
      "1. Start with a concise Markdown summary table/list of findings by severity.",
      "2. Then output a ```vsm-edit JSON block so the user can review diffs and apply fixes one by one:",
      "```vsm-edit",
      '{\n  "summary": "Document audit fixes",\n  "edits": [\n    {\n      "summary": "🔴 Fix: short description",\n      "mode": "replace",\n      "search": "exact verbatim snippet from the document",\n      "replace": "corrected Markdown snippet"\n    }\n  ]\n}',
      "```",
      "Only include real, high-value improvements (at most 10 hunks). Each `search` MUST match the document verbatim.",
    ]
      .filter(Boolean)
      .join("\n");
  }

  return [
    "你是严谨的技术文档审校专家，请对下面这篇 Markdown 文档进行「全文体检」。重点检查：",
    "1. **错别字 / 语法 / 标点 / 中英文混排空格**（前缀用 `🔴 纠错`）",
    "2. **术语前后不一致 / 标题层级跳跃 / Markdown 排版问题**（前缀用 `🟡 一致性`）",
    "3. **逻辑漏洞 / 歧义表述 / 冗余啰嗦 / 遗留 TODO 占位**（前缀用 `🔵 润色`）",
    focusHint,
    `\n文档：${docPath || "未命名.md"}${truncated ? `（已截断，仅扫描前 ${MAX_AUDIT_CHARS} 字符）` : ""}`,
    `\`\`\`markdown\n${body}\n\`\`\``,
    "",
    "输出格式要求（务必严格遵守）：",
    "1. 先用简洁的 Markdown 列出「总体体检评分/结论」与问题分类摘要；",
    "2. 再输出一个 ```vsm-edit JSON 补丁块（最多挑出 10 处最值得修的问题，每条都要能直接应用）：",
    "```vsm-edit",
    `{
  "summary": "全文审校修复建议",
  "edits": [
    {
      "summary": "🔴 纠错：简短说明问题",
      "mode": "replace",
      "search": "原文中逐字匹配的连续片段（带足够上下文保证唯一）",
      "replace": "修复后的 Markdown 片段"
    }
  ]
}`,
    "```",
    "注意：如果文档非常干净、无需修改，直接说明原因且不要输出空补丁；`search` 必须与原文逐字完全一致。",
  ]
    .filter(Boolean)
    .join("\n");
}
