import { captureProseHtml } from "./exportHtml.ts";

const WECHAT_STYLES: Record<string, string> = {
  h1: "font-size:22px;font-weight:700;line-height:1.4;margin:24px 0 14px;padding-bottom:8px;border-bottom:1px solid #e5e7eb;color:#1f2328;",
  h2: "font-size:19px;font-weight:700;line-height:1.4;margin:22px 0 12px;padding-left:10px;border-left:4px solid #0969da;color:#1f2328;",
  h3: "font-size:16.5px;font-weight:700;line-height:1.45;margin:18px 0 10px;color:#1f2328;",
  h4: "font-size:15.5px;font-weight:700;line-height:1.45;margin:14px 0 8px;color:#374151;",
  h5: "font-size:15px;font-weight:700;margin:12px 0 6px;color:#374151;",
  h6: "font-size:14px;font-weight:700;margin:12px 0 6px;color:#6b7280;",
  p: "margin:0 0 14px;line-height:1.8;color:#2c3e50;font-size:15px;text-align:left;",
  blockquote:
    "margin:14px 0;padding:10px 14px;border-left:4px solid #0969da;background:#f6f8fa;color:#57606a;border-radius:4px;font-size:14.5px;line-height:1.7;",
  pre: "margin:14px 0;padding:12px 14px;background:#f6f8fa;border:1px solid #e5e7eb;border-radius:6px;overflow-x:auto;font-family:Menlo,Monaco,Consolas,monospace;font-size:13px;line-height:1.6;color:#1f2328;",
  code: "font-family:Menlo,Monaco,Consolas,monospace;font-size:13px;background:#f3f4f6;color:#c7254e;padding:2px 5px;border-radius:3px;",
  mark: "background:#fff3a3;color:#1f2328;padding:1px 4px;border-radius:3px;",
  a: "color:#0969da;text-decoration:none;border-bottom:1px solid #0969da;",
  ul: "margin:0 0 14px;padding-left:22px;color:#2c3e50;font-size:15px;line-height:1.75;",
  ol: "margin:0 0 14px;padding-left:22px;color:#2c3e50;font-size:15px;line-height:1.75;",
  li: "margin:4px 0;",
  table:
    "width:100%;border-collapse:collapse;margin:14px 0;font-size:13.5px;line-height:1.6;",
  th: "border:1px solid #d0d7de;padding:6px 10px;background:#f6f8fa;font-weight:700;text-align:left;color:#1f2328;",
  td: "border:1px solid #d0d7de;padding:6px 10px;color:#2c3e50;",
  hr: "border:none;border-top:1px solid #d0d7de;margin:20px 0;",
  img: "max-width:100%;height:auto;border-radius:6px;margin:10px auto;display:block;",
  strong: "font-weight:700;color:#111827;",
  em: "font-style:italic;",
};

function mergeInlineStyle(el: Element, extraStyle: string) {
  const prev = el.getAttribute("style");
  el.setAttribute("style", prev ? `${prev};${extraStyle}` : extraStyle);
}

function applyInlineStylesDom(html: string): string {
  const wrap = document.createElement("div");
  wrap.innerHTML = html;

  wrap.querySelectorAll("*").forEach((el) => {
    const tag = el.tagName.toLowerCase();
    if (tag === "code" && el.parentElement?.tagName.toLowerCase() === "pre") {
      mergeInlineStyle(
        el,
        "font-family:Menlo,Monaco,Consolas,monospace;font-size:13px;background:transparent;padding:0;color:inherit;",
      );
      return;
    }
    const st = WECHAT_STYLES[tag];
    if (st) mergeInlineStyle(el, st);
  });

  return wrap.innerHTML;
}

function applyInlineStylesFallback(html: string): string {
  let out = html;
  for (const [tag, st] of Object.entries(WECHAT_STYLES)) {
    const re = new RegExp(`<${tag}(\\s|>|/)`, "gi");
    out = out.replace(re, (_m, sep: string) => `<${tag} style="${st}"${sep}`);
  }
  return out;
}

/** 生成适配微信公众号编辑器的内联样式富文本 HTML */
export async function buildWechatHtml(
  src: string,
  renderedContainer?: HTMLElement | null,
): Promise<string> {
  const rawHtml = await captureProseHtml(src, renderedContainer);
  const styled =
    typeof document !== "undefined"
      ? applyInlineStylesDom(rawHtml)
      : applyInlineStylesFallback(rawHtml);
  return `<section style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif;font-size:15px;line-height:1.8;color:#2c3e50;word-break:break-word;">${styled}</section>`;
}

/** 复制微信公众号富文本到系统剪贴板 */
export async function copyWechatHtml(
  src: string,
  renderedContainer?: HTMLElement | null,
): Promise<void> {
  const html = await buildWechatHtml(src, renderedContainer);

  if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
    try {
      const item = new ClipboardItem({
        "text/html": new Blob([html], { type: "text/html" }),
        "text/plain": new Blob([src], { type: "text/plain" }),
      });
      await navigator.clipboard.write([item]);
      return;
    } catch {
      /* 降级到 selection copy */
    }
  }

  const div = document.createElement("div");
  div.contentEditable = "true";
  div.innerHTML = html;
  div.style.position = "fixed";
  div.style.left = "-9999px";
  div.style.opacity = "0";
  document.body.appendChild(div);

  const sel = window.getSelection();
  const range = document.createRange();
  range.selectNodeContents(div);
  sel?.removeAllRanges();
  sel?.addRange(range);

  const ok = document.execCommand("copy");
  sel?.removeAllRanges();
  document.body.removeChild(div);
  if (!ok) {
    throw new Error("剪贴板写入失败，请检查系统剪贴板权限");
  }
}
