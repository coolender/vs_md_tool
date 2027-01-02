/**
 * 纯 TS 块级增量 Diff 与 Mermaid SVG 内存缓存工具（零 DOM / Node 依赖）。
 * 1. MermaidSvgCache：按 hash(source + theme) LRU 缓存已渲染 SVG，编辑文档零闪烁复用；
 * 2. normalizeBlockHtmlForDiff：归一化 data-line 属性避免顶部插行触发下方数千块 DOM 重建；
 * 3. planBlockDiff：O(N) 首尾裁剪 + 中间哈希队列匹配，最小化 DOM 创建与移动。
 */

export interface BlockSig {
  /** 去除 data-line 偏移后的内容签名（用于判定是否可复用旧 DOM 节点） */
  contentKey: string;
  /** 原始顶层 outerHTML（含 data-line，用于判定是否需要同步 data-line 属性） */
  rawKey: string;
}

export interface BlockDiffPlan {
  /** 按新顺序排列的每项匹配结果：>= 0 表示复用旧索引，-1 表示需新建节点 */
  reuseOldIndex: number[];
  /** 每个新位置是否需要把新节点的 data-line 属性同步到被复用的旧节点上 */
  syncLine: boolean[];
  /** 被删除、不再复用的旧索引列表（升序） */
  removedOldIndices: number[];
  /** 是否存在任意变动（无变动时可直接零 DOM 操作返回） */
  changed: boolean;
}

/** 快速确定性 64-bit（双 32-bit FNV-1a 变体）哈希十六进制字符串 */
export function fnv1aHash(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`;
}

export function computeMermaidCacheKey(source: string, resolvedTheme: string): string {
  const th = resolvedTheme === "dark" ? "dark" : "light";
  return `${th}:${source.length}:${fnv1aHash(source)}`;
}

export class MermaidSvgCache {
  private readonly maxSize: number;
  private readonly store = new Map<string, string>();

  constructor(maxSize = 120) {
    this.maxSize = Math.max(8, maxSize);
  }

  get size(): number {
    return this.store.size;
  }

  get(source: string, resolvedTheme: string): string | null {
    const key = computeMermaidCacheKey(source, resolvedTheme);
    const hit = this.store.get(key);
    if (hit === undefined) return null;
    // LRU: 移至末尾
    this.store.delete(key);
    this.store.set(key, hit);
    return hit;
  }

  set(source: string, resolvedTheme: string, svgHtml: string): void {
    if (!svgHtml) return;
    const key = computeMermaidCacheKey(source, resolvedTheme);
    if (this.store.has(key)) this.store.delete(key);
    this.store.set(key, svgHtml);
    while (this.store.size > this.maxSize) {
      const oldest = this.store.keys().next().value;
      if (oldest === undefined) break;
      this.store.delete(oldest);
    }
  }

  clear(): void {
    this.store.clear();
  }
}

const DATA_LINE_RE = /\bdata-line="\d+"/g;
const MERMAID_CLASS_RE = /class="[^"]*\bmermaid\b[^"]*"/;

export function normalizeBlockHtmlForDiff(
  rawOuterHtml: string,
  themeForMermaid = "light",
): BlockSig {
  const normalized = rawOuterHtml.replace(DATA_LINE_RE, 'data-line="#"');
  const isMermaid = MERMAID_CLASS_RE.test(rawOuterHtml);
  const contentBasis = isMermaid
    ? `mermaid:${themeForMermaid === "dark" ? "dark" : "light"}:${normalized}`
    : normalized;
  return {
    contentKey: fnv1aHash(contentBasis) + ":" + contentBasis.length,
    rawKey: rawOuterHtml,
  };
}

export function planBlockDiff(oldSigs: BlockSig[], newSigs: BlockSig[]): BlockDiffPlan {
  const oldLen = oldSigs.length;
  const newLen = newSigs.length;
  const reuseOldIndex = new Array<number>(newLen).fill(-1);
  const syncLine = new Array<boolean>(newLen).fill(false);

  // 1. 公共前缀裁剪
  let prefix = 0;
  const minLen = Math.min(oldLen, newLen);
  while (prefix < minLen && oldSigs[prefix].contentKey === newSigs[prefix].contentKey) {
    reuseOldIndex[prefix] = prefix;
    syncLine[prefix] = oldSigs[prefix].rawKey !== newSigs[prefix].rawKey;
    prefix++;
  }

  // 2. 公共后缀裁剪
  let suffix = 0;
  while (
    suffix < oldLen - prefix &&
    suffix < newLen - prefix &&
    oldSigs[oldLen - 1 - suffix].contentKey === newSigs[newLen - 1 - suffix].contentKey
  ) {
    const oi = oldLen - 1 - suffix;
    const ni = newLen - 1 - suffix;
    reuseOldIndex[ni] = oi;
    syncLine[ni] = oldSigs[oi].rawKey !== newSigs[ni].rawKey;
    suffix++;
  }

  // 3. 中间段哈希桶队列匹配（优先保持单调递增减少 DOM 移动）
  const midOldEnd = oldLen - suffix;
  const midNewEnd = newLen - suffix;
  if (midOldEnd > prefix && midNewEnd > prefix) {
    const buckets = new Map<string, number[]>();
    for (let oi = prefix; oi < midOldEnd; oi++) {
      const k = oldSigs[oi].contentKey;
      const list = buckets.get(k);
      if (list) list.push(oi);
      else buckets.set(k, [oi]);
    }
    const bucketHeads = new Map<string, number>();
    let lastMatchedOld = prefix - 1;
    for (let ni = prefix; ni < midNewEnd; ni++) {
      const k = newSigs[ni].contentKey;
      const list = buckets.get(k);
      if (!list) continue;
      let head = bucketHeads.get(k) ?? 0;
      if (head >= list.length) continue;
      // 优先挑选大于 lastMatchedOld 的旧索引以减少 reorder
      let chosenPos = -1;
      for (let p = head; p < list.length; p++) {
        if (list[p] > lastMatchedOld) {
          chosenPos = p;
          break;
        }
      }
      if (chosenPos < 0) chosenPos = head;
      const oi = list[chosenPos];
      if (oi < 0) continue;
      // 标记已用
      list[chosenPos] = -1;
      while (head < list.length && list[head] < 0) head++;
      bucketHeads.set(k, head);
      reuseOldIndex[ni] = oi;
      syncLine[ni] = oldSigs[oi].rawKey !== newSigs[ni].rawKey;
      if (oi > lastMatchedOld) lastMatchedOld = oi;
    }
  }

  const reusedSet = new Set<number>();
  for (let i = 0; i < newLen; i++) {
    if (reuseOldIndex[i] >= 0) reusedSet.add(reuseOldIndex[i]);
  }
  const removedOldIndices: number[] = [];
  for (let oi = 0; oi < oldLen; oi++) {
    if (!reusedSet.has(oi)) removedOldIndices.push(oi);
  }

  const changed =
    removedOldIndices.length > 0 ||
    oldLen !== newLen ||
    reuseOldIndex.some((oi, ni) => oi !== ni) ||
    syncLine.some(Boolean);

  return { reuseOldIndex, syncLine, removedOldIndices, changed };
}
