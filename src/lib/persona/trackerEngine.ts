export interface SectionTaskStat {
  heading: string;
  done: number;
  total: number;
}

export interface TaskTrackerSummary {
  total: number;
  done: number;
  percent: number;
  bySection: SectionTaskStat[];
}

export interface NumericColSeries {
  colIndex: number;
  name: string;
  unit: string;
  values: { label: string; value: number }[];
  sum: number;
  avg: number;
  min: number;
  max: number;
  latest: number;
  delta: number;
}

export interface ParsedNumericTable {
  title: string;
  headers: string[];
  labelCol: number;
  rows: string[][];
  numericCols: NumericColSeries[];
}

export interface MarkdownTrackerReport {
  tasks: TaskTrackerSummary;
  tables: ParsedNumericTable[];
}

function parseCellNumber(raw: string): { value: number; unit: string } | null {
  const cleaned = raw.trim().replace(/,/g, "");
  if (!cleaned) return null;
  const m = cleaned.match(/^([¥￥$€£])?\s*([+-]?\d+(?:\.\d+)?)\s*(%|元|kg|g|cm|mmHg|mmol\/L|h|小时|分钟|min|分|天|次|组|页|字)?$/i);
  if (!m) return null;
  const value = Number(m[2]);
  if (!Number.isFinite(value)) return null;
  const unit = (m[3] || m[1] || "").trim();
  return { value, unit };
}

function splitTableRow(line: string): string[] {
  const t = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return t.split("|").map((c) => c.trim());
}

function isTableSeparator(line: string): boolean {
  const cells = splitTableRow(line);
  return cells.length >= 2 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** 围栏感知地分析 Markdown 中的任务打卡进度与数值表格（供健康/理财/成绩/健身看板） */
export function analyzeMarkdownTrackers(src: string): MarkdownTrackerReport {
  const lines = (src || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;

  let curHeading = "未分组";
  const secOrder: string[] = [];
  const secMap = new Map<string, { done: number; total: number }>();
  let totalTasks = 0;
  let doneTasks = 0;

  const tables: ParsedNumericTable[] = [];

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trim = raw.trim();

    if (inFence) {
      if (new RegExp(`^${fenceChar}{${fenceLen},}\\s*$`).test(trim)) {
        inFence = false;
      }
      continue;
    }
    const fm = raw.match(/^\s*(`{3,}|~{3,})/);
    if (fm) {
      inFence = true;
      fenceChar = fm[1][0];
      fenceLen = fm[1].length;
      continue;
    }

    const hm = raw.match(/^(#{1,4})\s+(.+)$/);
    if (hm) {
      curHeading = hm[2].trim();
      continue;
    }

    const tm = raw.match(/^\s*(?:[-*+]|\d+\.)\s+\[([ xX])\]\s+/);
    if (tm) {
      const done = tm[1].toLowerCase() === "x";
      totalTasks++;
      if (done) doneTasks++;
      if (!secMap.has(curHeading)) {
        secOrder.push(curHeading);
        secMap.set(curHeading, { done: 0, total: 0 });
      }
      const rec = secMap.get(curHeading)!;
      rec.total++;
      if (done) rec.done++;
      continue;
    }

    // 检测 Markdown 表格
    if (trim.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(raw);
      const dataRows: string[][] = [];
      let j = i + 2;
      while (j < lines.length && lines[j].trim().includes("|") && lines[j].trim() !== "") {
        dataRows.push(splitTableRow(lines[j]));
        j++;
      }
      i = j - 1;

      if (dataRows.length >= 2 && headers.length >= 2) {
        const numericCols: NumericColSeries[] = [];
        for (let c = 1; c < headers.length; c++) {
          const vals: { label: string; value: number }[] = [];
          let unit = "";
          for (let r = 0; r < dataRows.length; r++) {
            const parsed = parseCellNumber(dataRows[r][c] ?? "");
            if (!parsed) continue;
            if (!unit && parsed.unit) unit = parsed.unit;
            vals.push({
              label: (dataRows[r][0] || `#${r + 1}`).slice(0, 12),
              value: parsed.value,
            });
          }
          if (vals.length >= 2) {
            const nums = vals.map((v) => v.value);
            const sum = round2(nums.reduce((a, b) => a + b, 0));
            const avg = round2(sum / nums.length);
            const min = Math.min(...nums);
            const max = Math.max(...nums);
            const latest = nums[nums.length - 1];
            const delta = round2(latest - nums[0]);
            numericCols.push({
              colIndex: c,
              name: headers[c] || `列 ${c + 1}`,
              unit,
              values: vals,
              sum,
              avg,
              min,
              max,
              latest,
              delta,
            });
          }
        }
        if (numericCols.length > 0) {
          tables.push({
            title: curHeading,
            headers,
            labelCol: 0,
            rows: dataRows,
            numericCols,
          });
        }
      }
    }
  }

  return {
    tasks: {
      total: totalTasks,
      done: doneTasks,
      percent: totalTasks > 0 ? Math.round((doneTasks / totalTasks) * 100) : 0,
      bySection: secOrder.map((heading) => ({ heading, ...secMap.get(heading)! })),
    },
    tables,
  };
}

function escXml(s: string): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** 生成 100% 兼容 htmlSanitize.ts 白名单、无空行、自适应亮暗主题的纯 SVG 趋势图 */
export function buildTrackerSvgChart(
  table: ParsedNumericTable,
  colIndex: number,
  opts?: { kind?: "line" | "bar"; title?: string },
): string {
  const series = table.numericCols.find((c) => c.colIndex === colIndex) ?? table.numericCols[0];
  if (!series || series.values.length < 2) return "";

  const kind = opts?.kind ?? "line";
  const W = 640;
  const H = 260;
  const padL = 58;
  const padR = 26;
  const padT = 56;
  const padB = 42;
  const chartW = W - padL - padR;
  const chartH = H - padT - padB;

  const vals = series.values.map((v) => v.value);
  const rawMin = Math.min(...vals);
  const rawMax = Math.max(...vals);
  const yMin = kind === "bar" && rawMin >= 0 ? 0 : rawMin === rawMax ? rawMin - 1 : rawMin - (rawMax - rawMin) * 0.12;
  const yMax = rawMin === rawMax ? rawMax + 1 : rawMax + (rawMax - rawMin) * 0.12;
  const span = yMax - yMin || 1;

  const xOf = (idx: number) =>
    kind === "bar"
      ? padL + ((idx + 0.5) * chartW) / series.values.length
      : padL + (idx * chartW) / Math.max(1, series.values.length - 1);
  const yOf = (val: number) => padT + chartH - ((val - yMin) / span) * chartH;

  const titleText = escXml(opts?.title || `${table.title} · ${series.name}${series.unit ? ` (${series.unit})` : ""}`);
  const deltaSign = series.delta > 0 ? "+" : "";
  const summaryText = escXml(
    `均值 ${series.avg}${series.unit} · 最高 ${series.max} · 最低 ${series.min} · 变化 ${deltaSign}${series.delta}`,
  );

  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${titleText}">`,
    `<rect x="0" y="0" width="${W}" height="${H}" rx="10" fill="var(--bg-soft, #f6f8fa)" stroke="var(--border, #d0d7de)" stroke-width="1"/>`,
    `<text x="${padL}" y="26" font-size="14" font-weight="600" fill="var(--fg, #1f2328)">${titleText}</text>`,
    `<text x="${padL}" y="44" font-size="11" fill="var(--fg-muted, #656d76)">${summaryText}</text>`,
    `<line x1="${padL}" y1="${padT}" x2="${padL}" y2="${padT + chartH}" stroke="var(--border, #d0d7de)" stroke-width="1"/>`,
    `<line x1="${padL}" y1="${padT + chartH}" x2="${W - padR}" y2="${padT + chartH}" stroke="var(--border, #d0d7de)" stroke-width="1"/>`,
  ];

  // 均值虚线
  const avgY = round2(yOf(series.avg));
  parts.push(
    `<line x1="${padL}" y1="${avgY}" x2="${W - padR}" y2="${avgY}" stroke="var(--accent, #0969da)" stroke-width="1" stroke-dasharray="4 4" opacity="0.55"/>`,
    `<text x="${padL - 6}" y="${avgY + 4}" font-size="10" text-anchor="end" fill="var(--fg-muted, #656d76)">${round2(series.avg)}</text>`,
  );

  if (kind === "bar") {
    const barW = Math.max(12, Math.min(44, (chartW / series.values.length) * 0.56));
    series.values.forEach((pt, idx) => {
      const cx = round2(xOf(idx));
      const py = round2(yOf(pt.value));
      const baseLine = padT + chartH;
      const bh = Math.max(2, round2(baseLine - py));
      parts.push(
        `<rect x="${round2(cx - barW / 2)}" y="${py}" width="${round2(barW)}" height="${bh}" rx="4" fill="var(--accent, #0969da)" opacity="0.86"/>`,
        `<text x="${cx}" y="${Math.max(padT + 10, py - 5)}" font-size="10" text-anchor="middle" fill="var(--fg, #1f2328)">${pt.value}</text>`,
        `<text x="${cx}" y="${padT + chartH + 18}" font-size="10" text-anchor="middle" fill="var(--fg-muted, #656d76)">${escXml(pt.label)}</text>`,
      );
    });
  } else {
    const pts = series.values.map((pt, idx) => `${round2(xOf(idx))},${round2(yOf(pt.value))}`);
    const areaPts = [
      `${round2(xOf(0))},${padT + chartH}`,
      ...pts,
      `${round2(xOf(series.values.length - 1))},${padT + chartH}`,
    ];
    parts.push(
      `<polygon points="${areaPts.join(" ")}" fill="var(--accent, #0969da)" opacity="0.12"/>`,
      `<polyline points="${pts.join(" ")}" fill="none" stroke="var(--accent, #0969da)" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>`,
    );
    const labelStep = Math.max(1, Math.ceil(series.values.length / 8));
    series.values.forEach((pt, idx) => {
      const cx = round2(xOf(idx));
      const cy = round2(yOf(pt.value));
      parts.push(`<circle cx="${cx}" cy="${cy}" r="3.8" fill="var(--accent, #0969da)" stroke="var(--bg, #ffffff)" stroke-width="1.5"/>`);
      if (idx % labelStep === 0 || idx === series.values.length - 1) {
        parts.push(
          `<text x="${cx}" y="${Math.max(padT + 10, cy - 9)}" font-size="10" text-anchor="middle" fill="var(--fg, #1f2328)">${pt.value}</text>`,
          `<text x="${cx}" y="${padT + chartH + 18}" font-size="10" text-anchor="middle" fill="var(--fg-muted, #656d76)">${escXml(pt.label)}</text>`,
        );
      }
    });
  }

  parts.push(`</svg>`);
  return parts.join("");
}
