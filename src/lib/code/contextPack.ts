import { extractCodeSymbols } from "./symbols.ts";

export interface ContextPackFile {
  relPath: string;
  content: string;
  isCode?: boolean;
}

export interface ContextPackOptions {
  repoName?: string;
  treePaths?: string[];
  includeTree?: boolean;
  includeSymbols?: boolean;
  gitDiff?: string;
  gitLabel?: string;
  currentDocPath?: string;
  currentDocContent?: string;
  files: ContextPackFile[];
  maxChars?: number;
}

export interface ContextPackResult {
  markdown: string;
  chars: number;
  estimatedTokens: number;
  fileCount: number;
  truncated: boolean;
}

/** 估算 LLM Token 数（区分 CJK 字符与 ASCII 文本） */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  let cjk = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0x2e80 && code <= 0x9fff) cjk++;
  }
  const rest = text.length - cjk;
  return Math.max(1, Math.round(cjk / 1.55 + rest / 4));
}

function extToFenceLang(relPath: string): string {
  const ext = relPath.split(".").pop()?.toLowerCase() ?? "";
  switch (ext) {
    case "ts":
    case "tsx":
      return ext;
    case "js":
    case "jsx":
      return ext;
    case "py":
      return "python";
    case "rs":
      return "rust";
    case "go":
      return "go";
    case "cs":
      return "csharp";
    case "yml":
      return "yaml";
    case "md":
    case "markdown":
      return "markdown";
    case "sh":
    case "ps1":
      return "bash";
    default:
      return ext || "text";
  }
}

interface TreeNode {
  dirs: Map<string, TreeNode>;
  files: string[];
}

/** 构建紧凑 ASCII 目录树（适合直接喂给 LLM） */
export function buildAsciiFileTree(relPaths: string[], maxEntries = 220): string {
  const root: TreeNode = { dirs: new Map(), files: [] };
  const sorted = [...new Set(relPaths.map((p) => p.replace(/\\/g, "/").trim()).filter(Boolean))].sort();
  let used = 0;
  let omitted = 0;

  for (const rel of sorted) {
    if (used >= maxEntries) {
      omitted++;
      continue;
    }
    const parts = rel.split("/").filter(Boolean);
    if (parts.length === 0) continue;
    let cur = root;
    for (let i = 0; i < parts.length - 1; i++) {
      const seg = parts[i];
      let next = cur.dirs.get(seg);
      if (!next) {
        next = { dirs: new Map(), files: [] };
        cur.dirs.set(seg, next);
      }
      cur = next;
    }
    cur.files.push(parts[parts.length - 1]);
    used++;
  }

  const lines: string[] = [];
  const walk = (node: TreeNode, prefix: string) => {
    const entries: { kind: "dir" | "file"; name: string; child?: TreeNode }[] = [];
    for (const [name, child] of [...node.dirs.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      entries.push({ kind: "dir", name, child });
    }
    for (const name of [...node.files].sort((a, b) => a.localeCompare(b))) {
      entries.push({ kind: "file", name });
    }
    entries.forEach((entry, idx) => {
      const isLast = idx === entries.length - 1;
      const connector = isLast ? "└── " : "├── ";
      if (entry.kind === "dir" && entry.child) {
        lines.push(`${prefix}${connector}${entry.name}/`);
        walk(entry.child, `${prefix}${isLast ? "    " : "│   "}`);
      } else {
        lines.push(`${prefix}${connector}${entry.name}`);
      }
    });
  };
  walk(root, "");
  if (omitted > 0) {
    lines.push(`... (其余 ${omitted} 个文件已省略)`);
  }
  return lines.join("\n");
}

function chooseFenceDelimiter(content: string): string {
  return content.includes("```") ? "````" : "```";
}

/** 打包为 AI 友好（Repomix 风格）的 Markdown 上下文包 */
export function buildAiContextPack(opts: ContextPackOptions): ContextPackResult {
  const maxChars = Math.max(8_000, opts.maxChars ?? 160_000);
  const sections: string[] = [];
  let truncated = false;

  const title = opts.repoName ? `# AI 代码上下文包：${opts.repoName}` : "# AI 代码上下文包";
  sections.push(title);

  if (opts.includeTree && opts.treePaths && opts.treePaths.length > 0) {
    sections.push(`## 目录结构\n\`\`\`text\n${buildAsciiFileTree(opts.treePaths)}\n\`\`\``);
  }

  if (opts.includeSymbols && opts.files.length > 0) {
    const symLines: string[] = [];
    for (const f of opts.files) {
      const syms = extractCodeSymbols(f.content, f.relPath).slice(0, 30);
      if (syms.length === 0) continue;
      symLines.push(`- \`${f.relPath}\`: ${syms.map((s) => `${s.kind} \`${s.name}\` (L${s.line})`).join(", ")}`);
    }
    if (symLines.length > 0) {
      sections.push(`## 关键符号地图\n${symLines.join("\n")}`);
    }
  }

  if (opts.gitDiff && opts.gitDiff.trim()) {
    const label = opts.gitLabel ? `（${opts.gitLabel}）` : "";
    const body = opts.gitDiff.trim();
    const fence = chooseFenceDelimiter(body);
    sections.push(`## 安全脱敏后的 Git Diff${label}\n${fence}diff\n${body}\n${fence}`);
  }

  if (opts.currentDocContent && opts.currentDocContent.trim()) {
    const label = opts.currentDocPath || "当前文档.md";
    const body = opts.currentDocContent.trim();
    const fence = chooseFenceDelimiter(body);
    sections.push(`## 当前文档：\`${label}\`\n${fence}markdown\n${body}\n${fence}`);
  }

  let bodySoFar = sections.join("\n\n");
  const fileSections: string[] = [];
  let packedFiles = 0;

  for (const f of opts.files) {
    const fence = chooseFenceDelimiter(f.content);
    const lang = extToFenceLang(f.relPath);
    const block = `### \`${f.relPath}\`\n${fence}${lang}\n${f.content.replace(/\s+$/, "")}\n${fence}`;
    if (bodySoFar.length + block.length + 16 > maxChars) {
      truncated = true;
      fileSections.push(`> ... 已达到容量上限（${maxChars} 字符），剩余 ${opts.files.length - packedFiles} 个文件未纳入。`);
      break;
    }
    fileSections.push(block);
    bodySoFar += `\n\n${block}`;
    packedFiles++;
  }

  if (fileSections.length > 0) {
    sections.push(`## 选中文件源码（${packedFiles}/${opts.files.length}）\n\n${fileSections.join("\n\n")}`);
  }

  const markdown = sections.join("\n\n");
  return {
    markdown,
    chars: markdown.length,
    estimatedTokens: estimateTokens(markdown),
    fileCount: packedFiles,
    truncated,
  };
}
