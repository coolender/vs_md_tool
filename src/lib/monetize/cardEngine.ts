import type { CreatorProfile } from "./profile.ts";

export type CardThemeId =
  | "minimal-light"
  | "geek-dark"
  | "warm-paper"
  | "ocean-pro"
  | "emerald-fresh";

export type CardRatioId = "3:4" | "4:5" | "9:16";
export type CardSplitMode = "hr-or-h2" | "hr" | "h2" | "auto";

export interface CardTheme {
  id: CardThemeId;
  name: string;
  bgStart: string;
  bgEnd: string;
  surface: string;
  border: string;
  fg: string;
  fgMuted: string;
  accent: string;
  accentSoft: string;
  codeBg: string;
  codeFg: string;
  highlightBg: string;
  highlightFg: string;
  tagBg: string;
  tagFg: string;
}

export const CARD_THEMES: CardTheme[] = [
  {
    id: "minimal-light",
    name: "极简杂志白",
    bgStart: "#ffffff",
    bgEnd: "#f4f6f9",
    surface: "#ffffff",
    border: "#e2e8f0",
    fg: "#18181b",
    fgMuted: "#64748b",
    accent: "#0969da",
    accentSoft: "#e8f2ff",
    codeBg: "#f1f5f9",
    codeFg: "#0f172a",
    highlightBg: "#fff3a3",
    highlightFg: "#111827",
    tagBg: "#eff6ff",
    tagFg: "#0969da",
  },
  {
    id: "geek-dark",
    name: "暗夜极客黑金",
    bgStart: "#0d1117",
    bgEnd: "#161b22",
    surface: "#161b22",
    border: "#30363d",
    fg: "#f0f6fc",
    fgMuted: "#9ba6b2",
    accent: "#f0b429",
    accentSoft: "rgba(240,180,41,0.16)",
    codeBg: "#090d13",
    codeFg: "#e6edf3",
    highlightBg: "rgba(240,180,41,0.28)",
    highlightFg: "#fde68a",
    tagBg: "rgba(240,180,41,0.18)",
    tagFg: "#f7c948",
  },
  {
    id: "warm-paper",
    name: "暖阳知识卡",
    bgStart: "#fffaf2",
    bgEnd: "#f7ecdc",
    surface: "#fffdf9",
    border: "#eadbc8",
    fg: "#2d241b",
    fgMuted: "#7a6652",
    accent: "#d95b26",
    accentSoft: "rgba(217,91,38,0.12)",
    codeBg: "#f4eadc",
    codeFg: "#3b2e21",
    highlightBg: "#ffe4b5",
    highlightFg: "#3b1d0a",
    tagBg: "rgba(217,91,38,0.12)",
    tagFg: "#b84414",
  },
  {
    id: "ocean-pro",
    name: "深海商业研报",
    bgStart: "#0b192c",
    bgEnd: "#102a43",
    surface: "#14304d",
    border: "#254e70",
    fg: "#f0f4f8",
    fgMuted: "#9fb3c8",
    accent: "#38bdf8",
    accentSoft: "rgba(56,189,248,0.18)",
    codeBg: "#071220",
    codeFg: "#d9e2ec",
    highlightBg: "rgba(56,189,248,0.26)",
    highlightFg: "#bae6fd",
    tagBg: "rgba(56,189,248,0.18)",
    tagFg: "#7dd3fc",
  },
  {
    id: "emerald-fresh",
    name: "薄荷清爽干货",
    bgStart: "#f0fdf9",
    bgEnd: "#e3f8ef",
    surface: "#ffffff",
    border: "#bbf0d8",
    fg: "#0f2e24",
    fgMuted: "#4b7163",
    accent: "#059669",
    accentSoft: "rgba(5,150,105,0.12)",
    codeBg: "#ecf7f2",
    codeFg: "#0c3528",
    highlightBg: "#bbf7d0",
    highlightFg: "#064e3b",
    tagBg: "rgba(5,150,105,0.12)",
    tagFg: "#047857",
  },
];

export const CARD_RATIOS: { id: CardRatioId; label: string; width: number; height: number }[] = [
  { id: "3:4", label: "3:4 小红书 (1080×1440)", width: 1080, height: 1440 },
  { id: "4:5", label: "4:5 即刻/IG (1080×1350)", width: 1080, height: 1350 },
  { id: "9:16", label: "9:16 海报/视频 (1080×1920)", width: 1080, height: 1920 },
];

export function getCardTheme(id: CardThemeId): CardTheme {
  return CARD_THEMES.find((t) => t.id === id) ?? CARD_THEMES[0];
}

export function getCardRatio(id: CardRatioId) {
  return CARD_RATIOS.find((r) => r.id === id) ?? CARD_RATIOS[0];
}

export type CardBlockKind = "h2" | "h3" | "p" | "bullet" | "quote" | "code" | "highlight";

export interface CardBlock {
  kind: CardBlockKind;
  text: string;
  lang?: string;
}

export interface SocialCard {
  index: number;
  total: number;
  kind: "cover" | "content" | "cta";
  title: string;
  subtitle?: string;
  badge?: string;
  tags?: string[];
  blocks: CardBlock[];
}

export interface CardSplitOptions {
  splitMode?: CardSplitMode;
  includeCover?: boolean;
  includeCta?: boolean;
  maxCharsPerCard?: number;
  brandTag?: string;
  profile?: Partial<CreatorProfile>;
}

function estimateBlockWeight(b: CardBlock): number {
  const len = b.text.length;
  switch (b.kind) {
    case "h2":
      return Math.max(48, len * 1.6);
    case "h3":
      return Math.max(36, len * 1.4);
    case "code": {
      const lines = b.text.split("\n").length;
      return 36 + lines * 28 + len * 0.35;
    }
    case "quote":
      return 30 + len * 1.15;
    case "highlight":
      return 28 + len * 1.2;
    case "bullet":
      return 22 + len * 1.05;
    default:
      return 20 + len;
  }
}

function stripFrontmatter(src: string): { meta: Record<string, string>; body: string } {
  const norm = src.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const m = norm.match(/^---\n([\s\S]*?)\n---\n?/);
  if (!m) return { meta: {}, body: norm };
  const meta: Record<string, string> = {};
  for (const line of m[1].split("\n")) {
    const idx = line.indexOf(":");
    if (idx > 0) {
      meta[line.slice(0, idx).trim().toLowerCase()] = line
        .slice(idx + 1)
        .trim()
        .replace(/^["']|["']$/g, "");
    }
  }
  return { meta, body: norm.slice(m[0].length) };
}

function countReadingMinutes(text: string): { chars: number; minutes: number } {
  const clean = text.replace(/```[\s\S]*?```/g, "").replace(/[#>*_`~\[\]()]/g, "");
  const chars = clean.replace(/\s+/g, "").length;
  const minutes = Math.max(1, Math.ceil(chars / 380));
  return { chars, minutes };
}

function stripInlineMdForMeasure(s: string): string {
  return s
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .trim();
}

/** 将 Markdown 按围栏感知规则切分为高颜值社交知识卡片（覆盖小红书 / 即刻 / 海报） */
export function splitMarkdownIntoCards(src: string, opts: CardSplitOptions = {}): SocialCard[] {
  const splitMode: CardSplitMode = opts.splitMode ?? "hr-or-h2";
  const includeCover = opts.includeCover !== false;
  const includeCta = opts.includeCta !== false;
  const maxWeight = Math.max(220, opts.maxCharsPerCard ?? 520);

  const { meta, body } = stripFrontmatter(src || "");
  const lines = body.split("\n");
  const stats = countReadingMinutes(body);

  let coverTitle = meta.title || "";
  let coverSubtitle = meta.description || meta.summary || "";
  const tags: string[] = [];
  if (meta.tags) {
    for (const t of meta.tags.replace(/[\[\]]/g, "").split(/[,，]/)) {
      const clean = t.trim();
      if (clean && tags.length < 4) tags.push(clean);
    }
  }

  // 解析为逻辑分段（严格忽略围栏代码块内的 --- 和 ##）
  interface Section {
    title: string;
    blocks: CardBlock[];
  }
  const sections: Section[] = [];
  let current: Section = { title: "", blocks: [] };
  const pushCurrent = () => {
    if (current.title || current.blocks.length > 0) {
      sections.push(current);
      current = { title: "", blocks: [] };
    }
  };

  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;
  let fenceLang = "";
  let codeLines: string[] = [];
  let paraLines: string[] = [];

  const flushPara = () => {
    if (paraLines.length === 0) return;
    const joined = stripInlineMdForMeasure(paraLines.join(" "));
    paraLines = [];
    if (!joined) return;
    if (!coverSubtitle && sections.length === 0 && current.blocks.length === 0) {
      coverSubtitle = joined.slice(0, 88);
    }
    if (/^==[\s\S]+==$/.test(joined)) {
      current.blocks.push({ kind: "highlight", text: joined.slice(2, -2).trim() });
    } else {
      current.blocks.push({ kind: "p", text: joined });
    }
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();

    if (inFence) {
      const closeRe = new RegExp(`^${fenceChar}{${fenceLen},}\\s*$`);
      if (closeRe.test(trimmed)) {
        const snippet = codeLines.slice(0, 14).join("\n");
        if (snippet.trim()) {
          current.blocks.push({
            kind: "code",
            text: codeLines.length > 14 ? `${snippet}\n...` : snippet,
            lang: fenceLang,
          });
        }
        inFence = false;
        codeLines = [];
        fenceLang = "";
      } else {
        codeLines.push(rawLine);
      }
      continue;
    }

    const fenceMatch = rawLine.match(/^\s*(`{3,}|~{3,})([A-Za-z0-9_-]*)\s*$/);
    if (fenceMatch) {
      flushPara();
      inFence = true;
      fenceChar = fenceMatch[1][0];
      fenceLen = fenceMatch[1].length;
      fenceLang = fenceMatch[2] || "";
      codeLines = [];
      continue;
    }

    if (/^<!--\s*(paywall|more)\s*-->$/i.test(trimmed)) {
      flushPara();
      continue;
    }

    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      flushPara();
      if (splitMode === "hr" || splitMode === "hr-or-h2") {
        pushCurrent();
      }
      continue;
    }

    const h1 = rawLine.match(/^#\s+(.+)$/);
    if (h1) {
      flushPara();
      if (!coverTitle) {
        coverTitle = stripInlineMdForMeasure(h1[1]);
        if (includeCover) continue;
      }
      current.blocks.push({ kind: "h2", text: stripInlineMdForMeasure(h1[1]) });
      continue;
    }

    const h2 = rawLine.match(/^##\s+(.+)$/);
    if (h2) {
      flushPara();
      const titleText = stripInlineMdForMeasure(h2[1]);
      if (splitMode === "h2" || splitMode === "hr-or-h2") {
        pushCurrent();
        current.title = titleText;
      } else {
        current.blocks.push({ kind: "h2", text: titleText });
      }
      continue;
    }

    const h3 = rawLine.match(/^#{3,4}\s+(.+)$/);
    if (h3) {
      flushPara();
      current.blocks.push({ kind: "h3", text: stripInlineMdForMeasure(h3[1]) });
      continue;
    }

    if (/^>\s*/.test(rawLine)) {
      flushPara();
      const q = rawLine.replace(/^>\s*/, "").replace(/^\[![A-Z]+\][+-]?\s*/i, "");
      if (q.trim()) {
        const prev = current.blocks[current.blocks.length - 1];
        if (prev && prev.kind === "quote") {
          prev.text += `\n${stripInlineMdForMeasure(q)}`;
        } else {
          current.blocks.push({ kind: "quote", text: stripInlineMdForMeasure(q) });
        }
      }
      continue;
    }

    const bullet = rawLine.match(/^\s*(?:[-*+]|\d+\.)\s+(.+)$/);
    if (bullet) {
      flushPara();
      const itemText = stripInlineMdForMeasure(bullet[1].replace(/^\[[ xX]\]\s+/, ""));
      if (itemText) current.blocks.push({ kind: "bullet", text: itemText });
      continue;
    }

    if (!trimmed) {
      flushPara();
      continue;
    }

    if (trimmed.startsWith("<!--") && trimmed.endsWith("-->")) {
      continue;
    }

    paraLines.push(trimmed);
  }
  flushPara();
  if (inFence && codeLines.length > 0) {
    current.blocks.push({ kind: "code", text: codeLines.slice(0, 14).join("\n"), lang: fenceLang });
  }
  pushCurrent();

  // 按视觉权重自动拆页，防止单张卡片内容溢出
  const contentCards: Omit<SocialCard, "index" | "total">[] = [];
  const sectionsToPaginate =
    splitMode === "auto"
      ? [{ title: "", blocks: sections.flatMap((s) => (s.title ? [{ kind: "h2" as const, text: s.title }, ...s.blocks] : s.blocks)) }]
      : sections;

  for (const sec of sectionsToPaginate) {
    if (sec.blocks.length === 0 && !sec.title) continue;
    const chunks: CardBlock[][] = [];
    let buf: CardBlock[] = [];
    let w = sec.title ? 48 : 0;

    for (const blk of sec.blocks) {
      const bw = estimateBlockWeight(blk);
      if (buf.length > 0 && w + bw > maxWeight) {
        chunks.push(buf);
        buf = [blk];
        w = (sec.title ? 48 : 0) + bw;
      } else {
        buf.push(blk);
        w += bw;
      }
    }
    if (buf.length > 0 || (chunks.length === 0 && sec.title)) {
      chunks.push(buf);
    }

    chunks.forEach((blkChunk, idx) => {
      const suffix = chunks.length > 1 ? ` (${idx + 1}/${chunks.length})` : "";
      contentCards.push({
        kind: "content",
        title: sec.title ? `${sec.title}${suffix}` : coverTitle || "核心要点",
        badge: opts.brandTag || opts.profile?.authorName || "知识卡片",
        blocks: blkChunk,
      });
    });
  }

  const finalList: Omit<SocialCard, "index" | "total">[] = [];
  if (includeCover) {
    finalList.push({
      kind: "cover",
      title: coverTitle || "精选干货分享",
      subtitle: coverSubtitle || "滑动查看完整核心要点、代码实践与总结 →",
      badge: opts.brandTag || opts.profile?.authorName || "VSMREADER 出品",
      tags: tags.length > 0 ? tags : [`约 ${stats.chars} 字`, `${stats.minutes} 分钟读完`],
      blocks: [],
    });
  }
  finalList.push(...contentCards);

  if (includeCta) {
    const p = opts.profile;
    const ctaBlocks: CardBlock[] = [];
    if (p?.slogan?.trim()) ctaBlocks.push({ kind: "quote", text: p.slogan.trim() });
    if (p?.columnName?.trim()) {
      ctaBlocks.push({
        kind: "highlight",
        text: `${p.columnName.trim()}${p.columnPrice?.trim() ? ` · ${p.columnPrice.trim()}` : ""}`,
      });
    }
    if (p?.consultingTitle?.trim()) {
      ctaBlocks.push({
        kind: "bullet",
        text: `${p.consultingTitle.trim()}${p.consultingContact?.trim() ? `：${p.consultingContact.trim()}` : ""}`,
      });
    }
    if (p?.wechatMp?.trim()) ctaBlocks.push({ kind: "bullet", text: `公众号：${p.wechatMp.trim()}` });
    if (p?.xiaohongshu?.trim()) ctaBlocks.push({ kind: "bullet", text: `小红书：${p.xiaohongshu.trim()}` });
    finalList.push({
      kind: "cta",
      title: p?.authorName?.trim() || "感谢阅读 · 收藏关注",
      subtitle: p?.roleTitle?.trim() || p?.followPrompt?.trim() || "点赞收藏防走失，下期继续分享实战干货",
      badge: "作者名片",
      blocks: ctaBlocks,
    });
  }

  if (finalList.length === 0) {
    finalList.push({
      kind: "cover",
      title: "精选干货分享",
      subtitle: "在编辑器中写入 Markdown 内容，即可实时生成高清图文卡片。",
      badge: "VSMREADER",
      tags: [],
      blocks: [],
    });
  }

  const total = finalList.length;
  return finalList.map((c, idx) => ({ ...c, index: idx + 1, total }));
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const lines: string[] = [];
  for (const para of text.split("\n")) {
    if (!para) {
      lines.push("");
      continue;
    }
    let line = "";
    for (const ch of para) {
      const test = line + ch;
      if (ctx.measureText(test).width > maxWidth && line.length > 0) {
        lines.push(line);
        line = ch === " " ? "" : ch;
      } else {
        line = test;
      }
    }
    if (line) lines.push(line);
  }
  return lines;
}

function cleanDisplayInline(s: string): string {
  return s.replace(/\*\*(.+?)\*\*/g, "$1").replace(/==(.+?)==/g, "$1").replace(/`([^`]+)`/g, "$1");
}

function loadImage(dataUrl: string): Promise<HTMLImageElement | null> {
  if (!dataUrl || typeof Image === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });
}

/** 将单张知识卡片渲染至 1080px 高清 HTML5 Canvas */
export async function renderCardToCanvas(
  canvas: HTMLCanvasElement,
  card: SocialCard,
  opts: {
    themeId: CardThemeId;
    ratioId: CardRatioId;
    profile?: CreatorProfile;
  },
): Promise<void> {
  const ratio = getCardRatio(opts.ratioId);
  const theme = getCardTheme(opts.themeId);
  canvas.width = ratio.width;
  canvas.height = ratio.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const W = ratio.width;
  const H = ratio.height;
  const PAD = 72;
  const fontStack = `'PingFang SC', 'Microsoft YaHei', 'Noto Sans SC', -apple-system, BlinkMacSystemFont, sans-serif`;
  const monoStack = `'JetBrains Mono', 'Cascadia Code', Consolas, Menlo, monospace`;

  // 背景渐变
  const grad = ctx.createLinearGradient(0, 0, W, H);
  grad.addColorStop(0, theme.bgStart);
  grad.addColorStop(1, theme.bgEnd);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // 顶部装饰彩条
  ctx.fillStyle = theme.accent;
  ctx.fillRect(0, 0, W, 14);

  // 主卡片内框
  drawRoundedRect(ctx, 36, 48, W - 72, H - 96, 36);
  ctx.fillStyle = theme.surface;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = theme.border;
  ctx.stroke();

  // 页眉：角标 + 页码
  ctx.font = `700 26px ${fontStack}`;
  const badgeText = (card.badge || "VSMREADER").slice(0, 24);
  const badgeW = Math.min(W - PAD * 2 - 140, ctx.measureText(badgeText).width + 44);
  drawRoundedRect(ctx, PAD, 94, badgeW, 52, 26);
  ctx.fillStyle = theme.tagBg;
  ctx.fill();
  ctx.fillStyle = theme.tagFg;
  ctx.textBaseline = "middle";
  ctx.fillText(badgeText, PAD + 22, 120);

  const pageStr = `${String(card.index).padStart(2, "0")} / ${String(card.total).padStart(2, "0")}`;
  ctx.font = `600 26px ${monoStack}`;
  ctx.fillStyle = theme.fgMuted;
  ctx.textAlign = "right";
  ctx.fillText(pageStr, W - PAD, 120);
  ctx.textAlign = "left";
  ctx.textBaseline = "top";

  const contentW = W - PAD * 2;
  let y = 188;
  const maxContentY = H - 150;

  if (card.kind === "cover") {
    // 封面大标题居中偏上排版
    y = Math.round(H * 0.24);
    ctx.fillStyle = theme.accent;
    ctx.fillRect(PAD, y - 34, 84, 10);

    ctx.font = `800 72px ${fontStack}`;
    ctx.fillStyle = theme.fg;
    const titleLines = wrapTextLines(ctx, cleanDisplayInline(card.title), contentW);
    for (const line of titleLines.slice(0, 4)) {
      ctx.fillText(line, PAD, y);
      y += 96;
    }

    if (card.subtitle) {
      y += 28;
      ctx.font = `400 34px ${fontStack}`;
      ctx.fillStyle = theme.fgMuted;
      const subLines = wrapTextLines(ctx, cleanDisplayInline(card.subtitle), contentW);
      for (const line of subLines.slice(0, 4)) {
        ctx.fillText(line, PAD, y);
        y += 54;
      }
    }

    if (card.tags && card.tags.length > 0) {
      y += 38;
      let tx = PAD;
      ctx.font = `600 26px ${fontStack}`;
      for (const tag of card.tags.slice(0, 4)) {
        const tw = ctx.measureText(`# ${tag}`).width + 38;
        if (tx + tw > W - PAD) {
          tx = PAD;
          y += 66;
        }
        drawRoundedRect(ctx, tx, y, tw, 50, 14);
        ctx.fillStyle = theme.accentSoft;
        ctx.fill();
        ctx.fillStyle = theme.accent;
        ctx.textBaseline = "middle";
        ctx.fillText(`# ${tag}`, tx + 19, y + 25);
        ctx.textBaseline = "top";
        tx += tw + 16;
      }
    }
  } else if (card.kind === "cta") {
    ctx.font = `800 54px ${fontStack}`;
    ctx.fillStyle = theme.fg;
    const tLines = wrapTextLines(ctx, card.title, contentW);
    for (const line of tLines.slice(0, 2)) {
      ctx.fillText(line, PAD, y);
      y += 72;
    }
    if (card.subtitle) {
      y += 8;
      ctx.font = `400 30px ${fontStack}`;
      ctx.fillStyle = theme.fgMuted;
      for (const line of wrapTextLines(ctx, card.subtitle, contentW).slice(0, 3)) {
        ctx.fillText(line, PAD, y);
        y += 46;
      }
    }
    y += 28;
    for (const blk of card.blocks.slice(0, 5)) {
      if (y > H - 460) break;
      ctx.font = `600 30px ${fontStack}`;
      const lines = wrapTextLines(ctx, blk.text, contentW - 44);
      const bh = lines.length * 46 + 26;
      drawRoundedRect(ctx, PAD, y, contentW, bh, 18);
      ctx.fillStyle = blk.kind === "highlight" ? theme.highlightBg : theme.accentSoft;
      ctx.fill();
      ctx.fillStyle = blk.kind === "highlight" ? theme.highlightFg : theme.fg;
      let by = y + 13;
      for (const l of lines) {
        ctx.fillText(l, PAD + 22, by);
        by += 46;
      }
      y += bh + 18;
    }

    // 二维码区域（仅光栅安全 data URL）
    const p = opts.profile;
    const qrs: { label: string; url: string }[] = [];
    if (p?.followQrDataUrl) qrs.push({ label: "扫码关注 / 加群", url: p.followQrDataUrl });
    if (p?.tipQrDataUrl) qrs.push({ label: "赞赏支持作者", url: p.tipQrDataUrl });
    if (qrs.length > 0) {
      const qrSize = 240;
      const startY = Math.max(y + 24, H - 450);
      const gap = 80;
      const totalW = qrs.length * qrSize + (qrs.length - 1) * gap;
      let qx = Math.round((W - totalW) / 2);
      for (const q of qrs) {
        drawRoundedRect(ctx, qx - 16, startY - 16, qrSize + 32, qrSize + 72, 20);
        ctx.fillStyle = "#ffffff";
        ctx.fill();
        ctx.strokeStyle = theme.border;
        ctx.stroke();
        const img = await loadImage(q.url);
        if (img) ctx.drawImage(img, qx, startY, qrSize, qrSize);
        ctx.font = `600 22px ${fontStack}`;
        ctx.fillStyle = "#334155";
        ctx.textAlign = "center";
        ctx.fillText(q.label, qx + qrSize / 2, startY + qrSize + 18);
        ctx.textAlign = "left";
        qx += qrSize + gap;
      }
    }
  } else {
    // 正文知识卡片
    ctx.font = `800 46px ${fontStack}`;
    ctx.fillStyle = theme.fg;
    for (const line of wrapTextLines(ctx, cleanDisplayInline(card.title), contentW).slice(0, 2)) {
      ctx.fillText(line, PAD, y);
      y += 62;
    }
    y += 10;
    ctx.fillStyle = theme.accent;
    ctx.fillRect(PAD, y, 76, 6);
    y += 34;

    for (const blk of card.blocks) {
      if (y >= maxContentY - 40) break;
      const cleanTxt = cleanDisplayInline(blk.text);

      if (blk.kind === "h2" || blk.kind === "h3") {
        y += 8;
        ctx.font = `700 ${blk.kind === "h2" ? 36 : 32}px ${fontStack}`;
        ctx.fillStyle = theme.accent;
        for (const l of wrapTextLines(ctx, cleanTxt, contentW)) {
          if (y > maxContentY - 30) break;
          ctx.fillText(l, PAD, y);
          y += blk.kind === "h2" ? 50 : 44;
        }
        y += 10;
      } else if (blk.kind === "code") {
        ctx.font = `400 24px ${monoStack}`;
        const codeLines = wrapTextLines(ctx, blk.text, contentW - 44).slice(0, 12);
        const bh = codeLines.length * 36 + 34;
        if (y + bh > maxContentY) break;
        drawRoundedRect(ctx, PAD, y, contentW, bh, 16);
        ctx.fillStyle = theme.codeBg;
        ctx.fill();
        ctx.fillStyle = theme.codeFg;
        let cy = y + 18;
        for (const l of codeLines) {
          ctx.fillText(l, PAD + 22, cy);
          cy += 36;
        }
        y += bh + 22;
      } else if (blk.kind === "quote") {
        ctx.font = `500 30px ${fontStack}`;
        const qLines = wrapTextLines(ctx, cleanTxt, contentW - 56);
        const bh = qLines.length * 46 + 26;
        if (y + bh > maxContentY) break;
        drawRoundedRect(ctx, PAD, y, contentW, bh, 14);
        ctx.fillStyle = theme.accentSoft;
        ctx.fill();
        ctx.fillStyle = theme.accent;
        ctx.fillRect(PAD, y, 8, bh);
        ctx.fillStyle = theme.fg;
        let qy = y + 14;
        for (const l of qLines) {
          ctx.fillText(l, PAD + 28, qy);
          qy += 46;
        }
        y += bh + 22;
      } else if (blk.kind === "highlight") {
        ctx.font = `700 32px ${fontStack}`;
        const hLines = wrapTextLines(ctx, cleanTxt, contentW - 40);
        const bh = hLines.length * 48 + 26;
        if (y + bh > maxContentY) break;
        drawRoundedRect(ctx, PAD, y, contentW, bh, 14);
        ctx.fillStyle = theme.highlightBg;
        ctx.fill();
        ctx.fillStyle = theme.highlightFg;
        let hy = y + 13;
        for (const l of hLines) {
          ctx.fillText(l, PAD + 20, hy);
          hy += 48;
        }
        y += bh + 22;
      } else if (blk.kind === "bullet") {
        ctx.font = `500 31px ${fontStack}`;
        const bLines = wrapTextLines(ctx, cleanTxt, contentW - 38);
        ctx.fillStyle = theme.accent;
        ctx.beginPath();
        ctx.arc(PAD + 10, y + 20, 7, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = theme.fg;
        for (const l of bLines) {
          if (y > maxContentY - 30) break;
          ctx.fillText(l, PAD + 34, y);
          y += 48;
        }
        y += 14;
      } else {
        ctx.font = `400 31px ${fontStack}`;
        ctx.fillStyle = theme.fg;
        for (const l of wrapTextLines(ctx, cleanTxt, contentW)) {
          if (y > maxContentY - 30) break;
          ctx.fillText(l, PAD, y);
          y += 49;
        }
        y += 18;
      }
    }
  }

  // 页脚分隔线与签名
  const footerY = H - 108;
  ctx.strokeStyle = theme.border;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(PAD, footerY - 16);
  ctx.lineTo(W - PAD, footerY - 16);
  ctx.stroke();

  const authorSign =
    opts.profile?.authorName?.trim() || opts.profile?.wechatMp?.trim() || "VsMReader 创作者工坊";
  ctx.font = `600 24px ${fontStack}`;
  ctx.fillStyle = theme.fgMuted;
  ctx.fillText(authorSign, PAD, footerY);

  ctx.textAlign = "right";
  ctx.fillText(card.index < card.total ? "左滑继续阅读 →" : "点赞 · 收藏 · 转发", W - PAD, footerY);
  ctx.textAlign = "left";
}

export function canvasToPngBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(async (blob) => {
      if (!blob) {
        reject(new Error("生成 PNG 失败"));
        return;
      }
      const buf = await blob.arrayBuffer();
      resolve(new Uint8Array(buf));
    }, "image/png");
  });
}
