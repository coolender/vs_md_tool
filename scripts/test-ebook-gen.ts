/**
 * TXT / Markdown → MOBI & EPUB 电子书制作引擎与多编码鉴别闭环往返测试。
 * 运行方式：node --test scripts/test-ebook-gen.ts
 */

import test from "node:test";
import assert from "node:assert/strict";

import { decodeBytesWithChoice, decodeSmartText } from "../src/lib/formats/encoding.ts";
import { openZip } from "../src/lib/formats/zipReader.ts";
import { parseEpub } from "../src/lib/formats/ebookEpub.ts";
import { decompressPalmDocLz77, parseMobiOrAzw3 } from "../src/lib/formats/ebookMobi.ts";
import {
  compressPalmDocFast,
  generateEpubBytes,
  generateMobiBytes,
  inferBookMeta,
  splitTextIntoChapters,
  splitUtf8Records,
} from "../src/lib/formats/ebookGenerator.ts";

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

test("encoding.ts: distinguishes GB18030 simplified, Big5 traditional, and supports manual override", () => {
  // 真实 GBK/GB18030 字节序列：“我们的中文电子书测试，这是一个关于时间与发展的故事。”
  const gbkBytes = Uint8Array.from([
    0xce, 0xd2, 0xc3, 0xc7, 0xb5, 0xc4, 0xd6, 0xd0, 0xce, 0xc4, 0xb5, 0xe7, 0xd7, 0xd3,
    0xca, 0xe9, 0xb2, 0xe2, 0xca, 0xd4, 0xa3, 0xac, 0xd5, 0xe2, 0xca, 0xc7, 0xd2, 0xbb,
    0xb8, 0xf6, 0xb9, 0xd8, 0xd3, 0xda, 0xca, 0xb1, 0xbc, 0xe4, 0xd3, 0xeb, 0xb7, 0xa2,
    0xd5, 0xb9, 0xb5, 0xc4, 0xb9, 0xca, 0xca, 0xc2, 0xa1, 0xa3,
  ]);
  const gbkRes = decodeSmartText(gbkBytes);
  assert.equal(gbkRes.encoding, "GB18030");
  assert.equal(gbkRes.losslessUtf8, false);
  assert.equal(gbkRes.text, "我们的中文电子书测试，这是一个关于时间与发展的故事。");

  // 真实 Big5 字节序列：“我們的是這一個國家的電子書，發後經頭對時會還學為點關開實門。”
  const big5Bytes = Uint8Array.from([
    0xa7, 0xda, 0xad, 0xcc, 0xaa, 0xba, 0xac, 0x4f, 0xb3, 0x6f, 0xa4, 0x40, 0xad, 0xd3,
    0xb0, 0xea, 0xae, 0x61, 0xaa, 0xba, 0xb9, 0x71, 0xa4, 0x6c, 0xae, 0xd1, 0xa1, 0x41,
    0xb5, 0x6f, 0xab, 0xe1, 0xb8, 0x67, 0xc0, 0x59, 0xb9, 0xef, 0xae, 0xc9, 0xb7, 0x7c,
    0xc1, 0xd9, 0xbe, 0xc7, 0xac, 0xb0, 0xc2, 0x49, 0xc3, 0xf6, 0xb6, 0x7d, 0xb9, 0xea,
    0xaa, 0xf9, 0xa1, 0x43,
  ]);
  const big5Res = decodeSmartText(big5Bytes);
  assert.equal(big5Res.encoding, "Big5");
  assert.equal(big5Res.text, "我們的是這一個國家的電子書，發後經頭對時會還學為點關開實門。");

  // 手动覆盖
  assert.equal(decodeBytesWithChoice(big5Bytes, "big5").text, big5Res.text);
  assert.equal(decodeBytesWithChoice(gbkBytes, "gb18030").text, gbkRes.text);
});

test("ebookGenerator.ts: infers metadata, splits chapters across modes, and unwraps hard lines", () => {
  const meta = inferBookMeta("《星际旅人》_作者.txt", "书名：星际旅人\n作者：林海\n\n第一章 出发\n内容");
  assert.equal(meta.title, "星际旅人");
  assert.equal(meta.author, "林海");

  const wrappedNovel =
    "前言简介超过二十个字符用来测试导言保留能力。\n\n" +
    "第一章 初启\n这是一段在老式电子书中经常出现的每行固定长度被强制回车换行的长句\n但是它其实没有结束所以应当被智能合并到一起。\n\n" +
    "第二章 远航\n平稳推进。";
  const smart = splitTextIntoChapters(wrappedNovel, {
    mode: "novel-strict",
    cleanSpaces: true,
    unwrapHardWraps: true,
    maxChapterChars: 16000,
  });
  assert.equal(smart.chapters.length, 3); // 导言 + 2章
  assert.equal(smart.chapters[1].title, "第一章 初启");
  assert.ok(
    smart.chapters[1].paragraphs[0].includes("强制回车换行的长句但是它其实没有结束"),
  );

  // Markdown 模式
  const md = "# 概述\n正文 **加粗**\n\n## 细节\n```ts\nconst a = 1;\n```\n";
  const mdRes = splitTextIntoChapters(md, { mode: "markdown" }, "doc", true);
  assert.equal(mdRes.chapters.length, 2);
  assert.equal(mdRes.chapters[0].title, "概述");

  // 自定义正则（含无效正则容错）
  const bad = splitTextIntoChapters(wrappedNovel, { mode: "custom-regex", customRegex: "[" });
  assert.ok(bad.regexError.length > 0);
  const custom = splitTextIntoChapters("@@A\n一\n@@B\n二", {
    mode: "custom-regex",
    customRegex: "^@@",
  });
  assert.equal(custom.chapters.length, 2);
});

test("ebookGenerator.ts: fast PalmDOC LZ77 & UTF-8 boundary chunking are lossless", () => {
  const sample = "这是用于验证哈希加速压缩和UTF-8四千零九十六字节边界切分的中文测试段落。".repeat(220);
  const bytes = new TextEncoder().encode(sample);
  const chunks = splitUtf8Records(bytes, 4096);
  assert.ok(chunks.length >= 3);

  const restored: Uint8Array[] = [];
  for (const ch of chunks) {
    assert.ok(ch.length <= 4096);
    // 每条记录首字节绝不能是 UTF-8 续字节
    assert.notEqual(ch[0] & 0xc0, 0x80);
    const comp = compressPalmDocFast(ch);
    assert.ok(comp.length < ch.length);
    const decomp = decompressPalmDocLz77(comp);
    assert.deepEqual(decomp, ch);
    restored.push(decomp);
  }
  const merged = new Uint8Array(restored.reduce((s, r) => s + r.length, 0));
  let off = 0;
  for (const r of restored) {
    merged.set(r, off);
    off += r.length;
  }
  assert.equal(new TextDecoder("utf-8", { fatal: true }).decode(merged), sample);
});

test("ebookGenerator.ts: MOBI round-trip preserves metadata, cover, TOC filepos, and zero mojibake across >4KB records", async () => {
  const longPara = "跨越四千零九十六字节记录边界的繁体與简体中文测试：龘靐風雲變幻，稳稳当当。".repeat(120);
  const { chapters } = splitTextIntoChapters(
    `简介段落至少超过二十个字符以便确认导言逻辑。\n\n第一章 启程\n${longPara}\n\n第二章 风暴\n${longPara}\n\n第三章 归途\n圆满结束。`,
    { mode: "novel-strict", cleanSpaces: true },
  );

  const mobi = generateMobiBytes({
    title: "往返测试之书",
    author: "VsM 作者",
    language: "zh-CN",
    chapters,
    includeToc: true,
    firstLineIndent: true,
    compress: true,
    coverBytes: MINI_PNG,
    coverMime: "image/png",
  });

  // 检验关键 Kindle 硬件兼容性字段
  const dv = new DataView(mobi.buffer, mobi.byteOffset, mobi.byteLength);
  const recCount = dv.getUint16(76, false);
  const rec0 = dv.getUint32(78, false);
  assert.equal(dv.getUint32(rec0 + 28, false), 65001); // UTF-8
  assert.equal(dv.getUint32(rec0 + 40, false), 0xffffffff); // orthographic unused
  assert.equal(dv.getUint32(rec0 + 168, false), 0xffffffff); // DRM offset unused
  assert.equal(dv.getUint32(rec0 + 172, false), 0xffffffff); // DRM count unused
  assert.equal(dv.getUint16(rec0 + 242, false), 0); // extra_data_flags = 0

  // 末尾记录必须是 EOF [0xe9, 0x8e, 0x0d, 0x0a]
  const lastOff = dv.getUint32(78 + (recCount - 1) * 8, false);
  assert.deepEqual(Array.from(mobi.subarray(lastOff, lastOff + 4)), [0xe9, 0x8e, 0x0d, 0x0a]);

  // 直接验证项目自身 parseMobiOrAzw3 往返解析
  const parsed = await parseMobiOrAzw3(mobi, "fallback");
  assert.equal(parsed.format, "MOBI");
  assert.equal(parsed.title, "往返测试之书");
  assert.equal(parsed.author, "VsM 作者");
  assert.ok(parsed.chapters.length >= 4); // 封面标题页 + 目录页 + 正文章节

  let allMd = "";
  for (let i = 0; i < parsed.chapters.length; i++) {
    const chMd = await parsed.loadChapterMarkdown(i);
    assert.ok(!chMd.includes("\uFFFD"), `章节 ${i} 不得包含乱码替换符`);
    allMd += "\n" + chMd;
  }
  assert.ok(allMd.includes("第一章 启程"));
  assert.ok(allMd.includes("第二章 风暴"));
  assert.ok(allMd.includes("第三章 归途"));
  assert.ok(allMd.includes("龘靐風雲變幻"));
  assert.ok(allMd.includes("圆满结束。"));
  parsed.dispose();
});

test("ebookGenerator.ts: EPUB round-trip keeps uncompressed first mimetype entry and parses cleanly", async () => {
  const { chapters } = splitTextIntoChapters(
    "# 第一章 起点\n\n这是 **加粗** 正文与 `code` 示例。\n\n## 第二章 终点\n\n顺利完成。",
    { mode: "markdown" },
    "测试书",
    true,
  );
  const epub = await generateEpubBytes({
    title: "EPUB 往返样本",
    author: "作者乙",
    language: "zh-CN",
    chapters,
    firstLineIndent: true,
    coverBytes: MINI_PNG,
    coverMime: "image/png",
  });

  // 校验第 1 个 ZIP 本地文件头必须是 STORE (0) mimetype
  const dv = new DataView(epub.buffer, epub.byteOffset, epub.byteLength);
  assert.equal(dv.getUint32(0, true), 0x04034b50);
  assert.equal(dv.getUint16(8, true), 0); // STORE
  const nameLen = dv.getUint16(26, true);
  assert.equal(new TextDecoder().decode(epub.subarray(30, 30 + nameLen)), "mimetype");
  const zip = openZip(epub);
  assert.equal(await zip.extractText("mimetype"), "application/epub+zip");
  assert.ok(zip.has("OEBPS/nav.xhtml"));
  assert.ok(zip.has("OEBPS/toc.ncx"));

  // 直接用项目自身 parseEpub 往返解析
  const parsed = await parseEpub(epub, "fallback");
  assert.equal(parsed.format, "EPUB");
  assert.equal(parsed.title, "EPUB 往返样本");
  assert.equal(parsed.author, "作者乙");
  assert.equal(parsed.chapters.length, 3); // 封面页 + 2章
  const ch1 = await parsed.loadChapterMarkdown(1);
  assert.ok(ch1.includes("**加粗**"));
  assert.ok(ch1.includes("`code`"));
  const ch2 = await parsed.loadChapterMarkdown(2);
  assert.ok(ch2.includes("顺利完成。"));
  parsed.dispose();
});
