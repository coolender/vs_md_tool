/**
 * 导出 HTML：把当前文档渲染成独立可分享的 HTML 文件。
 *
 * 策略：取已渲染的 prose HTML，内联必要的 CSS（tokens + prose 子集），
 * 加上 <meta charset> 和 viewport，写成一个 .html 文件。
 * 代码高亮（Shiki）已自带内联 style，KaTeX/Mermaid 在导出时降级：
 *   - KaTeX：保留 HTML 结构，内联 KaTeX 样式（从已加载的 <style> 取）
 *   - Mermaid：导出为内联 SVG（若已渲染）或源码块
 */
import { get } from "svelte/store";
import { renderHtml } from "./render.ts";
import { theme } from "../theme/theme.ts";
import { isMobile, isTauri, saveAsFile } from "../tauri/fs.ts";
import { creatorProfile, type CreatorProfile } from "../monetize/profile.ts";
import { buildHtmlLandingBrandSection } from "../monetize/paywallAndWechat.ts";

/** 抓取当前文档已渲染的 prose 容器 HTML（保留已渲染的 Mermaid SVG 与 Shiki 样式，清理交互工具条与查找高亮） */
export async function captureProseHtml(
  src: string,
  renderedContainer?: HTMLElement | null,
): Promise<string> {
  if (renderedContainer && renderedContainer.innerHTML.trim()) {
    const clone = renderedContainer.cloneNode(true) as HTMLElement;
    clone
      .querySelectorAll(".code-toolbar, .mermaid-fix-btn, .mermaid-ai-edit-btn, .vsm-sidecar-pin")
      .forEach((el) => el.remove());
    clone.querySelectorAll("mark.preview-find-hit, mark.vsm-overlay-hl").forEach((m) => {
      const parent = m.parentNode;
      if (!parent) return;
      while (m.firstChild) parent.insertBefore(m.firstChild, m);
      parent.removeChild(m);
      parent.normalize();
    });
    // 尝试将本地 asset 协议图片内联为 Base64，保证导出的 HTML 离线可用
    const imgs = Array.from(clone.querySelectorAll<HTMLImageElement>("img"));
    for (const img of imgs) {
      const s = img.getAttribute("src") ?? "";
      if (!/^(https?:\/\/asset\.localhost|asset:)/i.test(s)) continue;
      try {
        const res = await fetch(s);
        if (!res.ok) continue;
        const blob = await res.blob();
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result ?? ""));
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(blob);
        });
        if (dataUrl) img.src = dataUrl;
      } catch {
        /* 转换失败保留原 src */
      }
    }
    return clone.innerHTML;
  }
  return renderHtml(src);
}

/** 收集 KaTeX 样式（若已加载） */
function collectKatexCss(): string {
  if (typeof document === "undefined") return "";
  // KaTeX 的样式表 link/style
  const out: string[] = [];
  document
    .querySelectorAll('link[rel="stylesheet"][href*="katex"]')
    .forEach((n) => out.push(`@import url("${(n as HTMLLinkElement).href}");`));
  document
    .querySelectorAll("style")
    .forEach((n) => {
      const t = n.textContent ?? "";
      if (t.includes("katex") || t.includes(".katex")) out.push(t);
    });
  return out.join("\n");
}

/** 内联的导出用 CSS：tokens（亮/暗）+ prose 子集 + 阅读区容器 */
function inlineCss(): string {
  const isDark = theme.resolved === "dark";
  // 直接复用应用运行时的 CSS 变量定义，保证视觉一致
  const rootVars = isDark
    ? `:root{--bg:#0d1117;--fg:#e6edf3;--reading-fg:#e6edf3;--reading-bg:#0d1117;--code-bg:#161b22;--code-fg:#e6edf3;--accent:#58a6ff;--border:#30363d;--border-soft:#21262d;--mark-bg:rgba(250,204,21,0.28);--mark-fg:#fef08a;}`
    : `:root{--bg:#ffffff;--fg:#1f2328;--reading-fg:#1f2328;--reading-bg:#ffffff;--code-bg:#f6f8fa;--code-fg:#1f2328;--accent:#0969da;--border:#d0d7de;--border-soft:#e6e8eb;--mark-bg:#fff3a3;--mark-fg:inherit;}`;

  return `${rootVars}
body{margin:0;background:var(--reading-bg);color:var(--reading-fg);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",system-ui,sans-serif;font-size:16px;line-height:1.7;}
.reading-col{max-width:780px;margin:0 auto;padding:2rem 1rem 4rem;}
.prose{color:var(--reading-fg);word-wrap:break-word;}
.prose h1,.prose h2,.prose h3,.prose h4,.prose h5,.prose h6{margin:1.8em 0 .6em;font-weight:600;line-height:1.25;}
.prose h1{font-size:1.9em;padding-bottom:.3em;border-bottom:1px solid var(--border-soft);}
.prose h2{font-size:1.5em;padding-bottom:.3em;border-bottom:1px solid var(--border-soft);}
.prose h3{font-size:1.25em;}
.prose p{margin:0 0 1em;}
.prose a{color:var(--accent);text-decoration:none;}
.prose a:hover{text-decoration:underline;}
.prose code{font-family:var(--font-mono,ui-monospace,Consolas,monospace);background:var(--code-bg);color:var(--code-fg);padding:.15em .35em;border-radius:3px;font-size:.9em;}
.prose pre{background:var(--code-bg);color:var(--code-fg);padding:1em;overflow:auto;border-radius:6px;margin:0 0 1em;}
.prose pre code{background:none;padding:0;font-size:.9em;}
.prose blockquote{margin:0 0 1em;padding:0 1em;color:var(--fg-soft,#656d76);border-left:.25em solid var(--border-soft);}
.prose ul,.prose ol{margin:0 0 1em;padding-left:2em;}
.prose li{margin:.25em 0;}
.prose img{max-width:100%;}
.prose table{border-collapse:collapse;margin:0 0 1em;display:block;overflow:auto;}
.prose th,.prose td{border:1px solid var(--border);padding:.4em .8em;}
.prose th{background:var(--code-bg);font-weight:600;}
.prose hr{border:none;border-top:2px solid var(--border-soft);margin:2em 0;}
.prose mark{background:var(--mark-bg);color:var(--mark-fg);padding:.08em .25em;border-radius:4px;}
.prose input[type=checkbox]{margin-right:.4em;}
.prose .code-block{margin:0 0 1em;border-radius:8px;background:var(--code-bg);border:1px solid var(--border-soft);overflow:hidden;}
.prose .code-block>pre{margin:0;border-radius:0;}
.prose .code-toolbar{display:none;}
.prose details.frontmatter{margin:0 0 1.2em;padding:.5rem .85rem;border:1px solid var(--border-soft);border-radius:8px;background:var(--border-soft);font-size:13px;}
.prose .fm-list{margin:.55rem 0 .1rem;display:grid;gap:.25rem;}
.prose .fm-row{display:grid;grid-template-columns:minmax(90px,auto) 1fr;gap:.75rem;}
.prose .fm-row dt{opacity:.7;font-family:var(--font-mono,monospace);font-size:12px;}
.prose .fm-row dd{margin:0;}
.prose blockquote.callout{margin:0 0 1em;padding:.7rem 1rem;border-radius:4px;border-left:4px solid var(--callout-color,var(--accent));background:var(--callout-bg,rgba(127,127,127,.08));color:var(--reading-fg);}
.prose .callout-title{display:flex;align-items:center;gap:6px;font-weight:600;margin-bottom:.35em;color:var(--callout-color,var(--accent));}
.prose blockquote.callout.callout-note{--callout-color:#0969da;--callout-bg:rgba(9,105,218,.08);}
.prose blockquote.callout.callout-tip{--callout-color:#1a7f37;--callout-bg:rgba(26,127,55,.08);}
.prose blockquote.callout.callout-important{--callout-color:#8250df;--callout-bg:rgba(130,80,223,.08);}
.prose blockquote.callout.callout-warning{--callout-color:#9a6700;--callout-bg:rgba(154,103,0,.1);}
.prose blockquote.callout.callout-caution{--callout-color:#cf222e;--callout-bg:rgba(207,34,46,.08);}
.prose details.callout,.prose details:not(.frontmatter){margin:0 0 1em;padding:.55rem .9rem;border:1px solid var(--border);border-radius:8px;background:var(--code-bg);}
.prose details.callout{border:none;border-left:4px solid var(--callout-color,var(--accent));background:var(--callout-bg,rgba(127,127,127,.08));border-radius:4px;}
.prose details>summary{cursor:pointer;font-weight:600;}
.prose details.vsm-think-block{border-style:dashed;font-size:.93em;}
.prose .vsm-container{margin:0 0 1em;padding:.7rem 1rem;border-radius:4px;border-left:4px solid var(--callout-color,var(--accent));background:var(--callout-bg,rgba(127,127,127,.08));}
.prose .vsm-container-title{display:flex;align-items:center;gap:6px;font-weight:600;margin-bottom:.35em;color:var(--callout-color,var(--accent));}
.prose .vsm-container-note{--callout-color:#0969da;--callout-bg:rgba(9,105,218,.08);}
.prose .vsm-container-tip{--callout-color:#1a7f37;--callout-bg:rgba(26,127,55,.08);}
.prose .vsm-container-important{--callout-color:#8250df;--callout-bg:rgba(130,80,223,.08);}
.prose .vsm-container-warning{--callout-color:#9a6700;--callout-bg:rgba(154,103,0,.1);}
.prose .vsm-container-caution{--callout-color:#cf222e;--callout-bg:rgba(207,34,46,.08);}
.prose kbd{display:inline-block;padding:.12em .42em;font-family:var(--font-mono,monospace);font-size:.8em;border:1px solid var(--border);border-bottom-width:2px;border-radius:4px;background:var(--code-bg);}
.prose abbr[title]{text-decoration:underline dotted;cursor:help;}
.prose figure{margin:1em 0;text-align:center;}
.prose figcaption{margin-top:.35em;font-size:.86em;opacity:.75;}
.prose .footnotes{margin-top:2em;font-size:.88em;opacity:.85;}
.prose .footnotes-sep{border:none;border-top:1px dashed var(--border);}
.prose .vsm-svg-figure{margin:0 0 1em;display:flex;justify-content:center;overflow-x:auto;}
.prose .vsm-svg-figure svg{max-width:100%;height:auto;border-radius:8px;}
.prose .mermaid{text-align:center;margin:0 0 1em;}
.prose .mermaid svg{max-width:100%;height:auto;}
${collectKatexCss()}`;
}

/** 把字体栈变量也补上（inlineCss 用到 --font-mono） */
function fontVars(): string {
  return `--font-mono:"JetBrains Mono","Cascadia Code",Consolas,monospace;`;
}

/**
 * 导出当前文档为独立 HTML 文件。
 * @param src Markdown 源码
 * @param defaultName 默认文件名（无后缀）
 */
export async function exportHtml(
  src: string,
  defaultName: string,
  renderedContainer?: HTMLElement | null,
  opts?: { includeBrandCard?: boolean; profile?: CreatorProfile },
): Promise<string | null> {
  const body = await captureProseHtml(src, renderedContainer);
  const prof = opts?.profile ?? get(creatorProfile);
  const brandSection =
    (opts?.includeBrandCard ?? prof.appendBrandToHtml)
      ? buildHtmlLandingBrandSection(prof)
      : "";
  const css = inlineCss();
  const fontV = fontVars();
  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(defaultName)}</title>
<style>
:root{${fontV}}
${css}
</style>
</head>
<body>
<div class="reading-col prose">
${body}
${brandSection}
</div>
</body>
</html>`;

  const filename = (defaultName.replace(/\.[^.]+$/, "") || "export") + ".html";
  if (isTauri) {
    if (isMobile) {
      return saveAsFile(html);
    }
    const { save } = await import("@tauri-apps/plugin-dialog");
    const { invoke } = await import("@tauri-apps/api/core");
    const target = await save({
      defaultPath: filename,
      filters: [{ name: "HTML", extensions: ["html", "htm"] }],
    });
    if (!target) return null;
    await invoke<string>("write_text_file", { path: target, content: html });
    return target;
  }
  // 浏览器：触发下载
  download(html, filename);
  return filename;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function download(text: string, filename: string) {
  const blob = new Blob([text], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
