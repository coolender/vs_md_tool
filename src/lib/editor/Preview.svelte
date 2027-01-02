<script lang="ts">
  import { onMount, onDestroy } from "svelte";
  import { get } from "svelte/store";
  import { renderTo, resetMermaidTheme } from "../markdown/render.ts";
  import { activeHeadingId, saveActiveHeading } from "../stores/outline.ts";
  import { doc, tabs, setContent, openFileInTab, switchTab, findTabByPath, samePath } from "../stores/doc.ts";
  import { activeBooks, getSavedBookProgress, recordBookScroll, switchBookChapter } from "../formats/bookStore.ts";
  import { pushRecent } from "../stores/recent.ts";
  import { scheduleAutoSave } from "../stores/fileWatch.ts";
  import { recordNav } from "../stores/navHistory.ts";
  import { resolvedTheme } from "../theme/theme.ts";
  import { isTauri, readTextFile } from "../tauri/fs.ts";
  import { tr } from "../i18n/index.ts";
  import { isMobileShell } from "../mobile/store.ts";
  import {
    computePinchFontSize,
    detectChapterSwipe,
    detectEdgeTap,
    touchDistance,
  } from "../mobile/gestures.ts";
  import { themePrefs, updateThemePrefs, MIN_FONT_SIZE, MAX_FONT_SIZE } from "../stores/themePrefs.ts";
  import Lightbox, { type LightboxItem } from "../components/Lightbox.svelte";
  import PreviewFind from "./PreviewFind.svelte";
  import { aiConfig, aiPanelOpen, activeXRay, getActiveProfile, getLinkedReposForDoc } from "../ai/store.ts";
  import { openCodePeek, parseCodeReference } from "../ai/codePeek.ts";
  import { diffScratchBase, openScratchDiffWorkbench } from "../code/gitClient.ts";
  import {
    elderCareMode,
    elderFontSize,
    setElderCareMode,
    setElderFontSize,
    clozeMode,
    setClozeActive,
    setClozeRevealAll,
    updateClozeCounts,
  } from "../persona/store.ts";
  import {
    ttsState,
    openTtsBar,
    startTtsForContainer,
    startTtsFromElement,
    findSpeakableBlock,
    notifyPreviewRendered,
    pauseOrResumeTts,
    stopTts,
  } from "../persona/ttsReader.ts";
  import { completeAiChat, stripCodeFence } from "../ai/client.ts";
  import { buildMermaidFixPrompt, buildMermaidEditPrompt } from "../ai/presets.ts";
  import {
    currentAnnotations,
    loadAnnotationsForPath,
    addSidecarAnnotation,
    applyReadingOverlays,
    clearReadingOverlays,
    solidifyXRayToMarkdown,
  } from "../ai/annotations.ts";
  import {
    basename,
    debounce,
    slugify,
    parseLocalHref,
    resolveLocalPath,
    safeDecodeURIComponent,
  } from "../utils.ts";

  // props
  export let source: string;
  export let mode: "split" | "read" | "edit" = "split";
  export let tabId: string = "";

  let container: HTMLElement;
  let token = 0;
  let scrollEl: HTMLElement;
  let io: IntersectionObserver | null = null;

  let findOpen = false;
  let findRef: PreviewFind;
  let readProgress = 0;
  let showBackTop = false;
  let scrollRaf: number | null = null;
  let pinchHudText = "";
  let pinchHudTimer: ReturnType<typeof setTimeout> | null = null;

  // 触摸手势状态（双指捏合调字号 + 电子书滑屏/边缘轻点翻章）
  let touchStartX = 0;
  let touchStartY = 0;
  let touchStartMs = 0;
  let touchWasMulti = false;
  let touchInsideScrollable = false;
  let touchInteractive = false;
  let pinchStartDist = 0;
  let pinchStartFontSize = 16;

  function showPinchHud(size: number) {
    pinchHudText = `${size}px`;
    if (pinchHudTimer) clearTimeout(pinchHudTimer);
    pinchHudTimer = setTimeout(() => {
      pinchHudText = "";
      pinchHudTimer = null;
    }, 850);
  }

  function handleTouchStart(e: TouchEvent) {
    const target = e.target as HTMLElement | null;
    if (e.touches.length === 2) {
      touchWasMulti = true;
      pinchStartDist = touchDistance(
        { x: e.touches[0].clientX, y: e.touches[0].clientY },
        { x: e.touches[1].clientX, y: e.touches[1].clientY },
      );
      pinchStartFontSize = $themePrefs.readingFontSize;
      return;
    }
    if (e.touches.length === 1) {
      const t0 = e.touches[0];
      touchStartX = t0.clientX;
      touchStartY = t0.clientY;
      touchStartMs = Date.now();
      touchWasMulti = false;
      pinchStartDist = 0;
      touchInsideScrollable = Boolean(
        target?.closest("pre, table, .code-block, .katex-display, .mermaid, input, textarea, select"),
      );
      touchInteractive = Boolean(
        target?.closest("a, button, input, textarea, select, mark, code, .mermaid, img, .tts-para-hover-btn, .ebook-chapter-nav, .study-care-bar, .xray-bar"),
      );
    }
  }

  function handleTouchMove(e: TouchEvent) {
    if (e.touches.length === 2 && pinchStartDist >= 24) {
      const dist = touchDistance(
        { x: e.touches[0].clientX, y: e.touches[0].clientY },
        { x: e.touches[1].clientX, y: e.touches[1].clientY },
      );
      const next = computePinchFontSize(
        pinchStartFontSize,
        pinchStartDist,
        dist,
        MIN_FONT_SIZE,
        MAX_FONT_SIZE,
      );
      if (next !== null) {
        e.preventDefault();
        if (next !== $themePrefs.readingFontSize) {
          updateThemePrefs({ readingFontSize: next });
        }
        showPinchHud(next);
      }
    }
  }

  function handleTouchEnd(e: TouchEvent) {
    const bk = get(activeBooks)[tabId];
    if (!bk || bk.loading || bk.book.chapters.length <= 1 || e.changedTouches.length !== 1) {
      if (e.touches.length === 0) pinchStartDist = 0;
      return;
    }
    const endT = e.changedTouches[0];
    const durationMs = Date.now() - touchStartMs;
    const swipe = detectChapterSwipe({
      startX: touchStartX,
      startY: touchStartY,
      endX: endT.clientX,
      endY: endT.clientY,
      durationMs,
      wasMultiTouch: touchWasMulti,
      insideScrollableBlock: touchInsideScrollable,
    });
    if (swipe) {
      const nextIdx = swipe === "next" ? bk.chapterIndex + 1 : bk.chapterIndex - 1;
      if (nextIdx >= 0 && nextIdx < bk.book.chapters.length) {
        void switchBookChapter(tabId, nextIdx);
      }
      return;
    }

    if ($isMobileShell && scrollEl) {
      const rect = scrollEl.getBoundingClientRect();
      const hasSel = Boolean(window.getSelection()?.toString().trim());
      const tapDir = detectEdgeTap({
        clientX: endT.clientX,
        clientY: endT.clientY,
        startX: touchStartX,
        startY: touchStartY,
        durationMs,
        rectLeft: rect.left,
        rectWidth: rect.width,
        wasMultiTouch: touchWasMulti,
        hasSelection: hasSel,
        isInteractiveTarget: touchInteractive,
      });
      if (tapDir) {
        const nextIdx = tapDir === "next" ? bk.chapterIndex + 1 : bk.chapterIndex - 1;
        if (nextIdx >= 0 && nextIdx < bk.book.chapters.length) {
          void switchBookChapter(tabId, nextIdx);
        }
      }
    }
  }

  function handleTouchCancel() {
    pinchStartDist = 0;
    touchWasMulti = true;
  }

  function onPreviewScroll() {
    if (scrollRaf !== null) return;
    scrollRaf = requestAnimationFrame(() => {
      scrollRaf = null;
      if (!scrollEl) return;
      const maxScroll = scrollEl.scrollHeight - scrollEl.clientHeight;
      readProgress = maxScroll > 20 ? Math.min(1, Math.max(0, scrollEl.scrollTop / maxScroll)) : 0;
      showBackTop = scrollEl.scrollTop > 420;
      if ($doc.formatKind === "ebook" && tabId) {
        recordBookScroll(tabId, readProgress);
      }
    });
  }

  $: activeBook = $activeBooks[tabId] ?? null;
  let lastBookChapterKey = "";
  let pendingBookScrollRatio: number | null = null;
  $: if (activeBook) {
    const key = `${activeBook.tabId}:${activeBook.chapterIndex}`;
    if (key !== lastBookChapterKey) {
      const isInitialOpen = !lastBookChapterKey.startsWith(`${activeBook.tabId}:`);
      lastBookChapterKey = key;
      if (isInitialOpen) {
        const saved = getSavedBookProgress(activeBook.path);
        if (saved && saved.chapterIndex === activeBook.chapterIndex && saved.scrollRatio > 0.02) {
          pendingBookScrollRatio = saved.scrollRatio;
        }
      } else {
        pendingBookScrollRatio = 0;
      }
    }
  } else if (lastBookChapterKey) {
    lastBookChapterKey = "";
    pendingBookScrollRatio = null;
  }

  function decorateInlineCodeRefs(root: HTMLElement) {
    if (!isTauri) return;
    root.querySelectorAll("code").forEach((el) => {
      if (el.closest("pre") || el.closest("a")) return;
      const txt = el.textContent?.trim() ?? "";
      if (parseCodeReference(txt)) {
        el.classList.add("code-ref-inline");
        if (!el.getAttribute("title")) {
          el.setAttribute("title", "点击速览源码（若已关联代码目录）");
        }
      }
    });
  }
  let lightboxItem: LightboxItem | null = null;

  // 预览滚动位置缓存：模块级 Map，跨组件生命周期保留，
  // 切标签后回到原标签时恢复阅读位置（与编辑器滚动独立）。
  const previewScrollTops = new Map<string, number>();
  let lastTabId = tabId;
  let lastMode = mode;
  let lastResolvedTheme = $resolvedTheme;
  let lastDocPathForAnn: string | null | undefined = undefined;
  let lastClozeRevealAll = false;
  let lastTtsBlock = -1;
  let mermaidFixing = false;
  let hoveredSpeakBlock: HTMLElement | null = null;
  let ttsHoverTop = 0;
  let ttsHoverLeft = 0;
  let ttsCtxMenu: { x: number; y: number; blockEl: HTMLElement; selText: string } | null = null;

  function syncClozeMarks(forceRevealFlag?: boolean) {
    if (!container) return;
    const marks = Array.from(
      container.querySelectorAll<HTMLElement>("mark:not(.preview-find-hit):not(.vsm-overlay-hl)"),
    );
    if (!$clozeMode.active) {
      marks.forEach((m) => m.classList.remove("cloze-revealed"));
      updateClozeCounts(0, marks.length);
      return;
    }
    if (forceRevealFlag !== undefined) {
      marks.forEach((m) => m.classList.toggle("cloze-revealed", forceRevealFlag));
    }
    const revealed = marks.filter((m) => m.classList.contains("cloze-revealed")).length;
    updateClozeCounts(revealed, marks.length);
  }

  function printBlankWorksheet() {
    if (!container) return;
    document.documentElement.dataset.clozePrint = "blank";
    const clear = () => {
      delete document.documentElement.dataset.clozePrint;
      window.removeEventListener("afterprint", clear);
    };
    window.addEventListener("afterprint", clear);
    setTimeout(() => {
      window.print();
      setTimeout(clear, 1200);
    }, 60);
  }

  function printLargeElder() {
    setTimeout(() => window.print(), 60);
  }
  // 切入新标签后待恢复的滚动位置 / 锚点（渲染完成后应用）
  let pendingRestore: number | null = null;
  let pendingAnchor: string | null = null;

  export function openFind() {
    findOpen = true;
    void findRef?.focusInput?.();
  }

  export function getContainer(): HTMLElement | null {
    return container ?? null;
  }

  /** 从文档路径取所在目录（用于相对路径图片解析） */
  function docDir(path: string | null): string | null {
    if (!path) return null;
    const slash = path.lastIndexOf("/");
    const back = path.lastIndexOf("\\");
    const i = Math.max(slash, back);
    return i > 0 ? path.slice(0, i) : i === 0 && path.startsWith("/") ? "/" : null;
  }

  const runRender = async (src: string) => {
    if (!container) return;
    const t = ++token;
    try {
      await renderTo(src, container, docDir($doc.path));
    } catch (e) {
      if (t !== token) return;
      console.error("[Preview] 渲染失败:", e);
      // 用 textContent 而非 innerHTML，避免异常信息含 HTML 被解析（XSS）
      container.replaceChildren();
      const pre = document.createElement("pre");
      pre.style.color = "var(--danger)";
      pre.style.padding = "1rem";
      pre.textContent = `渲染失败: ${String(e)}`;
      container.appendChild(pre);
    }
    if (t !== token) return;

    // 同步翻译代码块工具条文案
    container.querySelectorAll<HTMLButtonElement>(".code-copy-btn").forEach((btn) => {
      if (!btn.dataset.copied) {
        btn.textContent = tr("code.copy");
        btn.title = tr("code.copy");
      }
    });
    container.querySelectorAll<HTMLButtonElement>(".code-wrap-btn").forEach((btn) => {
      btn.title = tr("code.wrap");
    });
    const curBase = get(diffScratchBase);
    container.querySelectorAll<HTMLButtonElement>(".code-compare-btn").forEach((btn) => {
      const blk = btn.closest(".code-block");
      const lang = blk?.getAttribute("data-lang") || "text";
      const line = blk?.getAttribute("data-line") || "";
      const lbl = `${lang}${line ? ` L${Number(line) + 1}` : ""}`;
      const isActive = Boolean(curBase && curBase.label === lbl);
      btn.classList.toggle("active", isActive);
      btn.textContent = isActive ? "A✓" : "±";
      btn.title = curBase && !isActive ? tr("code.comparePickB", curBase.label) : tr("code.compare");
    });

    decorateInlineCodeRefs(container);
    syncClozeMarks($clozeMode.revealAll ? true : undefined);

    // 仅阅读模式下且非电子书分页视图时，由预览区监听标题滚动更新大纲高亮
    if (mode === "read" && $doc.formatKind !== "ebook") {
      setupHeadingObserver();
    } else {
      io?.disconnect();
      io = null;
    }

    if (findOpen) {
      findRef?.refresh?.();
    }

    if ($aiConfig.enabled) {
      applyReadingOverlays(
        container,
        $aiConfig.sidecarAnnotations ? $currentAnnotations : [],
        $activeXRay,
        () => aiPanelOpen.set(true),
      );
    } else {
      clearReadingOverlays(container);
    }

    // 通知 TTS 引擎当前标签已渲染完毕（电子书跨章自动连播衔接）
    notifyPreviewRendered(tabId, container);

    // 若有待跳转锚点，优先滚动到锚点；否则恢复保存的滚动位置
    if (pendingAnchor) {
      const anchor = pendingAnchor;
      pendingAnchor = null;
      pendingRestore = null;
      requestAnimationFrame(() => {
        void scrollToId(anchor);
      });
    } else if (pendingBookScrollRatio !== null && scrollEl) {
      const ratio = pendingBookScrollRatio;
      pendingBookScrollRatio = null;
      pendingRestore = null;
      requestAnimationFrame(() => {
        if (!scrollEl) return;
        const maxScroll = Math.max(0, scrollEl.scrollHeight - scrollEl.clientHeight);
        scrollEl.scrollTop = Math.round(maxScroll * ratio);
      });
    } else if (pendingRestore != null && scrollEl) {
      const s = pendingRestore;
      pendingRestore = null;
      // 下一帧应用，确保 DOM 已布局
      requestAnimationFrame(() => {
        if (scrollEl) scrollEl.scrollTop = s;
      });
    }
  };

  // 大文档自适应防抖：常规文档 180ms，超过 150 KB 放宽至 260ms 减少连续击键重排
  const scheduleNormal = debounce(runRender, 180);
  const scheduleLarge = debounce(runRender, 260);
  function schedule(src: string) {
    if (src.length > 150_000) scheduleLarge(src);
    else scheduleNormal(src);
  }

  // 源码或标签变化 -> 重新渲染并处理滚动/锚点恢复
  $: if (container && source !== undefined) {
    void tabId;
    schedule(source);
  }

  // 主题变化（含系统主题跟随）-> 重置 Mermaid 主题并重新渲染 Shiki/Mermaid
  $: if (container && $resolvedTheme !== lastResolvedTheme) {
    lastResolvedTheme = $resolvedTheme;
    void resetMermaidTheme().then(() => schedule(source));
  }

  // 加载当前文档无侵入伴生批注（仅启用 AI 时）
  $: if ($aiConfig.enabled && $doc.path !== lastDocPathForAnn) {
    lastDocPathForAnn = $doc.path;
    void loadAnnotationsForPath($doc.path);
  }

  // 批注或 X 光高亮变化时实时更新叠加层
  $: if (container) {
    if ($aiConfig.enabled) {
      applyReadingOverlays(
        container,
        $aiConfig.sidecarAnnotations ? $currentAnnotations : [],
        $activeXRay,
        () => aiPanelOpen.set(true),
      );
    } else {
      clearReadingOverlays(container);
    }
  }

  // 切标签：存出旧标签滚动位置，新标签渲染后恢复（未访问过的新标签归零）
  $: if (scrollEl && tabId !== lastTabId) {
    if (lastTabId) previewScrollTops.set(lastTabId, scrollEl.scrollTop);
    if ($ttsState.playing || $ttsState.paused) stopTts({ preserveBreakpoint: true });
    hoveredSpeakBlock = null;
    ttsCtxMenu = null;
    lastTabId = tabId;
    pendingRestore = pendingAnchor ? null : (previewScrollTops.get(tabId) ?? 0);
  }

  // 挖空背诵模式变化时同步遮罩计数与全部揭晓/遮住
  $: if (container && ($clozeMode.active || $clozeMode.revealAll !== lastClozeRevealAll)) {
    const changedReveal = $clozeMode.revealAll !== lastClozeRevealAll;
    lastClozeRevealAll = $clozeMode.revealAll;
    syncClozeMarks(changedReveal ? $clozeMode.revealAll : undefined);
  } else if (container && !$clozeMode.active) {
    container.querySelectorAll("mark.cloze-revealed").forEach((m) => m.classList.remove("cloze-revealed"));
  }

  // TTS 朗读块同步高亮与平滑滚动
  $: if (container && $ttsState.activeDomBlock !== lastTtsBlock) {
    lastTtsBlock = $ttsState.activeDomBlock;
    container.querySelectorAll("[data-tts-active]").forEach((el) => el.removeAttribute("data-tts-active"));
    if (lastTtsBlock >= 0) {
      const targetBlock = container.querySelector(`[data-tts-block="${lastTtsBlock}"]`) as HTMLElement | null;
      if (targetBlock) {
        targetBlock.setAttribute("data-tts-active", "true");
        targetBlock.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }
  }

  // 模式切换：仅阅读模式启用 IntersectionObserver
  $: if (container && scrollEl && mode !== lastMode) {
    lastMode = mode;
    if (mode === "read") {
      setupHeadingObserver();
    } else {
      io?.disconnect();
      io = null;
    }
  }

  /**
   * 用 IntersectionObserver 监听预览区内标题元素，找出当前视口内最靠上的标题，
   * 更新 activeHeadingId 供侧栏大纲高亮联动。
   */
  function setupHeadingObserver() {
    if (!scrollEl || !container || mode !== "read") {
      io?.disconnect();
      io = null;
      return;
    }
    io?.disconnect();
    io = new IntersectionObserver(
      (entries) => {
        if (mode !== "read") return;
        // 收集所有"在视口内"的标题，取最靠上的
        const visible: { id: string; top: number }[] = [];
        const rootTop = scrollEl.getBoundingClientRect().top;
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          const top = e.boundingClientRect.top - rootTop;
          visible.push({ id: e.target.id, top });
        }
        if (visible.length > 0) {
          visible.sort((a, b) => a.top - b.top);
          activeHeadingId.set(visible[0].id);
          saveActiveHeading(tabId, visible[0].id);
        }
      },
      {
        root: scrollEl,
        // 顶部留一线：标题刚滚到视口顶部附近即视为"当前"
        rootMargin: "0px 0px -70% 0px",
        threshold: 0,
      },
    );
    const headings = container.querySelectorAll<HTMLElement>(
      "h1[id],h2[id],h3[id],h4[id],h5[id],h6[id]",
    );
    headings.forEach((h) => io!.observe(h));
  }

  /** 点击大纲/锚点跳转：滚动到对应 id */
  export async function scrollToId(id: string) {
    if (!container) return;
    let el = container.querySelector(`#${CSS.escape(id)}`) as HTMLElement | null;
    if (!el) {
      const slug = slugify(id);
      if (slug) el = container.querySelector(`#${CSS.escape(slug)}`) as HTMLElement | null;
    }
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
      if (el.id) {
        activeHeadingId.set(el.id);
        saveActiveHeading(tabId, el.id);
      }
    }
  }

  /** 按 0-based 源码行号滚动到预览区最接近的元素 */
  export function scrollToLine(line0: number) {
    if (!container) return;
    const anchors = container.querySelectorAll<HTMLElement>("[data-line]");
    let targetEl: HTMLElement | null = null;
    for (let i = 0; i < anchors.length; i++) {
      const ln = Number(anchors[i].getAttribute("data-line"));
      if (Number.isFinite(ln) && ln <= line0) {
        targetEl = anchors[i];
      } else if (Number.isFinite(ln) && ln > line0) {
        break;
      }
    }
    if (!targetEl && anchors.length > 0) targetEl = anchors[0];
    targetEl?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  async function replaceMermaidBlock(lineAttr: string | null, newCode: string) {
    const startLine = lineAttr != null ? Number(lineAttr) : -1;
    const lines = $doc.content.split(/\r?\n/);
    const eol = $doc.content.includes("\r\n") ? "\r\n" : "\n";
    let openIdx = -1;
    if (startLine >= 0 && startLine < lines.length && /```\s*mermaid/i.test(lines[startLine])) {
      openIdx = startLine;
    } else {
      openIdx = lines.findIndex((l) => /^\s*```\s*mermaid/i.test(l));
    }
    if (openIdx < 0) return;
    let closeIdx = -1;
    for (let i = openIdx + 1; i < lines.length; i++) {
      if (/^\s*```\s*$/.test(lines[i])) {
        closeIdx = i;
        break;
      }
    }
    if (closeIdx < 0) return;
    const nextLines = [...lines.slice(0, openIdx + 1), newCode, ...lines.slice(closeIdx)];
    setContent(nextLines.join(eol));
    scheduleAutoSave(tabId);
  }

  async function handleMermaidFix(box: HTMLElement) {
    if (mermaidFixing || !$aiConfig.enabled) return;
    const broken = box.getAttribute("data-source") ?? "";
    const errMsg = box.getAttribute("data-error") ?? "Syntax error";
    const lineAttr = box.getAttribute("data-line");
    if (!broken.trim()) return;
    mermaidFixing = true;
    try {
      const fixed = await completeAiChat({
        profile: getActiveProfile($aiConfig),
        proxyUrl: $aiConfig.proxyUrl,
        messages: [{ role: "user", content: buildMermaidFixPrompt(broken, errMsg) }],
        temperature: 0.1,
      });
      await replaceMermaidBlock(lineAttr, stripCodeFence(fixed));
    } catch (e) {
      alert(`AI 修复 Mermaid 失败: ${String(e instanceof Error ? e.message : e)}`);
    } finally {
      mermaidFixing = false;
    }
  }

  async function handleMermaidEdit(box: HTMLElement) {
    if (mermaidFixing || !$aiConfig.enabled) return;
    const curCode = box.getAttribute("data-source") ?? "";
    const lineAttr = box.getAttribute("data-line");
    const instruction = window.prompt("请输入你想对这张 Mermaid 图表做的修改（如：在 API 和 DB 之间加一层 Redis 缓存）：");
    if (!instruction?.trim()) return;
    mermaidFixing = true;
    try {
      const updated = await completeAiChat({
        profile: getActiveProfile($aiConfig),
        proxyUrl: $aiConfig.proxyUrl,
        messages: [{ role: "user", content: buildMermaidEditPrompt(curCode, instruction.trim()) }],
        temperature: 0.2,
      });
      await replaceMermaidBlock(lineAttr, stripCodeFence(updated));
    } catch (e) {
      alert(`AI 改图失败: ${String(e instanceof Error ? e.message : e)}`);
    } finally {
      mermaidFixing = false;
    }
  }

  async function saveXRayToSidecar() {
    if (!$doc.path) {
      alert("请先保存文档后再存入无侵入伴生批注。");
      return;
    }
    const items = $activeXRay;
    for (const x of items) {
      const color = x.category === "definition" ? "blue" : x.category === "pitfall" ? "red" : "yellow";
      await addSidecarAnnotation($doc.path, {
        quote: x.quote,
        color,
        note: x.note,
        kind: "ai",
      });
    }
    activeXRay.set([]);
    aiPanelOpen.set(true);
  }

  function solidifyXRay() {
    const updated = solidifyXRayToMarkdown($doc.content, $activeXRay);
    if (updated !== $doc.content) {
      setContent(updated);
      scheduleAutoSave(tabId);
    }
    activeXRay.set([]);
  }

  async function copyText(text: string): Promise<boolean> {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      /* fallback below */
    }
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      return ok;
    } catch {
      return false;
    }
  }

  function handleTaskToggle(cb: HTMLInputElement) {
    const li = cb.closest("li");
    const lineAttr = li?.getAttribute("data-line");
    if (lineAttr == null) return;
    const baseLine = Number(lineAttr);
    if (!Number.isFinite(baseLine)) return;

    const lines = $doc.content.split(/\r?\n/);
    const eol = $doc.content.includes("\r\n") ? "\r\n" : "\n";
    const taskRe = /^(\s*(?:[-*+]|\d+\.)\s+\[)([ xX])(\])/;

    // 从 data-line 起找最近的任务项（支持 li 内与嵌套匹配）
    for (let offset = 0; offset <= 2; offset++) {
      const idx = baseLine + offset;
      if (idx < 0 || idx >= lines.length) continue;
      if (taskRe.test(lines[idx])) {
        const mark = cb.checked ? "x" : " ";
        lines[idx] = lines[idx].replace(taskRe, `$1${mark}$3`);
        setContent(lines.join(eol));
        scheduleAutoSave(tabId);
        return;
      }
    }
  }

  /**
   * 拦截预览区内交互元素点击：
   * - 代码块复制/折行按钮
   * - 任务列表 checkbox 勾选回写源码
   * - <a> 链接（外部链接 / 页内锚点 / 本地相对路径文件）
   * - 图片 / Mermaid 图表放大灯箱
   */
  function handlePreviewClick(e: MouseEvent) {
    const target = e.target as HTMLElement | null;
    if (!target) return;

    const fixBtn = target.closest(".mermaid-fix-btn") as HTMLButtonElement | null;
    if (fixBtn) {
      e.preventDefault();
      const box = fixBtn.closest(".mermaid-error, .mermaid") as HTMLElement | null;
      if (box) void handleMermaidFix(box);
      return;
    }

    const editBtn = target.closest(".mermaid-ai-edit-btn") as HTMLButtonElement | null;
    if (editBtn) {
      e.preventDefault();
      const box = editBtn.closest(".mermaid") as HTMLElement | null;
      if (box) void handleMermaidEdit(box);
      return;
    }

    const copyBtn = target.closest(".code-copy-btn") as HTMLButtonElement | null;
    if (copyBtn) {
      e.preventDefault();
      const block = copyBtn.closest(".code-block");
      const code = block?.querySelector("pre code, pre")?.textContent ?? "";
      void copyText(code).then((ok) => {
        if (!ok) return;
        copyBtn.dataset.copied = "1";
        copyBtn.textContent = `✓ ${tr("code.copied")}`;
        setTimeout(() => {
          delete copyBtn.dataset.copied;
          copyBtn.textContent = tr("code.copy");
        }, 1500);
      });
      return;
    }

    const wrapBtn = target.closest(".code-wrap-btn") as HTMLButtonElement | null;
    if (wrapBtn) {
      e.preventDefault();
      const block = wrapBtn.closest(".code-block");
      if (block) {
        const wrapped = block.classList.toggle("wrapped");
        wrapBtn.classList.toggle("active", wrapped);
      }
      return;
    }

    const compareBtn = target.closest(".code-compare-btn") as HTMLButtonElement | null;
    if (compareBtn) {
      e.preventDefault();
      const block = compareBtn.closest(".code-block");
      const code = block?.querySelector("pre code, pre")?.textContent ?? "";
      const lang = block?.getAttribute("data-lang") || "text";
      const lineAttr = block?.getAttribute("data-line");
      const label = `${lang}${lineAttr ? ` L${Number(lineAttr) + 1}` : ""}`;
      const prev = get(diffScratchBase);
      if (!prev) {
        diffScratchBase.set({ label, content: code, lang });
        compareBtn.classList.add("active");
        compareBtn.textContent = "A✓";
        compareBtn.title = tr("code.compareClear");
        container?.querySelectorAll<HTMLButtonElement>(".code-compare-btn").forEach((b) => {
          if (b !== compareBtn) b.title = tr("code.comparePickB", label);
        });
      } else if (prev.label === label && prev.content === code) {
        diffScratchBase.set(null);
        compareBtn.classList.remove("active");
        compareBtn.textContent = "±";
        compareBtn.title = tr("code.compare");
      } else {
        diffScratchBase.set(null);
        container?.querySelectorAll<HTMLButtonElement>(".code-compare-btn").forEach((b) => {
          b.classList.remove("active");
          b.textContent = "±";
          b.title = tr("code.compare");
        });
        openScratchDiffWorkbench(prev.label, prev.content, label, code, lang);
      }
      return;
    }

    if (
      target instanceof HTMLInputElement &&
      target.type === "checkbox" &&
      target.classList.contains("task-list-item-checkbox")
    ) {
      handleTaskToggle(target);
      return;
    }

    const markEl = target.closest("mark") as HTMLElement | null;
    if (
      $clozeMode.active &&
      markEl &&
      !markEl.classList.contains("preview-find-hit") &&
      !markEl.classList.contains("vsm-overlay-hl")
    ) {
      e.preventDefault();
      markEl.classList.toggle("cloze-revealed");
      syncClozeMarks();
      return;
    }

    const a = target.closest("a");
    if (a) {
      handleLinkClick(e, a);
      return;
    }

    const codeEl = target.closest("code");
    if (codeEl && !codeEl.closest("pre") && !codeEl.closest("a")) {
      const selText = window.getSelection()?.toString().trim() ?? "";
      const rawCode = codeEl.textContent?.trim() ?? "";
      if (!selText && isTauri && parseCodeReference(rawCode)) {
        void openCodePeek(rawCode, $doc.path, getLinkedReposForDoc($aiConfig, $doc.path), true);
        return;
      }
    }

    const img = target.closest("img") as HTMLImageElement | null;
    if (img && !img.closest("a") && img.src) {
      lightboxItem = { kind: "image", src: img.src, alt: img.alt ?? "" };
      return;
    }

    const mermaidBox = target.closest(".mermaid");
    const svg = mermaidBox?.querySelector("svg");
    if (svg) {
      lightboxItem = { kind: "svg", svgHtml: svg.outerHTML };
    }
  }

  function handleLinkClick(e: MouseEvent, a: HTMLAnchorElement) {
    e.preventDefault();

    if (a.classList.contains("wiki-link")) {
      const target = (a.getAttribute("data-wiki-target") ?? "").trim();
      const anchor = (a.getAttribute("data-wiki-anchor") ?? "").trim();
      void openWikiLink(target, anchor);
      return;
    }

    const href = (a.getAttribute("href") ?? "").trim();
    if (!href) return;

    // 锚点：页内滚动
    if (href.startsWith("#")) {
      recordNav({ tabId, path: $doc.path, headingId: get(activeHeadingId) });
      const id = safeDecodeURIComponent(href.slice(1));
      void scrollToId(id);
      return;
    }

    // 外部链接：交给 Tauri shell 打开；浏览器环境用新标签
    if (/^(https?:|mailto:|tel:|ftp:)/i.test(href)) {
      void openExternal(href);
      return;
    }

    // 其他未知协议（如 javascript:, data: 等）直接忽略，避免 WebView 导航
    if (/^[a-z][a-z0-9+.-]*:/i.test(href) && !/^file:/i.test(href) && !/^[A-Za-z]:[\\/]/.test(href)) {
      return;
    }

    void openLocalLink(href);
  }

  function getTtsContext() {
    const bk = get(activeBooks)[tabId];
    return {
      tabId,
      docPath: bk?.path ?? $doc.path,
      chapterIndex: bk ? bk.chapterIndex : -1,
    };
  }

  function handlePreviewPointerMove(e: PointerEvent) {
    if (!container || !scrollEl) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest(".tts-para-hover-btn, .tts-ctx-menu")) return;
    const blk = findSpeakableBlock(target, container);
    if (!blk) {
      hoveredSpeakBlock = null;
      return;
    }
    if (blk === hoveredSpeakBlock) return;
    hoveredSpeakBlock = blk;
    const scrollRect = scrollEl.getBoundingClientRect();
    const blkRect = blk.getBoundingClientRect();
    ttsHoverTop = Math.max(4, Math.round(blkRect.top - scrollRect.top + scrollEl.scrollTop));
    ttsHoverLeft = Math.max(2, Math.round(blkRect.left - scrollRect.left + scrollEl.scrollLeft - 24));
  }

  function handlePreviewPointerLeave() {
    hoveredSpeakBlock = null;
  }

  function handlePreviewContextMenu(e: MouseEvent) {
    if (e.shiftKey || !container) return;
    const blk = findSpeakableBlock(e.target as HTMLElement | null, container);
    if (!blk) return;
    e.preventDefault();
    const selText = window.getSelection()?.toString() ?? "";
    const x = Math.min(window.innerWidth - 168, Math.max(8, e.clientX));
    const y = Math.min(window.innerHeight - 96, Math.max(8, e.clientY));
    ttsCtxMenu = { x, y, blockEl: blk, selText };
  }

  function startFromBlock(blk: HTMLElement | null) {
    if (!container || !blk) return;
    ttsCtxMenu = null;
    openTtsBar();
    startTtsFromElement(container, blk, getTtsContext());
  }

  function handleAuxClick(e: MouseEvent) {
    const a = (e.target as HTMLElement)?.closest("a") as HTMLAnchorElement | null;
    if (e.button === 1 && a) {
      handleLinkClick(e, a);
    }
  }

  async function openLocalLink(href: string) {
    const { path: rawPath, anchor } = parseLocalHref(href);
    const resolved = resolveLocalPath($doc.path, rawPath);
    if (!resolved) {
      alert(tr("dialog.relativeLinkUnsaved"));
      return;
    }

    // 跳转前记录来源位置，支持 Alt+← 返回
    recordNav({ tabId, path: $doc.path, headingId: get(activeHeadingId) });

    // 指向当前文档自身（如 self.md#section）：不重读磁盘，直接页内跳转
    if ($doc.path && samePath($doc.path, resolved)) {
      if (anchor) void scrollToId(anchor);
      return;
    }

    // 目标文件已在其他标签打开 → 直接切到该标签（保留所有已打开标签）
    const existing = findTabByPath(resolved);
    if (existing) {
      if (anchor) pendingAnchor = anchor;
      switchTab(existing.id);
      return;
    }

    if (!isTauri) {
      alert(tr("dialog.localLinkDesktopOnly"));
      return;
    }

    const sep = resolved.includes("\\") ? "\\" : "/";
    const name = basename(resolved);
    let candidates: string[];
    if (/\.(md|markdown|mdx|txt)$/i.test(resolved)) {
      candidates = [resolved];
    } else if (parseCodeReference(href)) {
      void openCodePeek(href, $doc.path, getLinkedReposForDoc($aiConfig, $doc.path), false);
      return;
    } else if (/[\\/]$/.test(rawPath)) {
      candidates = [`${resolved}${sep}README.md`, `${resolved}${sep}readme.md`];
    } else if (!name.includes(".")) {
      candidates = [`${resolved}.md`, `${resolved}${sep}README.md`, resolved];
    } else {
      alert(tr("dialog.unsupportedLocalLink", resolved));
      return;
    }

    for (const candidate of candidates) {
      const openExisting = findTabByPath(candidate);
      if (openExisting) {
        if (anchor) pendingAnchor = anchor;
        switchTab(openExisting.id);
        return;
      }
      try {
        const content = await readTextFile(candidate);
        if (anchor) pendingAnchor = anchor;
        openFileInTab(candidate, content);
        pushRecent(candidate);
        return;
      } catch {
        /* 尝试下一个候选路径 */
      }
    }

    alert(`${tr("dialog.fileMissing")}\n${resolved}`);
  }

  function stripMdExt(name: string): string {
    return name.replace(/\.(md|markdown|mdx|txt)$/i, "");
  }

  async function openWikiLink(target: string, anchor: string) {
    recordNav({ tabId, path: $doc.path, headingId: get(activeHeadingId) });

    if (!target) {
      if (anchor) void scrollToId(slugify(anchor));
      return;
    }

    const normalizedTarget = stripMdExt(target.replace(/\\/g, "/").trim()).toLowerCase();
    const anchorId = anchor ? slugify(anchor) : "";

    // 1. 先查已打开标签页
    const openMatch = get(tabs).find((t) => {
      const stemFromPath = t.path ? stripMdExt(basename(t.path)).toLowerCase() : "";
      const stemFromName = stripMdExt(t.name).toLowerCase();
      return stemFromPath === normalizedTarget || stemFromName === normalizedTarget;
    });
    if (openMatch) {
      if (anchorId) pendingAnchor = anchorId;
      switchTab(openMatch.id);
      return;
    }

    if (!isTauri) {
      alert(tr("dialog.localLinkDesktopOnly"));
      return;
    }

    const dir = docDir($doc.path);
    if (!dir) {
      alert(tr("dialog.relativeLinkUnsaved"));
      return;
    }

    const sep = dir.includes("\\") ? "\\" : "/";
    const { invoke } = await import("@tauri-apps/api/core");

    // 2. 直接按相对路径匹配（同目录或子目录）
    const cleanRel = target.replace(/[\\/]+/g, sep).replace(/^[\\/]+/, "");
    const directCandidates = /\.(md|markdown|mdx|txt)$/i.test(cleanRel)
      ? [`${dir}${sep}${cleanRel}`]
      : [`${dir}${sep}${cleanRel}.md`, `${dir}${sep}${cleanRel}`];

    for (const cand of directCandidates) {
      try {
        const content = await readTextFile(cand);
        if (anchorId) pendingAnchor = anchorId;
        openFileInTab(cand, content);
        pushRecent(cand);
        return;
      } catch {
        /* 尝试工作区模糊检索 */
      }
    }

    // 3. 在同目录树下按文件名（去后缀）、路径尾或一级标题匹配
    try {
      const files = await invoke<{ path: string; rel_path: string; title: string }[]>(
        "list_workspace_files",
        { dir, includeCode: false, maxFiles: 400 },
      );
      const hit = files.find((f) => {
        const relNoExt = stripMdExt(f.rel_path.replace(/\\/g, "/")).toLowerCase();
        const fileNoExt = stripMdExt(basename(f.path)).toLowerCase();
        return (
          relNoExt === normalizedTarget ||
          fileNoExt === normalizedTarget ||
          f.title.trim().toLowerCase() === normalizedTarget
        );
      });
      if (hit) {
        const content = await readTextFile(hit.path);
        if (anchorId) pendingAnchor = anchorId;
        openFileInTab(hit.path, content);
        pushRecent(hit.path);
        return;
      }
    } catch {
      /* ignore */
    }

    // 4. 不存在则询问是否新建双链笔记
    const safeName = cleanRel.replace(/[<>:"|?*]/g, "_");
    const newPath = /\.(md|markdown|mdx|txt)$/i.test(safeName)
      ? `${dir}${sep}${safeName}`
      : `${dir}${sep}${safeName}.md`;
    if (window.confirm(`未找到双向链接文档「${target}」。\n是否立即新建并打开？\n${newPath}`)) {
      const title = stripMdExt(basename(newPath));
      const initial = `# ${title}\n\n`;
      try {
        await invoke<string>("write_text_file", { path: newPath, content: initial });
        openFileInTab(newPath, initial);
        pushRecent(newPath);
      } catch (e) {
        alert(tr("dialog.saveFailed") + String(e));
      }
    }
  }

  async function openExternal(url: string) {
    const isTauriEnv =
      typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
    if (isTauriEnv) {
      try {
        const mod = await import("@tauri-apps/plugin-opener");
        await mod.openUrl(url);
        return;
      } catch {
        /* 插件未装则回退到新标签 */
      }
    }
    window.open(url, "_blank", "noopener,noreferrer");
  }

  onMount(() => {
    schedule(source);
    // 首次渲染后挂载标题观察器（仅阅读模式）
    if (mode === "read") {
      requestAnimationFrame(setupHeadingObserver);
    }
  });

  onDestroy(() => {
    io?.disconnect();
    io = null;
    if (scrollRaf !== null) cancelAnimationFrame(scrollRaf);
    if (pinchHudTimer) clearTimeout(pinchHudTimer);
    if ($ttsState.playing || $ttsState.paused) stopTts({ preserveBreakpoint: true });
    // 卸载前存出当前标签滚动位置
    if (lastTabId && scrollEl) previewScrollTops.set(lastTabId, scrollEl.scrollTop);
  });
</script>

<svelte:window on:click={() => { if (ttsCtxMenu) ttsCtxMenu = null; }} />

<!-- svelte-ignore a11y-no-static-element-interactions, a11y-click-events-have-key-events -->
<div
  class="preview-scroll"
  class:full={mode === "read"}
  class:mobile-pad={$isMobileShell}
  class:cloze-active={$clozeMode.active}
  bind:this={scrollEl}
  on:scroll={onPreviewScroll}
  on:click={handlePreviewClick}
  on:auxclick={handleAuxClick}
  on:pointermove={handlePreviewPointerMove}
  on:pointerleave={handlePreviewPointerLeave}
  on:contextmenu={handlePreviewContextMenu}
  on:touchstart={handleTouchStart}
  on:touchmove={handleTouchMove}
  on:touchend={handleTouchEnd}
  on:touchcancel={handleTouchCancel}
>
  {#if pinchHudText}
    <div class="pinch-font-hud" aria-live="polite">{pinchHudText}</div>
  {/if}
  <div class="read-progress-track" aria-hidden="true">
    <div class="read-progress-fill" style="transform: scaleX({readProgress})"></div>
  </div>
  <PreviewFind
    bind:this={findRef}
    visible={findOpen}
    {container}
    onClose={() => (findOpen = false)}
  />
  {#if $elderCareMode || $clozeMode.active}
    <div class="study-care-bar" on:click|stopPropagation>
      {#if $elderCareMode}
        <div class="scb-group">
          <span class="scb-label">👓 长辈关怀 ({$elderFontSize}px)</span>
          <button type="button" class="xr-btn" on:click={() => setElderFontSize($elderFontSize - 2)}>字小 A−</button>
          <button type="button" class="xr-btn" on:click={() => setElderFontSize($elderFontSize + 2)}>字大 A+</button>
          <button
            type="button"
            class="xr-btn"
            on:click={() => {
              openTtsBar();
              if ($ttsState.playing || $ttsState.paused) pauseOrResumeTts();
              else startTtsForContainer(container, getTtsContext());
            }}
          >{$ttsState.playing ? "⏸ 暂停朗读" : "🔊 朗读全文"}</button>
          <button type="button" class="xr-btn" on:click={printLargeElder}>🖨️ 大字打印</button>
          <button type="button" class="xr-btn" on:click={() => setElderCareMode(false)}>退出</button>
        </div>
      {/if}
      {#if $clozeMode.active}
        <div class="scb-group">
          <span class="scb-label">🧠 背诵自测：{$clozeMode.revealedCount}/{$clozeMode.totalCount}</span>
          <button
            type="button"
            class="xr-btn"
            on:click={() => setClozeRevealAll(!$clozeMode.revealAll)}
          >{$clozeMode.revealAll ? "🙈 全部遮住" : "👁 全部揭晓"}</button>
          <button type="button" class="xr-btn" on:click={printBlankWorksheet}>🖨️ 打印空白默写卷</button>
          <button type="button" class="xr-btn" on:click={() => setClozeActive(false)}>退出</button>
        </div>
      {/if}
    </div>
  {/if}
  {#if $aiConfig.enabled && $activeXRay.length > 0}
    <div class="xray-bar" on:click|stopPropagation>
      <span>🖍️ X 光导读 ({$activeXRay.length})：🟡 结论 · 🔵 定义 · 🔴 坑点</span>
      <div class="xray-actions">
        <button type="button" class="xr-btn" on:click={saveXRayToSidecar}>📌 存为伴生批注</button>
        <button type="button" class="xr-btn" on:click={solidifyXRay}>✨ 固化为 ==mark==</button>
        <button type="button" class="xr-btn" on:click={() => activeXRay.set([])}>×</button>
      </div>
    </div>
  {/if}
  <div class="prose reading-col" bind:this={container}></div>
  {#if hoveredSpeakBlock}
    <button
      type="button"
      class="tts-para-hover-btn"
      style="top: {ttsHoverTop}px; left: {ttsHoverLeft}px;"
      on:click|stopPropagation={() => startFromBlock(hoveredSpeakBlock)}
      title="从此处开始朗读"
      aria-label="从此处开始朗读"
    >🔊</button>
  {/if}
  {#if ttsCtxMenu}
    <div
      class="tts-ctx-menu"
      role="menu"
      tabindex="-1"
      style="left: {ttsCtxMenu.x}px; top: {ttsCtxMenu.y}px;"
      on:click|stopPropagation
      on:keydown={(e) => { if (e.key === "Escape") ttsCtxMenu = null; }}
    >
      <button
        type="button"
        class="tts-ctx-item"
        role="menuitem"
        on:click={() => startFromBlock(ttsCtxMenu!.blockEl)}
      >🔊 从此处朗读</button>
      {#if ttsCtxMenu.selText}
        <button
          type="button"
          class="tts-ctx-item"
          role="menuitem"
          on:click={() => {
            const txt = ttsCtxMenu!.selText;
            ttsCtxMenu = null;
            void copyText(txt);
          }}
        >📋 复制选中文本</button>
      {/if}
    </div>
  {/if}
  {#if activeBook && activeBook.book.chapters.length > 1}
    <div class="ebook-chapter-nav" on:click|stopPropagation>
      <button
        type="button"
        class="ebook-nav-btn"
        disabled={activeBook.loading || activeBook.chapterIndex <= 0}
        on:click={() => void switchBookChapter(tabId, activeBook.chapterIndex - 1)}
      >← 上一章</button>
      <span class="ebook-nav-meta">
        第 {activeBook.chapterIndex + 1} / {activeBook.book.chapters.length} 章
        {#if activeBook.book.chapters[activeBook.chapterIndex]}
          · {activeBook.book.chapters[activeBook.chapterIndex].title}
        {/if}
      </span>
      <button
        type="button"
        class="ebook-nav-btn"
        disabled={activeBook.loading || activeBook.chapterIndex >= activeBook.book.chapters.length - 1}
        on:click={() => void switchBookChapter(tabId, activeBook.chapterIndex + 1)}
      >下一章 →</button>
    </div>
  {/if}
  {#if showBackTop}
    <button
      type="button"
      class="back-top-btn"
      on:click|stopPropagation={() => scrollEl?.scrollTo({ top: 0, behavior: "smooth" })}
      title="回到顶部"
      aria-label="回到顶部"
    >↑</button>
  {/if}
</div>

<Lightbox item={lightboxItem} onClose={() => (lightboxItem = null)} />

<style>
  .preview-scroll {
    position: relative;
    height: 100%;
    overflow-y: auto;
    background: var(--reading-bg);
    touch-action: pan-y;
  }
  .preview-scroll.mobile-pad .reading-col {
    padding-bottom: calc(var(--mobile-tabbar-h) + var(--safe-bottom) + 28px);
  }
  .pinch-font-hud {
    position: fixed;
    left: 50%;
    top: 44%;
    transform: translate(-50%, -50%);
    z-index: 320;
    padding: 8px 18px;
    border-radius: 999px;
    background: rgba(15, 23, 42, 0.82);
    color: #fff;
    font-size: 18px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
    pointer-events: none;
  }
  .tts-para-hover-btn {
    position: absolute;
    z-index: 25;
    width: 22px;
    height: 22px;
    border-radius: 5px;
    border: 1px solid transparent;
    background: transparent;
    font-size: 12px;
    line-height: 1;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    opacity: 0.36;
    cursor: pointer;
    transition: opacity 0.14s, background 0.14s, border-color 0.14s;
  }
  .tts-para-hover-btn:hover {
    opacity: 1;
    background: var(--bg-elevated);
    border-color: var(--border);
  }
  .tts-ctx-menu {
    position: fixed;
    z-index: 290;
    min-width: 146px;
    padding: 4px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: 7px;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.22);
    display: flex;
    flex-direction: column;
    gap: 1px;
  }
  .tts-ctx-item {
    text-align: left;
    padding: 5px 9px;
    border-radius: 4px;
    font-size: 12px;
    color: var(--fg);
    cursor: pointer;
  }
  .tts-ctx-item:hover {
    background: var(--bg-soft);
  }
  @media print {
    .tts-para-hover-btn,
    .tts-ctx-menu {
      display: none !important;
    }
  }
  .xray-bar {
    position: sticky;
    top: 8px;
    z-index: 35;
    margin: 8px auto 0;
    max-width: var(--reading-max-width);
    padding: 5px 10px;
    border-radius: 7px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    box-shadow: var(--shadow);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    font-size: 12px;
    color: var(--fg);
  }
  .xray-actions {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .xr-btn {
    padding: 2px 7px;
    border-radius: 4px;
    border: 1px solid var(--border-soft);
    background: var(--bg-soft);
    color: var(--fg-soft);
    font-size: 11.5px;
    cursor: pointer;
  }
  .xr-btn:hover {
    border-color: var(--accent);
    color: var(--accent);
  }
  .study-care-bar {
    position: sticky;
    top: 8px;
    z-index: 36;
    margin: 8px auto 0;
    max-width: var(--reading-max-width);
    padding: 6px 10px;
    border-radius: 8px;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    box-shadow: var(--shadow);
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 10px;
    font-size: 12px;
    color: var(--fg);
  }
  .scb-group {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 5px;
  }
  .scb-label {
    font-weight: 600;
    color: var(--accent);
    margin-right: 2px;
  }
  /* 阅读模式：内容铺满，不再强制窄列居中 */
  .preview-scroll.full .reading-col {
    max-width: none;
    padding: 2rem clamp(1rem, 4vw, 3rem) 4rem;
  }
  .reading-col {
    max-width: var(--reading-max-width);
    margin: 0 auto;
    padding: 2rem clamp(1rem, 4vw, 3rem) 4rem;
  }
  .read-progress-track {
    position: sticky;
    top: 0;
    z-index: 40;
    height: 2px;
    width: 100%;
    background: transparent;
    pointer-events: none;
  }
  .read-progress-fill {
    height: 100%;
    width: 100%;
    transform-origin: left center;
    background: linear-gradient(90deg, var(--accent), color-mix(in srgb, var(--accent) 65%, #38bdf8));
    transition: transform 0.08s linear;
  }
  .preview-scroll :global(code.code-ref-inline) {
    cursor: pointer;
    border-bottom: 1px dashed color-mix(in srgb, var(--accent) 55%, transparent);
    transition: background 0.14s, color 0.14s;
  }
  .preview-scroll :global(code.code-ref-inline:hover) {
    background: var(--accent-soft);
    color: var(--accent);
  }
  .back-top-btn {
    position: sticky;
    float: right;
    right: 18px;
    bottom: 18px;
    margin: 0 18px 18px 0;
    width: 34px;
    height: 34px;
    border-radius: 50%;
    border: 1px solid var(--border);
    background: color-mix(in srgb, var(--bg-elevated) 86%, transparent);
    backdrop-filter: blur(8px);
    color: var(--fg);
    font-size: 16px;
    font-weight: 700;
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.16);
    cursor: pointer;
    z-index: 30;
    transition: transform 0.15s, border-color 0.15s, color 0.15s;
  }
  .back-top-btn:hover {
    transform: translateY(-2px);
    border-color: var(--accent);
    color: var(--accent);
  }
  .ebook-chapter-nav {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    max-width: var(--reading-max-width);
    margin: 1.5rem auto 3rem;
    padding: 0.9rem clamp(1rem, 4vw, 3rem);
    border-top: 1px solid var(--border-soft);
  }
  .ebook-nav-meta {
    flex: 1;
    min-width: 0;
    text-align: center;
    font-size: 12px;
    color: var(--fg-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .ebook-nav-btn {
    padding: 6px 14px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--bg-soft);
    color: var(--fg);
    font-size: 12.5px;
    cursor: pointer;
    white-space: nowrap;
  }
  .ebook-nav-btn:hover:not(:disabled) {
    border-color: var(--accent);
    color: var(--accent);
  }
  .ebook-nav-btn:disabled {
    opacity: 0.4;
    cursor: default;
  }
</style>
