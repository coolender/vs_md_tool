/**
 * 零依赖办公与数据常用格式转译器（转译为标准 Markdown IR，免费复用渲染/搜索/趋势图/导出）：
 * - .ipynb (Jupyter Notebook)
 * - .csv / .tsv / .jsonl
 * - .docx (Word OpenXML)
 * - .html / .htm (净版阅读模式)
 */

import { bytesToDataUrl, detectImageMime } from "./encoding.ts";
import { openZip, resolveZipPath } from "./zipReader.ts";
import {
  directChildren,
  extractHtmlArticleInfo,
  findAll,
  findFirst,
  getAttr,
  getText,
  htmlToCleanMarkdown,
  isXmlNode,
  parseXmlTree,
  xmlNodeToCleanMarkdown,
  type XmlNode,
} from "./xmlHelper.ts";

/* ============================ Jupyter .ipynb ============================ */

function joinSource(src: unknown): string {
  if (Array.isArray(src)) return src.map(String).join("");
  return typeof src === "string" ? src : "";
}

function stripAnsi(s: string): string {
  return s.replace(/\x1b\[[0-9;]*[a-zA-Z]/g, "");
}

/** 将 Jupyter Notebook JSON 转为高可读 Markdown */
export function transpileIpynbToMarkdown(rawJson: string, fileName: string): string {
  let nb: {
    metadata?: {
      kernelspec?: { language?: string; display_name?: string };
      language_info?: { name?: string };
    };
    cells?: Array<{
      cell_type?: string;
      source?: unknown;
      execution_count?: number | null;
      outputs?: Array<Record<string, unknown>>;
    }>;
  };
  try {
    nb = JSON.parse(rawJson);
  } catch {
    throw new Error("无效的 Jupyter Notebook 文件（JSON 解析失败）");
  }

  const lang = (
    nb.metadata?.kernelspec?.language ||
    nb.metadata?.language_info?.name ||
    "python"
  ).toLowerCase();
  const title = fileName.replace(/\.ipynb$/i, "");
  const parts: string[] = [
    `> [!NOTE] Jupyter Notebook · \`${title}\` · 内核语言：\`${lang}\` · 共 ${nb.cells?.length ?? 0} 个单元格`,
  ];

  for (const [idx, cell] of (nb.cells ?? []).entries()) {
    const src = joinSource(cell.source).replace(/\r\n/g, "\n").trimEnd();
    const type = cell.cell_type ?? "code";
    if (type === "markdown") {
      if (src.trim()) parts.push(src);
      continue;
    }
    if (type === "raw") {
      if (src.trim()) parts.push(`\`\`\`text\n${src}\n\`\`\``);
      continue;
    }

    const execTag =
      typeof cell.execution_count === "number" ? `In [${cell.execution_count}]` : `Cell ${idx + 1}`;
    const fence = src.includes("```") ? "````" : "```";
    if (src.trim()) {
      parts.push(`<!-- ${execTag} -->\n${fence}${lang}\n${src}\n${fence}`);
    }

    for (const out of cell.outputs ?? []) {
      const oType = String(out.output_type ?? "");
      if (oType === "stream") {
        const text = stripAnsi(joinSource(out.text)).trimEnd();
        if (text) {
          parts.push(`:::details 输出 (${String(out.name ?? "stdout")})\n\`\`\`text\n${text}\n\`\`\`\n:::`);
        }
        continue;
      }
      if (oType === "error") {
        const ename = String(out.ename ?? "Error");
        const evalue = String(out.evalue ?? "");
        const tb = Array.isArray(out.traceback)
          ? stripAnsi(out.traceback.map(String).join("\n"))
          : "";
        const body = tb || `${ename}: ${evalue}`;
        parts.push(`> [!WARNING] ${ename}: ${evalue}\n\n:::details 报错堆栈\n\`\`\`text\n${body}\n\`\`\`\n:::`);
        continue;
      }

      const data = (out.data ?? {}) as Record<string, unknown>;
      if (data["image/svg+xml"]) {
        const svg = joinSource(data["image/svg+xml"]).trim();
        if (svg) parts.push(`\`\`\`svg\n${svg}\n\`\`\``);
      } else if (data["image/png"]) {
        const b64 = joinSource(data["image/png"]).replace(/\s+/g, "");
        if (b64) parts.push(`![output](data:image/png;base64,${b64})`);
      } else if (data["image/jpeg"]) {
        const b64 = joinSource(data["image/jpeg"]).replace(/\s+/g, "");
        if (b64) parts.push(`![output](data:image/jpeg;base64,${b64})`);
      }

      if (data["text/latex"]) {
        const tex = joinSource(data["text/latex"]).trim().replace(/^\$+|\$+$/g, "");
        if (tex) parts.push(`$$\n${tex}\n$$`);
      }

      if (data["text/html"]) {
        const html = joinSource(data["text/html"]).trim();
        if (html) {
          // 保留 pandas DataFrame 风格表格，交由 htmlSanitize.ts 安全渲染
          parts.push(html);
        }
      } else if (data["text/plain"]) {
        const plain = stripAnsi(joinSource(data["text/plain"])).trimEnd();
        if (plain) {
          parts.push(`\`\`\`text\n${plain}\n\`\`\``);
        }
      }
    }
  }

  return parts.join("\n\n");
}

/* ============================ CSV / TSV / JSONL ============================ */

function sniffDelimiter(sample: string, ext: string): string {
  if (ext === "tsv") return "\t";
  const firstLine = sample.split(/\r?\n/, 1)[0] ?? "";
  const counts: [string, number][] = [
    [",", (firstLine.match(/,/g) ?? []).length],
    ["\t", (firstLine.match(/\t/g) ?? []).length],
    [";", (firstLine.match(/;/g) ?? []).length],
  ];
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0][1] > 0 ? counts[0][0] : ",";
}

/** RFC 4180 状态机 CSV/TSV 解析器（支持引号内逗号、转义双引号与跨行单元格） */
export function parseDelimitedRows(
  text: string,
  delimiter: string,
  maxRows = 501,
): { rows: string[][]; truncated: boolean } {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  let truncated = false;
  const len = text.length;

  for (let i = 0; i < len; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"' && cell.length === 0) {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      if (row.some((c) => c.length > 0)) {
        rows.push(row);
        if (rows.length >= maxRows) {
          truncated = i < len - 1;
          row = [];
          break;
        }
      }
      row = [];
    } else {
      cell += ch;
    }
  }

  if (!truncated && (cell.length > 0 || row.length > 0)) {
    row.push(cell);
    if (row.some((c) => c.length > 0)) rows.push(row);
  }

  return { rows, truncated };
}

function escMdCell(v: string): string {
  return v.replace(/\r?\n/g, " ↵ ").replace(/\|/g, "\\|").trim();
}

function rowsToMdTable(rows: string[][]): string {
  if (rows.length === 0) return "*（空表格）*";
  const colCount = Math.max(...rows.map((r) => r.length));
  const pad = (r: string[]) => {
    const out = r.map(escMdCell);
    while (out.length < colCount) out.push("");
    return out;
  };
  const header = pad(rows[0]);
  const sep = header.map(() => "---");
  const body = rows.slice(1).map((r) => `| ${pad(r).join(" | ")} |`);
  return [`| ${header.join(" | ")} |`, `| ${sep.join(" | ")} |`, ...body].join("\n");
}

/** 将 CSV / TSV / JSONL 转译为 Markdown 表格预览（联动现有 SVG 趋势图） */
export function transpileCsvOrJsonlToMarkdown(
  text: string,
  ext: string,
  fileName: string,
): string {
  const cleanExt = ext.toLowerCase();
  if (cleanExt === "jsonl") {
    const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
    const maxItems = 300;
    const truncated = lines.length > maxItems;
    const records: Record<string, unknown>[] = [];
    const keySet = new Set<string>();
    const rawFallback: string[] = [];

    for (const line of lines.slice(0, maxItems)) {
      try {
        const obj = JSON.parse(line);
        if (obj && typeof obj === "object" && !Array.isArray(obj)) {
          const rec = obj as Record<string, unknown>;
          records.push(rec);
          for (const k of Object.keys(rec)) {
            if (keySet.size < 16) keySet.add(k);
          }
        } else {
          rawFallback.push(line);
        }
      } catch {
        rawFallback.push(line);
      }
    }

    const out: string[] = [
      `# ${fileName}`,
      `> [!NOTE] JSONL 数据速览 · 共 ${lines.length} 行${truncated ? `（预览前 ${maxItems} 行）` : ""}`,
    ];
    if (records.length > 0) {
      const cols = Array.from(keySet);
      const rows = [
        cols,
        ...records.map((r) =>
          cols.map((k) => {
            const v = r[k];
            if (v === null || v === undefined) return "";
            if (typeof v === "object") return JSON.stringify(v);
            return String(v);
          }),
        ),
      ];
      out.push(rowsToMdTable(rows));
    }
    if (rawFallback.length > 0) {
      out.push(`:::details 非对象/未解析行 (${rawFallback.length})\n\`\`\`json\n${rawFallback.slice(0, 50).join("\n")}\n\`\`\`\n:::`);
    }
    return out.join("\n\n");
  }

  const delim = sniffDelimiter(text, cleanExt);
  const { rows, truncated } = parseDelimitedRows(text, delim, 501);
  const dataRowCount = Math.max(0, rows.length - 1);
  const delimName = delim === "\t" ? "Tab" : delim === ";" ? ";" : ",";

  return [
    `# ${fileName}`,
    `> [!NOTE] ${cleanExt.toUpperCase()} 表格速览 · 分隔符 \`${delimName}\` · ${dataRowCount} 行数据${truncated ? "（已截断为前 500 行，点击上方「转为 .md 编辑」可保留快照）" : ""}`,
    rowsToMdTable(rows),
  ].join("\n\n");
}

/* ============================ Word .docx ============================ */

function renderDocxRun(rNode: XmlNode): string {
  const rPr = directChildren(rNode, "rpr")[0];
  let bold = false;
  let italic = false;
  let strike = false;
  let vertAlign = "";
  if (rPr) {
    const b = directChildren(rPr, "b")[0];
    if (b && getAttr(b, "val") !== "0" && getAttr(b, "val") !== "false") bold = true;
    const it = directChildren(rPr, "i")[0];
    if (it && getAttr(it, "val") !== "0" && getAttr(it, "val") !== "false") italic = true;
    const s = directChildren(rPr, "strike")[0];
    if (s && getAttr(s, "val") !== "0" && getAttr(s, "val") !== "false") strike = true;
    const va = directChildren(rPr, "vertalign")[0];
    if (va) vertAlign = (getAttr(va, "val") ?? "").toLowerCase();
  }

  let text = "";
  for (const ch of rNode.children) {
    if (!isXmlNode(ch)) continue;
    if (ch.localName === "t") text += getText(ch);
    else if (ch.localName === "tab") text += "\t";
    else if (ch.localName === "br") text += "\n";
  }
  if (!text) return "";

  const lead = text.match(/^\s*/)?.[0] ?? "";
  const trail = text.match(/\s*$/)?.[0] ?? "";
  const core = text.trim();
  if (!core) return text;

  let formatted = core;
  if (strike) formatted = `~~${formatted}~~`;
  if (bold && italic) formatted = `***${formatted}***`;
  else if (bold) formatted = `**${formatted}**`;
  else if (italic) formatted = `*${formatted}*`;
  if (vertAlign === "superscript") formatted = `<sup>${formatted}</sup>`;
  else if (vertAlign === "subscript") formatted = `<sub>${formatted}</sub>`;
  return lead + formatted + trail;
}

function detectHeadingLevel(pNode: XmlNode): number {
  const pPr = directChildren(pNode, "ppr")[0];
  if (!pPr) return 0;
  const pStyle = directChildren(pPr, "pstyle")[0];
  const val = (pStyle ? (getAttr(pStyle, "val") ?? "") : "").trim();
  if (/^title$/i.test(val)) return 1;
  if (/^subtitle$/i.test(val)) return 2;
  const hm = val.match(/^(?:heading|标题)\s*([1-6])$/i) ?? val.match(/^h([1-6])$/i);
  if (hm) return Number(hm[1]);
  const outlineLvl = directChildren(pPr, "outlinelvl")[0];
  if (outlineLvl) {
    const num = Number(getAttr(outlineLvl, "val"));
    if (Number.isInteger(num) && num >= 0 && num <= 5) return num + 1;
  }
  return 0;
}

function getListLevel(pNode: XmlNode): number {
  const pPr = directChildren(pNode, "ppr")[0];
  if (!pPr) return -1;
  const numPr = directChildren(pPr, "numpr")[0];
  if (!numPr) return -1;
  const ilvl = directChildren(numPr, "ilvl")[0];
  const level = ilvl ? Number(getAttr(ilvl, "val") ?? 0) : 0;
  return Number.isFinite(level) && level >= 0 ? Math.min(5, level) : 0;
}

/** 解析 Word .docx OpenXML 文档为干净 Markdown（含标题/列表/粗斜体/表格/超链接/公式文本/内嵌图片） */
export async function transpileDocxToMarkdown(
  bytes: Uint8Array,
  fileName: string,
): Promise<string> {
  const zip = openZip(bytes);
  if (!zip.has("word/document.xml")) {
    throw new Error("无效的 Word (.docx) 文件：未找到 word/document.xml");
  }

  // 读取关系表（超链接与图片 rId -> 目标路径/URL）
  const relsMap = new Map<string, { target: string; mode: string }>();
  if (zip.has("word/_rels/document.xml.rels")) {
    const relsTree = parseXmlTree(await zip.extractText("word/_rels/document.xml.rels"));
    for (const rel of findAll(relsTree, "relationship")) {
      const id = getAttr(rel, "id") ?? "";
      const target = getAttr(rel, "target") ?? "";
      const mode = (getAttr(rel, "targetmode") ?? "").toLowerCase();
      if (id && target) relsMap.set(id, { target, mode });
    }
  }

  const imageCache = new Map<string, string>();
  async function resolveDocxImage(rId: string): Promise<string> {
    const rel = relsMap.get(rId);
    if (!rel || rel.mode === "external") return "";
    const zipPath = resolveZipPath("word/document.xml", rel.target);
    if (!zip.has(zipPath)) return "";
    const cached = imageCache.get(zipPath);
    if (cached) return cached;
    try {
      const imgBytes = await zip.extractBytes(zipPath);
      const mime = detectImageMime(imgBytes, "image/png");
      const url = bytesToDataUrl(imgBytes, mime);
      imageCache.set(zipPath, url);
      return url;
    } catch {
      return "";
    }
  }

  async function renderParagraphContent(pNode: XmlNode): Promise<string> {
    const parts: string[] = [];
    for (const ch of pNode.children) {
      if (!isXmlNode(ch)) continue;
      if (ch.localName === "r") {
        parts.push(renderDocxRun(ch));
        // 处理运行内的内嵌图片 <w:drawing>...<a:blip r:embed="rIdX"/>
        for (const blip of findAll(ch, "blip")) {
          const rId = getAttr(blip, "embed") ?? getAttr(blip, "r:embed") ?? "";
          if (rId) {
            const url = await resolveDocxImage(rId);
            if (url) parts.push(`\n\n![image](${url})\n\n`);
          }
        }
      } else if (ch.localName === "hyperlink") {
        const rId = getAttr(ch, "id") ?? getAttr(ch, "r:id") ?? "";
        const inner = directChildren(ch, "r").map(renderDocxRun).join("").trim();
        const rel = rId ? relsMap.get(rId) : undefined;
        if (rel && /^https?:/i.test(rel.target) && inner) {
          parts.push(`[${inner}](${rel.target})`);
        } else {
          parts.push(inner);
        }
      } else if (ch.localName === "omath" || ch.localName === "omathpara") {
        const mathText = getText(ch).trim();
        if (mathText) parts.push(`$${mathText}$`);
      }
    }
    return parts.join("").trim();
  }

  async function renderTable(tblNode: XmlNode): Promise<string> {
    const trNodes = directChildren(tblNode, "tr");
    const rows: string[][] = [];
    for (const tr of trNodes) {
      const cells: string[] = [];
      for (const tc of directChildren(tr, "tc")) {
        const paras: string[] = [];
        for (const p of directChildren(tc, "p")) {
          const t = await renderParagraphContent(p);
          if (t) paras.push(t);
        }
        cells.push(paras.join(" ").replace(/\s+/g, " ").trim());
      }
      if (cells.length > 0) rows.push(cells);
    }
    return rowsToMdTable(rows);
  }

  const docTree = parseXmlTree(await zip.extractText("word/document.xml"));
  const body = findFirst(docTree, "body");
  if (!body) {
    throw new Error("无效的 Word (.docx) 文件：缺少 document body");
  }

  const blocks: string[] = [];
  for (const ch of body.children) {
    if (!isXmlNode(ch)) continue;
    if (ch.localName === "p") {
      const content = await renderParagraphContent(ch);
      if (!content) continue;
      const hLevel = detectHeadingLevel(ch);
      const listLevel = getListLevel(ch);
      if (hLevel > 0) {
        blocks.push(`${"#".repeat(hLevel)} ${content.replace(/\n+/g, " ")}`);
      } else if (listLevel >= 0) {
        blocks.push(`${"  ".repeat(listLevel)}- ${content}`);
      } else {
        blocks.push(content);
      }
    } else if (ch.localName === "tbl") {
      const mdTbl = await renderTable(ch);
      if (mdTbl) blocks.push(mdTbl);
    }
  }

  if (blocks.length === 0) {
    return `# ${fileName.replace(/\.docx$/i, "")}\n\n*（文档正文为空）*`;
  }
  return blocks.join("\n\n").replace(/\n{3,}/g, "\n\n").trim();
}

/* ============================ HTML 净版阅读 ============================ */

/** 提取 HTML 正文区域并转为纯净 Markdown（剥离 script/style/表单噪音） */
export async function transpileHtmlToMarkdown(
  rawHtml: string,
  fileName: string,
): Promise<string> {
  const { title, bodyHtmlNode } = extractHtmlArticleInfo(rawHtml);
  const md = await xmlNodeToCleanMarkdown(bodyHtmlNode);
  if (!md.trim()) {
    const fallback = await htmlToCleanMarkdown(rawHtml);
    return fallback.trim() || `# ${title || fileName}\n\n*（未提取到正文内容）*`;
  }
  if (title && !/^#\s+/.test(md.trimStart())) {
    return `# ${title}\n\n${md}`;
  }
  return md;
}
