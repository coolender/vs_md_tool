import { isTauri } from "../tauri/fs.ts";
import { basename } from "../utils.ts";
import type { ExternalToolInfo } from "./types.ts";

export async function detectCodingTools(): Promise<ExternalToolInfo[]> {
  if (!isTauri) return [];
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<ExternalToolInfo[]>("detect_coding_tools");
}

export async function launchCodingTool(
  toolId: ExternalToolInfo["id"],
  workDir: string,
  prompt: string,
  docPath?: string | null,
  readOnly = true,
  extraDirs: string[] = [],
): Promise<string> {
  if (!isTauri) {
    throw new Error("仅桌面端支持拉起本地编程工具");
  }
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<string>("launch_coding_tool", {
    toolId,
    workDir,
    prompt,
    docPath: docPath ?? null,
    readOnly,
    extraDirs,
  });
}

export function buildCodingHandoffPrompt(opts: {
  docPath?: string | null;
  docName?: string;
  repoDir?: string | null;
  extraDirs?: string[];
  selection?: string;
  question?: string;
  activeHeading?: string | null;
  readOnly?: boolean;
}): string {
  const lines: string[] = [];
  if (opts.readOnly !== false) {
    lines.push(
      "【只读分析模式 · 安全约束】当前仅做代码解读与一致性核验：严禁修改、新建、重命名、格式化或删除工作区内的任何文件，不要执行写盘、Git 改动或破坏性命令。",
    );
  }
  const docLabel = opts.docPath || opts.docName || "当前文档";
  lines.push(`我正在 VsMReader 中阅读技术文档：${docLabel}`);
  if (opts.activeHeading?.trim()) {
    lines.push(`当前阅读章节：${opts.activeHeading.trim()}`);
  }
  if (opts.repoDir?.trim()) {
    lines.push(`主工作目录：${opts.repoDir.trim()}（${basename(opts.repoDir.trim())}）`);
  }
  if (opts.extraDirs && opts.extraDirs.length > 0) {
    lines.push("其它关联参考目录（源码或资料，请一并参考）：");
    for (const d of opts.extraDirs) {
      if (d.trim()) lines.push(`- ${d.trim()}`);
    }
  }
  if (opts.selection?.trim()) {
    const trimmed = opts.selection.trim().slice(0, 1800);
    lines.push(`\n聚焦文档段落：\n"""\n${trimmed}\n"""`);
  }
  if (opts.question?.trim()) {
    lines.push(`\n需要解决的问题：\n${opts.question.trim()}`);
  }
  lines.push(
    `\n请结合代码库中的真实源码：1) 定位相关源码文件与核心函数/类；2) 核验实现逻辑与调用链路；3) 指出文档与实际源码的差异或隐含前提，并给出清晰总结。`,
  );
  return lines.join("\n");
}
