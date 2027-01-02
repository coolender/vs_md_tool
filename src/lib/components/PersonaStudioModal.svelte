<script lang="ts">
  import { onMount, onDestroy } from "svelte";
  import {
    personaStudioState,
    closePersonaStudio,
    elderCareMode,
    elderFontSize,
    setElderCareMode,
    setElderFontSize,
    clozeMode,
    setClozeActive,
    focusTimer,
    startFocusTimer,
    toggleFocusTimer,
    stopFocusTimer,
    formatTimerSeconds,
    type PersonaAudienceId,
    type PersonaStudioTab,
  } from "../persona/store.ts";
  import {
    PERSONA_AUDIENCES,
    getTemplatesByAudience,
    type PersonaTemplate,
  } from "../persona/templates.ts";
  import {
    ttsState,
    listAvailableVoices,
    startTtsForContainer,
    pauseOrResumeTts,
    stopTts,
    setTtsRate,
    setTtsVoice,
  } from "../persona/ttsReader.ts";
  import {
    analyzeMarkdownTrackers,
    buildTrackerSvgChart,
  } from "../persona/trackerEngine.ts";
  import { doc, openFileInTab } from "../stores/doc.ts";
  import {
    aiConfig,
    aiPanelOpen,
    dispatchAiAction,
    settingsModalRequest,
  } from "../ai/store.ts";

  export let getPreviewContainer: (() => HTMLElement | null) | undefined = undefined;
  export let onInsertText: ((text: string) => void) | undefined = undefined;

  // 窗口状态
  let maximized = false;
  let winW = 1040;
  let winH = 680;
  let winX = 64;
  let winY = 44;
  let dragging = false;
  let resizing = false;
  let dragOffX = 0;
  let dragOffY = 0;
  let resStartX = 0;
  let resStartY = 0;
  let resStartW = 0;
  let resStartH = 0;

  let activeTab: PersonaStudioTab = "templates";
  let audienceFilter: PersonaAudienceId | "all" = "all";
  let templateQuery = "";
  let notice = "";
  let noticeTimer: ReturnType<typeof setTimeout> | null = null;
  let voices: SpeechSynthesisVoice[] = [];

  // 数据看板状态
  let chartKind: "line" | "bar" = "line";
  let selectedTableIdx = 0;
  let selectedColIdx = -1;

  // AI 顾问状态
  let tutorExtra = "";
  const tutorCards: { id: "cloze" | "socratic" | "drill" | "elder" | "life" | "career"; icon: string; name: string; desc: string }[] = [
    { id: "cloze", icon: "✏️", name: "自动划 ==考点== 挖空", desc: "生成红绿 Diff 预览卡片，自动给公式/考点/词组套上遮罩，应用后直接背诵" },
    { id: "socratic", icon: "🎓", name: "初高中名师精讲", desc: "生活类比 + LaTeX 推导链 + 考场易错陷阱 + 启发思考题" },
    { id: "drill", icon: "📝", name: "举一反三变式卷", desc: "出 3 道阶梯变式题（基础/真题/拔高），答案默认折叠防偷看" },
    { id: "elder", icon: "👴", name: "长辈大白话解读", desc: "把说明书/体检单/合同/新闻改写为温暖清晰、防坑防诈的口语清单" },
    { id: "life", icon: "🌸", name: "女性/家庭生活规划", desc: "温和拆解精力管理、护肤睡眠节奏、攒钱计划与家庭日程" },
    { id: "career", icon: "💼", name: "职场 STAR 与决策复盘", desc: "量化述职成果、检查投资风控边界或优化力量训练计划" },
  ];

  $: filteredTemplates = getTemplatesByAudience(audienceFilter, templateQuery);
  $: trackerReport = analyzeMarkdownTrackers($doc.content);
  $: activeTable = trackerReport.tables[selectedTableIdx] ?? trackerReport.tables[0] ?? null;
  $: activeCol =
    activeTable?.numericCols.find((c) => c.colIndex === selectedColIdx) ??
    activeTable?.numericCols[0] ??
    null;
  $: chartSvg =
    activeTable && activeCol
      ? buildTrackerSvgChart(activeTable, activeCol.colIndex, { kind: chartKind })
      : "";

  let initRef: object | null = null;
  $: if ($personaStudioState && $personaStudioState !== initRef) {
    initRef = $personaStudioState;
    activeTab = $personaStudioState.tab;
    if ($personaStudioState.audience) audienceFilter = $personaStudioState.audience;
    voices = listAvailableVoices();
  } else if (!$personaStudioState) {
    initRef = null;
  }

  function toast(msg: string) {
    notice = msg;
    if (noticeTimer) clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => {
      notice = "";
      noticeTimer = null;
    }, 2600);
  }

  function centerModal() {
    if (typeof window === "undefined") return;
    winW = Math.min(1120, Math.max(640, Math.round(window.innerWidth * 0.86)));
    winH = Math.min(740, Math.max(460, Math.round(window.innerHeight * 0.82)));
    winX = Math.max(12, Math.round((window.innerWidth - winW) / 2));
    winY = Math.max(12, Math.round((window.innerHeight - winH) / 2));
  }

  onMount(() => {
    centerModal();
    voices = listAvailableVoices();
  });

  onDestroy(() => {
    if (noticeTimer) clearTimeout(noticeTimer);
    document.body.style.userSelect = "";
  });

  function applyTemplate(tpl: PersonaTemplate) {
    openFileInTab(`${tpl.title}.md`, tpl.content);
    if (tpl.recommendedMode === "cloze") {
      setClozeActive(true);
      toast(`已创建「${tpl.title}」并开启挖空背诵遮罩`);
      closePersonaStudio();
    } else if (tpl.recommendedMode === "elder") {
      setElderCareMode(true);
      toast(`已创建「${tpl.title}」并开启长辈护眼大字模式`);
      closePersonaStudio();
    } else if (tpl.recommendedMode === "tracker") {
      activeTab = "tracker";
      toast(`已创建「${tpl.title}」，可在此查看实时数据看板`);
    } else {
      toast(`已在新标签创建「${tpl.title}」`);
      closePersonaStudio();
    }
  }

  function triggerPrintBlank() {
    setClozeActive(true);
    closePersonaStudio();
    document.documentElement.dataset.clozePrint = "blank";
    const clear = () => {
      delete document.documentElement.dataset.clozePrint;
      window.removeEventListener("afterprint", clear);
    };
    window.addEventListener("afterprint", clear);
    setTimeout(() => {
      window.print();
      setTimeout(clear, 1200);
    }, 120);
  }

  function triggerPrintElder() {
    setElderCareMode(true);
    closePersonaStudio();
    setTimeout(() => window.print(), 120);
  }

  function insertSvgChart() {
    if (!chartSvg) return;
    const block = `\n\n${chartSvg}\n\n`;
    if (onInsertText) {
      onInsertText(block);
      toast("已插入 SVG 趋势图到当前文档（支持 Ctrl+Z 撤销）");
    } else {
      void navigator.clipboard?.writeText(chartSvg);
      toast("已复制 SVG 趋势图到剪贴板");
    }
  }

  async function copyTrackerSummary() {
    const lines = [
      `## 文档打卡与数据统计`,
      `- 清单完成度：${trackerReport.tasks.done}/${trackerReport.tasks.total} (${trackerReport.tasks.percent}%)`,
    ];
    for (const tb of trackerReport.tables) {
      for (const c of tb.numericCols) {
        const dSign = c.delta > 0 ? "+" : "";
        lines.push(`- ${tb.title} · ${c.name}：均值 ${c.avg}${c.unit}，最高 ${c.max}，最低 ${c.min}，首尾变化 ${dSign}${c.delta}`);
      }
    }
    await navigator.clipboard?.writeText(lines.join("\n"));
    toast("已复制统计摘要");
  }

  function triggerTutor(mode: string) {
    if (!$aiConfig.enabled) {
      settingsModalRequest.set({ open: true, focusAi: true });
      return;
    }
    aiPanelOpen.set(true);
    dispatchAiAction({ action: "studyTutor", tutorMode: mode, prompt: tutorExtra.trim() || undefined });
    closePersonaStudio();
  }

  async function copyOfflineTutorPrompt(mode: string) {
    const { buildPersonaTutorPrompt, parseTutorMode } = await import("../ai/skills/personaTutor.ts");
    const prompt = buildPersonaTutorPrompt({
      mode: parseTutorMode(mode),
      docContent: $doc.content,
      docPath: $doc.path,
      instruction: tutorExtra.trim() || undefined,
    });
    await navigator.clipboard?.writeText(prompt);
    toast("已复制离线 Prompt（可直接粘贴到任意 AI）");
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
      winW = Math.max(600, Math.min(window.innerWidth - winX - 8, resStartW + (ev.clientX - resStartX)));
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
    if ($personaStudioState && e.key === "Escape") {
      e.preventDefault();
      closePersonaStudio();
    }
  }}
/>

{#if $personaStudioState}
  <div
    class="pe-win"
    style={maximized
      ? "left: 10px; top: 10px; width: calc(100vw - 20px); height: calc(100vh - 20px);"
      : `left: ${winX}px; top: ${winY}px; width: ${winW}px; height: ${winH}px;`}
    role="dialog"
    aria-label="全人群场景空间"
  >
    <!-- svelte-ignore a11y-no-static-element-interactions -->
    <header class="pe-head" on:pointerdown={startDrag}>
      <div class="pe-title-wrap">
        <span class="pe-title">🎯 全人群场景空间</span>
        <span class="pe-sub">初高中提分 · 长辈大字听书 · 女性生活 · 男性职场健身理财 · 家庭日常</span>
      </div>
      <div class="pe-hacts">
        <button type="button" class="pe-icon" on:click={() => (maximized = !maximized)} title={maximized ? "还原" : "最大化"}>
          {maximized ? "⤡" : "⤢"}
        </button>
        <button type="button" class="pe-icon close" on:click={closePersonaStudio} title="关闭 (Esc)">×</button>
      </div>
    </header>

    <nav class="pe-tabs">
      <button type="button" class:active={activeTab === "templates"} on:click={() => (activeTab = "templates")}>🗂️ 全人群模板库 (18)</button>
      <button type="button" class:active={activeTab === "modes"} on:click={() => { activeTab = "modes"; voices = listAvailableVoices(); }}>👓 伴读·背诵·听书</button>
      <button type="button" class:active={activeTab === "tracker"} on:click={() => (activeTab = "tracker")}>📊 打卡与表格看板</button>
      <button type="button" class:active={activeTab === "advisor"} on:click={() => (activeTab = "advisor")}>🎓 AI 全人群顾问</button>
      <span class="pe-spacer"></span>
      {#if notice}<span class="pe-toast">✓ {notice}</span>{/if}
    </nav>

    <div class="pe-body">
      {#if activeTab === "templates"}
        <div class="pe-filter-bar">
          <div class="pe-pills">
            <button type="button" class="pe-pill" class:active={audienceFilter === "all"} on:click={() => (audienceFilter = "all")}>全部 (18)</button>
            {#each PERSONA_AUDIENCES as aud}
              <button
                type="button"
                class="pe-pill"
                class:active={audienceFilter === aud.id}
                on:click={() => (audienceFilter = aud.id)}
                title={aud.tagline}
              >{aud.icon} {aud.shortLabel}</button>
            {/each}
          </div>
          <input class="pe-search" bind:value={templateQuery} placeholder="🔍 搜索模板（如：错题 / 血压 / 攒钱 / 卧推）..." />
        </div>

        <div class="pe-tpl-grid">
          {#each filteredTemplates as tpl}
            <article class="pe-tcard">
              <div class="pe-ttop">
                <span class="pe-tico">{tpl.icon}</span>
                <span class="pe-tname">{tpl.title}</span>
                <span class="pe-tbadge">{tpl.badge}</span>
              </div>
              <p class="pe-tdesc">{tpl.desc}</p>
              <button type="button" class="pe-btn primary" on:click={() => applyTemplate(tpl)}>
                {tpl.recommendedMode === "cloze"
                  ? "✨ 新建并开启挖空背诵"
                  : tpl.recommendedMode === "elder"
                    ? "✨ 新建并开启大字关怀"
                    : tpl.recommendedMode === "tracker"
                      ? "✨ 新建并查看数据看板"
                      : "✨ 在新标签创建模板"}
              </button>
            </article>
          {/each}
        </div>
      {:else if activeTab === "modes"}
        <div class="pe-modes-grid">
          <div class="pe-mcard">
            <div class="pe-mtop">
              <span class="pe-mico">👓</span>
              <div>
                <h3>长辈关怀 · 大字护眼模式</h3>
                <p>暖纸护眼背景 + 加粗清晰标题 + 20–32px 大字缩放，独立于原设置，随时一键退出。</p>
              </div>
            </div>
            <div class="pe-mrow">
              <label class="pe-lbl" for="pe-elder-slider">字号：<b>{$elderFontSize}px</b></label>
              <input id="pe-elder-slider" type="range" min="20" max="32" step="2" value={$elderFontSize} on:input={(e) => setElderFontSize(Number(e.currentTarget.value))} />
            </div>
            <div class="pe-btn-row">
              <button type="button" class="pe-btn primary" on:click={() => setElderCareMode(!$elderCareMode)}>
                {$elderCareMode ? "关闭长辈大字模式" : "开启长辈大字模式"}
              </button>
              <button type="button" class="pe-btn" on:click={triggerPrintElder}>🖨️ 大字打印</button>
            </div>
          </div>

          <div class="pe-mcard">
            <div class="pe-mtop">
              <span class="pe-mico">🔊</span>
              <div>
                <h3>原生离线语音听书（零联网）</h3>
                <p>直接调用系统语音库朗读当前文档（自动跳过代码块并把 LaTeX 公式念成自然中文），长辈与通勤族福音。</p>
              </div>
            </div>
            {#if !$ttsState.supported}
              <div class="pe-hint">当前环境不支持浏览器原生 Web Speech API。</div>
            {:else}
              <div class="pe-mrow">
                <select class="pe-select" value={$ttsState.voiceURI} on:change={(e) => setTtsVoice(e.currentTarget.value)}>
                  <option value="">默认系统语音（自动识别中/英文）</option>
                  {#each voices as v}
                    <option value={v.voiceURI}>{v.name} ({v.lang})</option>
                  {/each}
                </select>
                <select class="pe-select small" value={$ttsState.rate} on:change={(e) => setTtsRate(Number(e.currentTarget.value))}>
                  <option value={0.75}>0.75x 慢速</option>
                  <option value={1.0}>1.0x 正常</option>
                  <option value={1.25}>1.25x 较快</option>
                  <option value={1.5}>1.5x 倍速</option>
                  <option value={2.0}>2.0x 极速</option>
                </select>
              </div>
              <div class="pe-btn-row">
                <button
                  type="button"
                  class="pe-btn primary"
                  on:click={() => {
                    const c = getPreviewContainer?.() ?? null;
                    if (!c) {
                      toast("请切换到分栏或阅读模式后再朗读");
                      return;
                    }
                    if ($ttsState.playing || $ttsState.paused) pauseOrResumeTts();
                    else {
                      const ok = startTtsForContainer(c);
                      if (ok) {
                        toast("已开始离线语音朗读");
                        closePersonaStudio();
                      } else toast("未找到可朗读的文本段落");
                    }
                  }}
                >{$ttsState.playing ? "⏸ 暂停朗读" : $ttsState.paused ? "▶ 继续朗读" : "▶ 开始朗读当前文档"}</button>
                <button type="button" class="pe-btn" on:click={() => stopTts()}>⏹ 停止</button>
              </div>
            {/if}
          </div>

          <div class="pe-mcard">
            <div class="pe-mtop">
              <span class="pe-mico">🧠</span>
              <div>
                <h3>初高中主动回忆 · 挖空背诵遮罩</h3>
                <p>自动把文档里的 <code>==重点考点==</code> 遮成蓝灰填空块，点击逐个揭晓，还支持直接打印**空白默写卷**！</p>
              </div>
            </div>
            <div class="pe-hint">当前文档共识别到 <b>{$clozeMode.totalCount}</b> 处挖空考点。</div>
            <div class="pe-btn-row">
              <button type="button" class="pe-btn primary" on:click={() => { setClozeActive(!$clozeMode.active); closePersonaStudio(); }}>
                {$clozeMode.active ? "退出挖空背诵" : "开启挖空背诵遮罩"}
              </button>
              <button type="button" class="pe-btn" on:click={triggerPrintBlank}>🖨️ 打印空白默写卷</button>
            </div>
          </div>

          <div class="pe-mcard">
            <div class="pe-mtop">
              <span class="pe-mico">🍅</span>
              <div>
                <h3>课堂 / 模考 / 番茄专注计时器</h3>
                <p>状态栏实时倒计时，陪你背单词、刷压轴题、或控制高效工作节奏。</p>
              </div>
            </div>
            <div class="pe-timer-big">{formatTimerSeconds($focusTimer.secondsLeft)} <span class="pe-hint">（已完成 {$focusTimer.completedCount} 轮）</span></div>
            <div class="pe-btn-row wrap">
              <button type="button" class="pe-btn" on:click={() => startFocusTimer(15, "15m 速背")}>15m 速背</button>
              <button type="button" class="pe-btn" on:click={() => startFocusTimer(25, "25m 番茄")}>25m 番茄</button>
              <button type="button" class="pe-btn" on:click={() => startFocusTimer(45, "45m 课堂")}>45m 课堂</button>
              <button type="button" class="pe-btn" on:click={() => startFocusTimer(60, "60m 模考")}>60m 模考</button>
              <button type="button" class="pe-btn primary" on:click={toggleFocusTimer}>{$focusTimer.running ? "⏸ 暂停" : "▶ 开始/继续"}</button>
              <button type="button" class="pe-btn" on:click={stopFocusTimer}>重置</button>
            </div>
          </div>
        </div>
      {:else if activeTab === "tracker"}
        <div class="pe-tracker-pane">
          <div class="pe-stat-head">
            <div class="pe-kpi">
              <span class="klbl">清单总打卡</span>
              <b class="kval">{trackerReport.tasks.done}/{trackerReport.tasks.total}</b>
              <span class="ksub">{trackerReport.tasks.percent}% 完成</span>
            </div>
            <div class="pe-kpi">
              <span class="klbl">识别数值表格</span>
              <b class="kval">{trackerReport.tables.length}</b>
              <span class="ksub">自动跳过代码块</span>
            </div>
            <div class="pe-spacer"></div>
            <button type="button" class="pe-btn" on:click={() => void copyTrackerSummary()}>📋 复制统计摘要</button>
          </div>

          {#if trackerReport.tasks.bySection.length > 0}
            <div class="pe-sec-bars">
              {#each trackerReport.tasks.bySection as sec}
                {@const pct = Math.round((sec.done / Math.max(1, sec.total)) * 100)}
                <div class="pe-brow">
                  <span class="blbl">{sec.heading}</span>
                  <div class="btrack"><div class="bfill" style="width:{pct}%;"></div></div>
                  <span class="bval">{sec.done}/{sec.total} ({pct}%)</span>
                </div>
              {/each}
            </div>
          {/if}

          {#if trackerReport.tables.length === 0}
            <div class="pe-empty">
              当前文档暂未检测到含 ≥2 行数值的 Markdown 表格。可在「模板库」打开「月考成绩趋势」「血压记录」「力量训练」或「独立攒钱表」体验自动图表！
            </div>
          {:else}
            <div class="pe-chart-ctrl">
              <select class="pe-select" value={selectedTableIdx} on:change={(e) => { selectedTableIdx = Number(e.currentTarget.value); selectedColIdx = -1; }}>
                {#each trackerReport.tables as tb, i}
                  <option value={i}>{tb.title}（{tb.rows.length} 行）</option>
                {/each}
              </select>
              {#if activeTable}
                <select class="pe-select" value={activeCol?.colIndex ?? -1} on:change={(e) => (selectedColIdx = Number(e.currentTarget.value))}>
                  {#each activeTable.numericCols as col}
                    <option value={col.colIndex}>{col.name}{col.unit ? ` (${col.unit})` : ""}</option>
                  {/each}
                </select>
              {/if}
              <div class="pe-seg">
                <button type="button" class:active={chartKind === "line"} on:click={() => (chartKind = "line")}>折线趋势</button>
                <button type="button" class:active={chartKind === "bar"} on:click={() => (chartKind = "bar")}>柱状对比</button>
              </div>
              <button type="button" class="pe-btn primary" on:click={insertSvgChart}>📊 插入 SVG 趋势图到文档</button>
            </div>

            {#if activeCol}
              <div class="pe-col-kpis">
                <div>总计：<b>{activeCol.sum}{activeCol.unit}</b></div>
                <div>均值：<b>{activeCol.avg}{activeCol.unit}</b></div>
                <div>最高：<b>{activeCol.max}{activeCol.unit}</b></div>
                <div>最低：<b>{activeCol.min}{activeCol.unit}</b></div>
                <div>首尾变化：<b>{activeCol.delta > 0 ? "+" : ""}{activeCol.delta}{activeCol.unit}</b></div>
              </div>
            {/if}

            {#if chartSvg}
              <div class="pe-svg-box">{@html chartSvg}</div>
            {/if}
          {/if}
        </div>
      {:else}
        <div class="pe-adv-pane">
          {#if !$aiConfig.enabled}
            <div class="pe-ai-bar">
              <span>AI 助手当前默认静默关闭（零联网）。开启后可一键直出名师辅导与自动挖空 Diff；也可以点击右下角复制离线 Prompt。</span>
              <button type="button" class="pe-btn primary" on:click={() => settingsModalRequest.set({ open: true, focusAi: true })}>⚙️ 开启 AI 助手</button>
            </div>
          {/if}
          <input class="pe-search full" bind:value={tutorExtra} placeholder="补充要求（可选，如：高二物理水平 / 给 70 岁老人讲清楚 / 针对转岗面试）..." />
          <div class="pe-tpl-grid">
            {#each tutorCards as card}
              <div class="pe-tcard">
                <div class="pe-ttop">
                  <span class="pe-tico">{card.icon}</span>
                  <span class="pe-tname">{card.name}</span>
                </div>
                <p class="pe-tdesc">{card.desc}</p>
                <div class="pe-btn-row">
                  <button type="button" class="pe-btn primary" on:click={() => triggerTutor(card.id)}>
                    {$aiConfig.enabled ? "✨ AI 一键生成" : "开启 AI 使用"}
                  </button>
                  <button type="button" class="pe-btn" on:click={() => void copyOfflineTutorPrompt(card.id)}>📋 复制 Prompt</button>
                </div>
              </div>
            {/each}
          </div>
        </div>
      {/if}
    </div>

    {#if !maximized}
      <!-- svelte-ignore a11y-no-static-element-interactions -->
      <div class="pe-resize" on:pointerdown={startResize} title="拖动调整窗口大小"></div>
    {/if}
  </div>
{/if}

<style>
  .pe-win {
    position: fixed;
    z-index: 237;
    display: flex;
    flex-direction: column;
    border-radius: 12px;
    border: 1px solid var(--border);
    background: var(--bg);
    box-shadow: 0 22px 60px rgba(0, 0, 0, 0.34);
    overflow: hidden;
  }
  .pe-head {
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
  .pe-title-wrap { display: flex; align-items: center; gap: 10px; }
  .pe-title { font-size: 13.5px; font-weight: 700; color: var(--fg); }
  .pe-sub { font-size: 11.5px; color: var(--fg-muted); }
  .pe-hacts { display: flex; gap: 5px; }
  .pe-icon { width: 25px; height: 25px; border-radius: 5px; color: var(--fg-muted); font-size: 14px; cursor: pointer; }
  .pe-icon:hover { background: var(--bg); color: var(--fg); }
  .pe-icon.close:hover { color: var(--danger, #cf222e); }
  .pe-tabs {
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 0 10px;
    background: var(--bg-soft);
    border-bottom: 1px solid var(--border-soft);
    flex-shrink: 0;
  }
  .pe-tabs > button {
    padding: 7px 11px;
    font-size: 12px;
    color: var(--fg-muted);
    border-bottom: 2px solid transparent;
    cursor: pointer;
    white-space: nowrap;
  }
  .pe-tabs > button.active { color: var(--accent); font-weight: 600; border-bottom-color: var(--accent); }
  .pe-spacer { flex: 1; }
  .pe-toast { font-size: 11.5px; color: #1a7f37; margin-right: 8px; }
  .pe-body { flex: 1; min-height: 0; overflow-y: auto; padding: 14px 16px; display: flex; flex-direction: column; gap: 12px; }
  .pe-filter-bar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
  .pe-pills { display: flex; flex-wrap: wrap; gap: 5px; }
  .pe-pill {
    padding: 3px 9px;
    border-radius: 999px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--fg-soft);
    font-size: 11.5px;
    cursor: pointer;
  }
  .pe-pill.active { border-color: var(--accent); color: var(--accent); font-weight: 600; background: color-mix(in srgb, var(--accent) 10%, var(--bg)); }
  .pe-search, .pe-select {
    height: 28px;
    padding: 0 9px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--fg);
    font-size: 12px;
  }
  .pe-search { min-width: 240px; flex: 1; }
  .pe-search.full { width: 100%; flex: none; }
  .pe-select.small { width: 120px; }
  .pe-tpl-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(270px, 1fr)); gap: 11px; }
  .pe-tcard {
    padding: 12px;
    border-radius: 9px;
    border: 1px solid var(--border);
    background: var(--bg-soft);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .pe-ttop { display: flex; align-items: center; gap: 6px; }
  .pe-tico { font-size: 18px; }
  .pe-tname { font-size: 13px; font-weight: 700; color: var(--fg); flex: 1; }
  .pe-tbadge { font-size: 10.5px; padding: 1px 6px; border-radius: 999px; background: color-mix(in srgb, var(--accent) 14%, transparent); color: var(--accent); white-space: nowrap; }
  .pe-tdesc { margin: 0; font-size: 11.5px; color: var(--fg-muted); line-height: 1.5; flex: 1; }
  .pe-btn-row { display: flex; gap: 6px; flex-wrap: wrap; }
  .pe-btn {
    height: 29px;
    padding: 0 10px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--fg);
    font-size: 11.5px;
    cursor: pointer;
    white-space: nowrap;
  }
  .pe-btn:hover { border-color: var(--accent); color: var(--accent); }
  .pe-btn.primary { background: var(--accent); border-color: var(--accent); color: #fff; font-weight: 600; }
  .pe-btn.primary:hover { opacity: 0.92; color: #fff; }
  .pe-modes-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(420px, 1fr)); gap: 12px; }
  .pe-mcard {
    padding: 14px;
    border-radius: 10px;
    border: 1px solid var(--border);
    background: var(--bg-soft);
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  .pe-mtop { display: flex; gap: 10px; align-items: flex-start; }
  .pe-mico { font-size: 26px; }
  .pe-mtop h3 { margin: 0 0 3px; font-size: 13.5px; color: var(--fg); }
  .pe-mtop p { margin: 0; font-size: 11.5px; color: var(--fg-muted); line-height: 1.5; }
  .pe-mrow { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
  .pe-lbl { font-size: 12px; color: var(--fg); }
  .pe-hint { font-size: 11.5px; color: var(--fg-muted); }
  .pe-timer-big { font-family: var(--font-mono, monospace); font-size: 26px; font-weight: 700; color: var(--accent); }
  .pe-tracker-pane, .pe-adv-pane { display: flex; flex-direction: column; gap: 12px; }
  .pe-stat-head { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
  .pe-kpi {
    padding: 8px 14px;
    border-radius: 8px;
    border: 1px solid var(--border);
    background: var(--bg-soft);
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .klbl { font-size: 11px; color: var(--fg-muted); }
  .kval { font-size: 18px; color: var(--accent); }
  .ksub { font-size: 10.5px; color: var(--fg-muted); }
  .pe-sec-bars { display: flex; flex-direction: column; gap: 6px; padding: 10px 12px; border-radius: 8px; border: 1px solid var(--border-soft); background: var(--bg-soft); }
  .pe-brow { display: flex; align-items: center; gap: 10px; font-size: 12px; }
  .blbl { width: 180px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--fg); }
  .btrack { flex: 1; height: 8px; border-radius: 999px; background: var(--border-soft); overflow: hidden; }
  .bfill { height: 100%; background: var(--accent); border-radius: 999px; }
  .bval { width: 90px; text-align: right; font-size: 11px; color: var(--fg-muted); font-variant-numeric: tabular-nums; }
  .pe-chart-ctrl { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .pe-seg { display: inline-flex; border: 1px solid var(--border); border-radius: 6px; overflow: hidden; }
  .pe-seg button { padding: 4px 9px; font-size: 11.5px; background: var(--bg); color: var(--fg-soft); cursor: pointer; }
  .pe-seg button.active { background: var(--accent); color: #fff; }
  .pe-col-kpis { display: flex; flex-wrap: wrap; gap: 14px; font-size: 12px; color: var(--fg-soft); padding: 6px 10px; border-radius: 6px; background: var(--bg-soft); border: 1px solid var(--border-soft); }
  .pe-col-kpis b { color: var(--fg); }
  .pe-svg-box { padding: 10px; border-radius: 10px; border: 1px solid var(--border); background: var(--bg); display: flex; justify-content: center; overflow-x: auto; }
  .pe-svg-box :global(svg) { max-width: 100%; height: auto; }
  .pe-ai-bar {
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
  .pe-empty { padding: 2rem; text-align: center; color: var(--fg-muted); font-size: 12.5px; border: 1px dashed var(--border); border-radius: 8px; }
  .pe-resize { position: absolute; right: 2px; bottom: 2px; width: 14px; height: 14px; cursor: nwse-resize; border-right: 2px solid var(--border); border-bottom: 2px solid var(--border); }
</style>
