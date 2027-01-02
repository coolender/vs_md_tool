/**
 * 统一电子书抽象接口 + 纯文本长篇小说/书籍智能分章解析器。
 */

export interface EbookChapter {
  id: string;
  title: string;
  level: number;
}

export interface ParsedEbook {
  format: string;
  title: string;
  author?: string;
  encoding?: string;
  chapters: EbookChapter[];
  loadChapterMarkdown(index: number): Promise<string>;
  dispose(): void;
}

const CHAPTER_HEAD_RE =
  /^(?:第[零一二三四五六七八九十百千万两〇0-9]+[章回节卷集部篇话](?:[\s:：、.\-—·].*)?|(?:序章|序言|序幕|楔子|引子|前言|自序|导读|尾声|后记|番外|附录|结语|跋)(?:[\s:：、.\-—·].*)?|(?:Chapter|Part|Book|Volume|Section|Prologue|Epilogue|Preface)\s+(?:[0-9]+|[IVXLCDM]+)?(?:[\s:：.\-—].*)?)$/i;

const MIN_TXT_CHAPTERS_FOR_BOOK = 3;
const MIN_TXT_LEN_WITH_CHAPTERS = 20_000;
const MIN_TXT_LEN_FORCE_CHUNK = 120_000;
const FALLBACK_CHUNK_CHARS = 12_000;

export function detectTxtChapters(text: string): { title: string; start: number }[] {
  const normalized = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = normalized.split("\n");
  const hits: { title: string; start: number }[] = [];
  let offset = 0;

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();
    if (trimmed.length >= 2 && trimmed.length <= 72 && CHAPTER_HEAD_RE.test(trimmed)) {
      // 避免把正文里的普通句末句子误判成章节（标题通常不以句号/问号/叹号结尾且长度克制）
      const prevEmpty = i === 0 || lines[i - 1].trim() === "";
      const nextEmpty = i === lines.length - 1 || lines[i + 1].trim() === "";
      const endsWithSentencePunct = /[。！？…”』」]$/.test(trimmed);
      if (!endsWithSentencePunct && (prevEmpty || nextEmpty || trimmed.length <= 36)) {
        hits.push({ title: trimmed, start: offset });
      }
    }
    offset += rawLine.length + 1;
  }

  return hits;
}

/** 判断一段 .txt 是否应该按分页电子书打开 */
export function shouldOpenTxtAsEbook(text: string): boolean {
  if (text.length >= MIN_TXT_LEN_FORCE_CHUNK) return true;
  if (text.length >= MIN_TXT_LEN_WITH_CHAPTERS) {
    return detectTxtChapters(text).length >= MIN_TXT_CHAPTERS_FOR_BOOK;
  }
  return false;
}

/** 将纯文本小说段落规范化为舒适的 Markdown 段落 */
export function normalizePlainTextToMarkdown(title: string, body: string): string {
  const lines = body
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n");

  const paras: string[] = [];
  for (const raw of lines) {
    const cleaned = raw.replace(/^[\u3000 \t]+/, "").trimEnd();
    if (!cleaned.trim()) continue;
    paras.push(cleaned);
  }

  const head = title.trim() ? `# ${title.trim()}\n\n` : "";
  return head + paras.join("\n\n");
}

/** 解析长篇 .txt 电子书（支持章节正则识别 + 无章节长书按段自动切分） */
export function parseTxtEbook(
  text: string,
  fileName: string,
  encoding = "UTF-8",
): ParsedEbook {
  const norm = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const title = fileName.replace(/\.[^.]+$/, "") || "TXT 书籍";
  const detected = detectTxtChapters(norm);

  const ranges: { title: string; start: number; end: number }[] = [];

  if (detected.length >= MIN_TXT_CHAPTERS_FOR_BOOK) {
    const preamble = norm.slice(0, detected[0].start).trim();
    if (preamble.length >= 20) {
      ranges.push({ title: "导言 / 简介", start: 0, end: detected[0].start });
    }
    for (let i = 0; i < detected.length; i++) {
      const start = detected[i].start;
      const end = i + 1 < detected.length ? detected[i + 1].start : norm.length;
      ranges.push({ title: detected[i].title, start, end });
    }
  } else {
    // 按 ~12,000 字在换行边界切分
    let pos = 0;
    let sec = 1;
    while (pos < norm.length) {
      let end = Math.min(norm.length, pos + FALLBACK_CHUNK_CHARS);
      if (end < norm.length) {
        const nl = norm.indexOf("\n", end);
        if (nl >= 0 && nl - end < 800) {
          end = nl + 1;
        }
      }
      ranges.push({ title: `第 ${sec++} 节`, start: pos, end });
      pos = end;
    }
  }

  if (ranges.length === 0) {
    ranges.push({ title, start: 0, end: norm.length });
  }

  const chapters: EbookChapter[] = ranges.map((r, idx) => ({
    id: `ebook-ch-${idx}`,
    title: r.title,
    level: 1,
  }));

  return {
    format: encoding && encoding !== "UTF-8" ? `TXT · ${encoding}` : "TXT",
    title,
    encoding,
    chapters,
    async loadChapterMarkdown(index: number) {
      const clamped = Math.max(0, Math.min(ranges.length - 1, index));
      const r = ranges[clamped];
      const rawSlice = norm.slice(r.start, r.end).trim();
      // 如果切片第一行本身就是章节标题，避免重复输出两遍
      const firstNl = rawSlice.indexOf("\n");
      const firstLine = firstNl >= 0 ? rawSlice.slice(0, firstNl).trim() : rawSlice;
      const body =
        detected.length >= MIN_TXT_CHAPTERS_FOR_BOOK && firstLine === r.title
          ? firstNl >= 0
            ? rawSlice.slice(firstNl + 1).trim()
            : ""
          : rawSlice;
      return normalizePlainTextToMarkdown(r.title, body);
    },
    dispose() {
      /* 纯文本无 Blob 资源 */
    },
  };
}
