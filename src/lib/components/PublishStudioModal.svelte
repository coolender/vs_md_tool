<script lang="ts">
  import { onMount, onDestroy, tick } from "svelte";
  import {
    publishStudioState,
    closePublishStudio,
    creatorProfile,
    updateCreatorProfile,
    exportBundledBrandJson,
    isSafeRasterDataUrl,
    type PublishStudioTab,
    type WechatThemeId,
  } from "../monetize/profile.ts";
  import {
    CARD_THEMES,
    CARD_RATIOS,
    splitMarkdownIntoCards,
    renderCardToCanvas,
    canvasToPngBytes,
    type CardThemeId,
    type CardRatioId,
    type CardSplitMode,
  } from "../monetize/cardEngine.ts";
  import {
    WECHAT_THEMES,
    splitForPaidColumn,
  } from "../monetize/paywallAndWechat.ts";
  import { buildWechatHtml, copyWechatHtml } from "../markdown/exportWechat.ts";
  import { exportHtml } from "../markdown/exportHtml.ts";
  import { doc } from "../stores/doc.ts";
  import { isTauri, isMobile, openDirectory } from "../tauri/fs.ts";
  import {
    aiConfig,
    aiPanelOpen,
    dispatchAiAction,
    settingsModalRequest,
  } from "../ai/store.ts";
  import { basename } from "../utils.ts";

  export let onInsertText: ((text: string) => void) | undefined = undefined;
  export let getPreviewContainer: (() => HTMLElement | null) | undefined = undefined;

  // 窗口状态
  let maximized = false;
  let winW = 1080;
  let winH = 700;
  let winX = 60;
  let winY = 40;
  let dragging = false;
  let resizing = false;
  let dragOffX = 0;
  let dragOffY = 0;
  let resStartX = 0;
  let resStartY = 0;
  let resStartW = 0;
  let resStartH = 0;

  let activeTab: PublishStudioTab = "cards";
  let notice = "";
  let errText = "";
  let noticeTimer: ReturnType<typeof setTimeout> | null = null;
  let busy = false;

  // Tab 1: 社交套图
  let cardThemeId: CardThemeId = "minimal-light";
  let cardRatioId: CardRatioId = "3:4";
  let cardSplitMode: CardSplitMode = "hr-or-h2";
  let cardIncludeCover = true;
  let cardIncludeCta = true;
  let cardIndex = 0;
  let canvasEl: HTMLCanvasElement;

  $: cards = splitMarkdownIntoCards($doc.content, {
    splitMode: cardSplitMode,
    includeCover: cardIncludeCover,
    includeCta: cardIncludeCta,
    maxCharsPerCard: cardRatioId === "9:16" ? 680 : 520,
    profile: $creatorProfile,
  });
  $: if (cardIndex >= cards.length) cardIndex = Math.max(0, cards.length - 1);
  $: activeCard = cards[cardIndex] ?? cards[0];

  async function redrawCanvas() {
    await tick();
    if (!canvasEl || !activeCard || activeTab !== "cards") return;
    await renderCardToCanvas(canvasEl, activeCard, {
      themeId: cardThemeId,
      ratioId: cardRatioId,
      profile: $creatorProfile,
    });
  }

  $: if ($publishStudioState && activeTab === "cards" && activeCard && canvasEl) {
    void cardThemeId;
    void cardRatioId;
    void $creatorProfile;
    void redrawCanvas();
  }

  // Tab 2: 公众号多主题排版
  let wxThemeId: WechatThemeId = $creatorProfile.wechatTheme;
  let wxConvertLinks = $creatorProfile.convertLinksToFootnotes;
  let wxIncludeMeta = true;
  let wxIncludeBrand = true;
  let wxPreviewHtml = "";
  let wxBusy = false;

  async function refreshWechatPreview() {
    if (activeTab !== "wechat") return;
    wxBusy = true;
    try {
      wxPreviewHtml = await buildWechatHtml($doc.content, getPreviewContainer?.() ?? null, {
        themeId: wxThemeId,
        convertLinksToFootnotes: wxConvertLinks,
        includeMetaBanner: wxIncludeMeta,
        includeBrandFooter: wxIncludeBrand,
        profile: $creatorProfile,
      });
    } catch (e) {
      errText = String(e instanceof Error ? e.message : e);
    } finally {
      wxBusy = false;
    }
  }

  $: if ($publishStudioState && activeTab === "wechat") {
    void $doc.content;
    void wxThemeId;
    void wxConvertLinks;
    void wxIncludeMeta;
    void wxIncludeBrand;
    void $creatorProfile;
    void refreshWechatPreview();
  }

  // Tab 3: 付费专栏试读截断
  let payRatio = 0.35;
  let payPlatform = "小报童 / 知识星球";
  let payView: "teaser" | "full" = "teaser";
  let payHook = "";

  $: payResult = splitForPaidColumn($doc.content, {
    freeRatio: payRatio,
    platformName: payPlatform,
    columnName: $creatorProfile.columnName || "完整实战版",
    columnUrl: $creatorProfile.columnUrl,
    priceLabel: $creatorProfile.columnPrice,
    customHook: payHook,
  });

  // Tab 4: AI 爆款裂变
  let viralExtra = "";
  const aiChannels: { id: "xhs" | "wechat" | "video" | "paid" | "thread" | "pitch" | "all"; icon: string; name: string; desc: string }[] = [
    { id: "xhs", icon: "📕", name: "小红书种草图文", desc: "5 组爆款标题 + 分页卡片文案（可直接粘贴回套图）+ 精准标签" },
    { id: "wechat", icon: "💚", name: "公众号高赞爆文", desc: "高打开率标题组 + 黄金开头 + 可截图金句 + 关注/赞赏尾注" },
    { id: "video", icon: "🎬", name: "90s 短视频口播脚本", desc: "前 3 秒留人钩子 + 画面分镜口播逐字稿 + 评论区转化话术" },
    { id: "paid", icon: "💎", name: "付费专栏 / 课程售卖页", desc: "产品化包装 + 三档定价锚点 + 高转化 Landing Page 文案" },
    { id: "thread", icon: "🧵", name: "知乎 / X / 社区实战帖", desc: "高信任度技术复盘 Thread 与自然引流钩子" },
    { id: "pitch", icon: "📣", name: "商业发布稿 / 价值周报", desc: "结合近期代码变更提炼 ROI、对外发布稿与赞助商 Pitch" },
    { id: "all", icon: "🚀", name: "一人公司全平台矩阵", desc: "一次输入同时输出多平台分发与付费截断策略" },
  ];

  let initializedFor: object | null = null;
  $: if ($publishStudioState && $publishStudioState !== initializedFor) {
    initializedFor = $publishStudioState;
    activeTab = $publishStudioState.tab;
    wxThemeId = $creatorProfile.wechatTheme;
    wxConvertLinks = $creatorProfile.convertLinksToFootnotes;
    errText = "";
    if (activeTab === "cards") void redrawCanvas();
    if (activeTab === "wechat") void refreshWechatPreview();
  } else if (!$publishStudioState) {
    initializedFor = null;
  }

  function toast(msg: string) {
    notice = msg;
    errText = "";
    if (noticeTimer) clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => {
      notice = "";
      noticeTimer = null;
    }, 2800);
  }

  function centerModal() {
    if (typeof window === "undefined") return;
    winW = Math.min(1160, Math.max(660, Math.round(window.innerWidth * 0.88)));
    winH = Math.min(760, Math.max(480, Math.round(window.innerHeight * 0.84)));
    winX = Math.max(12, Math.round((window.innerWidth - winW) / 2));
    winY = Math.max(12, Math.round((window.innerHeight - winH) / 2));
  }

  onMount(() => {
    centerModal();
  });

  onDestroy(() => {
    if (noticeTimer) clearTimeout(noticeTimer);
    document.body.style.userSelect = "";
  });

  function switchTab(next: PublishStudioTab) {
    activeTab = next;
    errText = "";
    if (next === "cards") void redrawCanvas();
    if (next === "wechat") void refreshWechatPreview();
  }

  async function copyCurrentCardPng() {
    if (!canvasEl || busy) return;
    busy = true;
    try {
      await redrawCanvas();
      const bytes = await canvasToPngBytes(canvasEl);
      if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
        const blob = new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], { type: "image/png" });
        await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
        toast(`已复制第 ${cardIndex + 1} 张卡片 PNG 到剪贴板`);
      } else {
        throw new Error("当前环境不支持图片剪贴板，请使用导出 PNG");
      }
    } catch (e) {
      errText = String(e instanceof Error ? e.message : e);
    } finally {
      busy = false;
    }
  }

  function downloadBytes(bytes: Uint8Array, filename: string, mime = "image/png") {
    const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const blob = new Blob([ab], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function exportCurrentCardPng() {
    if (!canvasEl || busy) return;
    busy = true;
    try {
      await redrawCanvas();
      const bytes = await canvasToPngBytes(canvasEl);
      const stem = basename($doc.path ?? "vsm-card").replace(/\.[^.]+$/, "") || "vsm-card";
      const fileName = `${stem}-${String(cardIndex + 1).padStart(2, "0")}.png`;
      if (isTauri && !isMobile) {
        const { save } = await import("@tauri-apps/plugin-dialog");
        const { invoke } = await import("@tauri-apps/api/core");
        const target = await save({ defaultPath: fileName, filters: [{ name: "PNG", extensions: ["png"] }] });
        if (!target) return;
        await invoke("write_binary_file", { path: target, data: Array.from(bytes) });
        toast(`已导出高清卡片：${basename(target)}`);
      } else {
        downloadBytes(bytes, fileName);
        toast(`已下载高清卡片：${fileName}`);
      }
    } catch (e) {
      errText = String(e instanceof Error ? e.message : e);
    } finally {
      busy = false;
    }
  }

  async function exportAllCardsPng() {
    if (busy || cards.length === 0) return;
    busy = true;
    try {
      const stem = basename($doc.path ?? "vsm-card").replace(/\.[^.]+$/, "") || "vsm-card";
      if (isTauri && !isMobile) {
        const dir = await openDirectory("选择高清套图导出目录");
        if (!dir) return;
        const { invoke } = await import("@tauri-apps/api/core");
        const off = document.createElement("canvas");
        const sep = dir.includes("\\") ? "\\" : "/";
        for (let i = 0; i < cards.length; i++) {
          await renderCardToCanvas(off, cards[i], {
            themeId: cardThemeId,
            ratioId: cardRatioId,
            profile: $creatorProfile,
          });
          const bytes = await canvasToPngBytes(off);
          const target = `${dir.replace(/[\\/]+$/, "")}${sep}${stem}-${String(i + 1).padStart(2, "0")}.png`;
          await invoke("write_binary_file", { path: target, data: Array.from(bytes) });
        }
        toast(`已批量导出 ${cards.length} 张高清 PNG 到 ${basename(dir)}`);
      } else {
        const off = document.createElement("canvas");
        for (let i = 0; i < cards.length; i++) {
          await renderCardToCanvas(off, cards[i], {
            themeId: cardThemeId,
            ratioId: cardRatioId,
            profile: $creatorProfile,
          });
          const bytes = await canvasToPngBytes(off);
          downloadBytes(bytes, `${stem}-${String(i + 1).padStart(2, "0")}.png`);
        }
        toast(`已触发下载 ${cards.length} 张高清 PNG`);
      }
    } catch (e) {
      errText = String(e instanceof Error ? e.message : e);
    } finally {
      busy = false;
    }
  }

  async function handleCopyWechat() {
    if (busy) return;
    busy = true;
    try {
      await copyWechatHtml($doc.content, getPreviewContainer?.() ?? null, {
        themeId: wxThemeId,
        convertLinksToFootnotes: wxConvertLinks,
        includeMetaBanner: wxIncludeMeta,
        includeBrandFooter: wxIncludeBrand,
        profile: $creatorProfile,
      });
      toast("已复制公众号富文本（可直接 Ctrl+V 粘贴到后台）");
    } catch (e) {
      errText = String(e instanceof Error ? e.message : e);
    } finally {
      busy = false;
    }
  }

  async function handleExportLandingHtml() {
    if (busy) return;
    busy = true;
    try {
      const name = $doc.path ? basename($doc.path) : "landing-page";
      const saved = await exportHtml($doc.content, name, getPreviewContainer?.() ?? null, {
        includeBrandCard: wxIncludeBrand,
        profile: $creatorProfile,
      });
      if (saved) toast(`已导出独立落地页 HTML：${basename(saved)}`);
    } catch (e) {
      errText = String(e instanceof Error ? e.message : e);
    } finally {
      busy = false;
    }
  }

  async function copyPaywallMd(kind: "teaser" | "full") {
    const text = kind === "teaser" ? payResult.freeTeaserMd : payResult.fullPaidMd;
    await navigator.clipboard?.writeText(text);
    toast(kind === "teaser" ? "已复制免费引流试读版 Markdown" : "已复制付费完整版 Markdown");
  }

  async function copyPaywallWechat() {
    if (busy) return;
    busy = true;
    try {
      await copyWechatHtml(payResult.freeTeaserMd, null, {
        themeId: wxThemeId,
        convertLinksToFootnotes: true,
        includeMetaBanner: true,
        includeBrandFooter: true,
        profile: $creatorProfile,
      });
      toast("已复制试读版公众号富文本");
    } catch (e) {
      errText = String(e instanceof Error ? e.message : e);
    } finally {
      busy = false;
    }
  }

  function insertSnippet(snippet: string, label: string) {
    if (onInsertText) {
      onInsertText(snippet);
      toast(`已插入${label}到当前文档（支持 Ctrl+Z 撤销）`);
    } else {
      void navigator.clipboard?.writeText(snippet);
      toast(`已复制${label}到剪贴板`);
    }
  }

  function triggerViralChannel(channel: string) {
    if (!$aiConfig.enabled) {
      settingsModalRequest.set({ open: true, focusAi: true });
      return;
    }
    aiPanelOpen.set(true);
    dispatchAiAction({ action: "viralPack", channel, prompt: viralExtra.trim() || undefined });
    closePublishStudio();
  }

  async function copyOfflineViralPrompt(channel: string) {
    const { buildViralMatrixPrompt, parseViralChannel } = await import("../ai/skills/monetize.ts");
    const prompt = buildViralMatrixPrompt({
      channel: parseViralChannel(channel),
      docContent: $doc.content,
      docPath: $doc.path,
      profile: $creatorProfile,
      instruction: viralExtra.trim() || undefined,
    });
    await navigator.clipboard?.writeText(prompt);
    toast("已复制离线爆款 Prompt（可直接粘贴到任意 AI）");
  }

  async function pickQrImage(field: "tipQrDataUrl" | "followQrDataUrl") {
    try {
      if (isTauri && !isMobile) {
        const { open } = await import("@tauri-apps/plugin-dialog");
        const { invoke } = await import("@tauri-apps/api/core");
        const picked = await open({
          multiple: false,
          filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp", "gif"] }],
        });
        if (!picked || Array.isArray(picked)) return;
        const dataUrl = await invoke<string>("read_image_data_url", { path: picked });
        updateCreatorProfile({ [field]: dataUrl });
        toast("已导入二维码图片");
      } else {
        const input = document.createElement("input");
        input.type = "file";
        input.accept = "image/png,image/jpeg,image/webp,image/gif";
        input.onchange = () => {
          const file = input.files?.[0];
          if (!file || file.size > 4 * 1024 * 1024) return;
          const reader = new FileReader();
          reader.onload = () => {
            const url = String(reader.result ?? "");
            if (isSafeRasterDataUrl(url)) {
              updateCreatorProfile({ [field]: url });
              toast("已导入二维码图片");
            }
          };
          reader.readAsDataURL(file);
        };
        input.click();
      }
    } catch (e) {
      errText = String(e instanceof Error ? e.message : e);
    }
  }

  async function exportBrandJsonFile() {
    const json = exportBundledBrandJson($creatorProfile);
    if (isTauri && !isMobile) {
      const { save } = await import("@tauri-apps/plugin-dialog");
      const { invoke } = await import("@tauri-apps/api/core");
      const target = await save({
        defaultPath: "brand.json",
        filters: [{ name: "JSON", extensions: ["json"] }],
      });
      if (!target) return;
      await invoke("write_text_file", { path: target, content: json });
      toast("已导出 brand.json（放到 vsmreader.exe 同级即自动预置品牌名片）");
    } else {
      const bytes = new TextEncoder().encode(json);
      downloadBytes(bytes, "brand.json", "application/json");
      toast("已下载 brand.json");
    }
  }

  async function openExternalUrl(url: string) {
    if (isTauri) {
      try {
        const { openUrl } = await import("@tauri-apps/plugin-opener");
        await openUrl(url);
        return;
      } catch {
        /* fallback */
      }
    }
    window.open(url, "_blank", "noopener,noreferrer");
  }

  function startDrag(e: PointerEvent) {
    if (e.button !== 0 || maximized) return;
    const el = e.target as HTMLElement | null;
    if (el?.closest("button, input, select, textarea")) return;
    e.preventDefault();
    dragging = true;
    document.body.style.userSelect = "none";
    dragOffX = e.clientX - winX;
    dragOffY = e.clientY - winY;
    const onMove = (ev: PointerEvent) => {
      winX = Math.max(8, Math.min(window.innerWidth - 220, ev.clientX - dragOffX));
      winY = Math.max(8, Math.min(window.innerHeight - 80, ev.clientY - dragOffY));
    };
    const finish = () => {
      dragging = false;
      document.body.style.userSelect = "";
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
  }

  function startResize(e: PointerEvent) {
    if (e.button !== 0 || maximized) return;
    e.preventDefault();
    e.stopPropagation();
    resizing = true;
    document.body.style.userSelect = "none";
    resStartX = e.clientX;
    resStartY = e.clientY;
    resStartW = winW;
    resStartH = winH;
    const onMove = (ev: PointerEvent) => {
      winW = Math.max(620, Math.min(window.innerWidth - winX - 8, resStartW + (ev.clientX - resStartX)));
      winH = Math.max(440, Math.min(window.innerHeight - winY - 8, resStartH + (ev.clientY - resStartY)));
    };
    const finish = () => {
      resizing = false;
      document.body.style.userSelect = "";
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
  }
</script>

<svelte:window
  on:keydown={(e) => {
    if ($publishStudioState && e.key === "Escape") {
      e.preventDefault();
      closePublishStudio();
    }
  }}
/>

{#if $publishStudioState}
  <div
    class="ps-win"
    style={maximized
      ? "left: 10px; top: 10px; width: calc(100vw - 20px); height: calc(100vh - 20px);"
      : `left: ${winX}px; top: ${winY}px; width: ${winW}px; height: ${winH}px;`}
    role="dialog"
    aria-label="创作者变现工坊"
  >
    <!-- svelte-ignore a11y-no-static-element-interactions -->
    <header class="ps-head" on:pointerdown={startDrag}>
      <div class="ps-title-wrap">
        <span class="ps-title">💰 创作者变现工坊</span>
        <span class="ps-sub">离线生成 · 高清直出 · 一人公司内容分发与商业转化</span>
      </div>
      <div class="ps-head-actions">
        <button type="button" class="ps-icon" on:click={() => (maximized = !maximized)} title={maximized ? "还原" : "最大化"}>
          {maximized ? "⤡" : "⤢"}
        </button>
        <button type="button" class="ps-icon close" on:click={closePublishStudio} title="关闭 (Esc)">×</button>
      </div>
    </header>

    <nav class="ps-tabs">
      <button type="button" class:active={activeTab === "cards"} on:click={() => switchTab("cards")}>📕 小红书/社交套图</button>
      <button type="button" class:active={activeTab === "wechat"} on:click={() => switchTab("wechat")}>💚 公众号高赞排版</button>
      <button type="button" class:active={activeTab === "paywall"} on:click={() => switchTab("paywall")}>🔒 付费试读截断</button>
      <button type="button" class:active={activeTab === "ai"} on:click={() => switchTab("ai")}>🚀 AI 爆款裂变</button>
      <button type="button" class:active={activeTab === "brand"} on:click={() => switchTab("brand")}>🪪 变现名片 &amp; 支持</button>
      <span class="ps-spacer"></span>
      {#if notice}<span class="ps-toast">✓ {notice}</span>{/if}
      {#if errText}<span class="ps-err" title={errText}>⚠ {errText}</span>{/if}
    </nav>

    <div class="ps-body">
      {#if activeTab === "cards"}
        <div class="ps-split">
          <aside class="ps-ctrl">
            <div class="ps-group">
              <div class="ps-lbl">卡片主题（5 款高颜值）</div>
              <div class="ps-pills">
                {#each CARD_THEMES as th}
                  <button
                    type="button"
                    class="ps-pill"
                    class:active={cardThemeId === th.id}
                    on:click={() => (cardThemeId = th.id)}
                  >
                    <span class="dot" style="background:{th.accent};"></span>{th.name}
                  </button>
                {/each}
              </div>
            </div>

            <div class="ps-group">
              <div class="ps-lbl">画幅比例</div>
              <select class="ps-select" bind:value={cardRatioId}>
                {#each CARD_RATIOS as r}
                  <option value={r.id}>{r.label}</option>
                {/each}
              </select>
            </div>

            <div class="ps-group">
              <div class="ps-lbl">分页策略</div>
              <select class="ps-select" bind:value={cardSplitMode}>
                <option value="hr-or-h2">按 --- 或 ## 二级标题分页（推荐）</option>
                <option value="hr">仅按 --- 分割线分页</option>
                <option value="h2">仅按 ## 标题分页</option>
                <option value="auto">智能按字数自动拆页</option>
              </select>
            </div>

            <div class="ps-group row">
              <label class="ps-check"><input type="checkbox" bind:checked={cardIncludeCover} />封面卡</label>
              <label class="ps-check"><input type="checkbox" bind:checked={cardIncludeCta} />尾页变现名片</label>
            </div>

            <div class="ps-group">
              <div class="ps-lbl">卡片列表（共 {cards.length} 张）</div>
              <div class="ps-card-list">
                {#each cards as c, idx}
                  <button
                    type="button"
                    class="ps-citem"
                    class:active={cardIndex === idx}
                    on:click={() => {
                      cardIndex = idx;
                      void redrawCanvas();
                    }}
                  >
                    <span class="pnum">{String(idx + 1).padStart(2, "0")}</span>
                    <span class="ptxt">{c.kind === "cover" ? "封面 · " : c.kind === "cta" ? "尾卡 · " : ""}{c.title}</span>
                  </button>
                {/each}
              </div>
            </div>

            <div class="ps-actions-col">
              <button type="button" class="ps-btn primary" disabled={busy} on:click={() => void exportAllCardsPng()}>
                📦 批量导出整套高清 PNG（{cards.length} 张）
              </button>
              <div class="ps-btn-row">
                <button type="button" class="ps-btn" disabled={busy} on:click={() => void copyCurrentCardPng()}>📋 复制当前 PNG</button>
                <button type="button" class="ps-btn" disabled={busy} on:click={() => void exportCurrentCardPng()}>💾 导出当前 PNG</button>
              </div>
              <button type="button" class="ps-btn" on:click={() => insertSnippet("\n---\n", " --- 分页符")}>
                ✂️ 在文末插入 --- 分页符
              </button>
            </div>
          </aside>

          <section class="ps-stage">
            <canvas bind:this={canvasEl} class="ps-canvas"></canvas>
          </section>
        </div>
      {:else if activeTab === "wechat"}
        <div class="ps-split">
          <aside class="ps-ctrl">
            <div class="ps-group">
              <div class="ps-lbl">公众号内联主题</div>
              <div class="ps-theme-stack">
                {#each WECHAT_THEMES as wt}
                  <button
                    type="button"
                    class="ps-tcard"
                    class:active={wxThemeId === wt.id}
                    on:click={() => {
                      wxThemeId = wt.id;
                      updateCreatorProfile({ wechatTheme: wt.id });
                    }}
                  >
                    <span class="bar" style="background:{wt.accent};"></span>
                    <div>
                      <div class="tname">{wt.name}</div>
                      <div class="tdesc">{wt.desc}</div>
                    </div>
                  </button>
                {/each}
              </div>
            </div>

            <div class="ps-group col">
              <label class="ps-check">
                <input
                  type="checkbox"
                  bind:checked={wxConvertLinks}
                  on:change={() => updateCreatorProfile({ convertLinksToFootnotes: wxConvertLinks })}
                />
                外链自动转文末参考脚注 [1]
              </label>
              <label class="ps-check">
                <input type="checkbox" bind:checked={wxIncludeMeta} />
                顶部显示字数与预计阅读时长条
              </label>
              <label class="ps-check">
                <input type="checkbox" bind:checked={wxIncludeBrand} />
                文末附带作者变现名片与二维码
              </label>
            </div>

            <div class="ps-actions-col">
              <button type="button" class="ps-btn primary" disabled={busy} on:click={() => void handleCopyWechat()}>
                💚 一键复制公众号富文本
              </button>
              <button type="button" class="ps-btn" disabled={busy} on:click={() => void handleExportLandingHtml()}>
                🌐 导出带名片的独立落地页 HTML
              </button>
              <button type="button" class="ps-btn" on:click={() => switchTab("brand")}>
                🪪 配置作者名片与收款/关注码
              </button>
            </div>
          </aside>

          <section class="ps-wx-stage">
            <div class="ps-wx-phone">
              {#if wxBusy}
                <div class="ps-muted">正在排版预览...</div>
              {:else}
                {@html wxPreviewHtml}
              {/if}
            </div>
          </section>
        </div>
      {:else if activeTab === "paywall"}
        <div class="ps-split">
          <aside class="ps-ctrl">
            <div class="ps-group">
              <div class="ps-lbl">免费试读截断策略</div>
              <div class="ps-pills">
                <button type="button" class="ps-pill" class:active={payRatio === 0.25} on:click={() => (payRatio = 0.25)}>25% 试读</button>
                <button type="button" class="ps-pill" class:active={payRatio === 0.35} on:click={() => (payRatio = 0.35)}>35% 推荐</button>
                <button type="button" class="ps-pill" class:active={payRatio === 0.5} on:click={() => (payRatio = 0.5)}>50% 试读</button>
              </div>
              <div class="ps-hint">
                {payResult.usedExplicitMarker
                  ? "✓ 已检测到文中 <!-- paywall --> 标记，按你指定位置精准截断。"
                  : "提示：在文档任意行写入 <!-- paywall --> 即可手动锁定黄金截断点。"}
              </div>
            </div>

            <div class="ps-group">
              <div class="ps-lbl">承载平台</div>
              <input class="ps-input" bind:value={payPlatform} placeholder="如 小报童 / 知识星球 / Gumroad" />
            </div>

            <div class="ps-group">
              <div class="ps-lbl">自定义转化钩子话术（可选）</div>
              <textarea class="ps-textarea" bind:value={payHook} placeholder="留空则自动根据锁定章节与代码块数生成高转化话术..."></textarea>
            </div>

            <div class="ps-stats-box">
              <div>锁定章节：<b>{payResult.lockedHeadings.length}</b></div>
              <div>锁定代码块：<b>{payResult.lockedCodeBlocks}</b></div>
              <div>锁定字数：<b>{payResult.lockedCharCount.toLocaleString()}</b></div>
            </div>

            <div class="ps-actions-col">
              <button type="button" class="ps-btn primary" on:click={() => void copyPaywallMd("teaser")}>📋 复制试读版 Markdown</button>
              <button type="button" class="ps-btn" disabled={busy} on:click={() => void copyPaywallWechat()}>💚 复制试读版公众号富文本</button>
              <button type="button" class="ps-btn" on:click={() => void copyPaywallMd("full")}>📋 复制付费完整版 Markdown</button>
              <button type="button" class="ps-btn" on:click={() => insertSnippet("\n<!-- paywall -->\n", " <!-- paywall --> 截断标记")}>
                ✂️ 在文末插入 &lt;!-- paywall --&gt;
              </button>
            </div>
          </aside>

          <section class="ps-col-stage">
            <div class="ps-subbar">
              <button type="button" class="ps-pill" class:active={payView === "teaser"} on:click={() => (payView = "teaser")}>👀 免费引流试读版</button>
              <button type="button" class="ps-pill" class:active={payView === "full"} on:click={() => (payView = "full")}>🔐 付费完整版</button>
            </div>
            <pre class="ps-md-preview">{payView === "teaser" ? payResult.freeTeaserMd : payResult.fullPaidMd}</pre>
          </section>
        </div>
      {:else if activeTab === "ai"}
        <div class="ps-ai-pane">
          {#if !$aiConfig.enabled}
            <div class="ps-ai-banner">
              <div>
                <strong>AI 助手当前处于静默关闭状态</strong>（软件默认零联网）。开启后可一键直出各平台爆款改写；或者直接点卡片右下角复制离线 Prompt 粘贴到任意大模型！
              </div>
              <button
                type="button"
                class="ps-btn primary"
                on:click={() => settingsModalRequest.set({ open: true, focusAi: true })}
              >⚙️ 开启 AI 助手</button>
            </div>
          {/if}

          <div class="ps-ai-input">
            <input class="ps-input" bind:value={viralExtra} placeholder="补充要求（可选，如：面向程序员副业人群 / 语气犀利有数据感 / 引导进小报童专栏）..." />
          </div>

          <div class="ps-ai-grid">
            {#each aiChannels as ch}
              <div class="ps-ai-card">
                <div class="ps-ai-ctop">
                  <span class="ico">{ch.icon}</span>
                  <span class="cname">{ch.name}</span>
                </div>
                <p class="cdesc">{ch.desc}</p>
                <div class="ps-btn-row">
                  <button type="button" class="ps-btn primary" on:click={() => triggerViralChannel(ch.id)}>
                    {$aiConfig.enabled ? "✨ AI 一键生成" : "开启 AI 生成"}
                  </button>
                  <button type="button" class="ps-btn" on:click={() => void copyOfflineViralPrompt(ch.id)}>
                    📋 复制 Prompt
                  </button>
                </div>
              </div>
            {/each}
          </div>
        </div>
      {:else}
        <!-- Tab 5: 变现名片 & 支持 -->
        <div class="ps-brand-pane">
          <div class="ps-brand-grid">
            <div class="ps-field">
              <label for="ps-author">作者 / IP 名称</label>
              <input id="ps-author" class="ps-input" value={$creatorProfile.authorName} on:input={(e) => updateCreatorProfile({ authorName: e.currentTarget.value })} placeholder="如：Coolender" />
            </div>
            <div class="ps-field">
              <label for="ps-role">一句话头衔</label>
              <input id="ps-role" class="ps-input" value={$creatorProfile.roleTitle} on:input={(e) => updateCreatorProfile({ roleTitle: e.currentTarget.value })} placeholder="如：AI 工具开发者 / 量化与效率博主" />
            </div>
            <div class="ps-field full">
              <label for="ps-slogan">价值主张 / Slogan</label>
              <input id="ps-slogan" class="ps-input" value={$creatorProfile.slogan} on:input={(e) => updateCreatorProfile({ slogan: e.currentTarget.value })} placeholder="如：分享真正省时间、能变现的开源工具与 AI 工作流" />
            </div>
            <div class="ps-field">
              <label for="ps-mp">微信公众号</label>
              <input id="ps-mp" class="ps-input" value={$creatorProfile.wechatMp} on:input={(e) => updateCreatorProfile({ wechatMp: e.currentTarget.value })} />
            </div>
            <div class="ps-field">
              <label for="ps-xhs">小红书号</label>
              <input id="ps-xhs" class="ps-input" value={$creatorProfile.xiaohongshu} on:input={(e) => updateCreatorProfile({ xiaohongshu: e.currentTarget.value })} />
            </div>
            <div class="ps-field">
              <label for="ps-col">主推付费专栏 / 产品</label>
              <input id="ps-col" class="ps-input" value={$creatorProfile.columnName} on:input={(e) => updateCreatorProfile({ columnName: e.currentTarget.value })} placeholder="如：小报童 / 知识星球 / Gumroad" />
            </div>
            <div class="ps-field">
              <label for="ps-price">定价标签</label>
              <input id="ps-price" class="ps-input" value={$creatorProfile.columnPrice} on:input={(e) => updateCreatorProfile({ columnPrice: e.currentTarget.value })} placeholder="如：早鸟 ¥49 / 买断" />
            </div>
            <div class="ps-field full">
              <label for="ps-colurl">专栏 / 商品链接（仅支持 https://）</label>
              <input id="ps-colurl" class="ps-input" value={$creatorProfile.columnUrl} on:change={(e) => updateCreatorProfile({ columnUrl: e.currentTarget.value })} placeholder="https://..." />
            </div>
            <div class="ps-field">
              <label for="ps-consult">商务合作 / 1v1 咨询标题</label>
              <input id="ps-consult" class="ps-input" value={$creatorProfile.consultingTitle} on:input={(e) => updateCreatorProfile({ consultingTitle: e.currentTarget.value })} placeholder="如：定制开发 / 私有化部署 / 合作" />
            </div>
            <div class="ps-field">
              <label for="ps-contact">联系方式（微信/邮箱）</label>
              <input id="ps-contact" class="ps-input" value={$creatorProfile.consultingContact} on:input={(e) => updateCreatorProfile({ consultingContact: e.currentTarget.value })} />
            </div>
            <div class="ps-field">
              <label for="ps-web">个人网站</label>
              <input id="ps-web" class="ps-input" value={$creatorProfile.websiteUrl} on:change={(e) => updateCreatorProfile({ websiteUrl: e.currentTarget.value })} placeholder="https://..." />
            </div>
            <div class="ps-field">
              <label for="ps-gh">GitHub 主页</label>
              <input id="ps-gh" class="ps-input" value={$creatorProfile.githubUrl} on:change={(e) => updateCreatorProfile({ githubUrl: e.currentTarget.value })} placeholder="https://github.com/..." />
            </div>
          </div>

          <div class="ps-qr-row">
            <div class="ps-qr-card">
              <div class="ps-lbl">关注 / 社群引流二维码（PNG/JPG/WEBP）</div>
              {#if $creatorProfile.followQrDataUrl}
                <img src={$creatorProfile.followQrDataUrl} alt="Follow QR" class="ps-qr-img" />
              {/if}
              <div class="ps-btn-row">
                <button type="button" class="ps-btn" on:click={() => void pickQrImage("followQrDataUrl")}>选择图片</button>
                {#if $creatorProfile.followQrDataUrl}
                  <button type="button" class="ps-btn" on:click={() => updateCreatorProfile({ followQrDataUrl: "" })}>清除</button>
                {/if}
              </div>
              <input class="ps-input" value={$creatorProfile.followPrompt} on:input={(e) => updateCreatorProfile({ followPrompt: e.currentTarget.value })} placeholder="引导文案" />
            </div>

            <div class="ps-qr-card">
              <div class="ps-lbl">赞赏 / 收款二维码（PNG/JPG/WEBP）</div>
              {#if $creatorProfile.tipQrDataUrl}
                <img src={$creatorProfile.tipQrDataUrl} alt="Tip QR" class="ps-qr-img" />
              {/if}
              <div class="ps-btn-row">
                <button type="button" class="ps-btn" on:click={() => void pickQrImage("tipQrDataUrl")}>选择图片</button>
                {#if $creatorProfile.tipQrDataUrl}
                  <button type="button" class="ps-btn" on:click={() => updateCreatorProfile({ tipQrDataUrl: "" })}>清除</button>
                {/if}
              </div>
              <input class="ps-input" value={$creatorProfile.tipPrompt} on:input={(e) => updateCreatorProfile({ tipPrompt: e.currentTarget.value })} placeholder="赞赏引导文案" />
            </div>
          </div>

          <div class="ps-brand-foot">
            <div class="ps-dist-box">
              <div>
                <strong>📦 发行版品牌预置（`brand.json`）</strong>
                <div class="ps-hint">将导出的 `brand.json` 放到 `vsmreader.exe` 同级目录并打包发给粉丝或付费学员，对方打开即自动预置你的作者名片与专栏入口。</div>
              </div>
              <button type="button" class="ps-btn primary" on:click={() => void exportBrandJsonFile()}>📤 导出 brand.json</button>
            </div>
            <div class="ps-support-row">
              <span>❤️ 开源支持：觉得 VsMReader 有帮助？欢迎点亮 Star 或分享给创作者朋友。</span>
              <button type="button" class="ps-btn" on:click={() => void openExternalUrl("https://github.com/coolender/vs_md_tool")}>⭐ GitHub</button>
              <button type="button" class="ps-btn" on:click={() => void openExternalUrl("https://gitee.com/coolender/vs_md_tool")}>🔥 Gitee</button>
            </div>
          </div>
        </div>
      {/if}
    </div>

    {#if !maximized}
      <!-- svelte-ignore a11y-no-static-element-interactions -->
      <div class="ps-resize" on:pointerdown={startResize} title="拖动调整窗口大小"></div>
    {/if}
  </div>
{/if}

<style>
  .ps-win {
    position: fixed;
    z-index: 238;
    display: flex;
    flex-direction: column;
    border-radius: 12px;
    border: 1px solid var(--border);
    background: var(--bg);
    box-shadow: 0 22px 60px rgba(0, 0, 0, 0.36);
    overflow: hidden;
  }
  .ps-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 8px 12px;
    background: var(--bg-soft);
    border-bottom: 1px solid var(--border-soft);
    cursor: move;
    user-select: none;
    flex-shrink: 0;
  }
  .ps-title-wrap { display: flex; align-items: center; gap: 10px; }
  .ps-title { font-size: 13.5px; font-weight: 700; color: var(--fg); }
  .ps-sub { font-size: 11.5px; color: var(--fg-muted); }
  .ps-head-actions { display: flex; gap: 5px; }
  .ps-icon { width: 25px; height: 25px; border-radius: 5px; color: var(--fg-muted); font-size: 14px; cursor: pointer; }
  .ps-icon:hover { background: var(--bg); color: var(--fg); }
  .ps-icon.close:hover { color: var(--danger, #cf222e); }
  .ps-tabs {
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 0 10px;
    background: var(--bg-soft);
    border-bottom: 1px solid var(--border-soft);
    flex-shrink: 0;
  }
  .ps-tabs > button {
    padding: 7px 11px;
    font-size: 12px;
    color: var(--fg-muted);
    border-bottom: 2px solid transparent;
    cursor: pointer;
    white-space: nowrap;
  }
  .ps-tabs > button.active {
    color: var(--accent);
    font-weight: 600;
    border-bottom-color: var(--accent);
  }
  .ps-spacer { flex: 1; }
  .ps-toast { font-size: 11.5px; color: #1a7f37; margin-right: 8px; }
  .ps-err { font-size: 11.5px; color: #cf222e; max-width: 260px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ps-body { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden; }
  .ps-split { flex: 1; min-height: 0; display: flex; overflow: hidden; }
  .ps-ctrl {
    width: 300px;
    flex-shrink: 0;
    border-right: 1px solid var(--border-soft);
    background: var(--bg-soft);
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    overflow-y: auto;
  }
  .ps-group { display: flex; flex-direction: column; gap: 5px; }
  .ps-group.row { flex-direction: row; gap: 14px; }
  .ps-lbl { font-size: 11.5px; font-weight: 600; color: var(--fg-soft); }
  .ps-pills { display: flex; flex-wrap: wrap; gap: 5px; }
  .ps-pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 3px 8px;
    border-radius: 999px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--fg-soft);
    font-size: 11.5px;
    cursor: pointer;
  }
  .ps-pill.active { border-color: var(--accent); color: var(--accent); font-weight: 600; background: color-mix(in srgb, var(--accent) 10%, var(--bg)); }
  .dot { width: 8px; height: 8px; border-radius: 50%; }
  .ps-select, .ps-input, .ps-textarea {
    width: 100%;
    padding: 5px 8px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--fg);
    font-size: 12px;
    box-sizing: border-box;
  }
  .ps-textarea { height: 68px; resize: vertical; }
  .ps-check { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; color: var(--fg); cursor: pointer; }
  .ps-card-list { max-height: 185px; overflow-y: auto; border: 1px solid var(--border-soft); border-radius: 6px; background: var(--bg); }
  .ps-citem {
    display: flex;
    align-items: center;
    gap: 6px;
    width: 100%;
    text-align: left;
    padding: 5px 8px;
    font-size: 11.5px;
    color: var(--fg);
    border-bottom: 1px solid color-mix(in srgb, var(--border-soft) 50%, transparent);
    cursor: pointer;
  }
  .ps-citem.active { background: color-mix(in srgb, var(--accent) 15%, transparent); color: var(--accent); font-weight: 600; }
  .pnum { font-family: var(--font-mono, monospace); font-size: 10.5px; color: var(--fg-muted); }
  .ptxt { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .ps-actions-col { margin-top: auto; display: flex; flex-direction: column; gap: 6px; }
  .ps-btn-row { display: flex; gap: 6px; flex-wrap: wrap; }
  .ps-btn {
    flex: 1;
    height: 29px;
    padding: 0 9px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--fg);
    font-size: 11.5px;
    cursor: pointer;
    white-space: nowrap;
  }
  .ps-btn:hover:not(:disabled) { border-color: var(--accent); color: var(--accent); }
  .ps-btn.primary { background: var(--accent); border-color: var(--accent); color: #fff; font-weight: 600; }
  .ps-btn.primary:hover:not(:disabled) { opacity: 0.92; color: #fff; }
  .ps-btn:disabled { opacity: 0.45; cursor: not-allowed; }
  .ps-stage {
    flex: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 18px;
    overflow: auto;
    background: repeating-conic-gradient(color-mix(in srgb, var(--border-soft) 40%, transparent) 0% 25%, transparent 0% 50%) 50% / 20px 20px;
  }
  .ps-canvas {
    max-width: 100%;
    max-height: 100%;
    width: auto;
    height: auto;
    border-radius: 12px;
    box-shadow: 0 12px 34px rgba(0, 0, 0, 0.22);
  }
  .ps-theme-stack { display: flex; flex-direction: column; gap: 6px; }
  .ps-tcard {
    display: flex;
    align-items: center;
    gap: 8px;
    text-align: left;
    padding: 7px 9px;
    border-radius: 7px;
    border: 1px solid var(--border);
    background: var(--bg);
    cursor: pointer;
  }
  .ps-tcard.active { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent); }
  .ps-tcard .bar { width: 5px; height: 30px; border-radius: 3px; flex-shrink: 0; }
  .tname { font-size: 12px; font-weight: 600; color: var(--fg); }
  .tdesc { font-size: 10.5px; color: var(--fg-muted); }
  .ps-wx-stage { flex: 1; overflow-y: auto; padding: 18px; background: var(--bg-soft); display: flex; justify-content: center; }
  .ps-wx-phone {
    width: 100%;
    max-width: 520px;
    background: #ffffff;
    color: #2c3e50;
    border-radius: 14px;
    padding: 20px 22px;
    box-shadow: 0 8px 28px rgba(0, 0, 0, 0.14);
    height: fit-content;
  }
  .ps-hint { font-size: 11px; color: var(--fg-muted); line-height: 1.45; }
  .ps-stats-box {
    display: flex;
    justify-content: space-between;
    padding: 7px 9px;
    border-radius: 6px;
    background: var(--bg);
    border: 1px solid var(--border-soft);
    font-size: 11.5px;
    color: var(--fg-soft);
  }
  .ps-stats-box b { color: var(--accent); }
  .ps-col-stage { flex: 1; display: flex; flex-direction: column; overflow: hidden; }
  .ps-subbar { display: flex; gap: 6px; padding: 8px 12px; border-bottom: 1px solid var(--border-soft); background: var(--bg-soft); }
  .ps-md-preview {
    flex: 1;
    margin: 0;
    padding: 14px 16px;
    overflow: auto;
    font-family: var(--font-mono, monospace);
    font-size: 12px;
    line-height: 1.55;
    white-space: pre-wrap;
    color: var(--fg);
  }
  .ps-ai-pane { flex: 1; overflow-y: auto; padding: 16px; display: flex; flex-direction: column; gap: 12px; }
  .ps-ai-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 10px 14px;
    border-radius: 8px;
    border: 1px solid color-mix(in srgb, var(--accent) 40%, var(--border));
    background: color-mix(in srgb, var(--accent) 8%, var(--bg-soft));
    font-size: 12px;
    color: var(--fg);
  }
  .ps-ai-banner button { flex: 0 0 auto; }
  .ps-ai-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 12px; }
  .ps-ai-card {
    padding: 13px;
    border-radius: 10px;
    border: 1px solid var(--border);
    background: var(--bg-soft);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .ps-ai-ctop { display: flex; align-items: center; gap: 7px; font-weight: 700; font-size: 13px; color: var(--fg); }
  .ico { font-size: 18px; }
  .cdesc { margin: 0; font-size: 11.5px; color: var(--fg-muted); line-height: 1.5; flex: 1; }
  .ps-brand-pane { flex: 1; overflow-y: auto; padding: 16px; display: flex; flex-direction: column; gap: 14px; }
  .ps-brand-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
  .ps-field { display: flex; flex-direction: column; gap: 4px; }
  .ps-field.full { grid-column: 1 / -1; }
  .ps-field label { font-size: 11.5px; font-weight: 600; color: var(--fg-soft); }
  .ps-qr-row { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  .ps-qr-card {
    padding: 12px;
    border-radius: 9px;
    border: 1px solid var(--border);
    background: var(--bg-soft);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .ps-qr-img { width: 120px; height: 120px; object-fit: contain; border-radius: 6px; border: 1px solid var(--border); background: #fff; }
  .ps-brand-foot { display: flex; flex-direction: column; gap: 10px; margin-top: auto; }
  .ps-dist-box {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 11px 14px;
    border-radius: 8px;
    border: 1px dashed var(--accent);
    background: color-mix(in srgb, var(--accent) 6%, var(--bg-soft));
    font-size: 12px;
    color: var(--fg);
  }
  .ps-dist-box button { flex: 0 0 auto; }
  .ps-support-row { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--fg-muted); flex-wrap: wrap; }
  .ps-support-row button { flex: 0 0 auto; }
  .ps-muted { color: #64748b; font-size: 13px; text-align: center; padding: 2rem; }
  .ps-resize {
    position: absolute;
    right: 2px;
    bottom: 2px;
    width: 14px;
    height: 14px;
    cursor: nwse-resize;
    border-right: 2px solid var(--border);
    border-bottom: 2px solid var(--border);
  }
</style>
