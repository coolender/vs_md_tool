<script lang="ts">
  import { onMount, onDestroy } from "svelte";
  import {
    ttsState,
    closeTtsBar,
    listAvailableVoiceOptions,
    pauseOrResumeTts,
    restartTtsFromBeginning,
    setTtsAutoNextChapter,
    setTtsRate,
    setTtsSleepTimer,
    setTtsVoice,
    stepTts,
    stopTts,
    formatSleepCountdown,
    type TtsSleepMode,
    type TtsVoiceOption,
  } from "../persona/ttsReader.ts";
  import { aiConfig, updateAiConfig, DEFAULT_AI_TTS } from "../ai/store.ts";
  import { activeBooks } from "../formats/bookStore.ts";
  import { activeId } from "../stores/doc.ts";
  import { isMobileShell } from "../mobile/store.ts";
  import { isMobile } from "../tauri/fs.ts";
  import { settings } from "../stores/settings.ts";
  import { t } from "../i18n/index.ts";

  export let onRequestStart: () => void = () => {};

  let collapsed = false;
  let showSleepMenu = false;
  let showVoicePanel = false;
  let voices: TtsVoiceOption[] = [];

  // 悬浮位置（支持拖动 + resize 边界夹紧）
  let posX = 24;
  let posY = 24;
  let initializedPos = false;
  let dragging = false;
  let dragOffX = 0;
  let dragOffY = 0;
  let barEl: HTMLElement | null = null;

  $: isEbook = Boolean($activeBooks[$activeId]);
  $: aiTts = $aiConfig.tts ?? DEFAULT_AI_TTS;
  $: locale = $settings.locale;
  $: sleepBadge =
    $ttsState.sleepMode === "chapter"
      ? $t("tts.sleepChapterBadge")
      : $ttsState.sleepMode !== "off" && $ttsState.sleepRemainingSec > 0
        ? formatSleepCountdown($ttsState.sleepRemainingSec)
        : "";

  $: SLEEP_OPTIONS = [
    { id: "off" as TtsSleepMode, label: $t("tts.sleepOff") },
    { id: "15m" as TtsSleepMode, label: $t("tts.sleep15") },
    { id: "30m" as TtsSleepMode, label: $t("tts.sleep30") },
    { id: "60m" as TtsSleepMode, label: $t("tts.sleep60") },
    { id: "chapter" as TtsSleepMode, label: $t("tts.sleepChapter") },
  ];

  $: AI_TTS_PRESETS =
    locale === "en"
      ? [
          {
            label: "OpenAI tts-1",
            baseUrl: "https://api.openai.com/v1",
            model: "tts-1",
            voice: "alloy",
          },
          {
            label: "Local Kokoro (:8880)",
            baseUrl: "http://127.0.0.1:8880/v1",
            model: "kokoro",
            voice: "af_heart",
          },
          {
            label: "SiliconFlow CosyVoice2",
            baseUrl: "https://api.siliconflow.cn/v1",
            model: "FunAudioLLM/CosyVoice2-0.5B",
            voice: "FunAudioLLM/CosyVoice2-0.5B:alex",
          },
        ]
      : [
          {
            label: "硅基流动 CosyVoice2",
            baseUrl: "https://api.siliconflow.cn/v1",
            model: "FunAudioLLM/CosyVoice2-0.5B",
            voice: "FunAudioLLM/CosyVoice2-0.5B:alex",
          },
          {
            label: "OpenAI tts-1",
            baseUrl: "https://api.openai.com/v1",
            model: "tts-1",
            voice: "alloy",
          },
          {
            label: "本机 Kokoro (:8880)",
            baseUrl: "http://127.0.0.1:8880/v1",
            model: "kokoro",
            voice: "zf_xiaobei",
          },
        ];

  function refreshVoices() {
    void listAvailableVoiceOptions().then((list) => {
      voices = list;
    });
  }

  function clampPosition() {
    if (typeof window === "undefined") return;
    const w = barEl?.offsetWidth ?? (collapsed ? 180 : 500);
    const h = barEl?.offsetHeight ?? 48;
    const maxX = Math.max(8, window.innerWidth - w - 8);
    const maxY = Math.max(8, window.innerHeight - h - 8);
    if (!initializedPos) {
      const bottomGap = $isMobileShell ? 76 : 42;
      posX = Math.max(8, Math.round((window.innerWidth - w) / 2));
      posY = Math.max(8, window.innerHeight - h - bottomGap);
      initializedPos = true;
      return;
    }
    posX = Math.max(8, Math.min(maxX, posX));
    posY = Math.max(8, Math.min(maxY, posY));
  }

  function startDrag(e: PointerEvent) {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("button, select, input, label, textarea, .tts-pop")) return;
    e.preventDefault();
    dragging = true;
    document.body.style.userSelect = "none";
    dragOffX = e.clientX - posX;
    dragOffY = e.clientY - posY;
    const onMove = (ev: PointerEvent) => {
      const w = barEl?.offsetWidth ?? 220;
      const h = barEl?.offsetHeight ?? 48;
      posX = Math.max(8, Math.min(Math.max(8, window.innerWidth - w - 8), ev.clientX - dragOffX));
      posY = Math.max(8, Math.min(Math.max(8, window.innerHeight - h - 8), ev.clientY - dragOffY));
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

  function patchAiTts(patch: Partial<typeof DEFAULT_AI_TTS>) {
    updateAiConfig({ tts: { ...aiTts, ...patch } });
  }

  function applyPreset(preset: (typeof AI_TTS_PRESETS)[number]) {
    patchAiTts({
      enabled: true,
      baseUrl: preset.baseUrl,
      model: preset.model,
      voice: preset.voice,
    });
  }

  function handlePrimaryPlayClick() {
    if ($ttsState.playing || $ttsState.paused) {
      pauseOrResumeTts();
    } else {
      onRequestStart();
    }
  }

  function handleWindowClick(e: MouseEvent) {
    const el = e.target as HTMLElement | null;
    if (!el?.closest(".tts-float-shell")) {
      showSleepMenu = false;
      showVoicePanel = false;
    }
  }

  onMount(() => {
    refreshVoices();
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.addEventListener?.("voiceschanged", refreshVoices);
    }
    requestAnimationFrame(clampPosition);
  });

  onDestroy(() => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.removeEventListener?.("voiceschanged", refreshVoices);
    }
    document.body.style.userSelect = "";
  });
</script>

<svelte:window on:resize={clampPosition} on:click={handleWindowClick} />

<!-- svelte-ignore a11y-no-static-element-interactions -->
<div
  class="tts-float-shell"
  class:collapsed
  class:dragging
  bind:this={barEl}
  style="left: {posX}px; top: {posY}px;"
  on:pointerdown={startDrag}
  role="region"
  aria-label={$t("tts.regionLabel")}
>
  {#if collapsed}
    <div class="tts-mini-pill">
      <span class="tts-grip" title={$t("tts.dragTitle")}>⠿</span>
      <button
        type="button"
        class="tts-icon-btn play"
        on:click={handlePrimaryPlayClick}
        title={$ttsState.playing ? $t("tts.pause") : $t("tts.play")}
      >{$ttsState.playing ? "⏸" : "▶"}</button>
      <span class="tts-mini-progress">
        {#if $ttsState.totalSegments > 0}
          {$ttsState.currentSegment + 1}/{$ttsState.totalSegments}
        {:else}
          {$t("tts.idleLabel")}
        {/if}
      </span>
      {#if sleepBadge}
        <span class="tts-badge">{sleepBadge}</span>
      {/if}
      <button type="button" class="tts-icon-btn" on:click={() => (collapsed = false)} title={$t("tts.expand")}>⤢</button>
      <button type="button" class="tts-icon-btn" on:click={closeTtsBar} title={$t("tts.close")}>×</button>
    </div>
  {:else}
    <div class="tts-bar-row">
      <span class="tts-grip" title={$t("tts.dragTitle")}>⠿</span>
      <button
        type="button"
        class="tts-icon-btn"
        on:click={() => stepTts(-1)}
        disabled={$ttsState.totalSegments === 0}
        title={$t("tts.prev")}
      >⏮</button>
      <button
        type="button"
        class="tts-icon-btn play"
        on:click={handlePrimaryPlayClick}
        title={$ttsState.playing ? $t("tts.pause") : $t("tts.play")}
      >{$ttsState.loadingAudio ? "…" : $ttsState.playing ? "⏸" : "▶"}</button>
      <button
        type="button"
        class="tts-icon-btn"
        on:click={() => stepTts(1)}
        disabled={$ttsState.totalSegments === 0}
        title={$t("tts.next")}
      >⏭</button>
      <button
        type="button"
        class="tts-icon-btn"
        on:click={() => restartTtsFromBeginning()}
        title={$t("tts.restart")}
      >↺</button>
      <button
        type="button"
        class="tts-icon-btn"
        on:click={() => stopTts({ preserveBreakpoint: true })}
        disabled={!$ttsState.playing && !$ttsState.paused}
        title={$t("tts.stop")}
      >⏹</button>

      <div class="tts-meta">
        <div class="tts-status-line">
          <span class="tts-counter">
            {#if $ttsState.totalSegments > 0}
              {$ttsState.currentSegment + 1}/{$ttsState.totalSegments}
            {:else}
              {$t("tts.standby")}
            {/if}
          </span>
          <span
            class="tts-engine-tag"
            class:ai={aiTts.enabled}
            class:native={!aiTts.enabled && ($ttsState.engine === "native" || isMobile)}
            title={!aiTts.enabled && ($ttsState.engine === "native" || isMobile)
              ? $t("tts.engineNativeTitle")
              : undefined}
          >
            {aiTts.enabled ? $t("tts.engineAi") : $ttsState.engine === "native" || isMobile ? $t("tts.engineNative") : $t("tts.engineWeb")}
          </span>
          {#if isEbook}
            <button
              type="button"
              class="tts-chip"
              class:active={$ttsState.autoNextChapter}
              on:click={() => setTtsAutoNextChapter(!$ttsState.autoNextChapter)}
              title={$t("tts.autoNextTitle")}
            >{$t("tts.autoNext")}</button>
          {/if}
        </div>
        <div class="tts-snippet" title={$ttsState.error || $ttsState.currentText}>
          {#if $ttsState.error}
            <span class="tts-err">{$ttsState.error}</span>
          {:else if $ttsState.currentText}
            {$ttsState.currentText}
          {:else}
            {$t("tts.hint")}
          {/if}
        </div>
      </div>

      <select
        class="tts-rate-select"
        value={$ttsState.rate}
        on:change={(e) => setTtsRate(Number(e.currentTarget.value))}
        title={$t("tts.rateTitle")}
        aria-label={$t("tts.rateTitle")}
      >
        <option value={0.75}>0.75x</option>
        <option value={1.0}>1.0x</option>
        <option value={1.25}>1.25x</option>
        <option value={1.5}>1.5x</option>
        <option value={1.75}>1.75x</option>
        <option value={2.0}>2.0x</option>
      </select>

      <div class="tts-pop-anchor">
        <button
          type="button"
          class="tts-chip"
          class:active={$ttsState.sleepMode !== "off"}
          on:click={() => {
            showSleepMenu = !showSleepMenu;
            showVoicePanel = false;
          }}
          title={$t("tts.sleepBtn")}
        >🌙 {sleepBadge || $t("tts.sleepBtn")}</button>
        {#if showSleepMenu}
          <div class="tts-pop sleep-pop" role="menu">
            {#each SLEEP_OPTIONS as opt}
              <button
                type="button"
                class="tts-pop-item"
                class:active={$ttsState.sleepMode === opt.id}
                role="menuitem"
                on:click={() => {
                  setTtsSleepTimer(opt.id);
                  showSleepMenu = false;
                }}
              >{opt.label}</button>
            {/each}
          </div>
        {/if}
      </div>

      <div class="tts-pop-anchor">
        <button
          type="button"
          class="tts-chip"
          class:active={showVoicePanel || aiTts.enabled}
          on:click={() => {
            showVoicePanel = !showVoicePanel;
            showSleepMenu = false;
            refreshVoices();
          }}
          title={$t("tts.voiceTitle")}
        >🎙 {$t("tts.voiceBtn")}</button>
        {#if showVoicePanel}
          <div class="tts-pop voice-pop">
            <div class="vp-section">
              <div class="vp-title">
                {$ttsState.engine === "native" || isMobile
                  ? $t("tts.voiceNativeTitle")
                  : $t("tts.voiceWebTitle")}
              </div>
              <select
                class="vp-input"
                value={$ttsState.voiceURI}
                on:change={(e) => setTtsVoice(e.currentTarget.value)}
                aria-label={$t("tts.voiceBtn")}
              >
                <option value="">{$t("tts.voiceDefault")}</option>
                {#each voices as v}
                  <option value={v.id}>{v.name}</option>
                {/each}
              </select>
            </div>

            <div class="vp-sep"></div>

            <div class="vp-section">
              <label class="vp-check">
                <input
                  type="checkbox"
                  checked={aiTts.enabled}
                  on:change={(e) => patchAiTts({ enabled: e.currentTarget.checked })}
                />
                <span>{$t("tts.aiEnable")}</span>
              </label>

              <div class="vp-presets">
                {#each AI_TTS_PRESETS as preset}
                  <button
                    type="button"
                    class="vp-preset-btn"
                    on:click={() => applyPreset(preset)}
                  >{preset.label}</button>
                {/each}
              </div>

              <label class="vp-field">
                <span>{$t("tts.aiBaseUrl")}</span>
                <input
                  type="text"
                  class="vp-input"
                  placeholder="https://api.openai.com/v1"
                  value={aiTts.baseUrl}
                  on:input={(e) => patchAiTts({ baseUrl: e.currentTarget.value })}
                />
              </label>
              <label class="vp-field">
                <span>{$t("tts.aiApiKey")}</span>
                <input
                  type="password"
                  class="vp-input"
                  placeholder={$t("tts.aiKeyPlaceholder")}
                  value={aiTts.apiKey}
                  on:input={(e) => patchAiTts({ apiKey: e.currentTarget.value })}
                />
              </label>
              <div class="vp-row">
                <label class="vp-field">
                  <span>Model</span>
                  <input
                    type="text"
                    class="vp-input"
                    value={aiTts.model}
                    on:input={(e) => patchAiTts({ model: e.currentTarget.value })}
                  />
                </label>
                <label class="vp-field">
                  <span>Voice</span>
                  <input
                    type="text"
                    class="vp-input"
                    value={aiTts.voice}
                    on:input={(e) => patchAiTts({ voice: e.currentTarget.value })}
                  />
                </label>
              </div>
            </div>
          </div>
        {/if}
      </div>

      <button type="button" class="tts-icon-btn" on:click={() => (collapsed = true)} title={$t("tts.collapse")}>–</button>
      <button type="button" class="tts-icon-btn" on:click={closeTtsBar} title={$t("tts.close")}>×</button>
    </div>
  {/if}
</div>

<style>
  .tts-float-shell {
    position: fixed;
    z-index: 260;
    max-width: min(760px, calc(100vw - 16px));
    background: color-mix(in srgb, var(--bg-elevated) 95%, transparent);
    backdrop-filter: blur(12px);
    border: 1px solid var(--border);
    border-radius: 12px;
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.22);
    color: var(--fg);
    font-size: 12px;
    cursor: grab;
  }
  .tts-float-shell.dragging {
    cursor: grabbing;
  }
  .tts-float-shell.collapsed {
    border-radius: 999px;
  }
  .tts-bar-row,
  .tts-mini-pill {
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 6px 9px;
  }
  .tts-grip {
    color: var(--fg-muted);
    font-size: 13px;
    padding: 0 2px;
    user-select: none;
  }
  .tts-icon-btn {
    width: 26px;
    height: 26px;
    border-radius: 6px;
    border: 1px solid transparent;
    background: transparent;
    color: var(--fg);
    font-size: 13px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    flex-shrink: 0;
  }
  .tts-icon-btn:hover:not(:disabled) {
    background: var(--bg-soft);
    border-color: var(--border-soft);
  }
  .tts-icon-btn:disabled {
    opacity: 0.38;
    cursor: default;
  }
  .tts-icon-btn.play {
    background: var(--accent);
    color: #fff;
    border-radius: 50%;
  }
  .tts-icon-btn.play:hover:not(:disabled) {
    background: var(--accent);
    filter: brightness(1.08);
  }
  .tts-meta {
    min-width: 140px;
    max-width: 260px;
    flex: 1 1 180px;
    display: flex;
    flex-direction: column;
    gap: 1px;
    padding: 0 4px;
    overflow: hidden;
  }
  .tts-status-line {
    display: flex;
    align-items: center;
    gap: 5px;
    font-size: 10.5px;
  }
  .tts-counter {
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: var(--fg);
  }
  .tts-engine-tag {
    padding: 0 4px;
    border-radius: 4px;
    font-size: 10px;
    color: var(--fg-muted);
    background: var(--bg-soft);
    border: 1px solid var(--border-soft);
  }
  .tts-engine-tag.ai {
    color: var(--accent);
    border-color: color-mix(in srgb, var(--accent) 45%, transparent);
    background: var(--accent-soft);
  }
  .tts-engine-tag.native {
    color: #15803d;
    border-color: color-mix(in srgb, #16a34a 40%, transparent);
    background: color-mix(in srgb, #16a34a 10%, transparent);
  }
  .tts-snippet {
    font-size: 11px;
    color: var(--fg-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .tts-err {
    color: #d33;
  }
  .tts-mini-progress {
    font-variant-numeric: tabular-nums;
    font-weight: 600;
    padding: 0 3px;
  }
  .tts-badge {
    font-size: 10px;
    padding: 1px 5px;
    border-radius: 999px;
    background: var(--accent-soft);
    color: var(--accent);
  }
  .tts-rate-select {
    height: 24px;
    padding: 0 4px;
    border-radius: 5px;
    border: 1px solid var(--border-soft);
    background: var(--bg-soft);
    color: var(--fg);
    font-size: 11px;
    cursor: pointer;
    flex-shrink: 0;
  }
  .tts-chip {
    height: 24px;
    padding: 0 7px;
    border-radius: 5px;
    border: 1px solid var(--border-soft);
    background: var(--bg-soft);
    color: var(--fg-soft);
    font-size: 11px;
    cursor: pointer;
    white-space: nowrap;
    flex-shrink: 0;
  }
  .tts-chip:hover {
    border-color: var(--accent);
    color: var(--accent);
  }
  .tts-chip.active {
    background: var(--accent-soft);
    border-color: var(--accent);
    color: var(--accent);
    font-weight: 600;
  }
  .tts-pop-anchor {
    position: relative;
    display: inline-flex;
  }
  .tts-pop {
    position: absolute;
    bottom: calc(100% + 8px);
    right: 0;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: 9px;
    box-shadow: 0 10px 28px rgba(0, 0, 0, 0.25);
    padding: 6px;
    z-index: 270;
    cursor: default;
  }
  .sleep-pop {
    min-width: 140px;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .tts-pop-item {
    text-align: left;
    padding: 5px 8px;
    border-radius: 5px;
    font-size: 12px;
    color: var(--fg);
    cursor: pointer;
  }
  .tts-pop-item:hover {
    background: var(--bg-soft);
  }
  .tts-pop-item.active {
    background: var(--accent-soft);
    color: var(--accent);
    font-weight: 600;
  }
  .voice-pop {
    width: 310px;
    max-width: calc(100vw - 32px);
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .vp-section {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .vp-title {
    font-weight: 600;
    font-size: 11.5px;
    color: var(--fg-soft);
  }
  .vp-sep {
    height: 1px;
    background: var(--border-soft);
  }
  .vp-check {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: 11.5px;
    font-weight: 600;
    cursor: pointer;
  }
  .vp-presets {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .vp-preset-btn {
    padding: 2px 6px;
    border-radius: 4px;
    border: 1px solid var(--border-soft);
    background: var(--bg-soft);
    color: var(--fg-soft);
    font-size: 10.5px;
    cursor: pointer;
  }
  .vp-preset-btn:hover {
    border-color: var(--accent);
    color: var(--accent);
  }
  .vp-field {
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: 10.5px;
    color: var(--fg-muted);
    flex: 1;
    min-width: 0;
  }
  .vp-row {
    display: flex;
    gap: 6px;
  }
  .vp-input {
    width: 100%;
    height: 26px;
    padding: 0 7px;
    border-radius: 5px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--fg);
    font-size: 11.5px;
    box-sizing: border-box;
  }
  @media print {
    .tts-float-shell {
      display: none !important;
    }
  }
</style>
