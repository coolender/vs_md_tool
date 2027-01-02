import { md, ensureHighlighter, isHighlighterReady, setDocDir } from "./parser.ts";
import { theme } from "../theme/theme.ts";
import { resolveRelativeFromDir, safeDecodeURIComponent } from "../utils.ts";
import { preprocessThinkTags, preprocessSvgBlocks } from "./richTagsPlugin.ts";
import { sanitizeRenderedHtml } from "./htmlSanitize.ts";
import {
  MermaidSvgCache,
  normalizeBlockHtmlForDiff,
  planBlockDiff,
  type BlockSig,
} from "./blockDiff.ts";

/**
 * 渲染流水线（性能优化版）：
 * 1. md.render(src) -> HTML（Shiki 就绪后直接同步产出，零二次全量 innerHTML 赋值）
 * 2. Block-DOM 顶层块级增量 diff 挂载（data-line 归一化，大文档局部编辑复用其余全部 DOM）
 * 3. 异步后处理（仅针对新增/变更块）：
 *    a. 若首次 Shiki 未就绪且存在代码块，就绪后补一次增量高亮
 *    b. 本地图片路径 → asset 协议 URL（convertFileSrc）
 *    c. Mermaid SVG 内存缓存 0ms 复用，未命中才懒加载 mermaid.run()
 */

let mermaidReady: Promise<typeof import("mermaid")> | null = null;
const mermaidSvgCache = new MermaidSvgCache(120);
const containerGen = new WeakMap<HTMLElement, number>();
const blockSigMap = new WeakMap<Element, BlockSig>();

function currentMermaidTheme(): "dark" | "light" {
  return theme.resolved === "dark" ? "dark" : "light";
}

async function ensureMermaid(): Promise<typeof import("mermaid")> {
  if (!mermaidReady) {
    mermaidReady = (async () => {
      const mod = await import("mermaid");
      mod.default.initialize({
        startOnLoad: false,
        theme: theme.resolved === "dark" ? "dark" : "default",
        securityLevel: "strict",
      });
      return mod;
    })();
  }
  return mermaidReady;
}

/** 主题切换后重置 Mermaid 主题（已缓存的亮/暗 SVG 自动按主题 key 分开复用） */
export async function resetMermaidTheme() {
  if (!mermaidReady) return;
  const mod = await ensureMermaid();
  mod.default.initialize({
    startOnLoad: false,
    theme: theme.resolved === "dark" ? "dark" : "default",
    securityLevel: "strict",
  });
}

/** 同步渲染 Markdown -> 净化后 HTML 字符串 */
export function renderHtml(src: string): string {
  return sanitizeRenderedHtml(md.render(preprocessSvgBlocks(preprocessThinkTags(src))));
}

/** 仅同步变化块内部所有元素的 data-line 属性（保持现有节点状态与图片/SVG 不重建） */
function syncElementDataLines(oldEl: Element, newEl: Element): void {
  const oldLine = oldEl.getAttribute("data-line");
  const newLine = newEl.getAttribute("data-line");
  if (oldLine !== newLine) {
    if (newLine === null) oldEl.removeAttribute("data-line");
    else oldEl.setAttribute("data-line", newLine);
  }
  const oldNodes = oldEl.querySelectorAll("[data-line]");
  const newNodes = newEl.querySelectorAll("[data-line]");
  if (oldNodes.length === newNodes.length) {
    for (let i = 0; i < oldNodes.length; i++) {
      const nl = newNodes[i].getAttribute("data-line");
      if (nl !== null && oldNodes[i].getAttribute("data-line") !== nl) {
        oldNodes[i].setAttribute("data-line", nl);
      }
    }
  } else {
    const oAll = oldEl.querySelectorAll("*");
    const nAll = newEl.querySelectorAll("*");
    if (oAll.length === nAll.length) {
      for (let i = 0; i < oAll.length; i++) {
        const nl = nAll[i].getAttribute("data-line");
        if (nl === null) oAll[i].removeAttribute("data-line");
        else if (oAll[i].getAttribute("data-line") !== nl) oAll[i].setAttribute("data-line", nl);
      }
    }
  }
}

/** 将净化后的 HTML 增量 patch 到容器顶层块，返回新增或替换后的块元素列表 */
function patchContainerDom(container: HTMLElement, html: string): HTMLElement[] {
  const curTheme = currentMermaidTheme();
  const tpl = document.createElement("template");
  tpl.innerHTML = html;

  // 若存在非空白顶层裸文本节点（极少数自定义 HTML），走安全全量替换
  for (let i = 0; i < tpl.content.childNodes.length; i++) {
    const n = tpl.content.childNodes[i];
    if (n.nodeType === Node.TEXT_NODE && (n.nodeValue ?? "").trim().length > 0) {
      container.innerHTML = html;
      const all: HTMLElement[] = [];
      for (let k = 0; k < container.children.length; k++) {
        const el = container.children[k] as HTMLElement;
        blockSigMap.set(el, normalizeBlockHtmlForDiff(el.outerHTML, curTheme));
        all.push(el);
      }
      return all;
    }
  }

  const newEls = Array.from(tpl.content.children) as HTMLElement[];
  const oldEls = Array.from(container.children) as HTMLElement[];

  // 首次挂载或空容器直接整体写入一次 Fragment，避免逐个 diff 开销
  if (oldEls.length === 0) {
    for (const el of newEls) {
      blockSigMap.set(el, normalizeBlockHtmlForDiff(el.outerHTML, curTheme));
    }
    container.replaceChildren(tpl.content);
    return newEls;
  }

  // 若旧容器曾被外部清空或签名缺失，补算签名
  const oldSigs: BlockSig[] = oldEls.map((el) => {
    const saved = blockSigMap.get(el);
    if (saved) return saved;
    const computed = normalizeBlockHtmlForDiff(el.outerHTML, curTheme);
    blockSigMap.set(el, computed);
    return computed;
  });
  const newSigs: BlockSig[] = newEls.map((el) =>
    normalizeBlockHtmlForDiff(el.outerHTML, curTheme),
  );

  const plan = planBlockDiff(oldSigs, newSigs);
  if (!plan.changed) return [];

  for (const oi of plan.removedOldIndices) {
    oldEls[oi].remove();
  }

  const mounted: HTMLElement[] = [];
  let cursor: Node | null = container.firstChild;

  for (let ni = 0; ni < newEls.length; ni++) {
    const oi = plan.reuseOldIndex[ni];
    const newEl = newEls[ni];
    const sig = newSigs[ni];
    if (oi >= 0) {
      const reused = oldEls[oi];
      if (plan.syncLine[ni]) {
        syncElementDataLines(reused, newEl);
      }
      blockSigMap.set(reused, sig);
      if (reused !== cursor) {
        container.insertBefore(reused, cursor);
      } else {
        cursor = cursor?.nextSibling ?? null;
      }
    } else {
      blockSigMap.set(newEl, sig);
      container.insertBefore(newEl, cursor);
      mounted.push(newEl);
    }
  }

  // 清理多余残留文本节点
  while (cursor) {
    const next = cursor.nextSibling;
    if (cursor.nodeType === Node.TEXT_NODE && !(cursor.nodeValue ?? "").trim()) {
      container.removeChild(cursor);
    }
    cursor = next;
  }

  return mounted;
}

/** 是否 Tauri 桌面环境 */
function isTauriEnv(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

let _convertFileSrc: ((p: string, protocol?: string) => string) | null = null;
async function getConvertFileSrc() {
  if (!_convertFileSrc) {
    const mod = await import("@tauri-apps/api/core");
    _convertFileSrc = mod.convertFileSrc;
  }
  return _convertFileSrc;
}

const REMOTE_RE = /^(https?:|data:|blob:|asset:)/i;

/** 异步把新增块内本地图片 src 改写为 asset 协议 URL */
async function rewriteLocalImages(blocks: HTMLElement[], docDir: string | null) {
  if (!isTauriEnv() || blocks.length === 0) return;
  const imgs: HTMLImageElement[] = [];
  for (const blk of blocks) {
    if (blk.tagName === "IMG") imgs.push(blk as HTMLImageElement);
    else blk.querySelectorAll<HTMLImageElement>("img").forEach((img) => imgs.push(img));
  }
  if (imgs.length === 0) return;
  const convert = await getConvertFileSrc();
  for (const img of imgs) {
    const rawSrc = img.getAttribute("src") ?? "";
    if (!rawSrc || REMOTE_RE.test(rawSrc)) continue;
    const src = safeDecodeURIComponent(rawSrc);
    let abs: string | null = null;
    if (/^[A-Za-z]:[\\/]/.test(src)) {
      abs = src;
    } else if (src.startsWith("/")) {
      abs = src;
    } else if (docDir) {
      abs = resolveRelativeFromDir(docDir, src);
    }
    if (abs) {
      try {
        img.src = convert(abs);
      } catch {
        /* ignore */
      }
    }
  }
}

function appendMermaidEditButton(node: HTMLElement): void {
  if (node.querySelector(".mermaid-ai-edit-btn")) return;
  const editBtn = document.createElement("button");
  editBtn.type = "button";
  editBtn.className = "mermaid-ai-edit-btn";
  editBtn.textContent = "✨ 改图";
  editBtn.title = "使用 AI 修改此 Mermaid 图表";
  node.appendChild(editBtn);
}

function appendMermaidFixButton(node: HTMLElement): void {
  if (node.querySelector(".mermaid-fix-btn")) return;
  const fixBtn = document.createElement("button");
  fixBtn.type = "button";
  fixBtn.className = "mermaid-fix-btn";
  fixBtn.textContent = "✨ AI 一键修复语法";
  node.appendChild(fixBtn);
}

function collectMermaidNodes(blocks: HTMLElement[]): HTMLElement[] {
  const out: HTMLElement[] = [];
  for (const blk of blocks) {
    if (blk.classList.contains("mermaid") && !blk.querySelector("svg")) {
      out.push(blk);
    } else {
      blk.querySelectorAll<HTMLElement>(".mermaid").forEach((n) => {
        if (!n.querySelector("svg")) out.push(n);
      });
    }
  }
  return out;
}

/**
 * 渲染到指定容器，并执行增量后处理（Shiki 高亮增强 + 本地图片 + Mermaid 0ms 缓存）。
 */
export async function renderTo(
  src: string,
  container: HTMLElement,
  docDir: string | null = null,
) {
  const gen = (containerGen.get(container) ?? 0) + 1;
  containerGen.set(container, gen);
  setDocDir(docDir);

  const hlReadyBefore = isHighlighterReady();

  // 1. 立即执行一次渲染 + Block-DOM 增量挂载
  let mountedBlocks = patchContainerDom(container, renderHtml(src));

  // 2. 仅当首次 Shiki 尚未就绪且文档含代码块时，才异步加载并做一次增量补高亮
  if (!hlReadyBefore && container.querySelector(".code-block, pre.shiki")) {
    try {
      await ensureHighlighter();
      if (containerGen.get(container) !== gen) return;
      mountedBlocks = mountedBlocks.concat(patchContainerDom(container, renderHtml(src)));
    } catch (e) {
      console.error("[render] Shiki 加载失败，代码块将无高亮:", e);
    }
  }

  // 3. 本地图片路径 → asset 协议 URL（仅扫描本次新增/变更块）
  try {
    await rewriteLocalImages(mountedBlocks, docDir);
  } catch (e) {
    console.error("[render] 本地图片改写失败:", e);
  }
  if (containerGen.get(container) !== gen) return;

  // 4. Mermaid：0ms 内存缓存直出，仅未命中节点懒加载 mermaid.run()
  const mermaidNodes = collectMermaidNodes(mountedBlocks);
  if (mermaidNodes.length === 0) return;

  const curTheme = currentMermaidTheme();
  const uncached: HTMLElement[] = [];

  for (const n of mermaidNodes) {
    const mSrc = n.getAttribute("data-source") ?? "";
    const cachedSvg = mermaidSvgCache.get(mSrc, curTheme);
    if (cachedSvg) {
      n.innerHTML = cachedSvg;
      n.setAttribute("data-processed", "true");
      appendMermaidEditButton(n);
    } else {
      uncached.push(n);
    }
  }

  if (uncached.length === 0) return;

  const mod = await ensureMermaid();
  if (containerGen.get(container) !== gen) return;

  for (const n of uncached) {
    if (!container.contains(n)) continue;
    const mSrc = n.getAttribute("data-source") ?? "";
    try {
      n.removeAttribute("data-processed");
      // 使用 textContent 设置源码，防止恶意源码注入执行 HTML
      n.textContent = mSrc;
      await mod.default.run({ nodes: [n] });
      if (containerGen.get(container) !== gen) return;

      const svgEl = n.querySelector("svg");
      const hasSvg = Boolean(svgEl) && !n.querySelector(".error-icon");
      if (hasSvg && svgEl) {
        mermaidSvgCache.set(mSrc, curTheme, svgEl.outerHTML);
        appendMermaidEditButton(n);
      } else {
        n.setAttribute("data-error", "Mermaid 渲染出现语法错误");
        n.className = "mermaid-error";
        appendMermaidFixButton(n);
      }
    } catch (e) {
      console.error("[render] Mermaid 渲染失败:", e, "\n源码:\n", mSrc);
      n.textContent = `Mermaid 渲染失败:\n${mSrc}`;
      n.className = "mermaid-error";
      n.setAttribute("data-error", String(e));
      n.setAttribute(
        "style",
        "color:var(--danger, #d33);padding:0.6em;border:1px dashed currentColor;border-radius:4px;white-space:pre-wrap",
      );
      appendMermaidFixButton(n);
    }
  }
}
