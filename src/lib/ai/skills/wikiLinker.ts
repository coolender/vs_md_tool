import { isTauri } from "../../tauri/fs.ts";
import { basename } from "../../utils.ts";

export interface SiblingNoteCandidate {
  stem: string;
  title: string;
  relPath: string;
}

function stripExt(name: string): string {
  return name.replace(/\.(md|markdown|mdx|txt)$/i, "");
}

export async function gatherSiblingNoteTitles(
  docPath: string,
): Promise<SiblingNoteCandidate[]> {
  if (!isTauri || !docPath) return [];
  const { invoke } = await import("@tauri-apps/api/core");
  const dir = await invoke<string | null>("dir_of", { path: docPath }).catch(() => null);
  if (!dir) return [];

  const curNorm = docPath.replace(/\\/g, "/").toLowerCase();
  const files = await invoke<
    { path: string; rel_path: string; title: string; is_code: boolean }[]
  >("list_workspace_files", {
    dir,
    includeCode: false,
    maxFiles: 150,
  }).catch(() => []);

  const out: SiblingNoteCandidate[] = [];
  const seen = new Set<string>();
  for (const f of files) {
    if (f.is_code) continue;
    if (f.path.replace(/\\/g, "/").toLowerCase() === curNorm) continue;
    const stem = stripExt(basename(f.path)).trim();
    if (!stem || stem.length < 2) continue;
    const key = stem.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      stem,
      title: f.title || stem,
      relPath: f.rel_path.replace(/\\/g, "/"),
    });
  }
  return out.slice(0, 80);
}

/** 构建智能双链织网提示词（生成 [[文档名|别名]] 的 vsm-edit 补丁） */
export function buildWikiLinkerPrompt(
  docContent: string,
  docPath: string | null,
  candidates: SiblingNoteCandidate[],
): string {
  const truncated = docContent.length > 22000;
  const docBody = truncated ? docContent.slice(0, 22000) : docContent;
  const listText = candidates
    .map((c) => `- \`[[${c.stem}]]\`（标题：${c.title}，路径：${c.relPath}）`)
    .join("\n");

  return [
    "请扫描当前文档正文，识别其中提到但尚未建立双向链接的相关笔记概念，生成克制、高价值的 `[[双向链接]]` 织网补丁。",
    "规则：",
    "1. 只链接确实存在于下方清单中的笔记，严禁凭空编造不存在的双链；",
    "2. 同一目标笔记通常只链接**正文第一次出现**处，避免过度刷屏；",
    "3. **严禁**修改标题行（`#`）、代码块（```` ``` ````）、行内代码、YAML Frontmatter 或已有的 `[链接](...)` / `[[双链]]`；",
    "4. 若原文用词与文件名不完全一致但语义明确对应，可使用别名语法 `[[stem|原文表述]]`。",
    "",
    `【同目录可链接笔记清单（${candidates.length} 篇）】`,
    listText,
    "",
    `【当前文档：${docPath || "未命名.md"}${truncated ? "（已截断前 22000 字符）" : ""}】`,
    `\`\`\`markdown\n${docBody}\n\`\`\``,
    "",
    "输出格式要求：",
    "1. 先简要说明准备建立哪几条双链关系；若无合适关联直接说明，不输出空补丁；",
    "2. 再输出一个 ```vsm-edit JSON 代码块（最多 12 处）：",
    "```vsm-edit",
    `{
  "summary": "智能双链织网",
  "edits": [
    {
      "summary": "🕸️ 链接到 [[目标笔记]]",
      "mode": "replace",
      "search": "原文中逐字匹配的片段",
      "replace": "添加 [[目标笔记|原文词]] 后的片段"
    }
  ]
}`,
    "```",
  ].join("\n");
}
