/**
 * 文档格式元数据与识别（无重依赖，允许主包同步引入）。
 */

export type DocFormatKind = "markdown" | "readonly-ir" | "ebook" | "pdf";

export const MARKDOWN_EXTS = ["md", "markdown", "mdx"] as const;
export const TXT_EXTS = ["txt"] as const;
export const EBOOK_EXTS = ["epub", "mobi", "azw3", "fb2"] as const;
export const OFFICE_DATA_EXTS = ["ipynb", "csv", "tsv", "jsonl", "docx", "html", "htm"] as const;
export const PDF_EXTS = ["pdf"] as const;

export const ALL_DOC_EXTS = [
  ...MARKDOWN_EXTS,
  ...TXT_EXTS,
  ...EBOOK_EXTS,
  ...OFFICE_DATA_EXTS,
  ...PDF_EXTS,
] as const;

export const FILE_TREE_DOC_EXTS = [
  ...MARKDOWN_EXTS,
  ...TXT_EXTS,
  ...EBOOK_EXTS,
  "ipynb",
  "csv",
  "tsv",
  "jsonl",
  "docx",
  ...PDF_EXTS,
] as const;

export const OPEN_DOC_FILTERS = [
  { name: "All Supported Documents", extensions: [...ALL_DOC_EXTS] },
  { name: "Markdown", extensions: [...MARKDOWN_EXTS, ...TXT_EXTS] },
  { name: "E-Books", extensions: [...EBOOK_EXTS, ...TXT_EXTS] },
  { name: "Data & Office", extensions: [...OFFICE_DATA_EXTS] },
  { name: "PDF", extensions: [...PDF_EXTS] },
];

export const OPEN_ACCEPT_ATTR =
  ALL_DOC_EXTS.map((ext) => `.${ext}`).join(",") + ",text/markdown,text/plain,application/pdf";

const MARKDOWN_SET = new Set<string>(MARKDOWN_EXTS);
const TXT_SET = new Set<string>(TXT_EXTS);
const EBOOK_SET = new Set<string>(EBOOK_EXTS);
const OFFICE_DATA_SET = new Set<string>(OFFICE_DATA_EXTS);
const PDF_SET = new Set<string>(PDF_EXTS);
const ALL_DOC_SET = new Set<string>(ALL_DOC_EXTS);
const FILE_TREE_DOC_SET = new Set<string>(FILE_TREE_DOC_EXTS);

export function getFileExt(pathOrName: string): string {
  const clean = pathOrName.split(/[?#]/)[0].trim();
  const base = clean.split(/[\\/]/).pop() ?? clean;
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return "";
  return base.slice(dot + 1).toLowerCase();
}

export function isMarkdownPath(pathOrName: string): boolean {
  return MARKDOWN_SET.has(getFileExt(pathOrName));
}

export function isTxtPath(pathOrName: string): boolean {
  return TXT_SET.has(getFileExt(pathOrName));
}

export function isEbookPath(pathOrName: string): boolean {
  return EBOOK_SET.has(getFileExt(pathOrName));
}

export function isOfficeDataPath(pathOrName: string): boolean {
  return OFFICE_DATA_SET.has(getFileExt(pathOrName));
}

export function isPdfPath(pathOrName: string): boolean {
  return PDF_SET.has(getFileExt(pathOrName));
}

export function isSupportedDocPath(pathOrName: string): boolean {
  return ALL_DOC_SET.has(getFileExt(pathOrName));
}

/** 文件树默认展示并按文档打开的格式（排除 .html/.htm 以免干扰代码仓库预览） */
export function isFileTreeDocPath(name: string): boolean {
  return FILE_TREE_DOC_SET.has(getFileExt(name));
}

export function getFormatIcon(pathOrName: string): string {
  const ext = getFileExt(pathOrName);
  if (MARKDOWN_SET.has(ext)) return "📝";
  if (EBOOK_SET.has(ext)) return "📖";
  if (ext === "pdf") return "📕";
  if (ext === "docx") return "📘";
  if (ext === "csv" || ext === "tsv" || ext === "jsonl" || ext === "ipynb") return "📊";
  if (ext === "html" || ext === "htm") return "🌐";
  return "📄";
}

export function getFormatBadge(pathOrName: string): string {
  const ext = getFileExt(pathOrName);
  switch (ext) {
    case "epub":
      return "EPUB";
    case "mobi":
      return "MOBI";
    case "azw3":
      return "AZW3";
    case "fb2":
      return "FB2";
    case "pdf":
      return "PDF";
    case "docx":
      return "Word .docx";
    case "ipynb":
      return "Jupyter .ipynb";
    case "csv":
      return "CSV 表格";
    case "tsv":
      return "TSV 表格";
    case "jsonl":
      return "JSONL";
    case "html":
    case "htm":
      return "HTML 净版";
    case "txt":
      return "TXT";
    default:
      return ext ? ext.toUpperCase() : "MD";
  }
}

export function stripFileExt(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
}
