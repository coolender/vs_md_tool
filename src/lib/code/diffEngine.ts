export interface InlineSpan {
  text: string;
  changed: boolean;
}

export type DiffLineKind = "equal" | "add" | "del";

export interface UnifiedDiffRow {
  kind: "line" | "fold";
  lineKind?: DiffLineKind;
  oldNo?: number;
  newNo?: number;
  text?: string;
  spans?: InlineSpan[];
  foldedCount?: number;
  foldKey?: string;
  headerText?: string;
}

export interface SplitSideCell {
  lineNo: number;
  kind: "equal" | "del" | "add";
  text: string;
  spans?: InlineSpan[];
}

export interface SplitDiffRow {
  kind: "line" | "fold";
  left?: SplitSideCell | null;
  right?: SplitSideCell | null;
  foldedCount?: number;
  foldKey?: string;
  headerText?: string;
}

export interface DiffStats {
  additions: number;
  deletions: number;
  unchanged: number;
  hunks: number;
}

export interface TextDiffResult {
  unifiedRows: UnifiedDiffRow[];
  splitRows: SplitDiffRow[];
  stats: DiffStats;
  fallbackUsed: boolean;
}

export interface ParsedPatchFile {
  header: string;
  oldPath: string;
  newPath: string;
  displayPath: string;
  status: "modified" | "added" | "deleted" | "renamed";
  additions: number;
  deletions: number;
  unifiedRows: UnifiedDiffRow[];
  splitRows: SplitDiffRow[];
}

interface RawOp {
  kind: DiffLineKind;
  oldNo?: number;
  newNo?: number;
  text: string;
  spans?: InlineSpan[];
}

const TOKEN_RE = /[\u4e00-\u9fff\u3400-\u4dbf]|[A-Za-z0-9_]+|\s+|[^\sA-Za-z0-9_\u4e00-\u9fff\u3400-\u4dbf]+/g;

function tokenizeInline(s: string): string[] {
  return s.match(TOKEN_RE) ?? (s ? [s] : []);
}

function mergeSpans(spans: InlineSpan[]): InlineSpan[] {
  const out: InlineSpan[] = [];
  for (const sp of spans) {
    if (!sp.text) continue;
    const prev = out[out.length - 1];
    if (prev && prev.changed === sp.changed) {
      prev.text += sp.text;
    } else {
      out.push({ text: sp.text, changed: sp.changed });
    }
  }
  return out;
}

function prefixSuffixSpans(oldStr: string, newStr: string): { oldSpans: InlineSpan[]; newSpans: InlineSpan[] } {
  let pre = 0;
  const minLen = Math.min(oldStr.length, newStr.length);
  while (pre < minLen && oldStr[pre] === newStr[pre]) pre++;
  let suf = 0;
  while (
    suf < minLen - pre &&
    oldStr[oldStr.length - 1 - suf] === newStr[newStr.length - 1 - suf]
  ) {
    suf++;
  }
  const oldMidEnd = oldStr.length - suf;
  const newMidEnd = newStr.length - suf;
  return {
    oldSpans: mergeSpans([
      { text: oldStr.slice(0, pre), changed: false },
      { text: oldStr.slice(pre, oldMidEnd), changed: true },
      { text: oldStr.slice(oldMidEnd), changed: false },
    ]),
    newSpans: mergeSpans([
      { text: newStr.slice(0, pre), changed: false },
      { text: newStr.slice(pre, newMidEnd), changed: true },
      { text: newStr.slice(newMidEnd), changed: false },
    ]),
  };
}

/** 计算单行字符/词/CJK 级别的行内 Diff 高亮片段 */
export function computeInlineDiffSpans(
  oldStr: string,
  newStr: string,
): { oldSpans: InlineSpan[]; newSpans: InlineSpan[] } {
  if (oldStr === newStr) {
    return {
      oldSpans: oldStr ? [{ text: oldStr, changed: false }] : [],
      newSpans: newStr ? [{ text: newStr, changed: false }] : [],
    };
  }
  if (!oldStr || !newStr) {
    return {
      oldSpans: oldStr ? [{ text: oldStr, changed: true }] : [],
      newSpans: newStr ? [{ text: newStr, changed: true }] : [],
    };
  }
  if (oldStr.length > 600 || newStr.length > 600) {
    return prefixSuffixSpans(oldStr, newStr);
  }

  const a = tokenizeInline(oldStr);
  const b = tokenizeInline(newStr);
  if (a.length * b.length > 20_000) {
    return prefixSuffixSpans(oldStr, newStr);
  }

  const m = a.length;
  const n = b.length;
  const stride = n + 1;
  const dp = new Uint16Array((m + 1) * stride);
  for (let i = m - 1; i >= 0; i--) {
    const row = i * stride;
    const nextRow = (i + 1) * stride;
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[row + j] = dp[nextRow + j + 1] + 1;
      } else {
        const down = dp[nextRow + j];
        const right = dp[row + j + 1];
        dp[row + j] = down >= right ? down : right;
      }
    }
  }

  const oldSpans: InlineSpan[] = [];
  const newSpans: InlineSpan[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      oldSpans.push({ text: a[i], changed: false });
      newSpans.push({ text: b[j], changed: false });
      i++;
      j++;
    } else if (dp[(i + 1) * stride + j] >= dp[i * stride + j + 1]) {
      oldSpans.push({ text: a[i], changed: true });
      i++;
    } else {
      newSpans.push({ text: b[j], changed: true });
      j++;
    }
  }
  while (i < m) oldSpans.push({ text: a[i++], changed: true });
  while (j < n) newSpans.push({ text: b[j++], changed: true });

  return {
    oldSpans: mergeSpans(oldSpans),
    newSpans: mergeSpans(newSpans),
  };
}

function splitNormalizedLines(text: string): string[] {
  if (!text) return [];
  const norm = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  return norm.split("\n");
}

function computeMiddleOpsLcs(
  oldSlice: string[],
  newSlice: string[],
  oldBase: number,
  newBase: number,
): RawOp[] {
  const m = oldSlice.length;
  const n = newSlice.length;
  const stride = n + 1;
  const dp = new Uint32Array((m + 1) * stride);

  for (let i = m - 1; i >= 0; i--) {
    const row = i * stride;
    const nextRow = (i + 1) * stride;
    const aLine = oldSlice[i];
    for (let j = n - 1; j >= 0; j--) {
      if (aLine === newSlice[j]) {
        dp[row + j] = dp[nextRow + j + 1] + 1;
      } else {
        const down = dp[nextRow + j];
        const right = dp[row + j + 1];
        dp[row + j] = down >= right ? down : right;
      }
    }
  }

  const ops: RawOp[] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (oldSlice[i] === newSlice[j]) {
      ops.push({ kind: "equal", oldNo: oldBase + i, newNo: newBase + j, text: oldSlice[i] });
      i++;
      j++;
    } else if (dp[(i + 1) * stride + j] >= dp[i * stride + j + 1]) {
      ops.push({ kind: "del", oldNo: oldBase + i, text: oldSlice[i] });
      i++;
    } else {
      ops.push({ kind: "add", newNo: newBase + j, text: newSlice[j] });
      j++;
    }
  }
  while (i < m) {
    ops.push({ kind: "del", oldNo: oldBase + i, text: oldSlice[i] });
    i++;
  }
  while (j < n) {
    ops.push({ kind: "add", newNo: newBase + j, text: newSlice[j] });
    j++;
  }
  return ops;
}

/** 超大文本（>2800 行变化核心）降级为线性前瞻窗口对齐，避免阻塞 UI */
function computeMiddleOpsFallback(
  oldSlice: string[],
  newSlice: string[],
  oldBase: number,
  newBase: number,
): RawOp[] {
  const ops: RawOp[] = [];
  let i = 0;
  let j = 0;
  const LOOKAHEAD = 32;
  while (i < oldSlice.length && j < newSlice.length) {
    if (oldSlice[i] === newSlice[j]) {
      ops.push({ kind: "equal", oldNo: oldBase + i, newNo: newBase + j, text: oldSlice[i] });
      i++;
      j++;
      continue;
    }
    let foundInNew = -1;
    for (let k = 1; k <= LOOKAHEAD && j + k < newSlice.length; k++) {
      if (oldSlice[i] === newSlice[j + k]) {
        foundInNew = k;
        break;
      }
    }
    let foundInOld = -1;
    for (let k = 1; k <= LOOKAHEAD && i + k < oldSlice.length; k++) {
      if (oldSlice[i + k] === newSlice[j]) {
        foundInOld = k;
        break;
      }
    }
    if (foundInNew > 0 && (foundInOld === -1 || foundInNew <= foundInOld)) {
      for (let k = 0; k < foundInNew; k++) {
        ops.push({ kind: "add", newNo: newBase + j, text: newSlice[j] });
        j++;
      }
    } else if (foundInOld > 0) {
      for (let k = 0; k < foundInOld; k++) {
        ops.push({ kind: "del", oldNo: oldBase + i, text: oldSlice[i] });
        i++;
      }
    } else {
      ops.push({ kind: "del", oldNo: oldBase + i, text: oldSlice[i] });
      ops.push({ kind: "add", newNo: newBase + j, text: newSlice[j] });
      i++;
      j++;
    }
  }
  while (i < oldSlice.length) {
    ops.push({ kind: "del", oldNo: oldBase + i, text: oldSlice[i] });
    i++;
  }
  while (j < newSlice.length) {
    ops.push({ kind: "add", newNo: newBase + j, text: newSlice[j] });
    j++;
  }
  return ops;
}

function buildPairedRowsFromOps(
  ops: RawOp[],
  contextLines: number,
  showAll: boolean,
): { unifiedRows: UnifiedDiffRow[]; splitRows: SplitDiffRow[]; stats: DiffStats } {
  const stats: DiffStats = { additions: 0, deletions: 0, unchanged: 0, hunks: 0 };
  const allUnified: UnifiedDiffRow[] = [];
  const allSplit: SplitDiffRow[] = [];
  const changedUnifiedMask: boolean[] = [];
  const changedSplitMask: boolean[] = [];

  let idx = 0;
  let inChange = false;
  while (idx < ops.length) {
    const op = ops[idx];
    if (op.kind === "equal") {
      inChange = false;
      stats.unchanged++;
      allUnified.push({
        kind: "line",
        lineKind: "equal",
        oldNo: op.oldNo,
        newNo: op.newNo,
        text: op.text,
      });
      changedUnifiedMask.push(false);
      allSplit.push({
        kind: "line",
        left: { lineNo: op.oldNo ?? 0, kind: "equal", text: op.text },
        right: { lineNo: op.newNo ?? 0, kind: "equal", text: op.text },
      });
      changedSplitMask.push(false);
      idx++;
      continue;
    }

    if (!inChange) {
      stats.hunks++;
      inChange = true;
    }

    const dels: RawOp[] = [];
    const adds: RawOp[] = [];
    while (idx < ops.length && ops[idx].kind !== "equal") {
      if (ops[idx].kind === "del") {
        dels.push(ops[idx]);
        stats.deletions++;
      } else {
        adds.push(ops[idx]);
        stats.additions++;
      }
      idx++;
    }

    const pairCount = Math.min(dels.length, adds.length);
    for (let k = 0; k < pairCount; k++) {
      const { oldSpans, newSpans } = computeInlineDiffSpans(dels[k].text, adds[k].text);
      dels[k].spans = oldSpans;
      adds[k].spans = newSpans;
    }

    for (const d of dels) {
      allUnified.push({
        kind: "line",
        lineKind: "del",
        oldNo: d.oldNo,
        text: d.text,
        spans: d.spans,
      });
      changedUnifiedMask.push(true);
    }
    for (const a of adds) {
      allUnified.push({
        kind: "line",
        lineKind: "add",
        newNo: a.newNo,
        text: a.text,
        spans: a.spans,
      });
      changedUnifiedMask.push(true);
    }

    const maxLen = Math.max(dels.length, adds.length);
    for (let k = 0; k < maxLen; k++) {
      const d = dels[k];
      const a = adds[k];
      allSplit.push({
        kind: "line",
        left: d ? { lineNo: d.oldNo ?? 0, kind: "del", text: d.text, spans: d.spans } : null,
        right: a ? { lineNo: a.newNo ?? 0, kind: "add", text: a.text, spans: a.spans } : null,
      });
      changedSplitMask.push(true);
    }
  }

  if (showAll || stats.hunks === 0) {
    return { unifiedRows: allUnified, splitRows: allSplit, stats };
  }

  const collapseRows = <T extends { kind: "line" | "fold"; foldedCount?: number; foldKey?: string }>(
    rows: T[],
    mask: boolean[],
    prefix: string,
  ): T[] => {
    const keep = new Uint8Array(rows.length);
    for (let i = 0; i < rows.length; i++) {
      if (mask[i]) {
        const start = Math.max(0, i - contextLines);
        const end = Math.min(rows.length - 1, i + contextLines);
        for (let k = start; k <= end; k++) keep[k] = 1;
      }
    }
    const out: T[] = [];
    let i = 0;
    while (i < rows.length) {
      if (keep[i]) {
        out.push(rows[i]);
        i++;
      } else {
        const start = i;
        while (i < rows.length && !keep[i]) i++;
        const count = i - start;
        if (count <= 2) {
          for (let k = start; k < i; k++) out.push(rows[k]);
        } else {
          out.push({
            kind: "fold",
            foldedCount: count,
            foldKey: `${prefix}-${start}-${i}`,
          } as T);
        }
      }
    }
    return out;
  };

  return {
    unifiedRows: collapseRows(allUnified, changedUnifiedMask, "u"),
    splitRows: collapseRows(allSplit, changedSplitMask, "s"),
    stats,
  };
}

/** 计算两份文本的完整结构化 Diff（支持 Unified / Split、行内高亮、上下文折叠） */
export function computeTextDiff(
  oldText: string,
  newText: string,
  options?: { contextLines?: number; showAll?: boolean },
): TextDiffResult {
  const contextLines = Math.max(0, options?.contextLines ?? 3);
  const showAll = Boolean(options?.showAll);

  const oldLines = splitNormalizedLines(oldText);
  const newLines = splitNormalizedLines(newText);

  let prefix = 0;
  const minLen = Math.min(oldLines.length, newLines.length);
  while (prefix < minLen && oldLines[prefix] === newLines[prefix]) {
    prefix++;
  }

  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) {
    suffix++;
  }

  const ops: RawOp[] = [];
  for (let i = 0; i < prefix; i++) {
    ops.push({ kind: "equal", oldNo: i + 1, newNo: i + 1, text: oldLines[i] });
  }

  const oldMid = oldLines.slice(prefix, oldLines.length - suffix);
  const newMid = newLines.slice(prefix, newLines.length - suffix);
  let fallbackUsed = false;

  if (oldMid.length > 0 || newMid.length > 0) {
    if (
      oldMid.length > 2800 ||
      newMid.length > 2800 ||
      oldMid.length * newMid.length > 2_000_000
    ) {
      fallbackUsed = true;
      ops.push(...computeMiddleOpsFallback(oldMid, newMid, prefix + 1, prefix + 1));
    } else {
      ops.push(...computeMiddleOpsLcs(oldMid, newMid, prefix + 1, prefix + 1));
    }
  }

  const oldTailStart = oldLines.length - suffix;
  const newTailStart = newLines.length - suffix;
  for (let i = 0; i < suffix; i++) {
    ops.push({
      kind: "equal",
      oldNo: oldTailStart + i + 1,
      newNo: newTailStart + i + 1,
      text: oldLines[oldTailStart + i],
    });
  }

  const built = buildPairedRowsFromOps(ops, contextLines, showAll);
  return { ...built, fallbackUsed };
}

function unquoteHeaderPath(raw: string): string {
  const s = raw.trim().replace(/^"(.*)"$/, "$1");
  return s.replace(/^a\//, "").replace(/^b\//, "");
}

function parseDiffGitPaths(line: string): { oldPath: string; newPath: string } {
  const rest = line.slice("diff --git ".length).trim();
  const splitIdx = rest.indexOf(" b/");
  if (splitIdx >= 0) {
    return {
      oldPath: unquoteHeaderPath(rest.slice(0, splitIdx)),
      newPath: unquoteHeaderPath(rest.slice(splitIdx + 1)),
    };
  }
  const parts = rest.split(/\s+/);
  return {
    oldPath: unquoteHeaderPath(parts[0] ?? ""),
    newPath: unquoteHeaderPath(parts[1] ?? parts[0] ?? ""),
  };
}

/** 解析多文件 git diff / git show 输出，并为相邻 del/add 行生成行内高亮 */
export function parseUnifiedGitPatch(patchText: string): ParsedPatchFile[] {
  if (!patchText || !patchText.trim()) return [];
  const lines = patchText.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  const files: ParsedPatchFile[] = [];

  let current: ParsedPatchFile | null = null;
  let oldNo = 0;
  let newNo = 0;
  let pendingDels: RawOp[] = [];
  let pendingAdds: RawOp[] = [];
  let inHunk = false;

  const flushPending = () => {
    if (!current || (pendingDels.length === 0 && pendingAdds.length === 0)) return;
    const pairCount = Math.min(pendingDels.length, pendingAdds.length);
    for (let k = 0; k < pairCount; k++) {
      const { oldSpans, newSpans } = computeInlineDiffSpans(
        pendingDels[k].text,
        pendingAdds[k].text,
      );
      pendingDels[k].spans = oldSpans;
      pendingAdds[k].spans = newSpans;
    }
    for (const d of pendingDels) {
      current.unifiedRows.push({
        kind: "line",
        lineKind: "del",
        oldNo: d.oldNo,
        text: d.text,
        spans: d.spans,
      });
    }
    for (const a of pendingAdds) {
      current.unifiedRows.push({
        kind: "line",
        lineKind: "add",
        newNo: a.newNo,
        text: a.text,
        spans: a.spans,
      });
    }
    const maxLen = Math.max(pendingDels.length, pendingAdds.length);
    for (let k = 0; k < maxLen; k++) {
      const d = pendingDels[k];
      const a = pendingAdds[k];
      current.splitRows.push({
        kind: "line",
        left: d ? { lineNo: d.oldNo ?? 0, kind: "del", text: d.text, spans: d.spans } : null,
        right: a ? { lineNo: a.newNo ?? 0, kind: "add", text: a.text, spans: a.spans } : null,
      });
    }
    pendingDels = [];
    pendingAdds = [];
  };

  for (const line of lines) {
    if (line.startsWith("diff --git ")) {
      flushPending();
      const { oldPath, newPath } = parseDiffGitPaths(line);
      current = {
        header: line,
        oldPath,
        newPath,
        displayPath: newPath || oldPath,
        status: "modified",
        additions: 0,
        deletions: 0,
        unifiedRows: [],
        splitRows: [],
      };
      files.push(current);
      inHunk = false;
      continue;
    }

    if (!current) continue;

    if (!inHunk) {
      if (line.startsWith("new file mode ")) {
        current.status = "added";
      } else if (line.startsWith("deleted file mode ")) {
        current.status = "deleted";
      } else if (line.startsWith("rename from ")) {
        current.status = "renamed";
        current.oldPath = line.slice("rename from ".length).trim();
      } else if (line.startsWith("rename to ")) {
        current.status = "renamed";
        current.newPath = line.slice("rename to ".length).trim();
        current.displayPath = current.newPath;
      }
    }

    const hunkMatch = line.match(/^@@\s+-(\d+)(?:,\d+)?\s+\+(\d+)(?:,\d+)?\s+@@(.*)$/);
    if (hunkMatch) {
      flushPending();
      inHunk = true;
      oldNo = Number(hunkMatch[1]);
      newNo = Number(hunkMatch[2]);
      current.unifiedRows.push({ kind: "fold", headerText: line, foldKey: line });
      current.splitRows.push({ kind: "fold", headerText: line, foldKey: line });
      continue;
    }

    if (!inHunk) continue;

    if (line.startsWith("+") && !line.startsWith("+++ ")) {
      current.additions++;
      pendingAdds.push({ kind: "add", newNo: newNo++, text: line.slice(1) });
    } else if (line.startsWith("-") && !line.startsWith("--- ")) {
      current.deletions++;
      pendingDels.push({ kind: "del", oldNo: oldNo++, text: line.slice(1) });
    } else if (line.startsWith(" ")) {
      flushPending();
      const text = line.slice(1);
      current.unifiedRows.push({
        kind: "line",
        lineKind: "equal",
        oldNo,
        newNo,
        text,
      });
      current.splitRows.push({
        kind: "line",
        left: { lineNo: oldNo, kind: "equal", text },
        right: { lineNo: newNo, kind: "equal", text },
      });
      oldNo++;
      newNo++;
    }
  }
  flushPending();
  return files;
}

/** 统计 Markdown ```diff 代码块中的新增 / 删除行数 */
export function countFenceDiffStats(code: string): { additions: number; deletions: number } {
  let additions = 0;
  let deletions = 0;
  for (const line of code.split(/\r?\n/)) {
    if (line.startsWith("@@")) continue;
    if (line.startsWith("+") && !line.startsWith("+++")) {
      additions++;
    } else if (line.startsWith("-") && !line.startsWith("---")) {
      deletions++;
    }
  }
  return { additions, deletions };
}
