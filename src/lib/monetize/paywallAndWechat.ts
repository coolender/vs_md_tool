import type { CreatorProfile, WechatThemeId } from "./profile.ts";

export interface WechatThemeDef {
  id: WechatThemeId;
  name: string;
  desc: string;
  accent: string;
  styles: Record<string, string>;
}

export const WECHAT_THEMES: WechatThemeDef[] = [
  {
    id: "tech-blue",
    name: "极客科技蓝",
    desc: "适合技术教程、AI 实战与产品复盘",
    accent: "#0969da",
    styles: {
      h1: "font-size:22px;font-weight:700;line-height:1.4;margin:24px 0 14px;padding-bottom:8px;border-bottom:2px solid #0969da;color:#1f2328;",
      h2: "font-size:18.5px;font-weight:700;line-height:1.4;margin:22px 0 12px;padding-left:10px;border-left:4px solid #0969da;color:#1f2328;",
      h3: "font-size:16px;font-weight:700;line-height:1.45;margin:18px 0 10px;color:#0969da;",
      p: "margin:0 0 14px;line-height:1.82;color:#2c3e50;font-size:15px;text-align:left;",
      blockquote: "margin:14px 0;padding:12px 15px;border-left:4px solid #0969da;background:#f0f6ff;color:#475569;border-radius:4px;font-size:14.5px;line-height:1.75;",
      pre: "margin:14px 0;padding:12px 14px;background:#f6f8fa;border:1px solid #e2e8f0;border-radius:6px;overflow-x:auto;font-family:Menlo,Monaco,Consolas,monospace;font-size:13px;line-height:1.6;color:#1f2328;",
      code: "font-family:Menlo,Monaco,Consolas,monospace;font-size:13px;background:#eff6ff;color:#0969da;padding:2px 5px;border-radius:3px;",
      mark: "background:#fff3a3;color:#1f2328;padding:1px 4px;border-radius:3px;",
      a: "color:#0969da;text-decoration:none;border-bottom:1px solid #0969da;",
      ul: "margin:0 0 14px;padding-left:22px;color:#2c3e50;font-size:15px;line-height:1.75;",
      ol: "margin:0 0 14px;padding-left:22px;color:#2c3e50;font-size:15px;line-height:1.75;",
      li: "margin:5px 0;",
      table: "width:100%;border-collapse:collapse;margin:14px 0;font-size:13.5px;line-height:1.6;",
      th: "border:1px solid #d0d7de;padding:6px 10px;background:#f0f6ff;font-weight:700;text-align:left;color:#1f2328;",
      td: "border:1px solid #d0d7de;padding:6px 10px;color:#2c3e50;",
      hr: "border:none;border-top:1px solid #d0d7de;margin:22px 0;",
      img: "max-width:100%;height:auto;border-radius:6px;margin:10px auto;display:block;",
      strong: "font-weight:700;color:#0f172a;",
      em: "font-style:italic;",
    },
  },
  {
    id: "report-gold",
    name: "商业研报黑金",
    desc: "适合付费专栏、深度分析与行业报告",
    accent: "#b7791f",
    styles: {
      h1: "font-size:22px;font-weight:700;line-height:1.4;margin:24px 0 14px;padding-bottom:10px;border-bottom:2px solid #b7791f;color:#1a202c;",
      h2: "font-size:18.5px;font-weight:700;line-height:1.4;margin:24px 0 12px;padding:4px 12px;border-left:4px solid #b7791f;background:#fffaf0;color:#1a202c;",
      h3: "font-size:16px;font-weight:700;line-height:1.45;margin:18px 0 10px;color:#975a16;",
      p: "margin:0 0 15px;line-height:1.85;color:#2d3748;font-size:15px;text-align:justify;",
      blockquote: "margin:16px 0;padding:12px 16px;border-left:4px solid #b7791f;background:#fefcbf2e;color:#4a5568;border-radius:4px;font-size:14.5px;line-height:1.75;",
      pre: "margin:14px 0;padding:12px 14px;background:#1a202c;border-radius:6px;overflow-x:auto;font-family:Menlo,Monaco,Consolas,monospace;font-size:13px;line-height:1.6;color:#f7fafc;",
      code: "font-family:Menlo,Monaco,Consolas,monospace;font-size:13px;background:#fef3c7;color:#92400e;padding:2px 5px;border-radius:3px;",
      mark: "background:#fde68a;color:#1a202c;padding:1px 4px;border-radius:3px;",
      a: "color:#b7791f;text-decoration:none;border-bottom:1px solid #b7791f;",
      ul: "margin:0 0 14px;padding-left:22px;color:#2d3748;font-size:15px;line-height:1.8;",
      ol: "margin:0 0 14px;padding-left:22px;color:#2d3748;font-size:15px;line-height:1.8;",
      li: "margin:5px 0;",
      table: "width:100%;border-collapse:collapse;margin:14px 0;font-size:13.5px;line-height:1.6;",
      th: "border:1px solid #e2c799;padding:7px 10px;background:#fffaf0;font-weight:700;text-align:left;color:#744210;",
      td: "border:1px solid #e2e8f0;padding:7px 10px;color:#2d3748;",
      hr: "border:none;border-top:1px dashed #d69e2e;margin:24px 0;",
      img: "max-width:100%;height:auto;border-radius:6px;margin:10px auto;display:block;",
      strong: "font-weight:700;color:#111827;",
      em: "font-style:italic;",
    },
  },
  {
    id: "warm-coral",
    name: "暖橙成长风",
    desc: "适合个人IP、认知成长与种草好文",
    accent: "#ea580c",
    styles: {
      h1: "font-size:22px;font-weight:700;line-height:1.4;margin:24px 0 14px;padding-bottom:8px;border-bottom:2px solid #fb923c;color:#431407;",
      h2: "font-size:18.5px;font-weight:700;line-height:1.4;margin:22px 0 12px;padding-left:10px;border-left:4px solid #ea580c;color:#7c2d12;",
      h3: "font-size:16px;font-weight:700;line-height:1.45;margin:18px 0 10px;color:#c2410c;",
      p: "margin:0 0 15px;line-height:1.85;color:#3f3f46;font-size:15px;",
      blockquote: "margin:14px 0;padding:12px 15px;border-left:4px solid #fb923c;background:#fff7ed;color:#7c2d12;border-radius:6px;font-size:14.5px;line-height:1.75;",
      pre: "margin:14px 0;padding:12px 14px;background:#fafaf9;border:1px solid #fed7aa;border-radius:6px;overflow-x:auto;font-family:Menlo,Monaco,Consolas,monospace;font-size:13px;line-height:1.6;color:#292524;",
      code: "font-family:Menlo,Monaco,Consolas,monospace;font-size:13px;background:#ffedd5;color:#c2410c;padding:2px 5px;border-radius:3px;",
      mark: "background:#fed7aa;color:#431407;padding:1px 4px;border-radius:3px;",
      a: "color:#ea580c;text-decoration:none;border-bottom:1px solid #ea580c;",
      ul: "margin:0 0 14px;padding-left:22px;color:#3f3f46;font-size:15px;line-height:1.8;",
      ol: "margin:0 0 14px;padding-left:22px;color:#3f3f46;font-size:15px;line-height:1.8;",
      li: "margin:5px 0;",
      table: "width:100%;border-collapse:collapse;margin:14px 0;font-size:13.5px;line-height:1.6;",
      th: "border:1px solid #fed7aa;padding:6px 10px;background:#fff7ed;font-weight:700;text-align:left;color:#9a3412;",
      td: "border:1px solid #e7e5e4;padding:6px 10px;color:#3f3f46;",
      hr: "border:none;border-top:1px solid #fed7aa;margin:22px 0;",
      img: "max-width:100%;height:auto;border-radius:8px;margin:10px auto;display:block;",
      strong: "font-weight:700;color:#9a3412;",
      em: "font-style:italic;",
    },
  },
  {
    id: "emerald-clean",
    name: "森系清新绿",
    desc: "适合工具清单、效率指南与长期笔记",
    accent: "#059669",
    styles: {
      h1: "font-size:22px;font-weight:700;line-height:1.4;margin:24px 0 14px;padding-bottom:8px;border-bottom:2px solid #059669;color:#064e3b;",
      h2: "font-size:18.5px;font-weight:700;line-height:1.4;margin:22px 0 12px;padding-left:10px;border-left:4px solid #059669;color:#065f46;",
      h3: "font-size:16px;font-weight:700;line-height:1.45;margin:18px 0 10px;color:#047857;",
      p: "margin:0 0 14px;line-height:1.82;color:#273b34;font-size:15px;",
      blockquote: "margin:14px 0;padding:12px 15px;border-left:4px solid #10b981;background:#ecfdf5;color:#065f46;border-radius:6px;font-size:14.5px;line-height:1.75;",
      pre: "margin:14px 0;padding:12px 14px;background:#f0fdf9;border:1px solid #a7f3d0;border-radius:6px;overflow-x:auto;font-family:Menlo,Monaco,Consolas,monospace;font-size:13px;line-height:1.6;color:#064e3b;",
      code: "font-family:Menlo,Monaco,Consolas,monospace;font-size:13px;background:#d1fae5;color:#047857;padding:2px 5px;border-radius:3px;",
      mark: "background:#bbf7d0;color:#064e3b;padding:1px 4px;border-radius:3px;",
      a: "color:#059669;text-decoration:none;border-bottom:1px solid #059669;",
      ul: "margin:0 0 14px;padding-left:22px;color:#273b34;font-size:15px;line-height:1.78;",
      ol: "margin:0 0 14px;padding-left:22px;color:#273b34;font-size:15px;line-height:1.78;",
      li: "margin:5px 0;",
      table: "width:100%;border-collapse:collapse;margin:14px 0;font-size:13.5px;line-height:1.6;",
      th: "border:1px solid #a7f3d0;padding:6px 10px;background:#ecfdf5;font-weight:700;text-align:left;color:#065f46;",
      td: "border:1px solid #d1d5db;padding:6px 10px;color:#273b34;",
      hr: "border:none;border-top:1px solid #a7f3d0;margin:22px 0;",
      img: "max-width:100%;height:auto;border-radius:6px;margin:10px auto;display:block;",
      strong: "font-weight:700;color:#064e3b;",
      em: "font-style:italic;",
    },
  },
];

export function getWechatTheme(id?: WechatThemeId): WechatThemeDef {
  return WECHAT_THEMES.find((t) => t.id === id) ?? WECHAT_THEMES[0];
}

function escapeHtml(s: string): string {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeHttp(url: string): string {
  const s = (url || "").trim();
  return /^https?:\/\/[^\s"'<>]+$/i.test(s) ? s : "";
}

function safeRaster(url: string): string {
  const s = (url || "").trim();
  return /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(s) ? s : "";
}

/** 将外链 <a> 自动转为公众号友好的上标脚注 [n] 并在文末汇总参考链接 */
export function convertExternalLinksToFootnotesHtml(html: string): {
  html: string;
  count: number;
} {
  const refs: string[] = [];
  const refMap = new Map<string, number>();

  const getIndex = (url: string): number => {
    const existing = refMap.get(url);
    if (existing) return existing;
    const idx = refs.length + 1;
    refs.push(url);
    refMap.set(url, idx);
    return idx;
  };

  let out = html;
  if (typeof document !== "undefined") {
    const wrap = document.createElement("div");
    wrap.innerHTML = html;
    wrap.querySelectorAll("a[href]").forEach((a) => {
      const href = safeHttp(a.getAttribute("href") ?? "");
      if (!href) return;
      const text = a.textContent?.trim() || href;
      if (text === href) {
        // 裸链接直接保留 URL + 编号，方便复制
        const span = document.createElement("span");
        span.setAttribute("style", "color:#0969da;word-break:break-all;");
        span.textContent = text;
        a.replaceWith(span);
        return;
      }
      const idx = getIndex(href);
      const frag = document.createDocumentFragment();
      const span = document.createElement("span");
      span.setAttribute("style", "border-bottom:1px dashed #64748b;color:#1f2328;");
      span.textContent = text;
      const sup = document.createElement("sup");
      sup.setAttribute("style", "color:#0969da;font-size:11px;margin-left:2px;");
      sup.textContent = `[${idx}]`;
      frag.appendChild(span);
      frag.appendChild(sup);
      a.replaceWith(frag);
    });
    out = wrap.innerHTML;
  } else {
    out = html.replace(
      /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi,
      (_m, rawHref: string, inner: string) => {
        const href = safeHttp(rawHref);
        if (!href) return inner;
        const idx = getIndex(href);
        return `<span style="border-bottom:1px dashed #64748b;color:#1f2328;">${inner}</span><sup style="color:#0969da;font-size:11px;margin-left:2px;">[${idx}]</sup>`;
      },
    );
  }

  if (refs.length === 0) return { html: out, count: 0 };

  const items = refs
    .map(
      (u, i) =>
        `<p style="margin:3px 0;font-size:12px;line-height:1.5;color:#64748b;word-break:break-all;">[${i + 1}] ${escapeHtml(u)}</p>`,
    )
    .join("");
  const footer = `<section style="margin-top:24px;padding-top:12px;border-top:1px dashed #cbd5e1;"><p style="margin:0 0 6px;font-size:13px;font-weight:700;color:#475569;">参考链接</p>${items}</section>`;
  return { html: out + footer, count: refs.length };
}

/** 生成公众号顶部阅读元信息条（字数 + 预计阅读时长） */
export function buildReadingMetaBannerHtml(src: string): string {
  const clean = (src || "").replace(/```[\s\S]*?```/g, "").replace(/[#>*_`~\[\]()]/g, "");
  const chars = clean.replace(/\s+/g, "").length;
  const minutes = Math.max(1, Math.ceil(chars / 380));
  return `<section style="margin:0 0 18px;padding:8px 12px;background:#f8fafc;border-radius:6px;border:1px solid #e2e8f0;font-size:12.5px;color:#64748b;">全文约 <strong style="color:#1f2328;">${chars.toLocaleString()}</strong> 字 · 预计阅读 <strong style="color:#1f2328;">${minutes}</strong> 分钟</section>`;
}

/** 生成内联样式的公众号尾注变现名片（含专栏/咨询引导与安全光栅二维码） */
export function buildWechatBrandFooterHtml(profile: CreatorProfile): string {
  const accent = getWechatTheme(profile.wechatTheme).accent;
  const lines: string[] = [];
  if (profile.authorName.trim() || profile.roleTitle.trim()) {
    lines.push(
      `<p style="margin:0 0 6px;font-size:15px;font-weight:700;color:#0f172a;">${escapeHtml(profile.authorName || "作者")}${profile.roleTitle.trim() ? ` <span style="font-size:12.5px;font-weight:400;color:#64748b;">· ${escapeHtml(profile.roleTitle)}</span>` : ""}</p>`,
    );
  }
  if (profile.slogan.trim()) {
    lines.push(`<p style="margin:0 0 10px;font-size:13.5px;line-height:1.65;color:#475569;">${escapeHtml(profile.slogan)}</p>`);
  }
  if (profile.columnName.trim()) {
    const url = safeHttp(profile.columnUrl);
    const price = profile.columnPrice.trim() ? `（${escapeHtml(profile.columnPrice)}）` : "";
    lines.push(
      `<p style="margin:0 0 6px;font-size:13.5px;color:#0f172a;">专栏订阅：<strong>${escapeHtml(profile.columnName)}</strong>${price}${url ? `<br/><span style="font-size:12px;color:${accent};word-break:break-all;">${escapeHtml(url)}</span>` : ""}</p>`,
    );
  }
  if (profile.consultingTitle.trim()) {
    lines.push(
      `<p style="margin:0 0 6px;font-size:13.5px;color:#0f172a;">${escapeHtml(profile.consultingTitle)}${profile.consultingContact.trim() ? `：<span style="color:${accent};font-weight:600;">${escapeHtml(profile.consultingContact)}</span>` : ""}</p>`,
    );
  }
  if (profile.wechatMp.trim()) {
    lines.push(`<p style="margin:0 0 4px;font-size:13px;color:#475569;">公众号：<strong>${escapeHtml(profile.wechatMp)}</strong></p>`);
  }
  if (profile.xiaohongshu.trim()) {
    lines.push(`<p style="margin:0 0 4px;font-size:13px;color:#475569;">小红书：<strong>${escapeHtml(profile.xiaohongshu)}</strong></p>`);
  }

  const qrCells: string[] = [];
  const followQr = safeRaster(profile.followQrDataUrl);
  const tipQr = safeRaster(profile.tipQrDataUrl);
  if (followQr) {
    qrCells.push(
      `<td style="text-align:center;padding:8px 12px;vertical-align:top;"><img src="${followQr}" alt="关注二维码" style="width:128px;height:128px;border-radius:6px;border:1px solid #e2e8f0;display:block;margin:0 auto 6px;"/><span style="font-size:12px;color:#64748b;">${escapeHtml(profile.followPrompt || "扫码关注")}</span></td>`,
    );
  }
  if (tipQr) {
    qrCells.push(
      `<td style="text-align:center;padding:8px 12px;vertical-align:top;"><img src="${tipQr}" alt="赞赏收款码" style="width:128px;height:128px;border-radius:6px;border:1px solid #e2e8f0;display:block;margin:0 auto 6px;"/><span style="font-size:12px;color:#64748b;">${escapeHtml(profile.tipPrompt || "赞赏支持")}</span></td>`,
    );
  }

  if (lines.length === 0 && qrCells.length === 0) return "";
  const qrTable =
    qrCells.length > 0
      ? `<table style="width:100%;border-collapse:collapse;margin-top:10px;"><tr>${qrCells.join("")}</tr></table>`
      : "";
  return `<section style="margin-top:26px;padding:16px 18px;border-radius:8px;border:1px solid #e2e8f0;border-left:4px solid ${accent};background:#f8fafc;">${lines.join("")}${qrTable}</section>`;
}

/** 生成独立 HTML 落地页底部创作者变现名片区块 */
export function buildHtmlLandingBrandSection(profile: CreatorProfile): string {
  const name = escapeHtml(profile.authorName || "");
  const role = escapeHtml(profile.roleTitle || "");
  const slogan = escapeHtml(profile.slogan || "");
  const colUrl = safeHttp(profile.columnUrl);
  const webUrl = safeHttp(profile.websiteUrl);
  const ghUrl = safeHttp(profile.githubUrl);
  const followQr = safeRaster(profile.followQrDataUrl);
  const tipQr = safeRaster(profile.tipQrDataUrl);

  const actions: string[] = [];
  if (profile.columnName.trim() && colUrl) {
    actions.push(
      `<a href="${escapeHtml(colUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:8px 16px;border-radius:6px;background:var(--accent,#0969da);color:#fff;text-decoration:none;font-weight:600;margin-right:8px;">订阅：${escapeHtml(profile.columnName)}${profile.columnPrice.trim() ? ` (${escapeHtml(profile.columnPrice)})` : ""}</a>`,
    );
  }
  if (webUrl) {
    actions.push(
      `<a href="${escapeHtml(webUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:8px 14px;border-radius:6px;border:1px solid var(--border,#d0d7de);color:var(--fg,#1f2328);text-decoration:none;margin-right:8px;">个人主页</a>`,
    );
  }
  if (ghUrl) {
    actions.push(
      `<a href="${escapeHtml(ghUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:8px 14px;border-radius:6px;border:1px solid var(--border,#d0d7de);color:var(--fg,#1f2328);text-decoration:none;">GitHub</a>`,
    );
  }

  const qrs: string[] = [];
  if (followQr) {
    qrs.push(
      `<figure style="margin:0;text-align:center;"><img src="${followQr}" alt="Follow QR" style="width:136px;height:136px;border-radius:8px;border:1px solid var(--border,#d0d7de);"/><figcaption style="font-size:12px;opacity:.75;margin-top:4px;">${escapeHtml(profile.followPrompt || "扫码关注")}</figcaption></figure>`,
    );
  }
  if (tipQr) {
    qrs.push(
      `<figure style="margin:0;text-align:center;"><img src="${tipQr}" alt="Tip QR" style="width:136px;height:136px;border-radius:8px;border:1px solid var(--border,#d0d7de);"/><figcaption style="font-size:12px;opacity:.75;margin-top:4px;">${escapeHtml(profile.tipPrompt || "赞赏支持")}</figcaption></figure>`,
    );
  }

  if (!name && !slogan && actions.length === 0 && qrs.length === 0 && !profile.consultingTitle.trim()) {
    return "";
  }

  return `<footer class="vsm-creator-card" style="margin-top:3rem;padding:1.4rem 1.6rem;border:1px solid var(--border,#d0d7de);border-radius:12px;background:var(--code-bg,#f6f8fa);">
${name || role ? `<div style="font-size:1.1rem;font-weight:700;margin-bottom:.35rem;">${name}${role ? ` <span style="font-size:.88rem;font-weight:400;opacity:.75;">· ${role}</span>` : ""}</div>` : ""}
${slogan ? `<p style="margin:0 0 .85rem;opacity:.88;font-size:.95rem;">${slogan}</p>` : ""}
${profile.consultingTitle.trim() ? `<p style="margin:0 0 .85rem;font-size:.92rem;"><strong>${escapeHtml(profile.consultingTitle)}</strong>${profile.consultingContact.trim() ? `：${escapeHtml(profile.consultingContact)}` : ""}</p>` : ""}
${actions.length > 0 ? `<div style="margin-bottom:${qrs.length > 0 ? "1rem" : "0"};">${actions.join("")}</div>` : ""}
${qrs.length > 0 ? `<div style="display:flex;flex-wrap:wrap;gap:1.5rem;margin-top:.8rem;">${qrs.join("")}</div>` : ""}
</footer>`;
}

export interface PaywallSplitOptions {
  freeRatio?: number;
  platformName?: string;
  columnName?: string;
  columnUrl?: string;
  priceLabel?: string;
  customHook?: string;
}

export interface PaywallSplitResult {
  usedExplicitMarker: boolean;
  freeTeaserMd: string;
  fullPaidMd: string;
  freeHead: string;
  paidTail: string;
  lockedHeadings: string[];
  lockedCodeBlocks: number;
  lockedCharCount: number;
}

/** 将长文按 <!-- paywall --> 标记或比例智能拆分为「免费引流试读版」+「付费完整版」（绝不在代码块内部截断） */
export function splitForPaidColumn(
  src: string,
  opts: PaywallSplitOptions = {},
): PaywallSplitResult {
  const norm = (src || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = norm.split("\n");
  const freeRatio = Math.max(0.15, Math.min(0.85, opts.freeRatio ?? 0.35));

  // 查找显式截断标记（忽略代码块内部）
  let markerLine = -1;
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;

  interface BlockRange {
    start: number;
    end: number;
  }
  const topBlocks: BlockRange[] = [];
  let curStart = -1;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trim = raw.trim();

    if (inFence) {
      if (new RegExp(`^${fenceChar}{${fenceLen},}\\s*$`).test(trim)) {
        inFence = false;
        topBlocks.push({ start: curStart, end: i + 1 });
        curStart = -1;
      }
      continue;
    }

    const fm = raw.match(/^\s*(`{3,}|~{3,})/);
    if (fm) {
      if (curStart >= 0) {
        topBlocks.push({ start: curStart, end: i });
      }
      inFence = true;
      fenceChar = fm[1][0];
      fenceLen = fm[1].length;
      curStart = i;
      continue;
    }

    if (/^<!--\s*(paywall|more)\s*-->$/i.test(trim) && markerLine < 0) {
      markerLine = i;
    }

    if (!trim) {
      if (curStart >= 0) {
        topBlocks.push({ start: curStart, end: i });
        curStart = -1;
      }
    } else if (curStart < 0) {
      curStart = i;
    }
  }
  if (curStart >= 0) {
    topBlocks.push({ start: curStart, end: lines.length });
  }

  let freeHead = "";
  let paidTail = "";
  let usedExplicitMarker = false;

  if (markerLine >= 0) {
    usedExplicitMarker = true;
    freeHead = lines.slice(0, markerLine).join("\n").trim();
    paidTail = lines.slice(markerLine + 1).join("\n").trim();
  } else if (topBlocks.length >= 2) {
    const cutIdx = Math.max(1, Math.min(topBlocks.length - 1, Math.round(topBlocks.length * freeRatio)));
    const splitLine = topBlocks[cutIdx].start;
    freeHead = lines.slice(0, splitLine).join("\n").trim();
    paidTail = lines.slice(splitLine).join("\n").trim();
  } else {
    freeHead = norm.trim();
    paidTail = "";
  }

  // 统计付费部分中的锁定章节与代码块数
  const lockedHeadings: string[] = [];
  let lockedCodeBlocks = 0;
  let scanFence = false;
  let scanChar = "";
  let scanLen = 0;
  for (const l of paidTail.split("\n")) {
    const t = l.trim();
    if (scanFence) {
      if (new RegExp(`^${scanChar}{${scanLen},}\\s*$`).test(t)) scanFence = false;
      continue;
    }
    const fm = l.match(/^\s*(`{3,}|~{3,})/);
    if (fm) {
      scanFence = true;
      scanChar = fm[1][0];
      scanLen = fm[1].length;
      lockedCodeBlocks++;
      continue;
    }
    const hm = l.match(/^(#{2,3})\s+(.+)$/);
    if (hm) lockedHeadings.push(hm[2].trim());
  }

  const lockedCharCount = paidTail.replace(/\s+/g, "").length;
  const platform = opts.platformName?.trim() || "付费专栏 / 知识星球";
  const colName = opts.columnName?.trim() || "完整实战版";
  const price = opts.priceLabel?.trim() ? `（${opts.priceLabel.trim()}）` : "";
  const url = safeHttp(opts.columnUrl ?? "");
  const hook =
    opts.customHook?.trim() ||
    `以上为免费试读部分，剩余约 **${lockedCharCount.toLocaleString()}** 字${lockedCodeBlocks > 0 ? ` + **${lockedCodeBlocks}** 段可复用代码/模板` : ""}已收录在付费全文中：`;

  const teaserLines = [
    freeHead,
    "",
    "---",
    "",
    `> [!IMPORTANT] 🔒 以下为付费解锁内容 · ${platform}`,
    `> ${hook}`,
  ];
  if (lockedHeadings.length > 0) {
    teaserLines.push(">");
    teaserLines.push("> **完整版还将解锁：**");
    for (const h of lockedHeadings.slice(0, 8)) {
      teaserLines.push(`> - 🔐 ${h}`);
    }
  }
  teaserLines.push(">");
  teaserLines.push(
    url
      ? `> 👉 **前往解锁《${colName}》${price}**：[${url}](${url})`
      : `> 👉 **回复关键词或点击文末名片解锁《${colName}》${price}**`,
  );

  const fullPaidMd = markerLine >= 0 ? `${freeHead}\n\n${paidTail}`.trim() : norm.trim();

  return {
    usedExplicitMarker,
    freeTeaserMd: teaserLines.join("\n").trim(),
    fullPaidMd,
    freeHead,
    paidTail,
    lockedHeadings,
    lockedCodeBlocks,
    lockedCharCount,
  };
}
