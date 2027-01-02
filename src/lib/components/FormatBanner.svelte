<script lang="ts">
  import { activeId, activeTab } from "../stores/doc.ts";
  import { mode } from "../stores/mode.ts";
  import { activeBooks, switchBookChapter } from "../formats/bookStore.ts";
  import {
    convertTabToEditableMarkdown,
    savePdfCompanionNote,
  } from "../formats/loader.ts";
  import { openEbookConverter } from "../formats/converterStore.ts";
  import { isTxtPath } from "../formats/detector.ts";
  import { openTtsBar } from "../persona/ttsReader.ts";
  import { isTauri } from "../tauri/fs.ts";
  import {
    libraryDirStore,
    importActiveTabToLibrary,
    isPathInLibrary,
  } from "../mobile/libraryVault.ts";
  import { basename } from "../utils.ts";

  let converting = false;
  let savingNote = false;
  let shelfBusy = false;

  $: bookState = $activeBooks[$activeId] ?? null;
  $: formatKind = $activeTab.formatKind ?? "markdown";
  $: alreadyInShelf = isPathInLibrary($activeTab.path, $libraryDirStore);

  async function handleAddToShelf() {
    if (shelfBusy || !isTauri) return;
    shelfBusy = true;
    try {
      const item = await importActiveTabToLibrary($activeId);
      if (item) alert(`已收入本地书架：${item.name}`);
    } catch (e) {
      alert("收入书架失败：" + String(e));
    } finally {
      shelfBusy = false;
    }
  }

  async function handlePrev() {
    if (!bookState || bookState.loading || bookState.chapterIndex <= 0) return;
    await switchBookChapter($activeId, bookState.chapterIndex - 1);
  }

  async function handleNext() {
    if (!bookState || bookState.loading) return;
    if (bookState.chapterIndex >= bookState.book.chapters.length - 1) return;
    await switchBookChapter($activeId, bookState.chapterIndex + 1);
  }

  async function handleSelectChapter(e: Event) {
    if (!bookState) return;
    const idx = Number((e.currentTarget as HTMLSelectElement).value);
    if (Number.isInteger(idx)) {
      await switchBookChapter($activeId, idx);
    }
  }

  async function handleConvert(fullBook = false) {
    if (converting) return;
    converting = true;
    try {
      await convertTabToEditableMarkdown($activeId, fullBook);
    } catch (e) {
      alert("转换失败：" + String(e));
    } finally {
      converting = false;
    }
  }

  async function handleSavePdfNote() {
    if (savingNote) return;
    savingNote = true;
    try {
      await savePdfCompanionNote($activeId);
    } catch (e) {
      alert("保存伴读笔记失败：" + String(e));
    } finally {
      savingNote = false;
    }
  }
</script>

{#if formatKind === "ebook" && bookState}
  <div class="format-banner ebook">
    <div class="fb-left">
      <span class="fb-badge">{$activeTab.formatBadge || bookState.book.format}</span>
      <span class="fb-title" title={bookState.book.title}>
        {bookState.book.title}{#if bookState.book.author} · {bookState.book.author}{/if}
      </span>
      {#if bookState.loading}
        <span class="fb-hint">加载章节中…</span>
      {:else if bookState.error}
        <span class="fb-err" title={bookState.error}>⚠ {bookState.error}</span>
      {/if}
    </div>
    <div class="fb-controls">
      <button
        type="button"
        class="fb-btn"
        disabled={bookState.loading || bookState.chapterIndex <= 0}
        on:click={handlePrev}
        title="上一章"
      >‹ 上一章</button>
      <select
        class="fb-select"
        value={bookState.chapterIndex}
        on:change={handleSelectChapter}
        disabled={bookState.loading}
        title="选择章节"
      >
        {#each bookState.book.chapters as ch, idx (ch.id)}
          <option value={idx}>{idx + 1}/{bookState.book.chapters.length} · {ch.title}</option>
        {/each}
      </select>
      <button
        type="button"
        class="fb-btn"
        disabled={bookState.loading || bookState.chapterIndex >= bookState.book.chapters.length - 1}
        on:click={handleNext}
        title="下一章"
      >下一章 ›</button>
      <button
        type="button"
        class="fb-btn"
        on:click={openTtsBar}
        title="打开全局悬浮听书条并朗读当前章（读完自动连播下一章）"
      >🎧 听书</button>
      {#if isTxtPath($activeTab.path ?? $activeTab.name)}
        <button
          type="button"
          class="fb-btn"
          on:click={openEbookConverter}
          title="将此 TXT 转换为带目录、封面与 UTF-8 编码的 .mobi / .epub 电子书"
        >📚 转 MOBI/EPUB</button>
      {/if}
      {#if isTauri}
        {#if alreadyInShelf}
          <span class="fb-hint">📚 已在书架</span>
        {:else}
          <button
            type="button"
            class="fb-btn"
            disabled={shelfBusy}
            on:click={() => void handleAddToShelf()}
            title="将此电子书收入本地书架 Vault（支持跨端同步与进度记忆）"
          >{shelfBusy ? "入架中…" : "📥 收入书架"}</button>
        {/if}
      {/if}
      <button
        type="button"
        class="fb-btn primary"
        disabled={converting}
        on:click={() => handleConvert(false)}
        title="将当前章节转为可编辑的 Markdown 新标签页"
      >📥 本章转 .md</button>
      <button
        type="button"
        class="fb-btn"
        disabled={converting}
        on:click={() => handleConvert(true)}
        title="合并全书章节并转为可编辑的 Markdown 新标签页"
      >{converting ? "导出中…" : "📚 全书转 .md"}</button>
    </div>
  </div>
{:else if formatKind === "readonly-ir"}
  <div class="format-banner readonly">
    <div class="fb-left">
      <span class="fb-badge">{$activeTab.formatBadge || "只读预览"}</span>
      <span class="fb-hint">只读转换视图（保护原文件不被误覆盖）</span>
    </div>
    <div class="fb-controls">
      <button
        type="button"
        class="fb-btn"
        on:click={openTtsBar}
        title="打开全局悬浮听书条朗读当前文档"
      >🎧 听书</button>
      {#if isTxtPath($activeTab.path ?? $activeTab.name)}
        <button
          type="button"
          class="fb-btn"
          on:click={openEbookConverter}
          title="将此 TXT 转换为带目录、封面与 UTF-8 编码的 .mobi / .epub 电子书"
        >📚 转 MOBI/EPUB</button>
      {/if}
      {#if isTauri && !alreadyInShelf}
        <button
          type="button"
          class="fb-btn"
          disabled={shelfBusy}
          on:click={() => void handleAddToShelf()}
          title="将此文档收入本地书架 Vault"
        >{shelfBusy ? "入架中…" : "📥 收入书架"}</button>
      {/if}
      <button
        type="button"
        class="fb-btn primary"
        disabled={converting}
        on:click={() => handleConvert(false)}
        title="复制转换结果为可编辑的新 .md 标签页"
      >📥 转为 .md 编辑</button>
    </div>
  </div>
{:else if formatKind === "pdf"}
  <div class="format-banner pdf">
    <div class="fb-left">
      <span class="fb-badge">📕 PDF</span>
      <span class="fb-title" title={$activeTab.path ?? ""}>
        {basename($activeTab.path ?? $activeTab.name)}
      </span>
      <span class="fb-hint">
        {#if $mode === "split"}
          伴读笔记：{$activeTab.companionNotePath ? basename($activeTab.companionNotePath) : ".notes.md"}{$activeTab.dirty ? " ●" : ""}
        {:else}
          原生 WebView 渲染（零体积增量）
        {/if}
      </span>
    </div>
    <div class="fb-controls">
      <button
        type="button"
        class="fb-btn"
        class:active={$mode === "read"}
        on:click={() => mode.set("read")}
      >📖 纯享 PDF</button>
      <button
        type="button"
        class="fb-btn"
        class:active={$mode === "split"}
        on:click={() => mode.set("split")}
      >📝 左 PDF · 右伴读笔记</button>
      {#if isTauri && !alreadyInShelf}
        <button
          type="button"
          class="fb-btn"
          disabled={shelfBusy}
          on:click={() => void handleAddToShelf()}
          title="将此 PDF 收入本地书架 Vault"
        >{shelfBusy ? "入架中…" : "📥 收入书架"}</button>
      {/if}
      <button
        type="button"
        class="fb-btn primary"
        disabled={savingNote}
        on:click={handleSavePdfNote}
        title="保存伴读笔记到同目录 .notes.md（Ctrl+S）"
      >{savingNote ? "保存中…" : "💾 保存笔记"}</button>
    </div>
  </div>
{/if}

<style>
  .format-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px 10px;
    padding: 5px 10px;
    font-size: 12px;
    background: color-mix(in srgb, var(--accent) 8%, var(--bg-soft));
    border-bottom: 1px solid var(--border-soft);
    flex-shrink: 0;
  }
  .format-banner.pdf {
    background: color-mix(in srgb, #e5484d 8%, var(--bg-soft));
  }
  .format-banner.readonly {
    background: color-mix(in srgb, #d97706 8%, var(--bg-soft));
  }
  .fb-left {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    flex: 1 1 200px;
  }
  .fb-badge {
    display: inline-flex;
    align-items: center;
    padding: 1px 6px;
    border-radius: 4px;
    font-size: 11px;
    font-weight: 600;
    color: var(--accent);
    background: color-mix(in srgb, var(--accent) 14%, transparent);
    border: 1px solid color-mix(in srgb, var(--accent) 32%, transparent);
    white-space: nowrap;
    flex-shrink: 0;
  }
  .format-banner.pdf .fb-badge {
    color: #c62a2f;
    background: color-mix(in srgb, #e5484d 14%, transparent);
    border-color: color-mix(in srgb, #e5484d 30%, transparent);
  }
  :global([data-theme="dark"]) .format-banner.pdf .fb-badge {
    color: #ff8b8f;
  }
  .format-banner.readonly .fb-badge {
    color: #b45309;
    background: color-mix(in srgb, #d97706 14%, transparent);
    border-color: color-mix(in srgb, #d97706 32%, transparent);
  }
  :global([data-theme="dark"]) .format-banner.readonly .fb-badge {
    color: #fbbf24;
  }
  .fb-title {
    font-weight: 600;
    color: var(--fg);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 280px;
  }
  .fb-hint {
    color: var(--fg-muted);
    font-size: 11.5px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .fb-err {
    color: var(--danger, #d33);
    font-size: 11.5px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 260px;
  }
  .fb-controls {
    display: flex;
    align-items: center;
    gap: 5px;
    flex-wrap: wrap;
  }
  .fb-btn {
    padding: 2px 8px;
    height: 24px;
    border-radius: 5px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--fg);
    font-size: 11.5px;
    cursor: pointer;
    white-space: nowrap;
  }
  .fb-btn:hover:not(:disabled) {
    border-color: var(--accent);
    color: var(--accent);
  }
  .fb-btn:disabled {
    opacity: 0.45;
    cursor: default;
  }
  .fb-btn.active {
    background: var(--accent-soft);
    border-color: var(--accent);
    color: var(--accent);
    font-weight: 600;
  }
  .fb-btn.primary {
    background: var(--accent);
    border-color: var(--accent);
    color: #fff;
    font-weight: 500;
  }
  .fb-btn.primary:hover:not(:disabled) {
    opacity: 0.9;
    color: #fff;
  }
  .fb-select {
    height: 24px;
    max-width: 220px;
    padding: 0 6px;
    border-radius: 5px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--fg);
    font-size: 11.5px;
  }
</style>
