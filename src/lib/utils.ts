/** 简单防抖 */
export function debounce<T extends (...args: any[]) => void>(fn: T, ms: number): T {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return ((...args: any[]) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  }) as T;
}

/** 从文件路径提取文件名 */
export function basename(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

/** 生成简易 id（用于大纲锚点兜底） */
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\w一-龥\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-");
}

/** 安全 URI 解码：遇到非法百分号编码时原样返回 */
export function safeDecodeURIComponent(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/**
 * 规范化本地路径（处理 `.` 与 `..`，保留 Windows 盘符 / UNC / POSIX 根）。
 * 不依赖 Node `path`，可用于浏览器和 Tauri WebView。
 */
export function normalizePath(p: string, sep?: "\\" | "/"): string {
  const outSep: "\\" | "/" = sep ?? (p.includes("\\") ? "\\" : "/");
  let prefix = "";
  let rest = p;

  if (/^\\\\[^\\/]+[\\/][^\\/]+/.test(rest)) {
    // Windows UNC: \\server\share
    const m = rest.match(/^\\\\([^\\/]+)[\\/]([^\\/]+)(.*)$/);
    if (m) {
      prefix = `${outSep}${outSep}${m[1]}${outSep}${m[2]}`;
      rest = m[3];
    }
  } else if (/^[A-Za-z]:/.test(rest)) {
    prefix = rest.slice(0, 2);
    rest = rest.slice(2);
    if (rest.startsWith("/") || rest.startsWith("\\")) {
      prefix += outSep;
      rest = rest.slice(1);
    }
  } else if (rest.startsWith("/") || rest.startsWith("\\")) {
    prefix = outSep;
    rest = rest.slice(1);
  }

  const stack: string[] = [];
  for (const seg of rest.split(/[\\/]+/)) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      if (stack.length > 0 && stack[stack.length - 1] !== "..") {
        stack.pop();
      } else if (!prefix) {
        stack.push("..");
      }
      // 有根前缀（如 D:\ 或 /）时，不允许 .. 越过根
    } else {
      stack.push(seg);
    }
  }

  const joined = stack.join(outSep);
  if (!prefix) return joined || ".";
  if (prefix.endsWith(outSep)) return prefix + joined;
  return joined ? `${prefix}${outSep}${joined}` : prefix;
}

/** 基于目录路径解析相对路径（如 `../../src/doc/README.md`） */
export function resolveRelativeFromDir(dir: string, rel: string): string {
  const sep: "\\" | "/" =
    dir.includes("\\") || /^[A-Za-z]:$/.test(dir) ? "\\" : "/";
  const base = /^[A-Za-z]:$/.test(dir)
    ? `${dir}${sep}`
    : dir === "/" || dir === "\\"
      ? sep
      : dir.replace(/[\\/]+$/, "");
  const cleanRel = rel.replace(/^[\\/]+/, "");
  const combined = base.endsWith(sep) ? base + cleanRel : `${base}${sep}${cleanRel}`;
  return normalizePath(combined, sep);
}

/**
 * 拆分本地链接 href 中的路径与 `#锚点`。
 * 先按首个 `#` 拆分再解码，避免 `%23` 被当成锚点分隔符。
 */
export function parseLocalHref(href: string): { path: string; anchor: string | null } {
  const trimmed = href.trim();
  const hashIdx = trimmed.indexOf("#");
  const beforeHash = hashIdx >= 0 ? trimmed.slice(0, hashIdx) : trimmed;
  const anchorRaw = hashIdx >= 0 ? trimmed.slice(hashIdx + 1) : null;
  const queryIdx = beforeHash.indexOf("?");
  const path = queryIdx >= 0 ? beforeHash.slice(0, queryIdx) : beforeHash;
  const anchor = anchorRaw ? safeDecodeURIComponent(anchorRaw) : null;
  return { path, anchor };
}

/**
 * 将本地链接路径解析为规范化后的绝对路径。
 * 支持：`file:///` URL、Windows 绝对路径 / UNC、POSIX 绝对路径、相对路径（基于当前文档目录）。
 * 若当前文档未保存（`baseDocPath` 为 null）或处于 Android SAF `content://` URI，相对路径返回 null。
 */
export function resolveLocalPath(baseDocPath: string | null, rawPath: string): string | null {
  if (!rawPath) return null;

  if (/^file:\/\//i.test(rawPath)) {
    let p = safeDecodeURIComponent(rawPath.replace(/^file:\/\/(?:localhost)?/i, ""));
    if (/^\/[A-Za-z]:[\\/]/.test(p)) p = p.slice(1);
    const sep: "\\" | "/" = /^[A-Za-z]:/.test(p) ? "\\" : "/";
    return normalizePath(p, sep);
  }

  const decoded = safeDecodeURIComponent(rawPath);
  if (!decoded) return null;

  if (/^[A-Za-z]:[\\/]/.test(decoded) || /^\\\\/.test(decoded)) {
    return normalizePath(decoded, "\\");
  }
  if (decoded.startsWith("/")) {
    return normalizePath(decoded, "/");
  }

  if (!baseDocPath || /^content:\/\//i.test(baseDocPath)) return null;
  const lastSep = Math.max(baseDocPath.lastIndexOf("/"), baseDocPath.lastIndexOf("\\"));
  if (lastSep < 0) return null;
  const baseDir =
    lastSep === 0 && baseDocPath.startsWith("/") ? "/" : baseDocPath.slice(0, lastSep);
  return resolveRelativeFromDir(baseDir, decoded);
}
