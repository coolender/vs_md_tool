/** 构建 AI 代码走查提示词（只读审查，基于安全脱敏后的 Git Diff） */
export function buildGitReviewPrompt(
  diffPatch: string,
  opts?: {
    branch?: string;
    label?: string;
    instruction?: string;
    docContext?: string;
  },
): string {
  const safeDiff = diffPatch.length > 36_000
    ? `${diffPatch.slice(0, 36_000)}\n... (diff 已截断)`
    : diffPatch;

  return [
    "你是一名严谨的资深代码审查工程师。请只读审查以下**已安全脱敏的 Git Diff 补丁**，重点关注：",
    "1. 正确性缺陷、逻辑漏洞、边界条件与潜在回归风险；",
    "2. 安全隐患（命令/路径注入、XSS、凭据暴露、竞态条件）；",
    "3. 性能瓶颈、内存/资源泄漏、错误处理遗漏；",
    "4. 可读性、接口设计与文档一致性。",
    opts?.instruction?.trim() ? `额外审查重点：${opts.instruction.trim()}` : "",
    "",
    opts?.branch ? `【分支】${opts.branch}` : "",
    opts?.label ? `【对比范围】${opts.label}` : "",
    "【Diff 补丁】",
    `\`\`\`diff\n${safeDiff}\n\`\`\``,
    opts?.docContext?.trim()
      ? `\n【关联技术文档摘录】\n\`\`\`markdown\n${opts.docContext.slice(0, 8_000)}\n\`\`\``
      : "",
    "",
    "输出要求：",
    "- 先给出总体结论（通过 / 建议修改 / 存在高风险问题）与 1~2 句变更摘要；",
    "- 按严重级别 `[P0]`（必须修复）、`[P1]`（强烈建议）、`[建议]` 分条列出，每条注明**文件路径与上下文行**、风险说明与最小修复建议；",
    "- 严禁臆造 Diff 中未出现的代码或问题；若无明显问题请明确说明。",
  ]
    .filter(Boolean)
    .join("\n");
}

/** 构建符合 Conventional Commits 多行规范的 AI 提交信息生成提示词 */
export function buildAiCommitMessagePrompt(diffPatch: string, branch?: string): string {
  const safeDiff = diffPatch.length > 24_000
    ? `${diffPatch.slice(0, 24_000)}\n... (diff 已截断)`
    : diffPatch;

  return [
    "请根据以下已安全脱敏的 Git Diff 生成一条**完整的多行 Conventional Commits 提交信息**（使用中文）：",
    "- 首行：`<type>(<scope>): <简洁中文摘要>`（如 feat / fix / refactor / test / docs / chore）",
    "- 空一行后附带逐条 `- ` 列表，简要说明关键改动模块与行为变化。",
    "- **只输出纯文本提交信息本身**，不要包裹 ``` 代码块，不要添加前后解释。",
    branch ? `当前分支：${branch}` : "",
    "",
    safeDiff,
  ]
    .filter(Boolean)
    .join("\n");
}
