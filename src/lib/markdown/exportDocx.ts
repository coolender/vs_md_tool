import { md } from "./parser.ts";
import { isMobile, isTauri, saveAsFile } from "../tauri/fs.ts";

/* ============================ 零依赖 CRC32 + STORE ZIP ============================ */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

export interface ZipEntryInput {
  name: string;
  data: Uint8Array;
}

export function buildZip(entries: ZipEntryInput[]): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const crc = crc32(entry.data);
    const size = entry.data.length;

    const lfh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lfh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // STORE
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0x5421, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    lfh.set(nameBytes, 30);

    localParts.push(lfh, entry.data);

    const cdh = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cdh.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x5421, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    cdh.set(nameBytes, 46);

    centralParts.push(cdh);
    offset += lfh.length + entry.data.length;
  }

  let cdSize = 0;
  for (const c of centralParts) cdSize += c.length;

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalLen = offset + cdSize + eocd.length;
  const out = new Uint8Array(totalLen);
  let cursor = 0;
  for (const part of localParts) {
    out.set(part, cursor);
    cursor += part.length;
  }
  for (const part of centralParts) {
    out.set(part, cursor);
    cursor += part.length;
  }
  out.set(eocd, cursor);
  return out;
}

/* ============================ OOXML 生成器 ============================ */

function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

interface RunState {
  bold: boolean;
  italic: boolean;
  strike: boolean;
  mark: boolean;
  code: boolean;
  linkRelId: string | null;
  wiki: boolean;
}

interface HyperlinkRel {
  id: string;
  target: string;
}

function renderRunXml(text: string, state: RunState): string {
  if (!text) return "";
  const rPr: string[] = [];
  if (state.bold) rPr.push("<w:b/>");
  if (state.italic) rPr.push("<w:i/>");
  if (state.strike) rPr.push("<w:strike/>");
  if (state.mark) rPr.push('<w:highlight w:val="yellow"/>');
  if (state.code) {
    rPr.push('<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/>');
    rPr.push('<w:shd w:val="clear" w:color="auto" w:fill="F3F4F6"/>');
  }
  if (state.linkRelId || state.wiki) {
    rPr.push('<w:color w:val="0969DA"/>');
    rPr.push('<w:u w:val="single"/>');
  }
  const rPrXml = rPr.length ? `<w:rPr>${rPr.join("")}</w:rPr>` : "";
  const run = `<w:r>${rPrXml}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`;
  if (state.linkRelId) {
    return `<w:hyperlink r:id="${state.linkRelId}">${run}</w:hyperlink>`;
  }
  return run;
}

interface InlineTokenLike {
  type: string;
  content: string;
  children?: InlineTokenLike[] | null;
  attrGet?(name: string): string | null;
}

function renderInlineRuns(
  children: InlineTokenLike[] | null | undefined,
  rels: HyperlinkRel[],
): string {
  if (!children || children.length === 0) return "";
  const state: RunState = {
    bold: false,
    italic: false,
    strike: false,
    mark: false,
    code: false,
    linkRelId: null,
    wiki: false,
  };
  let out = "";

  for (const tok of children) {
    switch (tok.type) {
      case "text":
        out += renderRunXml(tok.content, state);
        break;
      case "code_inline":
        out += renderRunXml(tok.content, { ...state, code: true });
        break;
      case "softbreak":
        out += renderRunXml(" ", state);
        break;
      case "hardbreak":
        out += "<w:r><w:br/></w:r>";
        break;
      case "strong_open":
        state.bold = true;
        break;
      case "strong_close":
        state.bold = false;
        break;
      case "em_open":
        state.italic = true;
        break;
      case "em_close":
        state.italic = false;
        break;
      case "s_open":
        state.strike = true;
        break;
      case "s_close":
        state.strike = false;
        break;
      case "mark_open":
        state.mark = true;
        break;
      case "mark_close":
        state.mark = false;
        break;
      case "html_inline":
        if (/^<mark\b/i.test(tok.content)) state.mark = true;
        else if (/^<\/mark>/i.test(tok.content)) state.mark = false;
        break;
      case "link_open": {
        const href = tok.attrGet?.("href") ?? "";
        if (/^https?:\/\//i.test(href) || /^mailto:/i.test(href)) {
          const id = `rId${rels.length + 2}`;
          rels.push({ id, target: href });
          state.linkRelId = id;
        }
        break;
      }
      case "link_close":
        state.linkRelId = null;
        break;
      case "wiki_link_open":
        state.wiki = true;
        break;
      case "wiki_link_close":
        state.wiki = false;
        break;
      case "image": {
        const alt = tok.content || tok.attrGet?.("alt") || tok.attrGet?.("src") || "image";
        out += renderRunXml(`[图片: ${alt}]`, { ...state, italic: true });
        break;
      }
      case "math_inline":
        out += renderRunXml(tok.content, { ...state, code: true });
        break;
      default:
        if (tok.content) out += renderRunXml(tok.content, state);
        break;
    }
  }
  return out;
}

interface ListFrame {
  ordered: boolean;
  index: number;
}

/** 将 Markdown 源码转换为标准 Word OOXML (.docx) 字节数组 */
export function buildDocxBytes(src: string, _title = "Document"): Uint8Array {
  const tokens = md.parse(src, {}) as unknown as (InlineTokenLike & {
    tag: string;
    markup?: string;
    nesting: number;
  })[];

  const rels: HyperlinkRel[] = [];
  const bodyBlocks: string[] = [];

  let quoteDepth = 0;
  const listStack: ListFrame[] = [];
  let inHeadingStyle: string | null = null;
  let pendingListPrefix = "";
  let inTable = false;
  let tableRows: string[][] = [];
  let currentRow: string[] = [];
  let inHeaderCell = false;
  let currentCellRuns = "";

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];

    if (tok.type === "frontmatter") continue;

    if (tok.type === "heading_open") {
      const lv = Math.min(6, Math.max(1, Number(tok.tag.slice(1)) || 1));
      inHeadingStyle = `Heading${lv}`;
      continue;
    }
    if (tok.type === "heading_close") {
      inHeadingStyle = null;
      continue;
    }

    if (tok.type === "blockquote_open") {
      quoteDepth++;
      continue;
    }
    if (tok.type === "blockquote_close") {
      quoteDepth = Math.max(0, quoteDepth - 1);
      continue;
    }

    if (tok.type === "bullet_list_open") {
      listStack.push({ ordered: false, index: 0 });
      continue;
    }
    if (tok.type === "bullet_list_close") {
      listStack.pop();
      continue;
    }
    if (tok.type === "ordered_list_open") {
      listStack.push({ ordered: true, index: 0 });
      continue;
    }
    if (tok.type === "ordered_list_close") {
      listStack.pop();
      continue;
    }
    if (tok.type === "list_item_open") {
      const top = listStack[listStack.length - 1];
      if (top) {
        top.index += 1;
        pendingListPrefix = top.ordered ? `${top.index}. ` : "• ";
      }
      continue;
    }
    if (tok.type === "list_item_close") {
      pendingListPrefix = "";
      continue;
    }

    if (tok.type === "table_open") {
      inTable = true;
      tableRows = [];
      continue;
    }
    if (tok.type === "tr_open") {
      currentRow = [];
      continue;
    }
    if (tok.type === "th_open" || tok.type === "td_open") {
      inHeaderCell = tok.type === "th_open";
      currentCellRuns = "";
      continue;
    }
    if (tok.type === "th_close" || tok.type === "td_close") {
      const shd = inHeaderCell
        ? '<w:shd w:val="clear" w:color="auto" w:fill="F3F4F6"/>'
        : "";
      const tc = `<w:tc><w:tcPr>${shd}<w:tcMar><w:top w:w="80" w:type="dxa"/><w:bottom w:w="80" w:type="dxa"/><w:left w:w="120" w:type="dxa"/><w:right w:w="120" w:type="dxa"/></w:tcMar></w:tcPr><w:p>${currentCellRuns || "<w:r><w:t></w:t></w:r>"}</w:p></w:tc>`;
      currentRow.push(tc);
      currentCellRuns = "";
      continue;
    }
    if (tok.type === "tr_close") {
      tableRows.push(currentRow);
      currentRow = [];
      continue;
    }
    if (tok.type === "table_close") {
      inTable = false;
      const tblBorders =
        '<w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="D0D7DE"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="D0D7DE"/><w:left w:val="single" w:sz="4" w:space="0" w:color="D0D7DE"/><w:right w:val="single" w:sz="4" w:space="0" w:color="D0D7DE"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="D0D7DE"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="D0D7DE"/></w:tblBorders>';
      const rowsXml = tableRows.map((cells) => `<w:tr>${cells.join("")}</w:tr>`).join("");
      bodyBlocks.push(
        `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/>${tblBorders}</w:tblPr>${rowsXml}</w:tbl><w:p/>`,
      );
      tableRows = [];
      continue;
    }

    if (tok.type === "fence" || tok.type === "code_block") {
      const codeLines = tok.content.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n");
      const codeParas = codeLines
        .map(
          (line) =>
            `<w:p><w:pPr><w:spacing w:before="20" w:after="20"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/><w:sz w:val="19"/></w:rPr><w:t xml:space="preserve">${escapeXml(line)}</w:t></w:r></w:p>`,
        )
        .join("");
      bodyBlocks.push(
        `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="E5E7EB"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="E5E7EB"/><w:left w:val="single" w:sz="8" w:space="0" w:color="9CA3AF"/><w:right w:val="single" w:sz="4" w:space="0" w:color="E5E7EB"/></w:tblBorders></w:tblPr><w:tr><w:tc><w:tcPr><w:shd w:val="clear" w:color="auto" w:fill="F6F8FA"/><w:tcMar><w:top w:w="100" w:type="dxa"/><w:bottom w:w="100" w:type="dxa"/><w:left w:w="140" w:type="dxa"/><w:right w:w="140" w:type="dxa"/></w:tcMar></w:tcPr>${codeParas}</w:tc></w:tr></w:tbl><w:p/>`,
      );
      continue;
    }

    if (tok.type === "math_block") {
      const mathLines = tok.content.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n");
      const runs = mathLines
        .map(
          (line, idx) =>
            `${idx > 0 ? "<w:r><w:br/></w:r>" : ""}<w:r><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/><w:sz w:val="20"/></w:rPr><w:t xml:space="preserve">${escapeXml(line)}</w:t></w:r>`,
        )
        .join("");
      bodyBlocks.push(
        `<w:p><w:pPr><w:jc w:val="center"/><w:shd w:val="clear" w:color="auto" w:fill="F6F8FA"/><w:spacing w:before="80" w:after="80"/></w:pPr>${runs}</w:p>`,
      );
      continue;
    }

    if (tok.type === "hr") {
      bodyBlocks.push(
        '<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="4" w:color="D0D7DE"/></w:pBdr></w:pPr></w:p>',
      );
      continue;
    }

    if (tok.type === "inline") {
      if (inTable) {
        currentCellRuns += renderInlineRuns(tok.children, rels);
        continue;
      }

      const pPrParts: string[] = [];
      if (inHeadingStyle) {
        pPrParts.push(`<w:pStyle w:val="${inHeadingStyle}"/>`);
      }
      if (quoteDepth > 0) {
        pPrParts.push(
          '<w:pBdr><w:left w:val="single" w:sz="18" w:space="8" w:color="0969DA"/></w:pBdr>',
        );
        pPrParts.push('<w:shd w:val="clear" w:color="auto" w:fill="F6F8FA"/>');
        pPrParts.push(`<w:ind w:left="${360 * quoteDepth}"/>`);
      } else if (listStack.length > 0) {
        pPrParts.push(`<w:ind w:left="${360 * listStack.length}"/>`);
      }

      const pPr = pPrParts.length ? `<w:pPr>${pPrParts.join("")}</w:pPr>` : "";
      const prefixRun = pendingListPrefix
        ? `<w:r><w:t xml:space="preserve">${escapeXml(pendingListPrefix)}</w:t></w:r>`
        : "";
      pendingListPrefix = "";

      const runsXml = renderInlineRuns(tok.children, rels);
      bodyBlocks.push(`<w:p>${pPr}${prefixRun}${runsXml}</w:p>`);
    }
  }

  if (bodyBlocks.length === 0) {
    bodyBlocks.push("<w:p/>");
  }

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const extraRels = rels
    .map(
      (r) =>
        `  <Relationship Id="${r.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${escapeXml(r.target)}" TargetMode="External"/>`,
    )
    .join("\n");

  const docRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
${extraRels}
</Relationships>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault>
      <w:rPr>
        <w:rFonts w:ascii="Calibri" w:eastAsia="Microsoft YaHei" w:hAnsi="Calibri" w:cs="Calibri"/>
        <w:sz w:val="22"/>
        <w:szCs w:val="22"/>
      </w:rPr>
    </w:rPrDefault>
    <w:pPrDefault>
      <w:pPr><w:spacing w:after="140" w:line="320" w:lineRule="auto"/></w:pPr>
    </w:pPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
  <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="280" w:after="140"/></w:pPr><w:rPr><w:b/><w:sz w:val="40"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="240" w:after="120"/></w:pPr><w:rPr><w:b/><w:sz w:val="32"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="200" w:after="100"/></w:pPr><w:rPr><w:b/><w:sz w:val="28"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading4"><w:name w:val="heading 4"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="160" w:after="80"/></w:pPr><w:rPr><w:b/><w:sz w:val="24"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading5"><w:name w:val="heading 5"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:sz w:val="22"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading6"><w:name w:val="heading 6"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:color w:val="57606A"/><w:sz w:val="21"/></w:rPr></w:style>
</w:styles>`;

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <w:body>
    ${bodyBlocks.join("\n    ")}
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/>
    </w:sectPr>
  </w:body>
</w:document>`;

  const enc = new TextEncoder();
  return buildZip([
    { name: "[Content_Types].xml", data: enc.encode(contentTypesXml) },
    { name: "_rels/.rels", data: enc.encode(rootRelsXml) },
    { name: "word/_rels/document.xml.rels", data: enc.encode(docRelsXml) },
    { name: "word/styles.xml", data: enc.encode(stylesXml) },
    { name: "word/document.xml", data: enc.encode(documentXml) },
  ]);
}

/** 导出当前文档为 Word (.docx) 文件 */
export async function exportDocx(
  src: string,
  defaultName: string,
): Promise<string | null> {
  const bytes = buildDocxBytes(src, defaultName);
  const filename = (defaultName.replace(/\.[^.]+$/, "") || "export") + ".docx";

  if (isTauri) {
    if (isMobile) {
      return saveAsFile(src);
    }
    const { save } = await import("@tauri-apps/plugin-dialog");
    const { invoke } = await import("@tauri-apps/api/core");
    const target = await save({
      defaultPath: filename,
      filters: [{ name: "Word Document", extensions: ["docx"] }],
    });
    if (!target) return null;
    await invoke<string>("write_binary_file", {
      path: target,
      data: Array.from(bytes),
    });
    return target;
  }

  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], {
    type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
  return filename;
}
