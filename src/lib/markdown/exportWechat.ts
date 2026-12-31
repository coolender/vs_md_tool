import { get } from "svelte/store";
import { captureProseHtml } from "./exportHtml.ts";
import { creatorProfile, type CreatorProfile, type WechatThemeId } from "../monetize/profile.ts";
import {
  getWechatTheme,
  convertExternalLinksToFootnotesHtml,
  buildReadingMetaBannerHtml,
  buildWechatBrandFooterHtml,
} from "../monetize/paywallAndWechat.ts";

export interface WechatExportOptions {
  themeId?: WechatThemeId;
  convertLinksToFootnotes?: boolean;
  includeMetaBanner?: boolean;
  includeBrandFooter?: boolean;
  profile?: CreatorProfile;
}

function mergeInlineStyle(el: Element, extraStyle: string) {
  const prev = el.getAttribute("style");
  el.setAttribute("style", prev ? `${prev};${extraStyle}` : extraStyle);
}

function applyInlineStylesDom(html: string, styles: Record<string, string>): string {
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
    const st = styles[tag];
    if (st) mergeInlineStyle(el, st);
  });

  return wrap.innerHTML;
}

function applyInlineStylesFallback(html: string, styles: Record<string, string>): string {
  let out = html;
  for (const [tag, st] of Object.entries(styles)) {
    const re = new RegExp(`<${tag}(\\s|>|/)`, "gi");
    out = out.replace(re, (_m, sep: string) => `<${tag} style="${st}"${sep}`);
  }
  return out;
}

/** 生成适配微信公众号编辑器的内联样式富文本 HTML（兼容旧调用签名，默认读取 creatorProfile 偏好） */
export async function buildWechatHtml(
  src: string,
  renderedContainer?: HTMLElement | null,
  opts?: WechatExportOptions,
): Promise<string> {
  const prof = opts?.profile ?? get(creatorProfile);
  const theme = getWechatTheme(opts?.themeId ?? prof.wechatTheme);
  const useFootnotes = opts?.convertLinksToFootnotes ?? prof.convertLinksToFootnotes;
  const useMeta = opts?.includeMetaBanner ?? false;
  const useBrand = opts?.includeBrandFooter ?? prof.appendBrandToWechat;

  const rawHtml = await captureProseHtml(src, renderedContainer);
  const styled =
    typeof document !== "undefined"
      ? applyInlineStylesDom(rawHtml, theme.styles)
      : applyInlineStylesFallback(rawHtml, theme.styles);

  const body = useFootnotes ? convertExternalLinksToFootnotesHtml(styled).html : styled;
  const metaHtml = useMeta ? buildReadingMetaBannerHtml(src) : "";
  const brandHtml = useBrand ? buildWechatBrandFooterHtml(prof) : "";

  return `<section style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif;font-size:15px;line-height:1.8;color:#2c3e50;word-break:break-word;">${metaHtml}${body}${brandHtml}</section>`;
}

/** 复制微信公众号富文本到系统剪贴板 */
export async function copyWechatHtml(
  src: string,
  renderedContainer?: HTMLElement | null,
  opts?: WechatExportOptions,
): Promise<void> {
  const html = await buildWechatHtml(src, renderedContainer, opts);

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
