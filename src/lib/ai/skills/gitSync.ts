import { isTauri } from "../../tauri/fs.ts";

export interface GitDiffSummary {
  repo_root: string;
  branch: string;
  working_clean: boolean;
  status_short: string;
  diff_stat: string;
  diff_patch: string;
  recent_commits: string;
}

export async function fetchGitDiffSummary(
  dir: string,
  maxChars = 16000,
): Promise<GitDiffSummary> {
  if (!isTauri) {
    throw new Error("仅桌面端支持读取本地 Git 仓库变更。");
  }
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<GitDiffSummary>("get_git_diff_summary", { dir, maxChars });
}

/** 构建将 Git 代码变更同步回技术文档的 vsm-edit 提示词 */
export function buildGitSyncPrompt(
  docContent: string,
  docPath: string | null,
  git: GitDiffSummary,
  instruction?: string,
): string {
  const truncatedDoc = docContent.length > 22000;
  const docBody = truncatedDoc ? docContent.slice(0, 22000) : docContent;
  const modeLabel = git.working_clean
    ? "工作区干净，基于最近一次提交（HEAD）"
    : "基于当前工作区未提交变更（vs HEAD）";

  return [
    `请根据以下 Git 代码变更信息（${modeLabel}），评估当前技术文档哪些描述已经过期、遗漏了新功能/参数/接口，并生成可直接应用的同步更新补丁。`,
    instruction?.trim() ? `用户额外要求：${instruction.trim()}` : "",
    "",
    `【仓库与分支】${git.repo_root} (branch: ${git.branch})`,
    git.recent_commits ? `【最近提交】\n${git.recent_commits}` : "",
    git.status_short ? `【文件状态】\n${git.status_short}` : "",
    git.diff_stat ? `【变更统计】\n${git.diff_stat}` : "",
    git.diff_patch
      ? `【安全脱敏后的 Diff 补丁】\n\`\`\`diff\n${git.diff_patch}\n\`\`\``
      : "【Diff 补丁】\n（无文本 diff 内容）",
    "",
    `【当前文档：${docPath || "未命名.md"}${truncatedDoc ? "（已截断前 22000 字符）" : ""}】`,
    `\`\`\`markdown\n${docBody}\n\`\`\``,
    "",
    "输出格式要求（务必严格遵守）：",
    "1. 先用简洁 Markdown 说明哪些 Git 变更影响了本文档（若文档完全无需改动，请直接说明理由且不要输出空补丁）；",
    "2. 若存在需要同步更新的地方，输出一个 ```vsm-edit JSON 代码块：",
    "```vsm-edit",
    `{
  "summary": "根据 Git 变更同步文档",
  "edits": [
    {
      "summary": "🔄 同步：更新内容简述",
      "mode": "replace",
      "search": "原文中逐字匹配的连续片段",
      "replace": "更新后的 Markdown 片段"
    }
  ]
}`,
    "```",
    "严禁编造 Diff 中未体现的变更；`search` 必须与当前文档逐字一致。",
  ]
    .filter(Boolean)
    .join("\n");
}
