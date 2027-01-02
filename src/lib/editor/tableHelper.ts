/**
 * 零依赖 Markdown 表格解析、CJK 等宽管道符对齐与 Tab/Shift+Tab 跳格工具。
 * 供 markdownEnhance.ts、htmlClipPaste.ts 与 Node 24 单测复用。
 */

export type TableAlign = "left" | "center" | "right" | "none";

export interface TableRange {
  startLine: number;
  endLine: number; // inclusive
}

export interface TableTabEdit {
  from: number;
  to: number;
  insert: string;
  anchor: number;
  head: number;
}

/** 计算终端/等宽显示宽度：CJK 全角字符计 2，其余计 1 */
export function displayWidth(text: string): number {
  let w = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (
      (code >= 0x1100 && code <= 0x115f) ||
      (code >= 0x2e80 && code <= 0xa4cf) ||
      (code >= 0xac00 && code <= 0xd7a3) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xfe10 && code <= 0xfe19) ||
      (code >= 0xfe30 && code <= 0xfe6f) ||
      (code >= 0xff00 && code <= 0xff60) ||
      (code >= 0xffe0 && code <= 0xffe6) ||
      (code >= 0x20000 && code <= 0x3fffd)
    ) {
      w += 2;
    } else {
      w += 1;
    }
  }
  return w;
}

/** 拆分 Markdown 表格行单元格（尊重转义 `\|` 与行内反引号 `` `a | b` ``） */
export function splitTableCells(line: string): string[] {
  const trimmed = line.trim();
  if (!trimmed.includes("|")) return [];

  const inner = trimmed.replace(/^\|/, "").replace(/(?<!\\)\|$/, "");
  const cells: string[] = [];
  let buf = "";
  let inCode = false;
  let codeFenceLen = 0;

  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch === "\\" && i + 1 < inner.length && inner[i + 1] === "|") {
      buf += "\\|";
      i++;
      continue;
    }
    if (ch === "`") {
      let run = 1;
      while (i + run < inner.length && inner[i + run] === "`") run++;
      if (!inCode) {
        inCode = true;
        codeFenceLen = run;
      } else if (run === codeFenceLen) {
        inCode = false;
        codeFenceLen = 0;
      }
      buf += "`".repeat(run);
      i += run - 1;
      continue;
    }
    if (!inCode && ch === "|") {
      cells.push(buf.trim());
      buf = "";
      continue;
    }
    buf += ch;
  }
  cells.push(buf.trim());
  return cells;
}

export function isTableSeparatorRow(cells: string[]): boolean {
  if (cells.length === 0) return false;
  return cells.every((c) => /^:?-{1,}:?$/.test(c.replace(/\s+/g, "")));
}

function detectAlignment(cell: string): TableAlign {
  const t = cell.replace(/\s+/g, "");
  if (t.startsWith(":") && t.endsWith(":")) return "center";
  if (t.endsWith(":")) return "right";
  if (t.startsWith(":")) return "left";
  return "none";
}

function formatSeparatorCell(width: number, align: TableAlign): string {
  const total = Math.max(3, width);
  if (align === "center") return `:${"-".repeat(Math.max(1, total - 2))}:`;
  if (align === "right") return `${"-".repeat(Math.max(2, total - 1))}:`;
  if (align === "left") return `:${"-".repeat(Math.max(2, total - 1))}`;
  return "-".repeat(total);
}

function padRightDisplay(text: string, targetWidth: number): string {
  const pad = Math.max(0, targetWidth - displayWidth(text));
  return text + " ".repeat(pad);
}

function isPotentialTableRow(line: string): boolean {
  const t = line.trim();
  if (!t || !t.includes("|")) return false;
  const cells = splitTableCells(t);
  return cells.length >= 2;
}

/** 格式化一组连续 Markdown 表格行，自动补齐列数并按 CJK 宽度对齐管道符 */
export function formatMarkdownTableLines(lines: string[]): string[] {
  if (lines.length === 0) return [];
  const rows = lines.map((l) => splitTableCells(l));
  const colCount = Math.max(...rows.map((r) => r.length), 1);

  const colWidths = new Array<number>(colCount).fill(3);
  const sepFlags = rows.map((r) => isTableSeparatorRow(r));

  for (let ri = 0; ri < rows.length; ri++) {
    if (sepFlags[ri]) continue;
    for (let ci = 0; ci < colCount; ci++) {
      const val = rows[ri][ci] ?? "";
      colWidths[ci] = Math.max(colWidths[ci], displayWidth(val));
    }
  }

  return rows.map((cells, ri) => {
    const outCells: string[] = [];
    for (let ci = 0; ci < colCount; ci++) {
      const raw = cells[ci] ?? "";
      if (sepFlags[ri]) {
        outCells.push(formatSeparatorCell(colWidths[ci], detectAlignment(raw)));
      } else {
        outCells.push(padRightDisplay(raw, colWidths[ci]));
      }
    }
    return `| ${outCells.join(" | ")} |`;
  });
}

function isLineInFence(docLines: string[], targetLine: number): boolean {
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;
  for (let i = 0; i <= targetLine && i < docLines.length; i++) {
    const m = docLines[i].match(/^\s*(`{3,}|~{3,})/);
    if (!m) continue;
    const mk = m[1];
    if (!inFence) {
      inFence = true;
      fenceChar = mk[0];
      fenceLen = mk.length;
    } else if (mk[0] === fenceChar && mk.length >= fenceLen && docLines[i].trim() === mk) {
      inFence = false;
      fenceChar = "";
      fenceLen = 0;
    }
    if (i === targetLine) return true;
  }
  return inFence;
}

/** 从光标所在 0-based 行号查找所属连续 Markdown 表格范围 */
export function findTableBlockAtLine(docLines: string[], lineIdx0: number): TableRange | null {
  if (lineIdx0 < 0 || lineIdx0 >= docLines.length) return null;
  if (isLineInFence(docLines, lineIdx0)) return null;
  if (!isPotentialTableRow(docLines[lineIdx0])) return null;

  let start = lineIdx0;
  while (start > 0 && isPotentialTableRow(docLines[start - 1])) start--;
  let end = lineIdx0;
  while (end + 1 < docLines.length && isPotentialTableRow(docLines[end + 1])) end++;

  const slice = docLines.slice(start, end + 1);
  const hasSep = slice.some((l) => isTableSeparatorRow(splitTableCells(l)));
  const curTrim = docLines[lineIdx0].trim();
  const pipeCount = (curTrim.match(/(?<!\\)\|/g) ?? []).length;

  if (!hasSep && !(curTrim.startsWith("|") && pipeCount >= 2)) {
    return null;
  }
  return { startLine: start, endLine: end };
}

/** 计算给定行内某个列偏移对应的列索引（跳过反引号与转义管道） */
function detectColumnAtOffset(line: string, colOffset: number): number {
  const lead = line.search(/\S/);
  if (lead < 0) return 0;
  let pos = lead;
  if (line[pos] === "|") pos++;

  let col = 0;
  let inCode = false;
  let codeLen = 0;
  for (let i = pos; i < Math.min(colOffset, line.length); i++) {
    const ch = line[i];
    if (ch === "\\" && i + 1 < line.length && line[i + 1] === "|") {
      i++;
      continue;
    }
    if (ch === "`") {
      let run = 1;
      while (i + run < line.length && line[i + run] === "`") run++;
      if (!inCode) {
        inCode = true;
        codeLen = run;
      } else if (run === codeLen) {
        inCode = false;
        codeLen = 0;
      }
      i += run - 1;
      continue;
    }
    if (!inCode && ch === "|") col++;
  }
  return col;
}

/** 在格式化后的表格行里计算第 colIdx 格内文本的选中范围 [start, end]（相对该行起始） */
function getCellInnerSpan(formattedLine: string, colIdx: number): [number, number] {
  const spans: [number, number][] = [];
  let inCode = false;
  let codeLen = 0;
  let cellStart = -1;

  for (let i = 0; i < formattedLine.length; i++) {
    const ch = formattedLine[i];
    if (ch === "\\" && i + 1 < formattedLine.length && formattedLine[i + 1] === "|") {
      i++;
      continue;
    }
    if (ch === "`") {
      let run = 1;
      while (i + run < formattedLine.length && formattedLine[i + run] === "`") run++;
      if (!inCode) {
        inCode = true;
        codeLen = run;
      } else if (run === codeLen) {
        inCode = false;
        codeLen = 0;
      }
      i += run - 1;
      continue;
    }
    if (!inCode && ch === "|") {
      if (cellStart >= 0) {
        spans.push([cellStart, i]);
      }
      cellStart = i + 1;
    }
  }

  const target = spans[Math.max(0, Math.min(spans.length - 1, colIdx))];
  if (!target) return [0, 0];
  const raw = formattedLine.slice(target[0], target[1]);
  const trim = raw.trim();
  if (!trim) {
    // 空单元格：光标停在左侧单空格之后
    const pos = Math.min(target[1], target[0] + 1);
    return [pos, pos];
  }
  const relStart = raw.indexOf(trim);
  return [target[0] + relStart, target[0] + relStart + trim.length];
}

/**
 * 在 Markdown 表格内执行 Tab (1) / Shift+Tab (-1)：
 * 1. 自动格式化并对齐当前表格所有管道符；
 * 2. 跳过分隔行 | --- | 移至上/下一单元格；
 * 3. 若已在最后一行最后一格按 Tab，自动在末尾追加对齐的空数据行并聚焦首格。
 */
export function navigateAndFormatTable(
  docText: string,
  cursorOffset: number,
  dir: 1 | -1,
): TableTabEdit | null {
  const eol = docText.includes("\r\n") ? "\r\n" : "\n";
  const lines = docText.split(/\r?\n/);

  // 计算行起始偏移
  const lineStarts: number[] = [];
  let acc = 0;
  for (let i = 0; i < lines.length; i++) {
    lineStarts.push(acc);
    acc += lines[i].length + eol.length;
  }

  let curLine = 0;
  for (let i = 0; i < lineStarts.length; i++) {
    if (lineStarts[i] <= cursorOffset) curLine = i;
    else break;
  }

  const range = findTableBlockAtLine(lines, curLine);
  if (!range) return null;

  const blockLines = lines.slice(range.startLine, range.endLine + 1);
  const rawRows = blockLines.map((l) => splitTableCells(l));
  const colCount = Math.max(...rawRows.map((r) => r.length), 1);
  const sepFlags = rawRows.map((r) => isTableSeparatorRow(r));

  const relRow = curLine - range.startLine;
  const colInLine = Math.max(0, cursorOffset - lineStarts[curLine]);
  const curCol = Math.min(colCount - 1, detectColumnAtOffset(lines[curLine], colInLine));

  // 计算目标行列（跳过分隔行）
  let targetRow = relRow;
  let targetCol = curCol + dir;
  let appendEmptyRow = false;

  while (true) {
    if (targetCol >= colCount) {
      targetCol = 0;
      targetRow++;
    } else if (targetCol < 0) {
      targetCol = colCount - 1;
      targetRow--;
    }

    if (targetRow >= blockLines.length) {
      if (dir === 1) {
        appendEmptyRow = true;
        targetRow = blockLines.length;
        targetCol = 0;
      } else {
        targetRow = blockLines.length - 1;
        targetCol = colCount - 1;
      }
      break;
    }
    if (targetRow < 0) {
      targetRow = 0;
      targetCol = 0;
      break;
    }
    if (sepFlags[targetRow]) {
      targetCol = dir === 1 ? colCount : -1;
      continue;
    }
    break;
  }

  const workLines = appendEmptyRow
    ? [...blockLines, `| ${new Array(colCount).fill("").join(" | ")} |`]
    : blockLines;
  const formatted = formatMarkdownTableLines(workLines);
  const insert = formatted.join(eol);

  const from = lineStarts[range.startLine];
  const lastLineEnd = lineStarts[range.endLine] + lines[range.endLine].length;
  const to = lastLineEnd;

  let targetLineStartRel = 0;
  for (let i = 0; i < targetRow; i++) {
    targetLineStartRel += formatted[i].length + eol.length;
  }
  const [cellFromRel, cellToRel] = getCellInnerSpan(formatted[targetRow], targetCol);

  return {
    from,
    to,
    insert,
    anchor: from + targetLineStartRel + cellFromRel,
    head: from + targetLineStartRel + cellToRel,
  };
}
