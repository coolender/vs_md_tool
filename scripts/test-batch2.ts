/**
 * 第 2 批单元测试：TTS 队列/睡眠定时/断点续听/双句预取、Mermaid 缓存、
 * Block-DOM 增量 Diff、Markdown 表格跳格对齐、HTML/Excel/KaTeX 智能剪藏与多级目录树模型。
 * 运行方式：node --test scripts/test-batch2.ts
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  cleanTextForSpeech,
  computeSleepDeadline,
  extractSpeakableFromMarkdown,
  formatSleepCountdown,
  getSleepRemainingSec,
  getTtsBreakpointFromMap,
  normalizeTtsDocKey,
  upsertTtsBreakpoint,
  type TtsBreakpointEntry,
} from "../src/lib/persona/ttsReader.ts";
import { DualPrefetchBuffer } from "../src/lib/persona/ttsPrefetch.ts";
import {
  MermaidSvgCache,
  computeMermaidCacheKey,
  normalizeBlockHtmlForDiff,
  planBlockDiff,
} from "../src/lib/markdown/blockDiff.ts";
import {
  displayWidth,
  findTableBlockAtLine,
  formatMarkdownTableLines,
  navigateAndFormatTable,
  splitTableCells,
} from "../src/lib/editor/tableHelper.ts";
import {
  convertClipboardHtmlToMarkdown,
  shouldConvertClipboardHtml,
} from "../src/lib/editor/htmlClipPaste.ts";
import {
  ancestorDirsBetween,
  flattenVisibleTree,
  isPathInsideDir,
  normalizeTreePath,
  type TreeDirEntry,
} from "../src/lib/sidebar/fileTreeModel.ts";

/* ============================ 1. TTS 状态/断点/睡眠/双句预取 ============================ */

test("TTS: cleanTextForSpeech & extractSpeakableFromMarkdown skip fences and frontmatter", () => {
  const md = [
    "---",
    "title: 测试",
    "---",
    "# 第一章 导言",
    "公式为 $\\frac{a}{b}$ 且 [[笔记A|别名A]]。",
    "```ts",
    "const hidden = 42;",
    "```",
    "- [x] 完成第二句",
  ].join("\n");

  const segs = extractSpeakableFromMarkdown(md);
  assert.equal(segs.length, 3);
  assert.equal(segs[0], "第一章 导言");
  assert.match(segs[1], /a 除以 b/);
  assert.match(segs[1], /别名A/);
  assert.ok(!segs.some((s) => s.includes("hidden")));
  assert.equal(segs[2], "完成第二句");
  assert.equal(cleanTextForSpeech("![pic](a.png) **重点**"), "重点");
});

test("TTS: sleep timer deadline & countdown formatting", () => {
  const now = 1_000_000;
  assert.equal(computeSleepDeadline("off", now), null);
  assert.equal(computeSleepDeadline("chapter", now), null);
  const d15 = computeSleepDeadline("15m", now);
  assert.equal(d15, now + 900_000);
  assert.equal(getSleepRemainingSec(d15, now + 20_500), 880);
  assert.equal(getSleepRemainingSec(d15, now + 950_000), 0);
  assert.equal(formatSleepCountdown(125), "02:05");
  assert.equal(formatSleepCountdown(0), "00:00");
});

test("TTS: breakpoint map normalizes paths, checks chapters, and trims LRU", () => {
  let map: Record<string, TtsBreakpointEntry> = {};
  assert.equal(normalizeTtsDocKey("C:\\Books\\Demo.epub"), "c:/books/demo.epub");

  map = upsertTtsBreakpoint(
    map,
    {
      docPath: "C:\\Books\\Demo.epub",
      chapterIndex: 2,
      segmentIndex: 7,
      totalSegments: 20,
      snippet: "测试句子",
      updatedAt: 100,
    },
    2,
  );
  assert.equal(getTtsBreakpointFromMap(map, "c:/books/demo.epub", 2)?.segmentIndex, 7);
  assert.equal(getTtsBreakpointFromMap(map, "c:/books/demo.epub", 1), null);

  map = upsertTtsBreakpoint(
    map,
    {
      docPath: "D:/n1.md",
      chapterIndex: -1,
      segmentIndex: 3,
      totalSegments: 10,
      snippet: "n1",
      updatedAt: 200,
    },
    2,
  );
  map = upsertTtsBreakpoint(
    map,
    {
      docPath: "D:/n2.md",
      chapterIndex: -1,
      segmentIndex: 4,
      totalSegments: 10,
      snippet: "n2",
      updatedAt: 300,
    },
    2,
  );
  assert.equal(Object.keys(map).length, 2);
  assert.equal(getTtsBreakpointFromMap(map, "C:/Books/Demo.epub", 2), null);
  assert.equal(getTtsBreakpointFromMap(map, "D:/n1.md", -1)?.segmentIndex, 3);
  assert.equal(getTtsBreakpointFromMap(map, "D:/n2.md", -1)?.segmentIndex, 4);
});

test("TTS: DualPrefetchBuffer prefetches N+1, deduplicates requests, and evicts cleanly", async () => {
  const fetched: number[] = [];
  const evicted: string[] = [];
  const buf = new DualPrefetchBuffer<string>({
    maxEntries: 2,
    fetcher: async (idx) => {
      fetched.push(idx);
      await new Promise((r) => setTimeout(r, 10));
      return `audio-${idx}`;
    },
    onEvict: (item) => evicted.push(item),
  });

  const a0 = await buf.playWithNextPrefetch(0, 4);
  assert.equal(a0, "audio-0");
  // 给后台预取的 N+1 完成一点时间
  await new Promise((r) => setTimeout(r, 25));
  assert.deepEqual(fetched, [0, 1]);

  // 播放第 1 句应直接命中预取缓存，不再重复拉取 1，同时预取 2
  const a1 = await buf.playWithNextPrefetch(1, 4);
  assert.equal(a1, "audio-1");
  await new Promise((r) => setTimeout(r, 25));
  assert.deepEqual(fetched, [0, 1, 2]);
  assert.ok(evicted.includes("audio-0"));

  buf.clear();
  assert.equal(buf.size, 0);
  assert.ok(evicted.includes("audio-1"));
  assert.ok(evicted.includes("audio-2"));
});

/* ============================ 2. Mermaid 缓存 & Block-DOM Diff ============================ */

test("MermaidSvgCache distinguishes themes and enforces LRU limit", () => {
  const kLight = computeMermaidCacheKey("graph TD; A-->B;", "light");
  const kDark = computeMermaidCacheKey("graph TD; A-->B;", "dark");
  assert.notEqual(kLight, kDark);

  const cache = new MermaidSvgCache(8);
  for (let i = 0; i < 10; i++) {
    cache.set(`graph TD; A-->B${i};`, "light", `<svg id="s${i}"></svg>`);
  }
  assert.equal(cache.size, 8);
  assert.equal(cache.get("graph TD; A-->B0;", "light"), null);
  assert.equal(cache.get("graph TD; A-->B9;", "light"), '<svg id="s9"></svg>');
  assert.equal(cache.get("graph TD; A-->B9;", "dark"), null);
});

test("BlockDiff reuses shifted data-line blocks and detects mermaid theme changes", () => {
  const oldSigs = [
    normalizeBlockHtmlForDiff('<p data-line="0">第一段</p>', "light"),
    normalizeBlockHtmlForDiff('<p data-line="2">第二段</p>', "light"),
    normalizeBlockHtmlForDiff('<div class="mermaid" data-line="4" data-source="A-->B">A-->B</div>', "light"),
  ];
  // 顶部插入一段，后续两块内容未变但 data-line 顺延 +2
  const newSigs = [
    normalizeBlockHtmlForDiff('<p data-line="0">新增段落</p>', "light"),
    normalizeBlockHtmlForDiff('<p data-line="2">第一段</p>', "light"),
    normalizeBlockHtmlForDiff('<p data-line="4">第二段</p>', "light"),
    normalizeBlockHtmlForDiff('<div class="mermaid" data-line="6" data-source="A-->B">A-->B</div>', "light"),
  ];

  const plan = planBlockDiff(oldSigs, newSigs);
  assert.equal(plan.changed, true);
  assert.deepEqual(plan.removedOldIndices, []);
  assert.deepEqual(plan.reuseOldIndex, [-1, 0, 1, 2]);
  assert.deepEqual(plan.syncLine, [false, true, true, true]);

  // 仅切换主题：mermaid 块不得复用旧主题节点
  const darkSigs = [
    oldSigs[0],
    oldSigs[1],
    normalizeBlockHtmlForDiff('<div class="mermaid" data-line="4" data-source="A-->B">A-->B</div>', "dark"),
  ];
  const themePlan = planBlockDiff(oldSigs, darkSigs);
  assert.deepEqual(themePlan.reuseOldIndex, [0, 1, -1]);
  assert.deepEqual(themePlan.removedOldIndices, [2]);
});

/* ============================ 3. Markdown 表格跳格与 CJK 对齐 ============================ */

test("TableHelper handles CJK width, escaped pipes, inline code pipes, and Tab navigation", () => {
  assert.equal(displayWidth("中文"), 4);
  assert.equal(displayWidth("ab中"), 4);

  const cells = splitTableCells("| 名称 | 类型 | 备注 |");
  assert.deepEqual(cells, ["名称", "类型", "备注"]);

  const tricky = splitTableCells("| TS 联合 | `string \\| number` | a \\| b |");
  assert.equal(tricky.length, 3);
  assert.equal(tricky[1], "`string \\| number`");
  assert.equal(tricky[2], "a \\| b");

  const formatted = formatMarkdownTableLines([
    "| 姓名 | 分数 | 评价 |",
    "| :--- | :---: | ---: |",
    "| 张三 | 98 | good |",
  ]);
  assert.equal(displayWidth(formatted[0]), displayWidth(formatted[1]));
  assert.equal(displayWidth(formatted[1]), displayWidth(formatted[2]));
  assert.match(formatted[1], /:\s*-+:\s*\|/);

  const docText = ["前文", "| A | B |", "| --- | --- |", "| 1 | 2 |", "后文"].join("\n");
  const block = findTableBlockAtLine(docText.split("\n"), 1);
  assert.deepEqual(block, { startLine: 1, endLine: 3 });

  // 在表头最后一格 B 按 Tab -> 自动跳过分隔行跳到下一行数据格 "1"
  const bOffset = docText.indexOf("B");
  const tabNext = navigateAndFormatTable(docText, bOffset, 1)!;
  assert.ok(tabNext);
  assert.equal(tabNext.insert.slice(tabNext.anchor - tabNext.from, tabNext.head - tabNext.from), "1");

  // 在数据行第一格 "1" 按 Shift+Tab -> 自动跳过分隔行回到表头格 "B"
  const oneOffset = docText.indexOf("1");
  const tabPrev = navigateAndFormatTable(docText, oneOffset, -1)!;
  assert.ok(tabPrev);
  assert.equal(tabPrev.insert.slice(tabPrev.anchor - tabPrev.from, tabPrev.head - tabPrev.from), "B");

  // 在末行末格 "2" 按 Tab -> 自动在末尾追加空数据行并聚焦首格
  const twoOffset = docText.indexOf("2");
  const tabAppend = navigateAndFormatTable(docText, twoOffset, 1)!;
  assert.ok(tabAppend);
  assert.equal(tabAppend.insert.split("\n").length, 4);
});

/* ============================ 4. HTML / Excel / KaTeX 智能剪藏 ============================ */

test("Smart HTML clipboard paste converts tables, strips Copy code, deduplicates KaTeX, and skips VS Code", async () => {
  assert.equal(
    shouldConvertClipboardHtml("<table><tr><td>A</td></tr></table>", "A", ["text/html", "vscode-editor-data"]),
    false,
  );
  assert.equal(shouldConvertClipboardHtml("<span>plain</span>", "plain", ["text/html"]), false);

  const excelHtml = `<!--StartFragment--><table><tr><th>指标</th><th>2026</th></tr><tr><td>营收</td><td>128亿</td></tr></table><!--EndFragment-->`;
  const excelMd = await convertClipboardHtmlToMarkdown(excelHtml);
  assert.match(excelMd, /\| 指标\s+\| 2026\s+\|/);
  assert.match(excelMd, /\| 营收\s+\| 128亿 \|/);

  const chatGptHtml = `
    <h2>推导结论</h2>
    <p>能量公式：<span class="katex"><span class="katex-mathml"><math><semantics><annotation encoding="application/x-tex">E = mc^2</annotation></semantics></math></span><span class="katex-html" aria-hidden="true">E=mc2重复字形</span></span></p>
    <p>行内属性公式：<span data-latex="a^2 + b^2 = c^2">ignored</span></p>
    <ul><li><input type="checkbox" checked /> 已核对步骤</li><li><input type="checkbox" /> 待复查</li></ul>
    <pre><div class="header"><span>python</span><button>Copy code</button></div><code class="language-python">print("ok")\n</code></pre>
  `;
  const md = await convertClipboardHtmlToMarkdown(chatGptHtml);
  assert.match(md, /^## 推导结论/m);
  assert.match(md, /\$E = mc\^2\$/);
  assert.ok(!md.includes("重复字形"));
  assert.match(md, /\$a\^2 \+ b\^2 = c\^2\$/);
  assert.match(md, /- \[x\] 已核对步骤/);
  assert.match(md, /- \[ \] 待复查/);
  assert.match(md, /```python\nprint\("ok"\)\n```/);
  assert.ok(!md.includes("Copy code"));
});

/* ============================ 5. 可折叠多级目录树模型 ============================ */

test("FileTree model keeps root stable, computes ancestors, and flattens expanded/filtered nodes", () => {
  const root = "D:\\Notes";
  assert.equal(isPathInsideDir("D:\\Notes\\sub\\a.md", root), true);
  assert.equal(isPathInsideDir("D:\\NotesOther\\a.md", root), false);
  assert.deepEqual(ancestorDirsBetween(root, "D:\\Notes\\sub\\deep\\a.md"), [
    "D:\\Notes\\sub",
    "D:\\Notes\\sub\\deep",
  ]);

  const childrenMap: Record<string, TreeDirEntry[]> = {
    [normalizeTreePath(root)]: [
      { name: "sub", isDir: true, size: 0 },
      { name: "index.md", isDir: false, size: 120 },
      { name: "app.ts", isDir: false, size: 300 },
    ],
    [normalizeTreePath("D:\\Notes\\sub")]: [
      { name: "guide.md", isDir: false, size: 80 },
      { name: "secret.bin", isDir: false, size: 10 },
    ],
  };

  const isDoc = (n: string) => n.endsWith(".md");
  const isCode = (n: string) => n.endsWith(".ts");

  const collapsed = flattenVisibleTree({
    root,
    childrenMap,
    expandedSet: new Set(),
    loadingSet: new Set(),
    showCodeFiles: false,
    filterQuery: "",
    isDocName: isDoc,
    isCodeName: isCode,
  });
  assert.deepEqual(
    collapsed.map((n) => `${n.depth}:${n.name}`),
    ["0:sub", "0:index.md"],
  );

  const expanded = flattenVisibleTree({
    root,
    childrenMap,
    expandedSet: new Set([normalizeTreePath("D:\\Notes\\sub")]),
    loadingSet: new Set(),
    showCodeFiles: true,
    filterQuery: "",
    isDocName: isDoc,
    isCodeName: isCode,
  });
  assert.deepEqual(
    expanded.map((n) => `${n.depth}:${n.name}`),
    ["0:sub", "1:guide.md", "0:index.md", "0:app.ts"],
  );

  const filtered = flattenVisibleTree({
    root,
    childrenMap,
    expandedSet: new Set(),
    loadingSet: new Set(),
    showCodeFiles: true,
    filterQuery: "guide",
    isDocName: isDoc,
    isCodeName: isCode,
  });
  assert.deepEqual(
    filtered.map((n) => `${n.depth}:${n.name}`),
    ["0:sub", "1:guide.md"],
  );
});
