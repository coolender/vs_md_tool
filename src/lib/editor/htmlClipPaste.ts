/**
 * 剪贴板 text/html 智能剪藏转换器（按需 dynamic import 懒加载，绝不进入首屏 modulepreload）。
 * 支持网页/飞书/语雀/ChatGPT/Excel 表格、标题、代码块、任务清单与 KaTeX/MathJax 公式无损还原。
 */

import { htmlToCleanMarkdown } from "../formats/xmlHelper.ts";
import { formatMarkdownTableLines } from "./tableHelper.ts";

const RICH_HTML_RE =
  /<(?:table|thead|tbody|tr|td|th|h[1-6]|pre|ul|ol|blockquote|math|mjx-container|strong|b|em|i|mark|del|s|a)\b|class\s*=\s*["'][^"']*(?:katex|mathjax|mjx-|formula)[^"']*["']|data-(?:latex|tex|formula)\s*=|type\s*=\s*["']math\/tex/i;

/** 判定是否应将剪贴板 text/html 转换为 Markdown（排除 VS Code 纯代码复制等噪声） */
export function shouldConvertClipboardHtml(
  html: string,
  _plainText: string,
  types?: readonly string[],
): boolean {
  if (!html || !html.trim()) return false;
  if (types?.some((t) => t.toLowerCase().includes("vscode-editor-data"))) {
    return false;
  }
  return RICH_HTML_RE.test(html);
}

/** 预处理剪贴板 HTML（剥离 Excel Fragment 注释、转换 <script type="math/tex"> 等） */
function preprocessClipboardHtml(rawHtml: string): string {
  let s = rawHtml
    .replace(/<!--\s*StartFragment\s*-->/gi, "")
    .replace(/<!--\s*EndFragment\s*-->/gi, "")
    // 清理 ChatGPT 常见代码块顶部 Copy code 按钮节点
    .replace(/<button\b[^>]*>[\s\S]*?<\/button>/gi, "");

  // MathJax 旧版 <script type="math/tex"> 转为 <math><annotation encoding="application/x-tex">
  s = s.replace(
    /<script\b[^>]*type=["']math\/tex(?:;\s*mode=(display))?["'][^>]*>([\s\S]*?)<\/script>/gi,
    (_full, mode: string | undefined, tex: string) => {
      const displayAttr = mode ? ' display="block"' : "";
      const escaped = tex.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
      return `<math${displayAttr}><annotation encoding="application/x-tex">${escaped}</annotation></math>`;
    },
  );
  return s;
}

/** 对转换后的 Markdown 中的所有表格块自动对齐管道符 */
function alignTablesInMarkdown(md: string): string {
  const lines = md.split(/\r?\n/);
  const out: string[] = [];
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const fm = line.match(/^\s*(`{3,}|~{3,})/);
    if (fm) {
      const mk = fm[1];
      if (!inFence) {
        inFence = true;
        fenceChar = mk[0];
        fenceLen = mk.length;
      } else if (mk[0] === fenceChar && mk.length >= fenceLen && line.trim() === mk) {
        inFence = false;
        fenceChar = "";
        fenceLen = 0;
      }
      out.push(line);
      i++;
      continue;
    }

    if (!inFence && /^\s*\|.*\|\s*$/.test(line)) {
      const tableBuf: string[] = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i])) {
        tableBuf.push(lines[i]);
        i++;
      }
      if (tableBuf.length >= 2) {
        out.push(...formatMarkdownTableLines(tableBuf));
      } else {
        out.push(...tableBuf);
      }
      continue;
    }

    out.push(line);
    i++;
  }

  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** 将剪贴板 text/html 智能剪藏为排版整洁、表格对齐的 Markdown */
export async function convertClipboardHtmlToMarkdown(rawHtml: string): Promise<string> {
  const cleaned = preprocessClipboardHtml(rawHtml);
  const md = await htmlToCleanMarkdown(cleaned);
  return alignTablesInMarkdown(md);
}
