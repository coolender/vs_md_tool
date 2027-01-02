/**
 * 纯 TS 多级懒加载目录树模型（零 DOM / Node 依赖）。
 * 供 FileTree.svelte 与 Node 24 单测复用。
 */

export interface TreeDirEntry {
  name: string;
  isDir: boolean;
  size: number;
}

export interface FlatTreeNode {
  fullPath: string;
  parentPath: string;
  name: string;
  isDir: boolean;
  size: number;
  depth: number;
  expanded: boolean;
  loading: boolean;
}

export function normalizeTreePath(p: string): string {
  const norm = p.replace(/\\/g, "/").replace(/\/+$/, "");
  return norm;
}

export function joinTreePath(parent: string, name: string): string {
  const sep = parent.includes("\\") ? "\\" : "/";
  const trimmed = parent.replace(/[\\/]+$/, "");
  return `${trimmed}${sep}${name}`;
}

export function parentOfTreePath(p: string): string {
  const idx = Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\"));
  if (idx <= 0) return "";
  return p.slice(0, idx);
}

function isWinPath(p: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(p) || p.includes("\\");
}

function comparablePath(p: string): string {
  const n = normalizeTreePath(p);
  return isWinPath(p) ? n.toLowerCase() : n;
}

export function sameTreePath(a: string, b: string): boolean {
  return comparablePath(a) === comparablePath(b);
}

/** 判断目标路径是否等于或在 rootDir 目录内部（防止点击子目录文件时顶层根目录乱跳） */
export function isPathInsideDir(targetPath: string, rootDir: string): boolean {
  if (!targetPath || !rootDir) return false;
  const t = comparablePath(targetPath);
  const r = comparablePath(rootDir);
  if (!r) return false;
  return t === r || t.startsWith(r + "/");
}

/** 返回从 rootDir 到 filePath 之间需要自动展开的所有祖先目录路径（由浅到深） */
export function ancestorDirsBetween(rootDir: string, filePath: string): string[] {
  if (!rootDir || !filePath || !isPathInsideDir(filePath, rootDir)) return [];
  const normRoot = normalizeTreePath(rootDir);
  const normFile = normalizeTreePath(filePath);
  if (comparablePath(normFile) === comparablePath(normRoot)) return [];
  const rel = normFile.slice(normRoot.length).replace(/^\/+/, "");
  const parts = rel.split("/").filter(Boolean);
  // 去掉最后一段文件名本身
  parts.pop();
  const sep = rootDir.includes("\\") ? "\\" : "/";
  const out: string[] = [];
  let cur = rootDir.replace(/[\\/]+$/, "");
  for (const seg of parts) {
    cur = `${cur}${sep}${seg}`;
    out.push(cur);
  }
  return out;
}

export function filterTreeEntryVisible(
  entry: TreeDirEntry,
  showCodeFiles: boolean,
  isDocName: (name: string) => boolean,
  isCodeName: (name: string) => boolean,
): boolean {
  if (entry.isDir) return true;
  if (isDocName(entry.name)) return true;
  return showCodeFiles && isCodeName(entry.name);
}

/** 将多级懒加载目录树扁平化为渲染节点序列（支持实时名称过滤） */
export function flattenVisibleTree(opts: {
  root: string;
  childrenMap: Record<string, TreeDirEntry[]>;
  expandedSet: ReadonlySet<string>;
  loadingSet: ReadonlySet<string>;
  showCodeFiles: boolean;
  filterQuery: string;
  isDocName: (name: string) => boolean;
  isCodeName: (name: string) => boolean;
}): FlatTreeNode[] {
  const {
    root,
    childrenMap,
    expandedSet,
    loadingSet,
    showCodeFiles,
    filterQuery,
    isDocName,
    isCodeName,
  } = opts;
  if (!root) return [];

  const q = filterQuery.trim().toLowerCase();
  const out: FlatTreeNode[] = [];

  const visit = (dirPath: string, depth: number): boolean => {
    const entries = childrenMap[normalizeTreePath(dirPath)] ?? [];
    let anyMatchedInBranch = false;

    for (const e of entries) {
      if (!filterTreeEntryVisible(e, showCodeFiles, isDocName, isCodeName)) continue;
      const fullPath = joinTreePath(dirPath, e.name);
      const normKey = normalizeTreePath(fullPath);
      const selfMatches = !q || e.name.toLowerCase().includes(q);
      const isExpanded = e.isDir && (expandedSet.has(normKey) || Boolean(q && childrenMap[normKey]));

      const node: FlatTreeNode = {
        fullPath,
        parentPath: dirPath,
        name: e.name,
        isDir: e.isDir,
        size: e.size,
        depth,
        expanded: isExpanded,
        loading: loadingSet.has(normKey),
      };

      if (!q) {
        out.push(node);
        anyMatchedInBranch = true;
        if (isExpanded) visit(fullPath, depth + 1);
      } else if (e.isDir) {
        const insertIdx = out.length;
        out.push(node);
        const childMatched = childrenMap[normKey] ? visit(fullPath, depth + 1) : false;
        if (selfMatches || childMatched) {
          node.expanded = childMatched || node.expanded;
          anyMatchedInBranch = true;
        } else {
          out.length = insertIdx;
        }
      } else if (selfMatches) {
        out.push(node);
        anyMatchedInBranch = true;
      }
    }

    return anyMatchedInBranch;
  };

  visit(root, 0);
  return out;
}
