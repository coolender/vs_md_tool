export type SlideThemeId =
  | "obsidian-tech"
  | "keynote-light"
  | "deep-navy"
  | "emerald-growth"
  | "warm-editorial"
  | "cyber-aurora";

export interface SlideTheme {
  id: SlideThemeId;
  name: string;
  bg: string;
  surface: string;
  fg: string;
  muted: string;
  accent: string;
  codeBg: string;
  border: string;
  gradient: string;
  isDark: boolean;
}

export const SLIDE_THEMES: SlideTheme[] = [
  {
    id: "obsidian-tech",
    name: "极客黑曜",
    bg: "#0b1120",
    surface: "#111b2e",
    fg: "#f1f5f9",
    muted: "#94a3b8",
    accent: "#38bdf8",
    codeBg: "#020617",
    border: "rgba(148,163,184,0.22)",
    gradient: "radial-gradient(circle at 12% 10%, rgba(56,189,248,0.18), transparent 44%), radial-gradient(circle at 88% 85%, rgba(99,102,241,0.16), transparent 48%)",
    isDark: true,
  },
  {
    id: "keynote-light",
    name: "极简白金",
    bg: "#f8fafc",
    surface: "#ffffff",
    fg: "#0f172a",
    muted: "#475569",
    accent: "#2563eb",
    codeBg: "#f1f5f9",
    border: "rgba(15,23,42,0.12)",
    gradient: "radial-gradient(circle at 90% 10%, rgba(37,99,235,0.08), transparent 46%), radial-gradient(circle at 10% 90%, rgba(14,165,233,0.06), transparent 48%)",
    isDark: false,
  },
  {
    id: "deep-navy",
    name: "深海研报",
    bg: "#0c192c",
    surface: "#132642",
    fg: "#f8fafc",
    muted: "#cbd5e1",
    accent: "#f59e0b",
    codeBg: "#07101d",
    border: "rgba(245,158,11,0.24)",
    gradient: "radial-gradient(circle at 85% 15%, rgba(245,158,11,0.15), transparent 42%), radial-gradient(circle at 15% 88%, rgba(59,130,246,0.16), transparent 46%)",
    isDark: true,
  },
  {
    id: "emerald-growth",
    name: "森系增长",
    bg: "#071b16",
    surface: "#0d2922",
    fg: "#ecfdf5",
    muted: "#a7f3d0",
    accent: "#34d399",
    codeBg: "#04120e",
    border: "rgba(52,211,153,0.22)",
    gradient: "radial-gradient(circle at 15% 12%, rgba(52,211,153,0.16), transparent 44%), radial-gradient(circle at 85% 85%, rgba(20,184,166,0.14), transparent 46%)",
    isDark: true,
  },
  {
    id: "warm-editorial",
    name: "暖纸刊物",
    bg: "#fbf6ee",
    surface: "#fffdf8",
    fg: "#292018",
    muted: "#6b5a49",
    accent: "#c2410c",
    codeBg: "#f3eadb",
    border: "rgba(41,32,24,0.14)",
    gradient: "radial-gradient(circle at 86% 14%, rgba(194,65,12,0.08), transparent 44%), radial-gradient(circle at 12% 88%, rgba(217,119,6,0.08), transparent 48%)",
    isDark: false,
  },
  {
    id: "cyber-aurora",
    name: "赛博极光",
    bg: "#0d0a1a",
    surface: "#17112e",
    fg: "#f5f3ff",
    muted: "#c4b5fd",
    accent: "#e879f9",
    codeBg: "#070511",
    border: "rgba(232,121,249,0.24)",
    gradient: "radial-gradient(circle at 14% 12%, rgba(232,121,249,0.18), transparent 42%), radial-gradient(circle at 88% 82%, rgba(34,211,238,0.16), transparent 46%)",
    isDark: true,
  },
];

export function getSlideTheme(id: SlideThemeId): SlideTheme {
  return SLIDE_THEMES.find((t) => t.id === id) ?? SLIDE_THEMES[0];
}

export type SlideLayout = "cover" | "section" | "two-col" | "code-focus" | "standard";

export interface SlideItem {
  index: number;
  title: string;
  markdown: string;
  notes: string;
  hasExplicitNotes: boolean;
  layout: SlideLayout;
  words: number;
  estSeconds: number;
}

export interface SlideDeck {
  title: string;
  slides: SlideItem[];
  totalWords: number;
  totalSeconds: number;
}

function countSlideWords(text: string): number {
  const cjk = (text.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const ascii = (text.replace(/[\u4e00-\u9fff]/g, " ").match(/[A-Za-z0-9_]+/g) ?? []).length;
  return cjk + ascii;
}

function stripFrontmatter(md: string): { titleHint: string; body: string } {
  const m = md.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!m) return { titleHint: "", body: md };
  const titleMatch = m[1].match(/^title\s*:\s*["']?(.+?)["']?\s*$/m);
  return {
    titleHint: titleMatch ? titleMatch[1].trim() : "",
    body: md.slice(m[0].length),
  };
}

/** 从单页幻灯片 Markdown 抽离讲稿备注（HTML note 注释 / :::notes 块 / > Note: 引用） */
function extractSpeakerNotes(raw: string): { markdown: string; notes: string; explicit: boolean } {
  const noteParts: string[] = [];
  let text = raw;

  // <!-- note: ... --> or <!-- speaker: ... -->
  text = text.replace(/<!--\s*(?:note|speaker|讲稿|备注)\s*[:：]\s*([\s\S]*?)-->/gi, (_m, g1: string) => {
    const clean = g1.trim();
    if (clean) noteParts.push(clean);
    return "";
  });

  // :::notes ... :::
  text = text.replace(/^:::notes?\s*\r?\n([\s\S]*?)^:::\s*$/gim, (_m, g1: string) => {
    const clean = g1.trim();
    if (clean) noteParts.push(clean);
    return "";
  });

  // > Note: ... / > 🎤 ...
  const lines = text.split(/\r?\n/);
  const keepLines: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const nm = lines[i].match(/^>\s*(?:Note\s*[:：]|🎤\s*|讲稿\s*[:：])(.*)$/i);
    if (nm) {
      const buf = [nm[1].trim()];
      while (i + 1 < lines.length && /^>\s?/.test(lines[i + 1])) {
        i++;
        buf.push(lines[i].replace(/^>\s?/, "").trim());
      }
      const joined = buf.filter(Boolean).join("\n");
      if (joined) noteParts.push(joined);
      continue;
    }
    keepLines.push(lines[i]);
  }

  return {
    markdown: keepLines.join("\n").trim(),
    notes: noteParts.join("\n\n").trim(),
    explicit: noteParts.length > 0,
  };
}

function detectHeading(md: string, fallback: string): string {
  const lines = md.split(/\r?\n/);
  let inFence = false;
  for (const l of lines) {
    const t = l.trimStart();
    if (/^(```|~~~)/.test(t)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const m = t.match(/^#{1,3}\s+(.+)$/);
    if (m) return m[1].trim().replace(/[*`~=]/g, "");
  }
  return fallback;
}

function detectLayout(md: string, index: number, total: number): SlideLayout {
  if (index === 0) return "cover";
  const hasFence = /```|~~~/.test(md);
  const lines = md.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const onlyHeading = lines.length <= 2 && lines.every((l) => /^#{1,3}\s+|^>/.test(l.trim()));
  if (onlyHeading && total > 2) return "section";
  if (hasFence && lines.length <= 24) return "code-focus";
  if (/^\|\s*[^|]+\s*\|/m.test(md) && /\|\s*---/.test(md)) return "standard";
  const bulletCount = lines.filter((l) => /^[-*+]\s+|^\d+\.\s+/.test(l.trim())).length;
  if (bulletCount >= 6) return "two-col";
  return "standard";
}

function buildFallbackNote(title: string, md: string): string {
  const plain = md
    .replace(/```[\s\S]*?```/g, "（此处演示代码示例）")
    .replace(/\$\$[\s\S]*?\$\$/g, "（此处展示核心公式）")
    .replace(/^#+\s*/gm, "")
    .replace(/[*`~>]/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 4)
    .join("；");
  return plain ? `【${title}】要点提示：${plain}` : `【${title}】展开讲解本页核心内容。`;
}

/** 围栏与数学块感知的 Markdown → 16:9 幻灯片解析器（绝不在代码块或 $$...$$ 内错误分页） */
export function parseMarkdownToSlides(
  rawMarkdown: string,
  opts?: { splitMode?: "auto" | "hr" | "h2"; defaultTitle?: string },
): SlideDeck {
  const splitMode = opts?.splitMode ?? "auto";
  const { titleHint, body } = stripFrontmatter(rawMarkdown || "");
  const lines = body.split(/\r?\n/);

  // 先检测是否存在顶层 `---` 分页线（跳过代码块与 $$ 块）
  const hrIndices: number[] = [];
  const h2Indices: number[] = [];
  let inFence = false;
  let fenceChar = "";
  let inMath = false;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    const fenceMatch = trimmed.match(/^(`{3,}|~{3,})/);
    if (fenceMatch && !inMath) {
      if (!inFence) {
        inFence = true;
        fenceChar = fenceMatch[1][0];
      } else if (fenceMatch[1][0] === fenceChar) {
        inFence = false;
        fenceChar = "";
      }
      continue;
    }
    if (!inFence && trimmed === "$$") {
      inMath = !inMath;
      continue;
    }
    if (inFence || inMath) continue;

    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      hrIndices.push(i);
    } else if (/^#{1,2}\s+/.test(trimmed)) {
      h2Indices.push(i);
    }
  }

  const useHr = splitMode === "hr" || (splitMode === "auto" && hrIndices.length > 0);
  const chunks: string[] = [];

  if (useHr) {
    let start = 0;
    for (const idx of hrIndices) {
      const seg = lines.slice(start, idx).join("\n").trim();
      if (seg) chunks.push(seg);
      start = idx + 1;
    }
    const tail = lines.slice(start).join("\n").trim();
    if (tail) chunks.push(tail);
  } else {
    let buf: string[] = [];
    let fOpen = false;
    let fChar = "";
    let mOpen = false;
    for (const line of lines) {
      const trimmed = line.trim();
      const fm = trimmed.match(/^(`{3,}|~{3,})/);
      if (fm && !mOpen) {
        if (!fOpen) {
          fOpen = true;
          fChar = fm[1][0];
        } else if (fm[1][0] === fChar) {
          fOpen = false;
          fChar = "";
        }
        buf.push(line);
        continue;
      }
      if (!fOpen && trimmed === "$$") {
        mOpen = !mOpen;
        buf.push(line);
        continue;
      }
      if (!fOpen && !mOpen && /^#{1,2}\s+/.test(trimmed) && buf.join("\n").trim()) {
        chunks.push(buf.join("\n").trim());
        buf = [line];
      } else {
        buf.push(line);
      }
    }
    if (buf.join("\n").trim()) chunks.push(buf.join("\n").trim());
  }

  if (chunks.length === 0) {
    chunks.push(`# ${opts?.defaultTitle || titleHint || "演示文稿"}\n\n在 Markdown 中使用 \`---\` 或 \`## 标题\` 分页即可开始演播。`);
  }

  const slides: SlideItem[] = chunks.map((chunk, idx) => {
    const ext = extractSpeakerNotes(chunk);
    const md = ext.markdown || chunk;
    const title = detectHeading(md, idx === 0 ? titleHint || opts?.defaultTitle || "封面" : `第 ${idx + 1} 页`);
    const words = countSlideWords(md);
    const estSeconds = Math.max(12, Math.round(words / 3.8));
    return {
      index: idx,
      title,
      markdown: md,
      notes: ext.explicit ? ext.notes : buildFallbackNote(title, md),
      hasExplicitNotes: ext.explicit,
      layout: detectLayout(md, idx, chunks.length),
      words,
      estSeconds,
    };
  });

  const deckTitle = titleHint || slides[0]?.title || opts?.defaultTitle || "VsMReader 演示文稿";
  const totalWords = slides.reduce((sum, s) => sum + s.words, 0);
  const totalSeconds = slides.reduce((sum, s) => sum + s.estSeconds, 0);
  return { title: deckTitle, slides, totalWords, totalSeconds };
}

function escapeHtmlAttr(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** 防止导出 HTML 内联 <script> 被 </script> 或 HTML 注释逃逸 */
function safeJsonForScript(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function stripInteractiveScripts(html: string): string {
  return html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
}

/** 导出零依赖、双击即播的独立 `.slides.html` 演示文稿（含快捷键、讲稿提词器、网格总览、激光笔与打印分页） */
export function buildStandaloneSlidesHtml(
  deck: SlideDeck,
  renderedSlideHtmls: string[],
  opts: { themeId: SlideThemeId; title?: string; author?: string; katexCss?: string },
): string {
  const th = getSlideTheme(opts.themeId);
  const docTitle = (opts.title || deck.title || "VsMReader Slides").trim();
  const author = (opts.author || "").trim();

  const slideData = deck.slides.map((s, i) => ({
    index: i,
    title: s.title,
    notes: s.notes,
    layout: s.layout,
    html: stripInteractiveScripts(renderedSlideHtmls[i] ?? ""),
  }));

  const safeDataJson = safeJsonForScript(slideData);

  const staticSlidesMarkup = slideData
    .map(
      (s, i) =>
        `<section class="slide layout-${s.layout}${i === 0 ? " active" : ""}" data-index="${i}">
          <div class="slide-inner">${s.html}</div>
          <footer class="slide-foot"><span>${escapeHtmlAttr(author || docTitle)}</span><span>${i + 1} / ${slideData.length}</span></footer>
        </section>`,
    )
    .join("\n");

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtmlAttr(docTitle)}</title>
<style>
:root{--bg:${th.bg};--surface:${th.surface};--fg:${th.fg};--muted:${th.muted};--accent:${th.accent};--code-bg:${th.codeBg};--border:${th.border};}
*{box-sizing:border-box;}
html,body{margin:0;width:100%;height:100%;background:var(--bg);color:var(--fg);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",system-ui,sans-serif;overflow:hidden;}
body{background-image:${th.gradient};}
.stage{position:relative;width:100vw;height:100vh;display:flex;align-items:center;justify-content:center;padding:24px 28px 56px;}
.slide{display:none;position:relative;width:min(100%,calc((100vh - 80px)*16/9));aspect-ratio:16/9;background:var(--surface);border:1px solid var(--border);border-radius:18px;box-shadow:0 24px 64px rgba(0,0,0,${th.isDark ? "0.45" : "0.14"});padding:5.2% 6.2% 4.6%;flex-direction:column;justify-content:center;overflow:hidden;}
.slide.active{display:flex;}
.slide-inner{flex:1;min-height:0;overflow:auto;display:flex;flex-direction:column;justify-content:center;font-size:clamp(15px,1.55vw,24px);line-height:1.58;}
.slide.layout-cover .slide-inner{align-items:center;text-align:center;}
.slide.layout-cover h1{font-size:2.35em;margin:0 0 .45em;line-height:1.18;color:var(--fg);}
.slide.layout-section .slide-inner{align-items:center;text-align:center;}
.slide.layout-section h1,.slide.layout-section h2{font-size:2.1em;color:var(--accent);}
.slide h1,.slide h2{margin:0 0 .5em;line-height:1.25;border-bottom:2px solid color-mix(in srgb,var(--accent) 40%,transparent);padding-bottom:.22em;}
.slide.layout-cover h1,.slide.layout-section h1,.slide.layout-section h2{border-bottom:none;}
.slide h3{margin:.55em 0 .35em;color:var(--accent);}
.slide p{margin:0 0 .6em;}
.slide ul,.slide ol{margin:0 0 .6em;padding-left:1.35em;}
.slide li{margin:.28em 0;}
.slide code{font-family:ui-monospace,Consolas,monospace;background:var(--code-bg);padding:.1em .35em;border-radius:5px;font-size:.86em;}
.slide pre{background:var(--code-bg);border:1px solid var(--border);border-radius:10px;padding:.8em 1em;overflow:auto;font-size:.72em;line-height:1.45;}
.slide pre code{background:none;padding:0;}
.slide blockquote{margin:.4em 0;padding:.5em .9em;border-left:4px solid var(--accent);background:color-mix(in srgb,var(--accent) 10%,transparent);border-radius:0 8px 8px 0;}
.slide table{width:100%;border-collapse:collapse;font-size:.8em;margin:.4em 0;}
.slide th,.slide td{border:1px solid var(--border);padding:.4em .65em;text-align:left;}
.slide th{background:color-mix(in srgb,var(--accent) 12%,transparent);}
.slide img,.slide svg{max-width:100%;max-height:54vh;height:auto;}
.slide mark{background:rgba(250,204,21,0.32);color:inherit;padding:.05em .22em;border-radius:4px;}
.slide-foot{display:flex;justify-content:space-between;align-items:center;font-size:12px;color:var(--muted);padding-top:10px;border-top:1px solid var(--border);margin-top:8px;}
.bar{position:fixed;left:0;right:0;bottom:0;height:44px;display:flex;align-items:center;justify-content:space-between;padding:0 18px;background:color-mix(in srgb,var(--bg) 88%,transparent);border-top:1px solid var(--border);backdrop-filter:blur(8px);font-size:12.5px;color:var(--muted);}
.bar button{background:var(--surface);color:var(--fg);border:1px solid var(--border);border-radius:6px;padding:4px 10px;cursor:pointer;font-size:12px;margin-left:6px;}
.bar button:hover{border-color:var(--accent);color:var(--accent);}
.prog{position:fixed;top:0;left:0;height:3px;background:var(--accent);transition:width .2s;}
.notes-panel{display:none;position:fixed;right:18px;bottom:54px;width:min(420px,90vw);max-height:38vh;overflow:auto;background:var(--surface);border:1px solid var(--accent);border-radius:12px;padding:12px 14px;box-shadow:0 12px 36px rgba(0,0,0,0.35);font-size:13.5px;line-height:1.55;}
.notes-panel.open{display:block;}
.notes-head{display:flex;justify-content:space-between;font-size:12px;color:var(--accent);font-weight:600;margin-bottom:6px;}
.grid-ov{display:none;position:fixed;inset:0;z-index:20;background:color-mix(in srgb,var(--bg) 96%,transparent);padding:28px;overflow:auto;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:16px;align-content:start;}
.grid-ov.open{display:grid;}
.gcard{background:var(--surface);border:1px solid var(--border);border-radius:10px;padding:14px;cursor:pointer;min-height:120px;display:flex;flex-direction:column;justify-content:space-between;}
.gcard.cur,.gcard:hover{border-color:var(--accent);}
.laser{display:none;position:fixed;z-index:40;width:18px;height:18px;border-radius:50%;background:rgba(239,68,68,0.92);box-shadow:0 0 18px 8px rgba(239,68,68,0.48);pointer-events:none;transform:translate(-50%,-50%);}
.laser.on{display:block;}
.code-toolbar,.mermaid-ai-edit-btn,.mermaid-fix-btn{display:none!important;}
${opts.katexCss || ""}
@media print{
  html,body{overflow:visible;height:auto;background:#fff;color:#111;}
  .stage{display:block;padding:0;height:auto;}
  .slide{display:flex!important;width:100%;height:auto;min-height:520px;aspect-ratio:16/9;box-shadow:none;page-break-after:always;border-radius:0;border:1px solid #ddd;}
  .bar,.prog,.notes-panel,.grid-ov,.laser{display:none!important;}
}
</style>
</head>
<body>
<div class="prog" id="prog"></div>
<main class="stage">${staticSlidesMarkup}</main>
<aside class="notes-panel" id="notesPanel">
  <div class="notes-head"><span>提词器讲稿</span><span id="timerTxt">00:00</span></div>
  <div id="notesText"></div>
</aside>
<div class="grid-ov" id="gridOv"></div>
<div class="laser" id="laser"></div>
<div class="bar">
  <div id="statusTxt">1 / ${slideData.length} · ${escapeHtmlAttr(docTitle)}</div>
  <div>
    <button id="prevBtn">← 上页</button>
    <button id="nextBtn">下页 →</button>
    <button id="gridBtn">总览 (G)</button>
    <button id="notesBtn">提词 (N)</button>
    <button id="laserBtn">激光笔 (L)</button>
    <button id="fsBtn">全屏 (F)</button>
  </div>
</div>
<script>
const SLIDES = ${safeDataJson};
let cur = 0, sec = 0, laserOn = false;
const els = Array.from(document.querySelectorAll('.slide'));
const prog = document.getElementById('prog');
const statusTxt = document.getElementById('statusTxt');
const notesPanel = document.getElementById('notesPanel');
const notesText = document.getElementById('notesText');
const timerTxt = document.getElementById('timerTxt');
const gridOv = document.getElementById('gridOv');
const laser = document.getElementById('laser');
function render(){
  els.forEach((el,i)=>el.classList.toggle('active', i===cur));
  prog.style.width = ((cur+1)/Math.max(1,SLIDES.length)*100)+'%';
  statusTxt.textContent = (cur+1)+' / '+SLIDES.length+' · '+(SLIDES[cur]?.title||'');
  notesText.textContent = SLIDES[cur]?.notes || '';
  Array.from(gridOv.children).forEach((c,i)=>c.classList.toggle('cur',i===cur));
}
function go(i){ cur = Math.max(0, Math.min(SLIDES.length-1, i)); render(); }
SLIDES.forEach((s,i)=>{
  const d = document.createElement('div'); d.className='gcard';
  const t = document.createElement('div'); t.style.fontWeight='600'; t.textContent=(i+1)+'. '+s.title;
  const n = document.createElement('div'); n.style.fontSize='11px'; n.style.color='var(--muted)'; n.textContent=(s.notes||'').slice(0,56);
  d.append(t,n); d.onclick=()=>{ go(i); gridOv.classList.remove('open'); }; gridOv.appendChild(d);
});
document.getElementById('prevBtn').onclick=()=>go(cur-1);
document.getElementById('nextBtn').onclick=()=>go(cur+1);
document.getElementById('gridBtn').onclick=()=>gridOv.classList.toggle('open');
document.getElementById('notesBtn').onclick=()=>notesPanel.classList.toggle('open');
document.getElementById('laserBtn').onclick=()=>{ laserOn=!laserOn; laser.classList.toggle('on',laserOn); };
document.getElementById('fsBtn').onclick=()=>{ if(!document.fullscreenElement) document.documentElement.requestFullscreen?.(); else document.exitFullscreen?.(); };
window.addEventListener('mousemove',(e)=>{ if(!laserOn) return; laser.style.left=e.clientX+'px'; laser.style.top=e.clientY+'px'; });
window.addEventListener('keydown',(e)=>{
  if(e.key==='ArrowRight'||e.key===' '||e.key==='PageDown'){ e.preventDefault(); go(cur+1); }
  else if(e.key==='ArrowLeft'||e.key==='PageUp'){ e.preventDefault(); go(cur-1); }
  else if(e.key==='Home'){ go(0); }
  else if(e.key==='End'){ go(SLIDES.length-1); }
  else if(e.key==='g'||e.key==='G'){ gridOv.classList.toggle('open'); }
  else if(e.key==='n'||e.key==='N'){ notesPanel.classList.toggle('open'); }
  else if(e.key==='l'||e.key==='L'){ laserOn=!laserOn; laser.classList.toggle('on',laserOn); }
  else if(e.key==='f'||e.key==='F'){ document.getElementById('fsBtn').click(); }
  else if(e.key==='Escape'){ gridOv.classList.remove('open'); laserOn=false; laser.classList.remove('on'); }
});
setInterval(()=>{ sec++; const m=String(Math.floor(sec/60)).padStart(2,'0'), s=String(sec%60).padStart(2,'0'); timerTxt.textContent=m+':'+s; },1000);
render();
</script>
</body>
</html>`;
}
