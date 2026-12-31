export type CodeSymbolKind =
  | "fn"
  | "class"
  | "struct"
  | "enum"
  | "trait"
  | "interface"
  | "type"
  | "impl"
  | "const"
  | "heading";

export interface CodeSymbol {
  name: string;
  kind: CodeSymbolKind;
  line: number;
  signature: string;
}

function detectLang(pathOrLang: string): string {
  const s = (pathOrLang || "").trim().toLowerCase();
  if (!s.includes(".") && !s.includes("/") && !s.includes("\\")) {
    return s;
  }
  const ext = s.split(".").pop() ?? "";
  switch (ext) {
    case "ts":
    case "tsx":
    case "js":
    case "jsx":
    case "mjs":
    case "cjs":
      return "ts";
    case "svelte":
    case "vue":
      return "svelte";
    case "rs":
      return "rust";
    case "py":
      return "python";
    case "go":
      return "go";
    case "java":
    case "kt":
    case "cs":
    case "c":
    case "cpp":
    case "cc":
    case "h":
    case "hpp":
      return "clike";
    case "md":
    case "markdown":
    case "mdx":
      return "markdown";
    default:
      return "text";
  }
}

/** 轻量去除行内/块注释并严格保留行号映射 */
function stripBlockCommentsPreserveLines(code: string, lang: string): string[] {
  const rawLines = code.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  if (lang === "markdown" || lang === "text") return rawLines;

  if (lang === "python") {
    let inDoc: string | null = null;
    return rawLines.map((line) => {
      const trimmed = line.trimStart();
      if (inDoc) {
        if (line.includes(inDoc)) inDoc = null;
        return "";
      }
      if (trimmed.startsWith('"""') || trimmed.startsWith("'''")) {
        const q = trimmed.slice(0, 3);
        const rest = trimmed.slice(3);
        if (!rest.includes(q)) inDoc = q;
        return "";
      }
      if (trimmed.startsWith("#")) return "";
      return line;
    });
  }

  let inBlock = false;
  return rawLines.map((line) => {
    let out = "";
    let i = 0;
    while (i < line.length) {
      if (inBlock) {
        const end = line.indexOf("*/", i);
        if (end < 0) return out;
        i = end + 2;
        inBlock = false;
        continue;
      }
      if (line[i] === "/" && line[i + 1] === "*") {
        inBlock = true;
        i += 2;
        continue;
      }
      if (line[i] === "/" && line[i + 1] === "/") {
        break;
      }
      out += line[i++];
    }
    return out;
  });
}

function pushSym(
  out: CodeSymbol[],
  seen: Set<string>,
  kind: CodeSymbolKind,
  name: string,
  line: number,
  rawSig: string,
): void {
  const cleanName = name.trim();
  if (!cleanName || cleanName.length > 80) return;
  const key = `${line}:${cleanName}`;
  if (seen.has(key)) return;
  seen.add(key);
  out.push({
    name: cleanName,
    kind,
    line,
    signature: rawSig.trim().slice(0, 100),
  });
}

/** 提取源码文件或 Markdown 的函数 / 类型 / 类 / 标题符号大纲（零依赖） */
export function extractCodeSymbols(code: string, pathOrLang: string): CodeSymbol[] {
  if (!code) return [];
  const lang = detectLang(pathOrLang);
  const lines = stripBlockCommentsPreserveLines(code, lang);
  const out: CodeSymbol[] = [];
  const seen = new Set<string>();
  let inFence = false;

  for (let idx = 0; idx < lines.length && out.length < 500; idx++) {
    const lineNo = idx + 1;
    const line = lines[idx];
    const trimmed = line.trim();
    if (!trimmed) continue;

    if (lang === "markdown") {
      if (/^```/.test(trimmed)) {
        inFence = !inFence;
        continue;
      }
      if (inFence) continue;
      const hm = trimmed.match(/^(#{1,4})\s+(.+?)(?:\s+#+)?$/);
      if (hm) {
        pushSym(out, seen, "heading", hm[2], lineNo, `${hm[1]} ${hm[2]}`);
      }
      continue;
    }

    if (lang === "python") {
      let m = trimmed.match(/^(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/);
      if (m) {
        pushSym(out, seen, "fn", m[1], lineNo, trimmed);
        continue;
      }
      m = trimmed.match(/^class\s+([A-Za-z_][A-Za-z0-9_]*)\b/);
      if (m) {
        pushSym(out, seen, "class", m[1], lineNo, trimmed);
      }
      continue;
    }

    if (lang === "rust") {
      let m = trimmed.match(/^(?:pub(?:\([^)]*\))?\s+)?(?:async\s+|const\s+|unsafe\s+)*fn\s+([A-Za-z_][A-Za-z0-9_]*)\b/);
      if (m) {
        pushSym(out, seen, "fn", m[1], lineNo, trimmed);
        continue;
      }
      m = trimmed.match(/^(?:pub(?:\([^)]*\))?\s+)?struct\s+([A-Za-z_][A-Za-z0-9_]*)\b/);
      if (m) {
        pushSym(out, seen, "struct", m[1], lineNo, trimmed);
        continue;
      }
      m = trimmed.match(/^(?:pub(?:\([^)]*\))?\s+)?enum\s+([A-Za-z_][A-Za-z0-9_]*)\b/);
      if (m) {
        pushSym(out, seen, "enum", m[1], lineNo, trimmed);
        continue;
      }
      m = trimmed.match(/^(?:pub(?:\([^)]*\))?\s+)?trait\s+([A-Za-z_][A-Za-z0-9_]*)\b/);
      if (m) {
        pushSym(out, seen, "trait", m[1], lineNo, trimmed);
        continue;
      }
      m = trimmed.match(/^impl(?:<[^>]*>)?\s+([A-Za-z_][A-Za-z0-9_:<>]*(?:\s+for\s+[A-Za-z_][A-Za-z0-9_<>]*)?)/);
      if (m) {
        pushSym(out, seen, "impl", m[1], lineNo, trimmed);
        continue;
      }
      m = trimmed.match(/^(?:pub(?:\([^)]*\))?\s+)?type\s+([A-Za-z_][A-Za-z0-9_]*)\b/);
      if (m) {
        pushSym(out, seen, "type", m[1], lineNo, trimmed);
      }
      continue;
    }

    if (lang === "go") {
      let m = trimmed.match(/^func\s+(?:\([^)]*\)\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*\(/);
      if (m) {
        pushSym(out, seen, "fn", m[1], lineNo, trimmed);
        continue;
      }
      m = trimmed.match(/^type\s+([A-Za-z_][A-Za-z0-9_]*)\s+(struct|interface)\b/);
      if (m) {
        pushSym(out, seen, m[2] === "interface" ? "interface" : "struct", m[1], lineNo, trimmed);
      }
      continue;
    }

    if (lang === "ts" || lang === "svelte") {
      let m = trimmed.match(/^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*[(<]/);
      if (m) {
        pushSym(out, seen, "fn", m[1], lineNo, trimmed);
        continue;
      }
      m = trimmed.match(/^(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][A-Za-z0-9_$]*)\b/);
      if (m) {
        pushSym(out, seen, "class", m[1], lineNo, trimmed);
        continue;
      }
      m = trimmed.match(/^(?:export\s+)?interface\s+([A-Za-z_$][A-Za-z0-9_$]*)\b/);
      if (m) {
        pushSym(out, seen, "interface", m[1], lineNo, trimmed);
        continue;
      }
      m = trimmed.match(/^(?:export\s+)?type\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=/);
      if (m) {
        pushSym(out, seen, "type", m[1], lineNo, trimmed);
        continue;
      }
      m = trimmed.match(/^(?:export\s+)?enum\s+([A-Za-z_$][A-Za-z0-9_$]*)\b/);
      if (m) {
        pushSym(out, seen, "enum", m[1], lineNo, trimmed);
        continue;
      }
      m = trimmed.match(/^export\s+const\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:\([^)]*\)|[A-Za-z_$][A-Za-z0-9_$]*)\s*=>/);
      if (m) {
        pushSym(out, seen, "fn", m[1], lineNo, trimmed);
        continue;
      }
      m = trimmed.match(/^export\s+const\s+([A-Z][A-Z0-9_]{2,})\b/);
      if (m) {
        pushSym(out, seen, "const", m[1], lineNo, trimmed);
      }
      continue;
    }

    if (lang === "clike") {
      let m = trimmed.match(/^(?:public|private|protected|internal|export|\s)*(?:abstract\s+|final\s+|sealed\s+)*(class|struct|interface|enum)\s+([A-Za-z_][A-Za-z0-9_]*)\b/);
      if (m && m[2]) {
        const k: CodeSymbolKind =
          m[1] === "interface"
            ? "interface"
            : m[1] === "struct"
              ? "struct"
              : m[1] === "enum"
                ? "enum"
                : "class";
        pushSym(out, seen, k, m[2], lineNo, trimmed);
        continue;
      }
      m = trimmed.match(/^(?:(?:public|private|protected|static|virtual|override|async|inline|extern|const)\s+)*[A-Za-z_][A-Za-z0-9_<>*&:\[\]]*\s+([A-Za-z_][A-Za-z0-9_]*)\s*\([^;]*\)\s*(?:const\s*)?(?:\{|$)/);
      if (m && !["if", "for", "while", "switch", "catch", "return"].includes(m[1])) {
        pushSym(out, seen, "fn", m[1], lineNo, trimmed);
      }
    }
  }

  return out;
}
