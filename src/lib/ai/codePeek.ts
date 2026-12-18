import { writable } from "svelte/store";
import { isTauri, readTextFile } from "../tauri/fs.ts";
import { basename, resolveLocalPath, resolveRelativeFromDir } from "../utils.ts";

export interface CodePeekRequest {
  path: string;
  displayPath: string;
  line?: number;
  endLine?: number;
}

export const codePeekTarget = writable<CodePeekRequest | null>(null);

const CODE_EXT_RE =
  /\.(py|rs|ts|tsx|js|jsx|svelte|go|java|c|cpp|h|hpp|cs|yaml|yml|toml|json|sql|sh|ps1|ini|cfg|conf|proto|vue|rb|php|kt|swift|lua|r|bat|cmd|css|html|xml)$/i;

export function isCodeFilePath(p: string): boolean {
  const clean = p.trim();
  if (!clean || /^(https?:|mailto:|tel:|ftp:|data:|javascript:)/i.test(clean)) {
    return false;
  }
  return CODE_EXT_RE.test(clean);
}

export function extToShikiLang(path: string): string {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  switch (ext) {
    case "py":
      return "python";
    case "ts":
      return "typescript";
    case "tsx":
      return "tsx";
    case "js":
      return "javascript";
    case "jsx":
      return "jsx";
    case "rs":
      return "rust";
    case "go":
      return "go";
    case "java":
      return "java";
    case "c":
      return "c";
    case "cpp":
    case "h":
    case "hpp":
      return "cpp";
    case "cs":
      return "csharp";
    case "yaml":
    case "yml":
      return "yaml";
    case "json":
      return "json";
    case "sql":
      return "sql";
    case "sh":
    case "ps1":
    case "bat":
    case "cmd":
      return "shell";
    case "svelte":
    case "vue":
    case "html":
    case "xml":
      return "html";
    case "css":
      return "css";
    case "rb":
      return "ruby";
    case "php":
      return "php";
    default:
      return "text";
  }
}

export function parseCodeReference(raw: string): {
  repoHint?: string;
  path: string;
  line?: number;
  endLine?: number;
} | null {
  let text = raw
    .trim()
    .replace(/^`+|`+$/g, "")
    .replace(/^["']+|["']+$/g, "")
    .trim();
  if (!text || text.length > 260) return null;
  if (/^(https?:|mailto:|tel:|ftp:|data:|javascript:)/i.test(text)) return null;
  if (text.startsWith("file:///")) {
    text = text.slice("file:///".length);
  }

  let repoHint: string | undefined;
  const repoPrefix = text.match(/^\[([^\]]+)\]\s+(.+)$/);
  if (repoPrefix) {
    repoHint = repoPrefix[1].trim();
    text = repoPrefix[2].trim();
  }

  let line: number | undefined;
  let endLine: number | undefined;

  const hashMatch = text.match(/^(.*?)#L?(\d+)(?:-L?(\d+))?$/i);
  if (hashMatch && hashMatch[1]) {
    text = hashMatch[1].trim();
    line = Number(hashMatch[2]);
    if (hashMatch[3]) endLine = Number(hashMatch[3]);
  } else {
    const colonMatch = text.match(/^(.*):(\d+)(?:-(\d+))?$/);
    if (colonMatch && colonMatch[1] && !/^[A-Za-z]$/.test(colonMatch[1])) {
      text = colonMatch[1].trim();
      line = Number(colonMatch[2]);
      if (colonMatch[3]) endLine = Number(colonMatch[3]);
    }
  }

  if (!isCodeFilePath(text)) return null;
  return {
    ...(repoHint ? { repoHint } : {}),
    path: text.replace(/\\/g, "/"),
    ...(line && line > 0 ? { line } : {}),
    ...(endLine && line && endLine >= line ? { endLine } : {}),
  };
}

export async function resolveCodeFilePath(
  refRaw: string,
  docPath: string | null,
  linkedDirs: string[] = [],
): Promise<CodePeekRequest | null> {
  const parsed = parseCodeReference(refRaw);
  if (!parsed || !isTauri) return null;

  const candidates: string[] = [];
  const seen = new Set<string>();
  const pushCand = (p: string | null | undefined) => {
    if (!p || !p.trim()) return;
    const norm = p.replace(/\\/g, "/").toLowerCase();
    if (seen.has(norm)) return;
    seen.add(norm);
    candidates.push(p);
  };

  // 1. 优先匹配 [repoName] 前缀对应的关联目录
  if (parsed.repoHint) {
    for (const dir of linkedDirs) {
      if (basename(dir).toLowerCase() === parsed.repoHint.toLowerCase()) {
        pushCand(resolveRelativeFromDir(dir, parsed.path));
      }
    }
  }

  // 2. 绝对路径
  if (/^[A-Za-z]:[\\/]/.test(parsed.path) || parsed.path.startsWith("/")) {
    pushCand(parsed.path);
  }

  // 3. 相对于当前文档
  if (docPath) {
    pushCand(resolveLocalPath(docPath, parsed.path));
  }

  // 4. 在所有关联目录根下直接拼接
  for (const dir of linkedDirs) {
    pushCand(resolveRelativeFromDir(dir, parsed.path));
  }

  for (const c of candidates) {
    try {
      await readTextFile(c);
      return {
        path: c,
        displayPath: parsed.repoHint ? `[${parsed.repoHint}] ${parsed.path}` : basename(c),
        line: parsed.line,
        endLine: parsed.endLine,
      };
    } catch {
      /* continue */
    }
  }

  // 5. 回退：扫描关联目录与文档目录中的源码清单，按相对后缀或文件名匹配
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const docDir = docPath
      ? await invoke<string | null>("dir_of", { path: docPath }).catch(() => null)
      : null;

    const searchDirs: string[] = [];
    if (parsed.repoHint) {
      for (const dir of linkedDirs) {
        if (basename(dir).toLowerCase() === parsed.repoHint.toLowerCase()) {
          searchDirs.push(dir);
        }
      }
    }
    for (const dir of linkedDirs) {
      if (!searchDirs.includes(dir)) searchDirs.push(dir);
    }
    if (docDir && !searchDirs.includes(docDir)) searchDirs.push(docDir);

    const targetNorm = parsed.path.replace(/^\.\//, "").toLowerCase();
    const targetName = basename(targetNorm).toLowerCase();

    for (const dir of searchDirs) {
      const files = await invoke<{ path: string; rel_path: string; is_code: boolean }[]>(
        "list_workspace_files",
        { dir, includeCode: true, maxFiles: 1500 },
      ).catch(() => []);

      const suffixHit = files.find((f) => {
        const rel = f.rel_path.replace(/\\/g, "/").toLowerCase();
        return rel === targetNorm || rel.endsWith(`/${targetNorm}`);
      });
      const hit =
        suffixHit ??
        files.find((f) => basename(f.rel_path).toLowerCase() === targetName);
      if (hit) {
        return {
          path: hit.path,
          displayPath: `[${basename(dir)}] ${hit.rel_path}`,
          line: parsed.line,
          endLine: parsed.endLine,
        };
      }
    }
  } catch {
    /* ignore */
  }

  return null;
}

export async function openCodePeek(
  refRaw: string,
  docPath: string | null,
  linkedDirs: string[] = [],
  silentOnMiss = false,
): Promise<boolean> {
  const req = await resolveCodeFilePath(refRaw, docPath, linkedDirs);
  if (!req) {
    if (!silentOnMiss && isTauri) {
      alert(
        `未在当前文档或已关联目录中找到源码文件：\n${refRaw}\n\n可先在 AI 助手中点击「📂 + 关联目录」绑定对应代码仓库后再点击查看。`,
      );
    }
    return false;
  }
  codePeekTarget.set(req);
  return true;
}

export function closeCodePeek(): void {
  codePeekTarget.set(null);
}
