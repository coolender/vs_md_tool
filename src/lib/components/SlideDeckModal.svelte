<script lang="ts">
  import { onMount, onDestroy, tick } from "svelte";
  import { get } from "svelte/store";
  import { slideDeckState, closeSlideDeck } from "../deck/store.ts";
  import {
    SLIDE_THEMES,
    getSlideTheme,
    parseMarkdownToSlides,
    buildStandaloneSlidesHtml,
    type SlideThemeId,
  } from "../deck/slideEngine.ts";
  import { doc } from "../stores/doc.ts";
  import { renderTo, renderHtml } from "../markdown/render.ts";
  import { cleanTextForSpeech } from "../persona/ttsReader.ts";
  import { creatorProfile } from "../monetize/profile.ts";
  import { isTauri, isMobile } from "../tauri/fs.ts";
  import { aiConfig, aiPanelOpen, dispatchAiAction, settingsModalRequest } from "../ai/store.ts";
  import { basename } from "../utils.ts";

  let themeId: SlideThemeId = "obsidian-tech";
  let splitMode: "auto" | "hr" | "h2" = "auto";
  let curIdx = 0;
  let showGrid = false;
  let showNotes = false;
  let laserOn = false;
  let laserX = 0;
  let laserY = 0;
  let elapsedSec = 0;
  let timerRef: ReturnType<typeof setInterval> | null = null;
  let notice = "";
  let noticeTimer: ReturnType<typeof setTimeout> | null = null;
  let exporting = false;

  // Offline TTS auto-narration
  let ttsPlaying = false;
  let ttsAutoAdvance = true;

  let slideBodyEl: HTMLElement | null = null;

  $: sourceMd = $slideDeckState?.markdown ?? $doc.content;
  $: sourceTitle =
    $slideDeckState?.title || basename($doc.path ?? "演示文稿").replace(/\.[^.]+$/, "");
  $: deck = parseMarkdownToSlides(sourceMd, { splitMode, defaultTitle: sourceTitle });
  $: if (curIdx >= deck.slides.length) curIdx = Math.max(0, deck.slides.length - 1);
  $: activeSlide = deck.slides[curIdx] ?? deck.slides[0];
  $: activeTheme = getSlideTheme(themeId);

  function docDir(p: string | null): string | null {
    if (!p) return null;
    const i = Math.max(p.lastIndexOf("/"), p.lastIndexOf("\\"));
    return i > 0 ? p.slice(0, i) : null;
  }

  function toast(msg: string) {
    notice = msg;
    if (noticeTimer) clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => {
      notice = "";
      noticeTimer = null;
    }, 2600);
  }

  async function renderActiveSlide() {
    await tick();
    if (!slideBodyEl || !activeSlide) return;
    await renderTo(activeSlide.markdown, slideBodyEl, docDir($doc.path));
  }

  $: if ($slideDeckState && activeSlide && slideBodyEl) {
    void activeSlide.markdown;
    void themeId;
    void renderActiveSlide();
  }

  function stopSpeech() {
    ttsPlaying = false;
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        /* ignore */
      }
    }
  }

  function speakCurrentSlide() {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      toast("当前环境不支持离线语音引擎");
      return;
    }
    if (!activeSlide) return;
    window.speechSynthesis.cancel();
    const raw = activeSlide.hasExplicitNotes
      ? activeSlide.notes
      : `${activeSlide.title}。${activeSlide.markdown}`;
    const text = cleanTextForSpeech(raw);
    if (!text.trim()) return;
    const utter = new SpeechSynthesisUtterance(text);
    const voices = window.speechSynthesis.getVoices();
    const zh = voices.find((v) => /zh/i.test(v.lang));
    if (zh) utter.voice = zh;
    utter.rate = 1.05;
    utter.onend = () => {
      if (!ttsPlaying) return;
      if (ttsAutoAdvance && curIdx < deck.slides.length - 1) {
        curIdx += 1;
        setTimeout(() => {
          if (ttsPlaying) speakCurrentSlide();
        }, 550);
      } else {
        ttsPlaying = false;
      }
    };
    utter.onerror = () => {
      ttsPlaying = false;
    };
    ttsPlaying = true;
    window.speechSynthesis.speak(utter);
  }

  function toggleSpeech() {
    if (ttsPlaying) stopSpeech();
    else speakCurrentSlide();
  }

  function go(next: number) {
    const clamped = Math.max(0, Math.min(deck.slides.length - 1, next));
    if (clamped !== curIdx) {
      curIdx = clamped;
      if (ttsPlaying) speakCurrentSlide();
    }
  }

  function fmtTime(sec: number): string {
    const m = String(Math.floor(sec / 60)).padStart(2, "0");
    const s = String(sec % 60).padStart(2, "0");
    return `${m}:${s}`;
  }

  function collectKatexCss(): string {
    if (typeof document === "undefined") return "";
    const out: string[] = [];
    document.querySelectorAll("style").forEach((n) => {
      const t = n.textContent ?? "";
      if (t.includes(".katex")) out.push(t);
    });
    return out.join("\n");
  }

  async function exportSlidesHtml() {
    if (exporting) return;
    exporting = true;
    try {
      const rendered = deck.slides.map((s) => renderHtml(s.markdown));
      const prof = get(creatorProfile);
      const html = buildStandaloneSlidesHtml(deck, rendered, {
        themeId,
        title: sourceTitle,
        author: prof.authorName || "",
        katexCss: collectKatexCss(),
      });
      const fileName = `${sourceTitle || "vsmreader-deck"}.slides.html`;
      if (isTauri && !isMobile) {
        const { save } = await import("@tauri-apps/plugin-dialog");
        const { invoke } = await import("@tauri-apps/api/core");
        const target = await save({
          defaultPath: fileName,
          filters: [{ name: "HTML Slides", extensions: ["html"] }],
        });
        if (!target) return;
        await invoke("write_text_file", { path: target, content: html });
        toast(`已导出独立演示：${basename(target)}`);
      } else {
        const blob = new Blob([html], { type: "text/html;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = fileName;
        a.click();
        URL.revokeObjectURL(url);
        toast(`已下载：${fileName}`);
      }
    } finally {
      exporting = false;
    }
  }

  function triggerAiSlides() {
    if (!$aiConfig.enabled) {
      settingsModalRequest.set({ open: true, focusAi: true });
      return;
    }
    stopSpeech();
    aiPanelOpen.set(true);
    dispatchAiAction({ action: "slideMaker" });
    closeSlideDeck();
  }

  function closeAll() {
    stopSpeech();
    closeSlideDeck();
  }

  function handleKeydown(e: KeyboardEvent) {
    if (!$slideDeckState) return;
    if (e.key === "Escape") {
      e.preventDefault();
      if (showGrid) showGrid = false;
      else if (laserOn) laserOn = false;
      else closeAll();
    } else if (e.key === "ArrowRight" || e.key === " " || e.key === "PageDown") {
      e.preventDefault();
      go(curIdx + 1);
    } else if (e.key === "ArrowLeft" || e.key === "PageUp") {
      e.preventDefault();
      go(curIdx - 1);
    } else if (e.key === "Home") {
      e.preventDefault();
      go(0);
    } else if (e.key === "End") {
      e.preventDefault();
      go(deck.slides.length - 1);
    } else if (e.key.toLowerCase() === "g") {
      showGrid = !showGrid;
    } else if (e.key.toLowerCase() === "n") {
      showNotes = !showNotes;
    } else if (e.key.toLowerCase() === "l") {
      laserOn = !laserOn;
    } else if (e.key.toLowerCase() === "p") {
      window.print();
    }
  }

  onMount(() => {
    timerRef = setInterval(() => {
      elapsedSec++;
    }, 1000);
    void renderActiveSlide();
  });

  onDestroy(() => {
    stopSpeech();
    if (timerRef) clearInterval(timerRef);
    if (noticeTimer) clearTimeout(noticeTimer);
  });
</script>

<svelte:window
  on:keydown={handleKeydown}
  on:mousemove={(e) => {
    if (laserOn) {
      laserX = e.clientX;
      laserY = e.clientY;
    }
  }}
/>

{#if $slideDeckState}
  <div
    class="sd-backdrop"
    style="
      --sd-bg:{activeTheme.bg};
      --sd-surface:{activeTheme.surface};
      --sd-fg:{activeTheme.fg};
      --sd-muted:{activeTheme.muted};
      --sd-accent:{activeTheme.accent};
      --sd-code-bg:{activeTheme.codeBg};
      --sd-border:{activeTheme.border};
      --sd-grad:{activeTheme.gradient};
    "
    role="dialog"
    aria-modal="true"
    aria-label="16:9 交互演示影院"
  >
    <div class="sd-prog" style="width:{((curIdx + 1) / Math.max(1, deck.slides.length)) * 100}%"></div>

    <header class="sd-top">
      <div class="sd-themes">
        {#each SLIDE_THEMES as th}
          <button
            type="button"
            class="sd-theme-pill"
            class:active={themeId === th.id}
            on:click={() => (themeId = th.id)}
            title={th.name}
          >
            <i style="background:{th.accent}"></i>{th.name}
          </button>
        {/each}
      </div>
      <div class="sd-top-right">
        <select class="sd-sel" bind:value={splitMode} title="分页规则">
          <option value="auto">智能分页 (--- / ##)</option>
          <option value="hr">仅按 --- 分页</option>
          <option value="h2">按 # / ## 标题分页</option>
        </select>
        <button type="button" class="sd-tbtn" on:click={triggerAiSlides} title="让 AI 重排为演讲级幻灯片与逐字稿">✨ AI 重排</button>
        <button type="button" class="sd-tbtn primary" on:click={() => void exportSlidesHtml()} disabled={exporting}>
          {exporting ? "导出中..." : "💾 导出 .slides.html"}
        </button>
        <button type="button" class="sd-tbtn" on:click={closeAll} title="退出演示 (Esc)">× 退出</button>
      </div>
    </header>

    <main class="sd-main" class:with-notes={showNotes}>
      <div class="sd-stage">
        <article class="sd-card layout-{activeSlide.layout}">
          <div class="sd-card-body prose" bind:this={slideBodyEl}></div>
          <footer class="sd-card-foot">
            <span>{deck.title}</span>
            <span>第 {curIdx + 1} / {deck.slides.length} 页 · 约 {activeSlide.estSeconds}s</span>
          </footer>
        </article>
      </div>

      {#if showNotes}
        <aside class="sd-notes">
          <div class="sd-notes-head">
            <span>🎤 演讲提词器</span>
            <span class="sd-timer">{fmtTime(elapsedSec)}</span>
          </div>
          <div class="sd-notes-sub">
            {activeSlide.hasExplicitNotes ? "已识别页面讲稿备注" : "自动提取页内讲解要点"}
          </div>
          <p class="sd-notes-body">{activeSlide.notes}</p>
          <div class="sd-next-preview">
            <span class="lbl">下一页预告</span>
            <b>{deck.slides[curIdx + 1]?.title ?? "（已是最后一页）"}</b>
          </div>
        </aside>
      {/if}
    </main>

    {#if showGrid}
      <div class="sd-grid-ov">
        {#each deck.slides as s (s.index)}
          <button
            type="button"
            class="sd-gcard"
            class:cur={s.index === curIdx}
            on:click={() => {
              go(s.index);
              showGrid = false;
            }}
          >
            <div class="sd-gnum">{s.index + 1} / {deck.slides.length}</div>
            <div class="sd-gtitle">{s.title}</div>
            <div class="sd-gfoot">{s.layout} · ~{s.estSeconds}s</div>
          </button>
        {/each}
      </div>
    {/if}

    {#if laserOn}
      <div class="sd-laser" style="left:{laserX}px; top:{laserY}px;"></div>
    {/if}

    <footer class="sd-bar">
      <div class="sd-status">
        <span><b>{curIdx + 1} / {deck.slides.length}</b> · {activeSlide.title}</span>
        {#if notice}<span class="sd-toast">✓ {notice}</span>{/if}
      </div>
      <div class="sd-controls">
        <button type="button" class="sd-btn" on:click={() => go(curIdx - 1)} disabled={curIdx === 0}>← 上页</button>
        <button type="button" class="sd-btn" on:click={() => go(curIdx + 1)} disabled={curIdx >= deck.slides.length - 1}>下页 →</button>
        <button type="button" class="sd-btn" class:on={ttsPlaying} on:click={toggleSpeech} title="使用系统离线语音播报当前页/自动翻页">
          {ttsPlaying ? "⏹ 停播" : "🔊 语音联播"}
        </button>
        <label class="sd-auto-lbl" title="播完本页自动翻到下一页">
          <input type="checkbox" bind:checked={ttsAutoAdvance} />自动翻页
        </label>
        <button type="button" class="sd-btn" class:on={showGrid} on:click={() => (showGrid = !showGrid)}>总览 / G</button>
        <button type="button" class="sd-btn" class:on={showNotes} on:click={() => (showNotes = !showNotes)}>提词 / N</button>
        <button type="button" class="sd-btn" class:on={laserOn} on:click={() => (laserOn = !laserOn)}>激光笔 / L</button>
      </div>
    </footer>
  </div>
{/if}

<style>
  .sd-backdrop {
    position: fixed;
    inset: 0;
    z-index: 440;
    display: flex;
    flex-direction: column;
    background: var(--sd-bg);
    background-image: var(--sd-grad);
    color: var(--sd-fg);
  }
  .sd-prog {
    height: 3px;
    background: var(--sd-accent);
    transition: width 0.22s ease;
    flex-shrink: 0;
  }
  .sd-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 9px 16px;
    background: color-mix(in srgb, var(--sd-bg) 82%, transparent);
    border-bottom: 1px solid var(--sd-border);
    backdrop-filter: blur(8px);
    flex-wrap: wrap;
    flex-shrink: 0;
  }
  .sd-themes { display: flex; gap: 5px; flex-wrap: wrap; }
  .sd-theme-pill {
    display: inline-flex; align-items: center; gap: 5px;
    padding: 3px 9px; border-radius: 999px; font-size: 11.5px;
    border: 1px solid var(--sd-border); background: var(--sd-surface); color: var(--sd-muted); cursor: pointer;
  }
  .sd-theme-pill i { width: 8px; height: 8px; border-radius: 50%; display: inline-block; }
  .sd-theme-pill.active { border-color: var(--sd-accent); color: var(--sd-fg); font-weight: 600; }
  .sd-top-right { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .sd-sel {
    padding: 4px 8px; border-radius: 6px; border: 1px solid var(--sd-border);
    background: var(--sd-surface); color: var(--sd-fg); font-size: 11.5px;
  }
  .sd-tbtn {
    padding: 4px 10px; border-radius: 6px; border: 1px solid var(--sd-border);
    background: var(--sd-surface); color: var(--sd-fg); font-size: 11.5px; cursor: pointer;
  }
  .sd-tbtn.primary { background: var(--sd-accent); border-color: var(--sd-accent); color: #0b1120; font-weight: 700; }
  .sd-main { flex: 1; min-height: 0; display: flex; overflow: hidden; }
  .sd-main.with-notes { display: grid; grid-template-columns: 1fr 310px; }
  .sd-stage {
    flex: 1; min-width: 0; min-height: 0;
    display: flex; align-items: center; justify-content: center; padding: 22px 28px;
  }
  .sd-card {
    width: min(100%, calc((100vh - 160px) * 16 / 9));
    aspect-ratio: 16 / 9;
    max-height: 100%;
    display: flex; flex-direction: column;
    background: var(--sd-surface);
    border: 1px solid var(--sd-border);
    border-radius: 18px;
    padding: 4.5% 5.5% 3.6%;
    box-shadow: 0 26px 70px rgba(0, 0, 0, 0.36);
    overflow: hidden;
  }
  .sd-card-body {
    flex: 1; min-height: 0; overflow-y: auto;
    display: flex; flex-direction: column; justify-content: center;
    color: var(--sd-fg);
    font-size: clamp(14px, 1.35vw, 22px);
    line-height: 1.56;
  }
  .sd-card.layout-cover .sd-card-body,
  .sd-card.layout-section .sd-card-body {
    align-items: center; text-align: center;
  }
  .sd-card-body :global(h1),
  .sd-card-body :global(h2) {
    color: var(--sd-fg);
    border-bottom-color: color-mix(in srgb, var(--sd-accent) 45%, transparent);
    margin: 0 0 0.48em;
  }
  .sd-card.layout-cover .sd-card-body :global(h1) {
    font-size: 2.25em; border-bottom: none;
  }
  .sd-card-body :global(h3) { color: var(--sd-accent); }
  .sd-card-body :global(pre) {
    background: var(--sd-code-bg) !important;
    border: 1px solid var(--sd-border);
    font-size: 0.72em;
  }
  .sd-card-body :global(code) { background: var(--sd-code-bg); color: var(--sd-accent); }
  .sd-card-body :global(blockquote) {
    border-left-color: var(--sd-accent);
    background: color-mix(in srgb, var(--sd-accent) 11%, transparent);
    color: var(--sd-fg);
  }
  .sd-card-body :global(.code-toolbar),
  .sd-card-body :global(.mermaid-ai-edit-btn) { display: none !important; }
  .sd-card-foot {
    display: flex; justify-content: space-between; font-size: 11.5px; color: var(--sd-muted);
    padding-top: 8px; border-top: 1px solid var(--sd-border); margin-top: 8px; flex-shrink: 0;
  }
  .sd-notes {
    border-left: 1px solid var(--sd-border);
    background: color-mix(in srgb, var(--sd-bg) 90%, transparent);
    padding: 16px; display: flex; flex-direction: column; gap: 10px; overflow-y: auto;
  }
  .sd-notes-head { display: flex; justify-content: space-between; font-size: 13px; font-weight: 700; color: var(--sd-accent); }
  .sd-timer { font-family: var(--font-mono, monospace); font-size: 14px; }
  .sd-notes-sub { font-size: 11px; color: var(--sd-muted); }
  .sd-notes-body { margin: 0; font-size: 14.5px; line-height: 1.72; white-space: pre-wrap; flex: 1; }
  .sd-next-preview {
    padding: 10px; border-radius: 8px; border: 1px solid var(--sd-border); background: var(--sd-surface);
    display: flex; flex-direction: column; gap: 3px; font-size: 12px;
  }
  .sd-next-preview .lbl { font-size: 10.5px; color: var(--sd-muted); }
  .sd-grid-ov {
    position: fixed; inset: 54px 0 50px; z-index: 450;
    background: color-mix(in srgb, var(--sd-bg) 96%, transparent);
    padding: 26px; overflow-y: auto;
    display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 14px; align-content: start;
  }
  .sd-gcard {
    text-align: left; padding: 14px; border-radius: 10px;
    border: 1px solid var(--sd-border); background: var(--sd-surface); color: var(--sd-fg);
    min-height: 110px; display: flex; flex-direction: column; justify-content: space-between; cursor: pointer;
  }
  .sd-gcard.cur, .sd-gcard:hover { border-color: var(--sd-accent); }
  .sd-gnum { font-size: 11px; color: var(--sd-accent); font-weight: 700; }
  .sd-gtitle { font-size: 14px; font-weight: 600; margin: 6px 0; }
  .sd-gfoot { font-size: 11px; color: var(--sd-muted); }
  .sd-laser {
    position: fixed; z-index: 480; width: 18px; height: 18px; border-radius: 50%;
    background: rgba(239, 68, 68, 0.92);
    box-shadow: 0 0 18px 8px rgba(239, 68, 68, 0.48);
    pointer-events: none; transform: translate(-50%, -50%);
  }
  .sd-bar {
    display: flex; align-items: center; justify-content: space-between; gap: 10px;
    padding: 8px 16px; border-top: 1px solid var(--sd-border);
    background: color-mix(in srgb, var(--sd-bg) 88%, transparent); flex-shrink: 0; flex-wrap: wrap;
  }
  .sd-status { display: flex; align-items: center; gap: 10px; font-size: 12px; color: var(--sd-muted); }
  .sd-toast { color: #34d399; font-weight: 600; }
  .sd-controls { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .sd-btn {
    padding: 4px 10px; border-radius: 6px; border: 1px solid var(--sd-border);
    background: var(--sd-surface); color: var(--sd-fg); font-size: 12px; cursor: pointer;
  }
  .sd-btn.on { border-color: var(--sd-accent); color: var(--sd-accent); font-weight: 600; }
  .sd-btn:disabled { opacity: 0.4; cursor: default; }
  .sd-auto-lbl { display: inline-flex; align-items: center; gap: 4px; font-size: 11.5px; color: var(--sd-muted); cursor: pointer; }
</style>
