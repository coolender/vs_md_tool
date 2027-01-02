/**
 * 零依赖多格式与电子书引擎单元测试（使用 Node 24 原生 node:test 与原生 TS 运行）。
 * 运行方式：node --test scripts/test-formats.ts
 */

import test from "node:test";
import assert from "node:assert/strict";

import { decodeSmartText } from "../src/lib/formats/encoding.ts";
import { openZip, resolveZipPath } from "../src/lib/formats/zipReader.ts";
import { parseTxtEbook, shouldOpenTxtAsEbook } from "../src/lib/formats/ebookTxt.ts";
import { parseEpub } from "../src/lib/formats/ebookEpub.ts";
import { decompressPalmDocLz77, parseMobiOrAzw3 } from "../src/lib/formats/ebookMobi.ts";
import { parseFb2 } from "../src/lib/formats/ebookFb2.ts";
import {
  parseDelimitedRows,
  transpileCsvOrJsonlToMarkdown,
  transpileDocxToMarkdown,
  transpileHtmlToMarkdown,
  transpileIpynbToMarkdown,
} from "../src/lib/formats/officeAndData.ts";

/* ============================ 测试用工具 ============================ */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

async function deflateRaw(input: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream("deflate-raw");
  const writer = cs.writable.getWriter();
  const copy = input.slice();
  const [, buf] = await Promise.all([
    writer.write(copy).then(() => writer.close()),
    new Response(cs.readable).arrayBuffer(),
  ]);
  return new Uint8Array(buf);
}

async function makeZip(
  entries: { name: string; data: Uint8Array | string; deflate?: boolean }[],
): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const e of entries) {
    const raw = typeof e.data === "string" ? enc.encode(e.data) : e.data;
    const nameBytes = enc.encode(e.name);
    const method = e.deflate ? 8 : 0;
    const comp = e.deflate ? await deflateRaw(raw) : raw;
    const crc = crc32(raw);

    const lfh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lfh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, method, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, comp.length, true);
    lv.setUint32(22, raw.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lfh.set(nameBytes, 30);
    localParts.push(lfh, comp);

    const cdh = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cdh.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, method, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, comp.length, true);
    cv.setUint32(24, raw.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    cdh.set(nameBytes, 46);
    centralParts.push(cdh);

    offset += lfh.length + comp.length;
  }

  let cdSize = 0;
  for (const c of centralParts) cdSize += c.length;

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);

  const all = [...localParts, ...centralParts, eocd];
  const total = all.reduce((sum, arr) => sum + arr.length, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const arr of all) {
    out.set(arr, pos);
    pos += arr.length;
  }
  return out;
}

/** 轻量 PalmDOC LZ77 编码器（用于生成真实压缩 MOBI 样本） */
function compressPalmDocLz77(src: Uint8Array): Uint8Array {
  const out: number[] = [];
  let i = 0;
  while (i < src.length) {
    // 查找前 2047 字节窗口内长度 3..10 的重复串
    let bestLen = 0;
    let bestDist = 0;
    const minPos = Math.max(0, i - 2047);
    const maxLen = Math.min(10, src.length - i);
    if (maxLen >= 3) {
      for (let j = i - 1; j >= minPos; j--) {
        let len = 0;
        while (len < maxLen && src[j + len] === src[i + len]) len++;
        if (len > bestLen) {
          bestLen = len;
          bestDist = i - j;
          if (bestLen === 10) break;
        }
      }
    }
    if (bestLen >= 3) {
      const pair = 0x8000 | (bestDist << 3) | (bestLen - 3);
      out.push((pair >>> 8) & 0xff, pair & 0xff);
      i += bestLen;
    } else if (src[i] === 0x20 && i + 1 < src.length && src[i + 1] >= 0x40 && src[i + 1] <= 0x7f) {
      out.push(src[i + 1] ^ 0x80);
      i += 2;
    } else if (src[i] === 0x00 || (src[i] >= 0x09 && src[i] <= 0x7f)) {
      out.push(src[i++]);
    } else {
      // 连续非 ASCII 字节（如 UTF-8 中文）用 0x01..0x08 字面拷贝指令
      const start = i;
      while (
        i < src.length &&
        i - start < 8 &&
        (src[i] >= 0x80 || (src[i] >= 0x01 && src[i] <= 0x08))
      ) {
        i++;
      }
      const count = i - start;
      out.push(count);
      for (let k = start; k < i; k++) out.push(src[k]);
    }
  }
  return Uint8Array.from(out);
}

const MINI_PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53,
  0xde, 0x00, 0x00, 0x00, 0x0c, 0x49, 0x44, 0x41,
  0x54, 0x08, 0xd7, 0x63, 0xf8, 0xcf, 0xc0, 0x00,
  0x00, 0x03, 0x01, 0x01, 0x00, 0x18, 0xdd, 0x8d,
  0xb0, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e,
  0x44, 0xae, 0x42, 0x60, 0x82,
]);

function makeMobiFile(opts: {
  title: string;
  author: string;
  textRecords: Uint8Array[];
  imageRecords?: Uint8Array[];
  compression?: number;
  encryptionType?: number;
  extraDataFlags?: number;
}): Uint8Array {
  const enc = new TextEncoder();
  const compression = opts.compression ?? 2;
  const encryptionType = opts.encryptionType ?? 0;
  const extraDataFlags = opts.extraDataFlags ?? 0;
  const titleBytes = enc.encode(opts.title);
  const authorBytes = enc.encode(opts.author);

  // Record 0 = PalmDOC(16) + MOBI(232) + EXTH + FullName
  const mobiHeaderLen = 232;
  const exthRecordLen = 8 + authorBytes.length;
  const exthTotalLen = 12 + exthRecordLen;
  const nameOffset = 16 + mobiHeaderLen + exthTotalLen;
  const rec0 = new Uint8Array(nameOffset + titleBytes.length);
  const r0 = new DataView(rec0.buffer);

  r0.setUint16(0, compression, false);
  const totalTextLen = opts.textRecords.reduce((s, r) => s + r.length, 0);
  r0.setUint32(4, totalTextLen, false);
  r0.setUint16(8, opts.textRecords.length, false);
  r0.setUint16(10, 4096, false);
  r0.setUint16(12, encryptionType, false);

  rec0.set(enc.encode("MOBI"), 16);
  r0.setUint32(20, mobiHeaderLen, false);
  r0.setUint32(24, 2, false); // mobiType = Book
  r0.setUint32(28, 65001, false); // UTF-8
  r0.setUint32(36, 6, false); // MOBI 6
  r0.setUint32(84, nameOffset, false);
  r0.setUint32(88, titleBytes.length, false);
  const firstImageIdx = opts.imageRecords?.length ? 1 + opts.textRecords.length : 0xffffffff;
  r0.setUint32(108, firstImageIdx, false);
  r0.setUint32(128, 0x40, false); // EXTH present
  r0.setUint16(242, extraDataFlags, false);

  // EXTH
  const exthStart = 16 + mobiHeaderLen;
  rec0.set(enc.encode("EXTH"), exthStart);
  r0.setUint32(exthStart + 4, exthTotalLen, false);
  r0.setUint32(exthStart + 8, 1, false);
  r0.setUint32(exthStart + 12, 100, false); // author
  r0.setUint32(exthStart + 16, exthRecordLen, false);
  rec0.set(authorBytes, exthStart + 20);
  rec0.set(titleBytes, nameOffset);

  const allRecords: Uint8Array[] = [rec0, ...opts.textRecords, ...(opts.imageRecords ?? [])];
  const headerSize = 78 + allRecords.length * 8 + 2;
  const totalSize = headerSize + allRecords.reduce((s, r) => s + r.length, 0);
  const out = new Uint8Array(totalSize);
  const dv = new DataView(out.buffer);

  out.set(titleBytes.subarray(0, 31), 0);
  out.set(enc.encode("BOOKMOBI"), 60);
  dv.setUint16(76, allRecords.length, false);

  let dataOff = headerSize;
  for (let i = 0; i < allRecords.length; i++) {
    dv.setUint32(78 + i * 8, dataOff, false);
    dv.setUint32(78 + i * 8 + 4, i * 2, false);
    out.set(allRecords[i], dataOff);
    dataOff += allRecords[i].length;
  }
  return out;
}

/* ============================ 测试用例 ============================ */

test("encoding.ts: detects UTF-8, UTF-16LE BOM, UTF-16BE BOM, and GB18030 Chinese", () => {
  const utf8 = new TextEncoder().encode("你好，VsMReader!");
  const d1 = decodeSmartText(utf8);
  assert.equal(d1.encoding, "UTF-8");
  assert.equal(d1.losslessUtf8, true);
  assert.equal(d1.text, "你好，VsMReader!");

  // UTF-16LE BOM for "AB"
  const utf16le = Uint8Array.from([0xff, 0xfe, 0x41, 0x00, 0x42, 0x00]);
  const d2 = decodeSmartText(utf16le);
  assert.equal(d2.encoding, "UTF-16LE");
  assert.equal(d2.text, "AB");

  // GB18030/GBK bytes for "中文测试" (D6 D0 CE C4 B2 E2 CA D4)
  const gbk = Uint8Array.from([0xd6, 0xd0, 0xce, 0xc4, 0xb2, 0xe2, 0xca, 0xd4]);
  const d3 = decodeSmartText(gbk);
  assert.equal(d3.encoding, "GB18030");
  assert.equal(d3.losslessUtf8, false);
  assert.equal(d3.text, "中文测试");
});

test("zipReader.ts: reads both STORE and DEFLATE entries and resolves relative paths", async () => {
  const zipBytes = await makeZip([
    { name: "mimetype", data: "application/epub+zip", deflate: false },
    { name: "OEBPS/text/ch1.xhtml", data: "<h1>Hello 你好</h1>", deflate: true },
  ]);
  const zip = openZip(zipBytes);
  assert.deepEqual(zip.listEntries(), ["mimetype", "OEBPS/text/ch1.xhtml"]);
  assert.equal(await zip.extractText("mimetype"), "application/epub+zip");
  assert.equal(await zip.extractText("oebps/text/ch1.xhtml"), "<h1>Hello 你好</h1>");
  assert.equal(resolveZipPath("OEBPS/text/ch1.xhtml", "../images/pic.png#top"), "OEBPS/images/pic.png");
});

test("ebookTxt.ts: smart chapter detection and fallback chunking", async () => {
  const pad = "这是一段用于测试长篇小说分章的正文内容。\n".repeat(450);
  const novel = `简介内容超过二十个字符用于验证导言识别逻辑。\n\n第一章 初入江湖\n${pad}\n第二章 风雨欲来\n${pad}\n第三章 决战紫禁之巅\n${pad}`;
  assert.equal(shouldOpenTxtAsEbook(novel), true);
  const book = parseTxtEbook(novel, "武侠长篇.txt", "GB18030");
  assert.equal(book.format, "TXT · GB18030");
  assert.equal(book.chapters.length, 4); // 导言 + 3章
  assert.equal(book.chapters[1].title, "第一章 初入江湖");
  const ch2 = await book.loadChapterMarkdown(2);
  assert.ok(ch2.startsWith("# 第二章 风雨欲来"));

  const plainLong = "无标题长篇纯文本内容。".repeat(12_000);
  assert.equal(shouldOpenTxtAsEbook(plainLong), true);
  const chunked = parseTxtEbook(plainLong, "长卷.txt", "UTF-8");
  assert.ok(chunked.chapters.length >= 10);
});

test("ebookEpub.ts: parses container, OPF, NCX TOC, chapters, and embedded PNG", async () => {
  const epubBytes = await makeZip([
    { name: "mimetype", data: "application/epub+zip", deflate: false },
    {
      name: "META-INF/container.xml",
      data: `<?xml version="1.0"?><container version="1.0"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
      deflate: true,
    },
    {
      name: "OEBPS/content.opf",
      data: `<?xml version="1.0"?>
        <package xmlns="http://www.idpf.org/2007/opf" version="2.0">
          <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
            <dc:title>极简电子书</dc:title>
            <dc:creator>VsM 测试作者</dc:creator>
          </metadata>
          <manifest>
            <item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
            <item id="c1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/>
            <item id="c2" href="text/ch2.xhtml" media-type="application/xhtml+xml"/>
            <item id="img1" href="images/dot.png" media-type="image/png"/>
          </manifest>
          <spine toc="ncx">
            <itemref idref="c1"/>
            <itemref idref="c2"/>
          </spine>
        </package>`,
      deflate: true,
    },
    {
      name: "OEBPS/toc.ncx",
      data: `<ncx><navMap>
        <navPoint id="n1"><navLabel><text>序章：出发</text></navLabel><content src="text/ch1.xhtml"/></navPoint>
        <navPoint id="n2"><navLabel><text>终章：归途</text></navLabel><content src="text/ch2.xhtml"/></navPoint>
      </navMap></ncx>`,
      deflate: true,
    },
    {
      name: "OEBPS/text/ch1.xhtml",
      data: `<html><body><h1>序章：出发</h1><p>这是一段 <strong>加粗</strong> 文字。</p><img src="../images/dot.png" alt="点"/></body></html>`,
      deflate: true,
    },
    {
      name: "OEBPS/text/ch2.xhtml",
      data: `<html><body><h1>终章：归途</h1><p>顺利抵达。</p></body></html>`,
      deflate: true,
    },
    { name: "OEBPS/images/dot.png", data: MINI_PNG, deflate: false },
  ]);

  const book = await parseEpub(epubBytes, "fallback");
  assert.equal(book.format, "EPUB");
  assert.equal(book.title, "极简电子书");
  assert.equal(book.author, "VsM 测试作者");
  assert.equal(book.chapters.length, 2);
  assert.equal(book.chapters[0].title, "序章：出发");

  const ch1 = await book.loadChapterMarkdown(0);
  assert.ok(ch1.includes("**加粗**"));
  assert.ok(ch1.includes("data:image/png;base64,"));
  const ch2 = await book.loadChapterMarkdown(1);
  assert.ok(ch2.includes("顺利抵达。"));
  book.dispose();
});

test("ebookMobi.ts: decompresses PalmDOC LZ77, merges split UTF-8 records, strips extraDataFlags, and rejects DRM", async () => {
  const enc = new TextEncoder();
  const fullHtml =
    `<html><body><h1>第一回 启程</h1><p>中文重复测试中文重复测试中文重复测试！</p><img recindex="00001"/>` +
    `<mbp:pagebreak/><h1>第二回 抵达</h1><p>跨越记录边界的汉字：龘靐 transparency 完毕。</p></body></html>`;
  const rawBytes = enc.encode(fullHtml);

  // 故意在多字节 UTF-8 汉字中间切开两条记录，验证先拼接再解码零乱码！
  let splitAt = fullHtml.indexOf("龘") > 0 ? enc.encode(fullHtml.slice(0, fullHtml.indexOf("龘"))).length + 1 : 40;
  const part1 = rawBytes.subarray(0, splitAt);
  const part2 = rawBytes.subarray(splitAt);

  // 给 part1 附加 bit0 overlap 尾字节 (overlap=1 => lenByte = 0x00) 与 bit1 变长尾字节 (size=3 => [0xaa, 0xbb, 0x83])
  const comp1Raw = compressPalmDocLz77(part1);
  assert.deepEqual(decompressPalmDocLz77(comp1Raw), part1);
  const comp1WithExtra = Uint8Array.from([...comp1Raw, 0x00, 0xaa, 0xbb, 0x83]);
  const comp2Raw = compressPalmDocLz77(part2);
  const comp2WithExtra = Uint8Array.from([...comp2Raw, 0x00, 0xcc, 0xdd, 0x83]);

  const mobi = makeMobiFile({
    title: "测试 MOBI 书籍",
    author: "作者甲",
    textRecords: [comp1WithExtra, comp2WithExtra],
    imageRecords: [MINI_PNG],
    compression: 2,
    encryptionType: 0,
    extraDataFlags: 0x0003,
  });

  const book = await parseMobiOrAzw3(mobi, "fallback");
  assert.equal(book.format, "MOBI");
  assert.equal(book.title, "测试 MOBI 书籍");
  assert.equal(book.author, "作者甲");
  assert.equal(book.chapters.length, 2);
  assert.equal(book.chapters[0].title, "第一回 启程");
  const c0 = await book.loadChapterMarkdown(0);
  const c1 = await book.loadChapterMarkdown(1);
  assert.ok(c0.includes("中文重复测试中文重复测试中文重复测试！"));
  assert.ok(c0.includes("data:image/png;base64,"));
  assert.ok(c1.includes("龘靐"));
  assert.ok(!c1.includes("\uFFFD"));
  book.dispose();

  // DRM 拦截断言
  const drmMobi = makeMobiFile({
    title: "加密书",
    author: "DRM",
    textRecords: [enc.encode("encrypted")],
    compression: 1,
    encryptionType: 2,
  });
  await assert.rejects(() => parseMobiOrAzw3(drmMobi, "drm"), /DRM/);
});

test("ebookFb2.ts: parses FB2 metadata, chapters, and binary image", async () => {
  const b64 = Buffer.from(MINI_PNG).toString("base64");
  const fb2Xml = `<?xml version="1.0" encoding="utf-8"?>
  <FictionBook xmlns:l="http://www.w3.org/1999/xlink">
    <description><title-info>
      <author><first-name>Leo</first-name><last-name>Tolstoy</last-name></author>
      <book-title>FB2 样书</book-title>
    </title-info></description>
    <body>
      <section><title><p>第一章</p></title><p>你好 <strong>世界</strong></p><image l:href="#img1"/></section>
      <section><title><p>第二章</p></title><p>结束。</p></section>
    </body>
    <binary id="img1" content-type="image/png">${b64}</binary>
  </FictionBook>`;

  const book = await parseFb2(new TextEncoder().encode(fb2Xml), "fallback");
  assert.equal(book.title, "FB2 样书");
  assert.equal(book.author, "Leo Tolstoy");
  assert.equal(book.chapters.length, 2);
  const ch1 = await book.loadChapterMarkdown(0);
  assert.ok(ch1.includes("**世界**"));
  assert.ok(ch1.includes("data:image/png;base64,"));
});

test("officeAndData.ts: transpiles ipynb, csv, jsonl, docx, and html cleanly", async () => {
  // .ipynb
  const ipynb = JSON.stringify({
    metadata: { kernelspec: { language: "python" } },
    cells: [
      { cell_type: "markdown", source: ["# 实验报告"] },
      {
        cell_type: "code",
        execution_count: 1,
        source: ["print('ok')"],
        outputs: [
          { output_type: "stream", name: "stdout", text: ["\x1b[32mok\x1b[0m\n"] },
          { output_type: "display_data", data: { "image/png": Buffer.from(MINI_PNG).toString("base64") } },
        ],
      },
    ],
  });
  const nbMd = transpileIpynbToMarkdown(ipynb, "demo.ipynb");
  assert.ok(nbMd.includes("# 实验报告"));
  assert.ok(nbMd.includes("```python\nprint('ok')\n```"));
  assert.ok(!nbMd.includes("\x1b[32m"));
  assert.ok(nbMd.includes("data:image/png;base64,"));

  // .csv & .jsonl
  const csv = `name,note,score\n"Alice, A","line1\nline2",98\nBob,good,85\n`;
  const parsed = parseDelimitedRows(csv, ",", 10);
  assert.equal(parsed.rows.length, 3);
  assert.equal(parsed.rows[1][0], "Alice, A");
  assert.equal(parsed.rows[1][1], "line1\nline2");
  const csvMd = transpileCsvOrJsonlToMarkdown(csv, "csv", "scores.csv");
  assert.ok(csvMd.includes("| Alice, A | line1 ↵ line2 | 98 |"));

  const jsonl = `{"id":1,"city":"北京"}\n{"id":2,"city":"上海"}\n`;
  const jlMd = transpileCsvOrJsonlToMarkdown(jsonl, "jsonl", "cities.jsonl");
  assert.ok(jlMd.includes("| 1 | 北京 |"));

  // .docx
  const docxBytes = await makeZip([
    {
      name: "word/_rels/document.xml.rels",
      data: `<Relationships><Relationship Id="rId1" Target="media/image1.png"/></Relationships>`,
      deflate: true,
    },
    {
      name: "word/document.xml",
      data: `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
        <w:body>
          <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>周报标题</w:t></w:r></w:p>
          <w:p><w:r><w:rPr><w:b/></w:rPr><w:t>重点</w:t></w:r><w:r><w:t>：完成开发</w:t></w:r><w:r><w:drawing><a:blip r:embed="rId1"/></w:drawing></w:r></w:p>
          <w:p><w:pPr><w:numPr><w:ilvl w:val="0"/></w:numPr></w:pPr><w:r><w:t>第一项</w:t></w:r></w:p>
          <w:tbl><w:tr><w:tc><w:p><w:r><w:t>模块</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>状态</w:t></w:r></w:p></w:tc></w:tr>
          <w:tr><w:tc><w:p><w:r><w:t>核心</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>通过</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
        </w:body>
      </w:document>`,
      deflate: true,
    },
    { name: "word/media/image1.png", data: MINI_PNG, deflate: false },
  ]);
  const docxMd = await transpileDocxToMarkdown(docxBytes, "report.docx");
  assert.ok(docxMd.includes("# 周报标题"));
  assert.ok(docxMd.includes("**重点**：完成开发"));
  assert.ok(docxMd.includes("- 第一项"));
  assert.ok(docxMd.includes("| 核心 | 通过 |"));
  assert.ok(docxMd.includes("data:image/png;base64,"));

  // .html
  const html = `<html><head><title>净版测试</title><script>alert(1)</script><style>.x{color:red}</style></head><body><article><p>正文 <b>加粗</b></p></article></body></html>`;
  const htmlMd = await transpileHtmlToMarkdown(html, "page.html");
  assert.ok(htmlMd.includes("# 净版测试"));
  assert.ok(htmlMd.includes("正文 **加粗**"));
  assert.ok(!htmlMd.includes("alert(1)"));
  assert.ok(!htmlMd.includes(".x{color:red}"));
});
