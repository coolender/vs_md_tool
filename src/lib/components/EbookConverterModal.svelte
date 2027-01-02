<script lang="ts">
  import { onMount } from "svelte";
  import { get } from "svelte/store";
  import { activeId, doc } from "../stores/doc.ts";
  import { activeBooks, exportFullBookAsMarkdown } from "../formats/bookStore.ts";
  import { closeEbookConverter } from "../formats/converterStore.ts";
  import {
    SOURCE_ENCODING_OPTIONS,
    decodeBytesWithChoice,
    detectImageMime,
    type SourceEncodingOption,
  } from "../formats/encoding.ts";
  import {
    generateEpubBytes,
    generateMobiBytes,
    inferBookMeta,
    saveGeneratedEbookFile,
    splitTextIntoChapters,
    type ChapterSplitMode,
    type GeneratedChapter,
  } from "../formats/ebookGenerator.ts";
  import { openDocumentFromPath } from "../formats/loader.ts";
  import { isTauri, readBinaryFile } from "../tauri/fs.ts";
  import { pushRecent } from "../stores/recent.ts";
  import { basename } from "../utils.ts";

  type CoverMode = "auto" | "custom" | "none";
  type CoverTheme = "parchment" | "navy" | "ink";

  const COVER_THEMES: Record<CoverTheme, { label: string; bg1: string; bg2: string; fg: string; accent: string }> = {
    parchment: { label: "羊皮纸", bg1: "#f5eedc", bg2: "#e6d6b5", fg: "#2d2418", accent: "#9a6b2f" },
    navy: { label: "深海蓝", bg1: "#162447", bg2: "#1f4068", fg: "#f4f6fb", accent: "#7ea8f8" },
    ink: { label: "墨韵黑", bg1: "#1b1d22", bg2: "#2e313a", fg: "#f2f3f5", accent: "#d4a373" },
  };

  let sourceName = "untitled.txt";
  let sourceBytes: Uint8Array | null = null;
  let sourceIsMarkdown = false;
  let encodingChoice: SourceEncodingOption = "auto";
  let detectedEncoding = "UTF-8";
  let decodedText = "";
  let loadingSource = false;

  let title = "";
  let author = "";
  let language = "zh-CN";
  let splitMode: ChapterSplitMode = "smart";
  let customRegex = "";
  let cleanSpaces = true;
  let unwrapHardWraps = false;
  let maxChapterChars = 16000;
  let includeToc = true;
  let firstLineIndent = true;
  let mobiCompress = true;

  let coverMode: CoverMode = "auto";
  let coverTheme: CoverTheme = "parchment";
  let customCoverBytes: Uint8Array | null = null;
  let customCoverMime = "image/jpeg";
  let customCoverPreviewUrl = "";
  let coverCanvas: HTMLCanvasElement | null = null;

  let chapters: GeneratedChapter[] = [];
  let regexError = "";
  let selectedChapterIdx = 0;

  let exporting = false;
  let statusMsg = "";
  let errorMsg = "";
  let lastSavedPath = "";

  $: totalChars = chapters.reduce(
    (s, c) => s + c.paragraphs.reduce((ps, p) => ps + p.length, 0),
    0,
  );

  $: previewChapter = chapters[selectedChapterIdx] ?? chapters[0] ?? null;

  function recomputeChapters() {
    if (!decodedText) {
      chapters = [];
      regexError = "";
      return;
    }
    const res = splitTextIntoChapters(
      decodedText,
      {
        mode: splitMode,
        customRegex,
        cleanSpaces,
        unwrapHardWraps,
        maxChapterChars: Number(maxChapterChars) || 0,
      },
      title || sourceName.replace(/\.[^.]+$/, ""),
      sourceIsMarkdown,
    );
    chapters = res.chapters;
    regexError = res.regexError;
    if (selectedChapterIdx >= chapters.length) {
      selectedChapterIdx = Math.max(0, chapters.length - 1);
    }
  }

  function applyDecodingAndInferMeta(shouldInferMeta: boolean) {
    if (sourceBytes) {
      const dec = decodeBytesWithChoice(sourceBytes, encodingChoice);
      decodedText = dec.text;
      detectedEncoding = dec.encoding;
    }
    if (shouldInferMeta) {
      const meta = inferBookMeta(sourceName, decodedText);
      title = meta.title;
      author = meta.author;
    }
    recomputeChapters();
  }

  $: if (decodedText !== undefined) {
    void splitMode;
    void customRegex;
    void cleanSpaces;
    void unwrapHardWraps;
    void maxChapterChars;
    void sourceIsMarkdown;
    recomputeChapters();
  }

  $: if (coverCanvas && coverMode === "auto") {
    void title;
    void author;
    void coverTheme;
    drawAutoCover(coverCanvas);
  }

  function drawAutoCover(canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const W = canvas.width;
    const H = canvas.height;
    const pal = COVER_THEMES[coverTheme];

    const grad = ctx.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, pal.bg1);
    grad.addColorStop(1, pal.bg2);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    // 极简装帧线框
    ctx.strokeStyle = pal.accent;
    ctx.lineWidth = Math.max(2, Math.round(W * 0.008));
    const pad = Math.round(W * 0.08);
    ctx.strokeRect(pad, pad, W - pad * 2, H - pad * 2);

    ctx.strokeStyle = pal.accent + "55";
    ctx.lineWidth = Math.max(1, Math.round(W * 0.003));
    ctx.beginPath();
    ctx.moveTo(pad * 1.8, Math.round(H * 0.56));
    ctx.lineTo(W - pad * 1.8, Math.round(H * 0.56));
    ctx.stroke();

    // 标题自动折行
    const displayTitle = (title.trim() || "未命名电子书").slice(0, 48);
    ctx.fillStyle = pal.fg;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const fontSize = Math.round(W * (displayTitle.length > 14 ? 0.075 : 0.095));
    ctx.font = `700 ${fontSize}px "Microsoft YaHei", "PingFang SC", serif`;
    const maxLineW = W - pad * 3.2;
    const lines: string[] = [];
    let cur = "";
    for (const ch of displayTitle) {
      const next = cur + ch;
      if (ctx.measureText(next).width > maxLineW && cur) {
        lines.push(cur);
        cur = ch;
        if (lines.length >= 3) break;
      } else {
        cur = next;
      }
    }
    if (cur && lines.length < 4) lines.push(cur);
    const lineH = fontSize * 1.38;
    const startY = H * 0.36 - ((lines.length - 1) * lineH) / 2;
    lines.forEach((ln, i) => ctx.fillText(ln, W / 2, startY + i * lineH));

    // 作者
    if (author.trim()) {
      ctx.fillStyle = pal.accent;
      ctx.font = `500 ${Math.round(W * 0.045)}px "Microsoft YaHei", "PingFang SC", sans-serif`;
      ctx.fillText(author.trim(), W / 2, H * 0.65);
    }

    // 底部印记
    ctx.fillStyle = pal.fg + "77";
    ctx.font = `400 ${Math.round(W * 0.028)}px sans-serif`;
    ctx.fillText("VsMReader Edition", W / 2, H - pad * 1.65);
  }

  async function buildCoverPayload(): Promise<{ bytes: Uint8Array; mime: string } | null> {
    if (coverMode === "none") return null;
    if (coverMode === "custom" && customCoverBytes) {
      return { bytes: customCoverBytes, mime: customCoverMime };
    }
    if (coverMode === "auto") {
      const off = document.createElement("canvas");
      off.width = 600;
      off.height = 800;
      drawAutoCover(off);
      const blob = await new Promise<Blob | null>((res) =>
        off.toBlob((b) => res(b), "image/jpeg", 0.88),
      );
      if (blob) {
        return { bytes: new Uint8Array(await blob.arrayBuffer()), mime: "image/jpeg" };
      }
    }
    return null;
  }

  async function loadFromActiveTab() {
    loadingSource = true;
    errorMsg = "";
    statusMsg = "";
    try {
      const curDoc = get(doc);
      const curId = get(activeId);
      const curBook = get(activeBooks)[curId];
      sourceName = curDoc.path ? basename(curDoc.path) : "untitled.md";
      const lower = sourceName.toLowerCase();
      sourceIsMarkdown = /\.(md|markdown|mdx)$/i.test(lower);
      splitMode = sourceIsMarkdown ? "markdown" : "smart";

      if (curDoc.path && isTauri && /\.(txt|md|markdown|mdx)$/i.test(lower)) {
        try {
          sourceBytes = await readBinaryFile(curDoc.path);
          encodingChoice = "auto";
          applyDecodingAndInferMeta(true);
          return;
        } catch {
          /* 若路径是虚拟或不可读，回退使用内存内容 */
        }
      }

      if (curBook) {
        const merged = await exportFullBookAsMarkdown(curId);
        decodedText = merged;
        detectedEncoding = curBook.book.encoding || "UTF-8";
        sourceBytes = new TextEncoder().encode(merged);
        title = curBook.book.title || sourceName.replace(/\.[^.]+$/, "");
        author = curBook.book.author || "";
        sourceIsMarkdown = true;
        splitMode = "markdown";
        recomputeChapters();
        return;
      }

      decodedText = curDoc.content;
      detectedEncoding = "UTF-8";
      sourceBytes = new TextEncoder().encode(curDoc.content);
      applyDecodingAndInferMeta(true);
    } finally {
      loadingSource = false;
    }
  }

  async function pickExternalSource() {
    errorMsg = "";
    statusMsg = "";
    try {
      if (isTauri) {
        const { open } = await import("@tauri-apps/plugin-dialog");
        const picked = await open({
          multiple: false,
          filters: [{ name: "TXT / Markdown", extensions: ["txt", "md", "markdown", "mdx"] }],
        });
        if (!picked || Array.isArray(picked)) return;
        loadingSource = true;
        sourceName = basename(picked);
        sourceIsMarkdown = /\.(md|markdown|mdx)$/i.test(sourceName);
        splitMode = sourceIsMarkdown ? "markdown" : "smart";
        sourceBytes = await readBinaryFile(picked);
        encodingChoice = "auto";
        applyDecodingAndInferMeta(true);
      } else {
        const inp = document.createElement("input");
        inp.type = "file";
        inp.accept = ".txt,.md,.markdown,.mdx,text/plain,text/markdown";
        inp.onchange = async () => {
          const f = inp.files?.[0];
          if (!f) return;
          loadingSource = true;
          try {
            sourceName = f.name;
            sourceIsMarkdown = /\.(md|markdown|mdx)$/i.test(f.name);
            splitMode = sourceIsMarkdown ? "markdown" : "smart";
            sourceBytes = new Uint8Array(await f.arrayBuffer());
            encodingChoice = "auto";
            applyDecodingAndInferMeta(true);
          } finally {
            loadingSource = false;
          }
        };
        inp.click();
      }
    } catch (e) {
      errorMsg = `读取文件失败：${String(e)}`;
    } finally {
      loadingSource = false;
    }
  }

  async function pickCoverImage() {
    errorMsg = "";
    try {
      if (isTauri) {
        const { open } = await import("@tauri-apps/plugin-dialog");
        const picked = await open({
          multiple: false,
          filters: [{ name: "Cover Image", extensions: ["jpg", "jpeg", "png", "webp"] }],
        });
        if (!picked || Array.isArray(picked)) return;
        const bytes = await readBinaryFile(picked);
        if (bytes.length > 5 * 1024 * 1024) {
          errorMsg = "封面图片请控制在 5 MB 以内";
          return;
        }
        customCoverBytes = bytes;
        customCoverMime = detectImageMime(bytes, "image/jpeg");
        if (customCoverPreviewUrl) URL.revokeObjectURL(customCoverPreviewUrl);
        customCoverPreviewUrl = URL.createObjectURL(
          new Blob([bytes.slice()], { type: customCoverMime }),
        );
        coverMode = "custom";
      } else {
        const inp = document.createElement("input");
        inp.type = "file";
        inp.accept = "image/jpeg,image/png,image/webp";
        inp.onchange = async () => {
          const f = inp.files?.[0];
          if (!f) return;
          const bytes = new Uint8Array(await f.arrayBuffer());
          customCoverBytes = bytes;
          customCoverMime = detectImageMime(bytes, f.type || "image/jpeg");
          if (customCoverPreviewUrl) URL.revokeObjectURL(customCoverPreviewUrl);
          customCoverPreviewUrl = URL.createObjectURL(f);
          coverMode = "custom";
        };
        inp.click();
      }
    } catch (e) {
      errorMsg = `加载封面失败：${String(e)}`;
    }
  }

  async function handleExport(target: "mobi" | "epub" | "both") {
    if (exporting || chapters.length === 0) return;
    exporting = true;
    errorMsg = "";
    statusMsg = "";
    lastSavedPath = "";
    try {
      const cover = await buildCoverPayload();
      const input = {
        title: title.trim() || "未命名电子书",
        author: author.trim(),
        language,
        chapters,
        includeToc,
        firstLineIndent,
        compress: mobiCompress,
        coverBytes: cover?.bytes ?? null,
        coverMime: cover?.mime,
      };

      const notes: string[] = [];
      if (target === "mobi" || target === "both") {
        const mobiBytes = generateMobiBytes(input);
        const saved = await saveGeneratedEbookFile(mobiBytes, input.title, "mobi");
        if (saved) {
          lastSavedPath = saved;
          notes.push(`.mobi（${(mobiBytes.length / 1024).toFixed(1)} KB）`);
        }
      }
      if (target === "epub" || target === "both") {
        const epubBytes = await generateEpubBytes(input);
        const saved = await saveGeneratedEbookFile(epubBytes, input.title, "epub");
        if (saved) {
          lastSavedPath = saved;
          notes.push(`.epub（${(epubBytes.length / 1024).toFixed(1)} KB）`);
        }
      }
      if (notes.length > 0) {
        statusMsg = `导出成功：${notes.join(" + ")}`;
      }
    } catch (e) {
      errorMsg = `导出失败：${String(e)}`;
    } finally {
      exporting = false;
    }
  }

  async function previewSavedBook() {
    if (!lastSavedPath || !isTauri) return;
    try {
      const id = await openDocumentFromPath(lastSavedPath);
      if (id) {
        pushRecent(lastSavedPath);
        closeEbookConverter();
      }
    } catch (e) {
      errorMsg = `打开预览失败：${String(e)}`;
    }
  }

  onMount(() => {
    void loadFromActiveTab();
    return () => {
      if (customCoverPreviewUrl) URL.revokeObjectURL(customCoverPreviewUrl);
    };
  });
</script>

<div class="ec-overlay" on:click={closeEbookConverter} role="presentation">
  <!-- svelte-ignore a11y-no-noninteractive-element-interactions -->
  <div
    class="ec-modal"
    role="dialog"
    aria-modal="true"
    aria-label="电子书转换与制作工坊"
    tabindex="-1"
    on:click|stopPropagation
    on:keydown={(e) => { if (e.key === "Escape") closeEbookConverter(); }}
  >
    <div class="ec-head">
      <div class="ec-head-title">
        <span>📚 电子书制作工坊（TXT / Markdown → MOBI &amp; EPUB）</span>
        <span class="ec-sub">零依赖 · 输出统一 UTF-8 无乱码</span>
      </div>
      <button type="button" class="ec-close" on:click={closeEbookConverter} aria-label="关闭">×</button>
    </div>

    <div class="ec-source-bar">
      <div class="ec-source-info">
        <span class="ec-file-chip" title={sourceName}>📄 {sourceName}</span>
        {#if sourceBytes}
          <span class="ec-meta">{(sourceBytes.length / 1024).toFixed(1)} KB</span>
        {/if}
      </div>
      <div class="ec-source-actions">
        <label class="ec-enc-label">
          <span>源编码</span>
          <select
            class="ec-select"
            bind:value={encodingChoice}
            on:change={() => applyDecodingAndInferMeta(true)}
            disabled={!sourceBytes || loadingSource}
          >
            {#each SOURCE_ENCODING_OPTIONS as opt (opt.value)}
              <option value={opt.value}>
                {opt.value === "auto" ? `自动检测 (${detectedEncoding})` : opt.label}
              </option>
            {/each}
          </select>
        </label>
        <button type="button" class="ec-btn" on:click={() => void pickExternalSource()} disabled={loadingSource}>
          📂 选择本地文件…
        </button>
      </div>
    </div>

    <div class="ec-body">
      <div class="ec-left">
        <div class="ec-section-title">书籍信息</div>
        <div class="ec-grid-2">
          <label class="ec-field">
            <span>书名</span>
            <input class="ec-input" type="text" bind:value={title} placeholder="输入书名" />
          </label>
          <label class="ec-field">
            <span>作者</span>
            <input class="ec-input" type="text" bind:value={author} placeholder="可选" />
          </label>
        </div>
        <div class="ec-grid-2">
          <label class="ec-field">
            <span>语言</span>
            <select class="ec-select" bind:value={language}>
              <option value="zh-CN">简体中文 (zh-CN)</option>
              <option value="zh-TW">繁體中文 (zh-TW)</option>
              <option value="en">English (en)</option>
            </select>
          </label>
          <label class="ec-field">
            <span>分章规则</span>
            <select class="ec-select" bind:value={splitMode}>
              <option value="smart">智能综合（章回 + # 标题）</option>
              <option value="novel-strict">中文网文严格章回</option>
              <option value="markdown">Markdown # 标题</option>
              <option value="custom-regex">自定义正则</option>
            </select>
          </label>
        </div>

        {#if splitMode === "custom-regex"}
          <label class="ec-field">
            <span>自定义章标题正则（逐行匹配）</span>
            <input
              class="ec-input"
              type="text"
              bind:value={customRegex}
              placeholder="^第[0-9]+章.*$"
            />
          </label>
          {#if regexError}
            <div class="ec-err-inline">{regexError}</div>
          {/if}
        {/if}

        <label class="ec-field">
          <span>无章或超长单章自动切分字数（0 = 不切分）</span>
          <input class="ec-input" type="number" min="0" step="2000" bind:value={maxChapterChars} />
        </label>

        <div class="ec-section-title">排版净化</div>
        <div class="ec-checks">
          <label><input type="checkbox" bind:checked={cleanSpaces} /> 去除段首杂乱空格/全角缩进</label>
          <label><input type="checkbox" bind:checked={firstLineIndent} /> 中文首行缩进两格（2em）</label>
          <label><input type="checkbox" bind:checked={unwrapHardWraps} /> 合并老式 ~70 字硬回车断行</label>
          <label><input type="checkbox" bind:checked={includeToc} /> 生成可点击跳转目录页</label>
          <label><input type="checkbox" bind:checked={mobiCompress} /> MOBI 启用 PalmDOC LZ77 压缩</label>
        </div>

        <div class="ec-section-title">封面设置</div>
        <div class="ec-cover-row">
          <div class="ec-cover-preview">
            {#if coverMode === "auto"}
              <canvas bind:this={coverCanvas} width="240" height="320" class="ec-canvas"></canvas>
            {:else if coverMode === "custom" && customCoverPreviewUrl}
              <img src={customCoverPreviewUrl} alt="封面预览" class="ec-cover-img" />
            {:else}
              <div class="ec-cover-empty">无封面</div>
            {/if}
          </div>
          <div class="ec-cover-opts">
            <div class="ec-radio-row">
              <button type="button" class="ec-chip" class:active={coverMode === "auto"} on:click={() => (coverMode = "auto")}>自动生成</button>
              <button type="button" class="ec-chip" class:active={coverMode === "custom"} on:click={() => void pickCoverImage()}>选图片…</button>
              <button type="button" class="ec-chip" class:active={coverMode === "none"} on:click={() => (coverMode = "none")}>无封面</button>
            </div>
            {#if coverMode === "auto"}
              <div class="ec-radio-row">
                {#each Object.entries(COVER_THEMES) as [key, th] (key)}
                  <button
                    type="button"
                    class="ec-swatch"
                    class:active={coverTheme === key}
                    style="background:{th.bg1};color:{th.fg};border-color:{th.accent}"
                    on:click={() => (coverTheme = key as CoverTheme)}
                  >{th.label}</button>
                {/each}
              </div>
            {/if}
          </div>
        </div>
      </div>

      <div class="ec-right">
        <div class="ec-preview-head">
          <span>识别预览：<strong>{chapters.length}</strong> 章 · 约 <strong>{totalChars.toLocaleString()}</strong> 字</span>
          <span class="ec-meta">编码校验：{detectedEncoding} → UTF-8</span>
        </div>
        <div class="ec-chapter-list">
          {#if loadingSource}
            <div class="ec-empty">正在读取与解码源文件内容…</div>
          {:else if chapters.length === 0}
            <div class="ec-empty">未检测到内容</div>
          {:else}
            {#each chapters.slice(0, 300) as ch, idx (idx)}
              <button
                type="button"
                class="ec-ch-item"
                class:active={selectedChapterIdx === idx}
                on:click={() => (selectedChapterIdx = idx)}
                title={ch.title}
              >
                <span class="ec-ch-num">{idx + 1}</span>
                <span class="ec-ch-title">{ch.title}</span>
              </button>
            {/each}
            {#if chapters.length > 300}
              <div class="ec-empty">其余 {chapters.length - 300} 章已正常纳入导出队列</div>
            {/if}
          {/if}
        </div>
        <div class="ec-snippet">
          {#if previewChapter}
            <div class="ec-snippet-title">{previewChapter.title}</div>
            <div class="ec-snippet-body">
              {#each previewChapter.paragraphs.slice(0, 8) as p}
                <p class:indent={firstLineIndent}>{p.slice(0, 220)}{p.length > 220 ? "…" : ""}</p>
              {/each}
            </div>
          {:else}
            <div class="ec-empty">点击上方章节检查是否乱码与断行正常</div>
          {/if}
        </div>
      </div>
    </div>

    <div class="ec-foot">
      <div class="ec-status">
        {#if errorMsg}
          <span class="ec-err-inline">⚠ {errorMsg}</span>
        {:else if statusMsg}
          <span class="ec-ok">✓ {statusMsg}</span>
          {#if lastSavedPath && isTauri}
            <button type="button" class="ec-link-btn" on:click={() => void previewSavedBook()}>立即打开预览</button>
          {/if}
        {:else}
          <span class="ec-meta">提示：老 Kindle USB 直拷选 .mobi；新版 Send to Kindle / Apple Books 推荐 .epub</span>
        {/if}
      </div>
      <div class="ec-foot-btns">
        <button type="button" class="ec-btn" disabled={exporting || chapters.length === 0} on:click={() => void handleExport("mobi")}>
          📘 导出 .mobi
        </button>
        <button type="button" class="ec-btn" disabled={exporting || chapters.length === 0} on:click={() => void handleExport("epub")}>
          📗 导出 .epub
        </button>
        <button type="button" class="ec-btn primary" disabled={exporting || chapters.length === 0} on:click={() => void handleExport("both")}>
          {exporting ? "打包中…" : "📚 同时导出双格式"}
        </button>
      </div>
    </div>
  </div>
</div>

<style>
  .ec-overlay {
    position: fixed;
    inset: 0;
    z-index: 300;
    background: rgba(0, 0, 0, 0.45);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
  }
  .ec-modal {
    width: min(980px, 96vw);
    max-height: 90vh;
    display: flex;
    flex-direction: column;
    background: var(--bg);
    border: 1px solid var(--border);
    border-radius: 12px;
    box-shadow: 0 20px 60px rgba(0, 0, 0, 0.32);
    overflow: hidden;
  }
  .ec-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 12px 16px;
    border-bottom: 1px solid var(--border-soft);
    background: var(--bg-soft);
  }
  .ec-head-title {
    display: flex;
    align-items: baseline;
    gap: 10px;
    font-size: 14.5px;
    font-weight: 600;
    color: var(--fg);
  }
  .ec-sub {
    font-size: 11.5px;
    font-weight: 400;
    color: var(--fg-muted);
  }
  .ec-close {
    width: 28px;
    height: 28px;
    border-radius: 6px;
    font-size: 18px;
    color: var(--fg-muted);
    cursor: pointer;
  }
  .ec-close:hover {
    background: var(--border-soft);
    color: var(--fg);
  }
  .ec-source-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 8px;
    padding: 8px 16px;
    border-bottom: 1px solid var(--border-soft);
    font-size: 12px;
  }
  .ec-source-info, .ec-source-actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .ec-file-chip {
    padding: 2px 8px;
    border-radius: 5px;
    background: var(--accent-soft);
    color: var(--accent);
    font-weight: 600;
    max-width: 300px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .ec-enc-label {
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--fg-soft);
  }
  .ec-body {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: 1.05fr 0.95fr;
    gap: 16px;
    padding: 14px 16px;
    overflow-y: auto;
  }
  @media (max-width: 780px) {
    .ec-body {
      grid-template-columns: 1fr;
    }
  }
  .ec-left, .ec-right {
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-width: 0;
  }
  .ec-section-title {
    margin-top: 4px;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.04em;
    color: var(--fg-muted);
    text-transform: uppercase;
    border-bottom: 1px solid var(--border-soft);
    padding-bottom: 3px;
  }
  .ec-grid-2 {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }
  .ec-field {
    display: flex;
    flex-direction: column;
    gap: 3px;
    font-size: 12px;
    color: var(--fg-soft);
  }
  .ec-input, .ec-select {
    height: 28px;
    padding: 0 8px;
    border-radius: 5px;
    border: 1px solid var(--border);
    background: var(--bg-soft);
    color: var(--fg);
    font-size: 12px;
  }
  .ec-checks {
    display: flex;
    flex-direction: column;
    gap: 5px;
    font-size: 12px;
    color: var(--fg-soft);
  }
  .ec-checks label {
    display: flex;
    align-items: center;
    gap: 6px;
    cursor: pointer;
  }
  .ec-cover-row {
    display: flex;
    gap: 12px;
    align-items: flex-start;
  }
  .ec-cover-preview {
    width: 90px;
    height: 120px;
    border-radius: 6px;
    overflow: hidden;
    border: 1px solid var(--border);
    background: var(--bg-soft);
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .ec-canvas, .ec-cover-img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .ec-cover-empty {
    font-size: 11px;
    color: var(--fg-muted);
  }
  .ec-cover-opts {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .ec-radio-row {
    display: flex;
    gap: 6px;
    flex-wrap: wrap;
  }
  .ec-chip, .ec-swatch {
    padding: 3px 9px;
    border-radius: 5px;
    border: 1px solid var(--border);
    background: var(--bg-soft);
    color: var(--fg);
    font-size: 11.5px;
    cursor: pointer;
  }
  .ec-chip.active, .ec-swatch.active {
    box-shadow: 0 0 0 2px var(--accent);
    font-weight: 600;
  }
  .ec-preview-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: 12px;
    color: var(--fg-soft);
  }
  .ec-chapter-list {
    height: 185px;
    overflow-y: auto;
    border: 1px solid var(--border-soft);
    border-radius: 6px;
    background: var(--bg-soft);
    padding: 4px;
  }
  .ec-ch-item {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    padding: 4px 7px;
    border-radius: 4px;
    font-size: 12px;
    text-align: left;
    color: var(--fg-soft);
    cursor: pointer;
  }
  .ec-ch-item:hover {
    background: var(--bg);
    color: var(--fg);
  }
  .ec-ch-item.active {
    background: var(--accent-soft);
    color: var(--accent);
    font-weight: 600;
  }
  .ec-ch-num {
    min-width: 24px;
    font-size: 11px;
    color: var(--fg-muted);
    font-variant-numeric: tabular-nums;
  }
  .ec-ch-title {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .ec-snippet {
    flex: 1;
    min-height: 170px;
    max-height: 240px;
    overflow-y: auto;
    border: 1px solid var(--border-soft);
    border-radius: 6px;
    padding: 10px 12px;
    background: var(--reading-bg, var(--bg));
    font-size: 12.5px;
    line-height: 1.65;
  }
  .ec-snippet-title {
    font-weight: 600;
    color: var(--fg);
    margin-bottom: 6px;
  }
  .ec-snippet-body p {
    margin: 0.35em 0;
    color: var(--fg-soft);
  }
  .ec-snippet-body p.indent {
    text-indent: 2em;
  }
  .ec-empty {
    padding: 18px;
    text-align: center;
    color: var(--fg-muted);
    font-size: 12px;
  }
  .ec-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 10px;
    padding: 10px 16px;
    border-top: 1px solid var(--border-soft);
    background: var(--bg-soft);
  }
  .ec-status {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 12px;
    min-width: 0;
  }
  .ec-meta {
    color: var(--fg-muted);
    font-size: 11.5px;
  }
  .ec-ok {
    color: #16a34a;
    font-weight: 600;
  }
  .ec-err-inline {
    color: var(--danger, #d33);
    font-size: 12px;
  }
  .ec-link-btn {
    padding: 2px 8px;
    border-radius: 4px;
    border: 1px solid var(--accent);
    color: var(--accent);
    font-size: 11.5px;
    cursor: pointer;
  }
  .ec-foot-btns {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .ec-btn {
    height: 30px;
    padding: 0 12px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--fg);
    font-size: 12px;
    cursor: pointer;
    white-space: nowrap;
  }
  .ec-btn:hover:not(:disabled) {
    border-color: var(--accent);
    color: var(--accent);
  }
  .ec-btn.primary {
    background: var(--accent);
    border-color: var(--accent);
    color: #fff;
    font-weight: 600;
  }
  .ec-btn.primary:hover:not(:disabled) {
    opacity: 0.92;
    color: #fff;
  }
  .ec-btn:disabled {
    opacity: 0.45;
    cursor: default;
  }
</style>
