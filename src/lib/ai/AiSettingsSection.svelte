<script lang="ts">
  import {
    aiConfig,
    updateAiConfig,
    getActiveProfile,
    DEFAULT_AI_SHORTCUTS,
    popoverMute,
    unmutePopoverAll,
  } from "./store.ts";
  import { onMount } from "svelte";
  import {
    PROVIDER_PRESETS,
    detectProviderFromApiKey,
    getOrderedPresets,
    getPresetDisplayName,
    getQuickStartPresets,
    type ProviderPreset,
  } from "./presets.ts";
  import {
    completeAiChat,
    detectCcSwitchConfigs,
    detectLocalAiProviders,
    fetchAvailableModels,
  } from "./client.ts";
  import {
    clearAllAiHistory,
    getStorageStats,
    pruneAiCache,
    type StorageStats,
  } from "./history.ts";
  import { isMobile, isTauri } from "../tauri/fs.ts";
  import { settings } from "../stores/settings.ts";
  import { t, tr } from "../i18n/index.ts";
  import type {
    AiProfile,
    AiProtocol,
    AiShortcuts,
    CcSwitchDetectResult,
    CustomPrompt,
    DetectedCcTarget,
    DetectedLocalProvider,
    SelectionPopoverMode,
  } from "./types.ts";

  let testing = false;
  let testMsg = "";
  let testOk = false;
  let newPromptName = "";
  let newPromptText = "";

  let detectHint = "";
  let fetchedModels: string[] = [];
  let loadingModels = false;
  let modelMsg = "";
  let modelErr = "";

  let localDetecting = false;
  let localProviders: DetectedLocalProvider[] = [];
  let localMsg = "";

  let ccDetecting = false;
  let ccResult: CcSwitchDetectResult | null = null;
  let ccFeedback = "";
  let ccError = "";
  let clearHistMsg = "";
  let storageStats: StorageStats | null = null;
  let copiedDataDir = false;

  async function refreshStorageStats() {
    if (!isTauri) return;
    storageStats = await getStorageStats();
  }

  onMount(() => {
    void refreshStorageStats();
  });

  function formatKb(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  }

  $: locale = $settings.locale;
  $: activeProfile = getActiveProfile($aiConfig);
  $: isLiveFollow =
    activeProfile.liveSource === "claude" || activeProfile.liveSource === "codex";
  $: quickPresets = getQuickStartPresets(locale, isMobile);
  $: orderedPresets = getOrderedPresets(locale, isMobile);
  $: activePresetMeta =
    PROVIDER_PRESETS.find((p) => p.id === activeProfile.presetId) ?? null;
  $: isLocalPreset =
    activeProfile.presetId === "ollama" || activeProfile.presetId === "lmstudio";
  $: modelSuggestions = [
    ...new Set([
      ...fetchedModels,
      ...(activePresetMeta?.suggestedModels ?? []),
      ...(activeProfile.model.trim() ? [activeProfile.model.trim()] : []),
    ]),
  ];

  function updateProfile(patch: Partial<AiProfile>) {
    const next = $aiConfig.profiles.map((p) =>
      p.id === activeProfile.id ? { ...p, ...patch } : p,
    );
    updateAiConfig({ profiles: next });
  }

  function applyPreset(presetId: string) {
    const preset = PROVIDER_PRESETS.find((p) => p.id === presetId);
    if (!preset) return;
    updateProfile({
      presetId: preset.id,
      name: getPresetDisplayName(preset, locale),
      baseUrl: preset.baseUrl,
      model: preset.defaultModel,
      protocol: preset.protocol ?? "openai",
      liveSource: preset.liveSource ?? "",
      authMode: "auto",
    });
    testMsg = "";
    detectHint = "";
    fetchedModels = [];
    modelMsg = "";
    modelErr = "";
  }

  async function openExternalUrl(url: string) {
    if (!url) return;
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

  function handleApiKeyInput(rawKey: string) {
    const detected = detectProviderFromApiKey(rawKey);
    if (detected && detected.id !== activeProfile.presetId) {
      updateProfile({
        apiKey: rawKey,
        presetId: detected.id,
        name: getPresetDisplayName(detected, locale),
        baseUrl: detected.baseUrl,
        model: detected.defaultModel,
        protocol: detected.protocol ?? "openai",
        liveSource: "",
        authMode: "auto",
      });
      detectHint = tr("ai.keyDetected", getPresetDisplayName(detected, locale));
      testMsg = "";
      fetchedModels = [];
      void refreshModels(true);
      return;
    }
    updateProfile({ apiKey: rawKey });
    if (detected) {
      detectHint = tr("ai.keyDetected", getPresetDisplayName(detected, locale));
    } else if (!rawKey.trim()) {
      detectHint = "";
    }
  }

  async function refreshModels(silent = false) {
    const cur = getActiveProfile($aiConfig);
    if (!cur.baseUrl.trim() || cur.liveSource) return;
    const isLocal = cur.presetId === "ollama" || cur.presetId === "lmstudio";
    if (!isLocal && !cur.apiKey.trim()) return;
    loadingModels = true;
    modelErr = "";
    if (!silent) modelMsg = "";
    try {
      const list = await fetchAvailableModels(cur, $aiConfig.proxyUrl);
      fetchedModels = list;
      if (list.length > 0) {
        modelMsg = tr("ai.modelsLoaded", list.length);
        if (!cur.model.trim() || !list.includes(cur.model.trim())) {
          const preferred =
            activePresetMeta?.defaultModel && list.includes(activePresetMeta.defaultModel)
              ? activePresetMeta.defaultModel
              : list[0];
          if (preferred && !cur.model.trim()) {
            updateProfile({ model: preferred });
          }
        }
      } else if (!silent) {
        modelMsg = tr("ai.modelsLoaded", 0);
      }
    } catch (e) {
      if (!silent) {
        modelErr = String(e instanceof Error ? e.message : e).slice(0, 120);
      }
    } finally {
      loadingModels = false;
    }
  }

  async function scanLocalProviders() {
    if (isMobile) return;
    localDetecting = true;
    localMsg = "";
    try {
      const found = await detectLocalAiProviders();
      localProviders = found;
      if (found.length === 0) {
        localMsg = tr("ai.localNone");
      } else {
        localMsg = tr("ai.localFound", found.length);
      }
    } catch (e) {
      localMsg = String(e instanceof Error ? e.message : e).slice(0, 100);
    } finally {
      localDetecting = false;
    }
  }

  function connectLocalProvider(lp: DetectedLocalProvider) {
    const pickedModel = lp.models[0] ?? (lp.id === "ollama" ? "qwen2.5:7b" : "local-model");
    updateProfile({
      presetId: lp.id,
      name: `${lp.name} (Local)`,
      baseUrl: lp.baseUrl,
      apiKey: "",
      model: pickedModel,
      protocol: "openai",
      liveSource: "",
      authMode: "auto",
    });
    fetchedModels = lp.models;
    detectHint = "";
    testMsg = "";
    modelErr = "";
    localMsg = tr("ai.localConnected", lp.name, pickedModel);
  }

  function getPresetBadgeName(pr: ProviderPreset): string {
    return getPresetDisplayName(pr, locale);
  }

  function addProfile() {
    const preset = PROVIDER_PRESETS[0];
    const id = `prof-${Date.now().toString(36)}`;
    const newProf: AiProfile = {
      id,
      name: `配置 ${$aiConfig.profiles.length + 1}`,
      presetId: preset.id,
      baseUrl: preset.baseUrl,
      apiKey: "",
      model: preset.defaultModel,
      visionModel: "",
      protocol: preset.protocol ?? "openai",
      authMode: "auto",
      liveSource: preset.liveSource ?? "",
    };
    updateAiConfig({
      profiles: [...$aiConfig.profiles, newProf],
      activeProfileId: id,
    });
  }

  function deleteActiveProfile() {
    if ($aiConfig.profiles.length <= 1) return;
    const rest = $aiConfig.profiles.filter((p) => p.id !== activeProfile.id);
    updateAiConfig({
      profiles: rest,
      activeProfileId: rest[0].id,
    });
  }

  function useCcLiveTarget(target: DetectedCcTarget) {
    const liveId = `cc-live-${target.source}`;
    const presetId =
      target.source === "claude" ? "cc-switch-claude" : "cc-switch-codex";
    const nextProf: AiProfile = {
      id: liveId,
      name: `CC Switch · ${target.label}`,
      presetId,
      baseUrl: `cc-switch://${target.source}`,
      apiKey: "",
      model: "",
      visionModel: "",
      protocol: target.protocol,
      authMode: target.authMode,
      liveSource: target.source,
    };
    const exists = $aiConfig.profiles.some((p) => p.id === liveId);
    const profiles = exists
      ? $aiConfig.profiles.map((p) =>
          p.id === liveId ? { ...nextProf, visionModel: p.visionModel ?? "" } : p,
        )
      : [...$aiConfig.profiles, nextProf];
    updateAiConfig({ profiles, activeProfileId: liveId });
    testMsg = "";
    ccFeedback = `✓ 已切换到「CC Switch · ${target.label}」实时跟随`;
  }

  function importCcStaticCopy(target: DetectedCcTarget) {
    const id = `cc-copy-${target.source}-${Date.now().toString(36)}`;
    const presetId =
      target.source === "claude" ? "anthropic" : "openai";
    const nextProf: AiProfile = {
      id,
      name: `CC 导入 · ${target.label}`,
      presetId,
      baseUrl: target.baseUrl,
      apiKey: target.apiKey,
      model: target.model,
      visionModel: "",
      protocol: target.protocol,
      authMode: target.authMode,
      liveSource: "",
    };
    updateAiConfig({
      profiles: [...$aiConfig.profiles, nextProf],
      activeProfileId: id,
    });
    testMsg = "";
    ccFeedback = `✓ 已导入独立副本「${nextProf.name}」`;
  }

  async function detectCcSwitch() {
    ccDetecting = true;
    ccError = "";
    ccFeedback = "";
    try {
      const res = await detectCcSwitchConfigs();
      ccResult = res;
      if (res.targets.length > 0) {
        const isUnconfiguredDefault =
          !activeProfile.apiKey.trim() && !activeProfile.liveSource;
        if (isUnconfiguredDefault) {
          useCcLiveTarget(res.targets[0]);
          ccFeedback =
            "✓ 已接入 CC Switch 实时跟随（托盘切换线路自动生效）";
        } else {
          ccFeedback = `✓ 检测到 ${res.targets.length} 条可用线路，可点击下方「实时跟随」或「导入副本」`;
        }
      } else {
        ccFeedback = res.ccSwitchInstalled
          ? "检测到 ~/.cc-switch，但未找到已写入的 Claude / Codex 激活配置"
          : "未检测到本机 CC Switch / Claude / Codex 配置文件";
      }
    } catch (e) {
      ccError = String(e instanceof Error ? e.message : e);
    } finally {
      ccDetecting = false;
    }
  }

  async function runTestConnection() {
    testing = true;
    testMsg = "";
    const t0 = performance.now();
    try {
      const reply = await completeAiChat({
        profile: activeProfile,
        proxyUrl: $aiConfig.proxyUrl,
        messages: [{ role: "user", content: "Reply with OK only." }],
        maxTokens: 64,
      });
      const ms = Math.round(performance.now() - t0);
      testOk = true;
      testMsg = tr("ai.testOk", ms, reply.trim().slice(0, 32));
    } catch (e) {
      testOk = false;
      testMsg = `✕ ${String(e instanceof Error ? e.message : e)}`;
    } finally {
      testing = false;
    }
  }

  function addCustomPrompt() {
    const name = newPromptName.trim();
    const prompt = newPromptText.trim();
    if (!name || !prompt) return;
    const item: CustomPrompt = {
      id: `cp-${Date.now().toString(36)}`,
      name,
      prompt,
      target: "selection",
    };
    updateAiConfig({
      customPrompts: [...$aiConfig.customPrompts, item],
    });
    newPromptName = "";
    newPromptText = "";
  }

  function removeCustomPrompt(id: string) {
    updateAiConfig({
      customPrompts: $aiConfig.customPrompts.filter((c) => c.id !== id),
    });
  }

  function updateShortcut(key: keyof AiShortcuts, value: string) {
    const cur = $aiConfig.shortcuts ?? DEFAULT_AI_SHORTCUTS;
    updateAiConfig({
      shortcuts: {
        ...cur,
        [key]: value.trim() || DEFAULT_AI_SHORTCUTS[key],
      },
    });
  }

  function resetShortcuts() {
    updateAiConfig({ shortcuts: { ...DEFAULT_AI_SHORTCUTS } });
  }

  async function handleClearAllAiHistory() {
    if (!window.confirm(tr("ai.cacheClearConfirm"))) return;
    const n = await clearAllAiHistory();
    clearHistMsg = n > 0 ? `✓ 已清理 ${n} 份缓存` : "✓ 已清理内存缓存";
    await refreshStorageStats();
  }

  async function handlePruneAiCache() {
    const res = await pruneAiCache(true, 200);
    if (!res) return;
    const totalRemoved = res.removed_orphans + res.removed_overflow;
    clearHistMsg =
      totalRemoved > 0
        ? `✓ 已清理 ${totalRemoved} 条失效/过期缓存（释放 ${formatKb(res.freed_bytes)}）`
        : "✓ 所有缓存均有效且未超限，无需清理";
    await refreshStorageStats();
  }

  async function copyDataDirPath() {
    if (!storageStats?.data_dir) return;
    try {
      await navigator.clipboard?.writeText(storageStats.data_dir);
      copiedDataDir = true;
      setTimeout(() => (copiedDataDir = false), 1400);
    } catch {
      /* ignore */
    }
  }
</script>

<div id="ai-settings-anchor" class="settings-sep">{$t("ai.sectionTitle")}</div>

<label class="settings-row">
  <input
    type="checkbox"
    checked={$aiConfig.enabled}
    on:change={(e) => updateAiConfig({ enabled: e.currentTarget.checked })}
  />
  <span>{$t("ai.enable")}</span>
</label>

{#if $aiConfig.enabled}
  <div class="ai-box">
    <!-- 极简接入卡片（默认首屏）：选服务商 → 粘贴 API Key（自动识别前缀）→ 选模型 → 测试 -->
    <div class="quick-panel">
      <div class="quick-title">{$t("ai.quickTitle")}</div>

      <div class="quick-chips">
        {#each quickPresets as qp}
          <button
            type="button"
            class="quick-chip"
            class:active={activeProfile.presetId === qp.id}
            on:click={() => applyPreset(qp.id)}
          >
            <span>{getPresetBadgeName(qp)}</span>
            {#if qp.freeTier}
              <em class="free-pill">{$t("ai.freeBadge")}</em>
            {/if}
          </button>
        {/each}
      </div>

      {#if isLiveFollow}
        <div class="cc-live-hint">{$t("ai.ccLiveHint")}</div>
      {:else}
        <label class="ai-row">
          <span class="ai-label">{$t("ai.keyLabel")}</span>
          <input
            class="ai-input"
            type="password"
            value={activeProfile.apiKey}
            placeholder={isLocalPreset ? $t("ai.keyPlaceholderLocal") : $t("ai.keyPlaceholder")}
            on:input={(e) => handleApiKeyInput(e.currentTarget.value)}
          />
          {#if activePresetMeta?.keyUrl}
            <button
              type="button"
              class="ai-link-btn"
              on:click={() => void openExternalUrl(activePresetMeta!.keyUrl!)}
              title={activePresetMeta.keyUrl}
            >{$t("ai.getKey")}</button>
          {/if}
        </label>

        {#if detectHint}
          <div class="detect-ok">✓ {detectHint}</div>
        {/if}

        <div class="ai-row">
          <span class="ai-label">{$t("ai.modelLabel")}</span>
          <input
            class="ai-input"
            type="text"
            list="vsm-ai-model-suggestions"
            value={activeProfile.model}
            placeholder={$t("ai.modelPlaceholder")}
            on:change={(e) => updateProfile({ model: e.currentTarget.value })}
          />
          <datalist id="vsm-ai-model-suggestions">
            {#each modelSuggestions as m}
              <option value={m}></option>
            {/each}
          </datalist>
          <button
            type="button"
            class="ai-test-btn"
            disabled={loadingModels || (!isLocalPreset && !activeProfile.apiKey.trim())}
            on:click={() => void refreshModels(false)}
          >{loadingModels ? $t("ai.fetchingModels") : $t("ai.fetchModels")}</button>
        </div>

        {#if modelMsg}
          <div class="cc-msg ok">{modelMsg}</div>
        {:else if modelErr}
          <div class="cc-msg err">{modelErr}</div>
        {/if}
      {/if}

      <div class="privacy-note">{$t("ai.privacyNote")}</div>

      {#if !isMobile && isTauri}
        <div class="local-scan-row">
          <button
            type="button"
            class="ai-test-btn"
            disabled={localDetecting}
            on:click={() => void scanLocalProviders()}
          >🖥 {localDetecting ? $t("ai.detectingLocal") : $t("ai.detectLocal")}</button>
          {#if localMsg}
            <span class="cc-msg ok">{localMsg}</span>
          {/if}
        </div>
        {#if localProviders.length > 0}
          <div class="cc-targets">
            {#each localProviders as lp}
              <div class="cc-card">
                <div class="cc-card-top">
                  <strong>{lp.name}</strong>
                  <span class="cc-badge">{lp.models.length} models</span>
                  <span class="cc-model">{lp.models[0] ?? lp.baseUrl}</span>
                </div>
                <div class="cc-card-actions">
                  <button
                    type="button"
                    class="cc-btn primary"
                    on:click={() => connectLocalProvider(lp)}
                  >{$t("ai.localConnect")}</button>
                </div>
              </div>
            {/each}
          </div>
        {/if}
      {/if}

      <div class="ai-test-row">
        <button type="button" class="ai-test-btn primary-test" on:click={runTestConnection} disabled={testing}>
          {testing ? $t("ai.testing") : `🔌 ${$t("ai.testConn")}`}
        </button>
        {#if testMsg}
          <span class="ai-test-msg" class:ok={testOk} class:err={!testOk}>{testMsg}</span>
        {/if}
      </div>
    </div>

    <!-- 高级设置折叠区：自定义 Base URL / 协议 / 代理 / 多配置 / 桌面端 CC Switch -->
    <details class="ai-adv" open={isLiveFollow}>
      <summary class="ai-sub adv-sum">⚙️ {$t("ai.advancedTitle")}</summary>

      <div class="adv-body">
        {#if !isMobile && isTauri}
          <div class="cc-panel">
            <div class="cc-head">
              <button
                type="button"
                class="ai-test-btn"
                on:click={detectCcSwitch}
                disabled={ccDetecting}
              >
                {ccDetecting ? "..." : `🔄 ${$t("ai.syncCcSwitch")}`}
              </button>
              {#if ccFeedback}
                <span class="cc-msg ok">{ccFeedback}</span>
              {:else if ccError}
                <span class="cc-msg err">{ccError}</span>
              {/if}
            </div>

            {#if ccResult && ccResult.targets.length > 0}
              <div class="cc-targets">
                {#each ccResult.targets as target}
                  <div class="cc-card">
                    <div class="cc-card-top">
                      <strong>{target.label}</strong>
                      <span class="cc-badge">{target.mode === "proxy" ? $t("ai.ccProxyBadge") : $t("ai.ccDirectBadge")}</span>
                      <span class="cc-badge">{target.protocol}</span>
                      <span class="cc-model">{target.model}</span>
                    </div>
                    <div class="cc-card-sub">
                      <span class="cc-url" title={target.baseUrl}>{target.baseUrl}</span>
                      <span>Key: {target.hasApiKey ? `${$t("ai.ccKeyReady")} (${target.maskedKey})` : $t("ai.ccKeyNone")}</span>
                    </div>
                    <div class="cc-card-actions">
                      <button
                        type="button"
                        class="cc-btn primary"
                        on:click={() => useCcLiveTarget(target)}
                      >{$t("ai.ccFollowBtn")}</button>
                      <button
                        type="button"
                        class="cc-btn"
                        on:click={() => importCcStaticCopy(target)}
                      >{$t("ai.ccImportBtn")}</button>
                    </div>
                  </div>
                {/each}
              </div>
            {/if}
          </div>
        {/if}

        <div class="ai-row">
          <span class="ai-label">{$t("ai.profileLabel")}</span>
          <select
            class="ai-input"
            value={$aiConfig.activeProfileId}
            on:change={(e) => updateAiConfig({ activeProfileId: e.currentTarget.value })}
          >
            {#each $aiConfig.profiles as p}
              <option value={p.id}>
                {p.name} ({p.model || (p.liveSource ? "auto" : "-")})
              </option>
            {/each}
          </select>
          <button type="button" class="ai-mini" on:click={addProfile} title={$t("ai.profileNew")}>+</button>
          <button
            type="button"
            class="ai-mini"
            disabled={$aiConfig.profiles.length <= 1}
            on:click={deleteActiveProfile}
            title={$t("ai.profileDelete")}
          >−</button>
        </div>

        <div class="ai-row">
          <span class="ai-label">{$t("ai.presetLabel")}</span>
          <select
            class="ai-input"
            value={activeProfile.presetId}
            on:change={(e) => applyPreset(e.currentTarget.value)}
          >
            {#each orderedPresets as pr}
              <option value={pr.id}>{getPresetBadgeName(pr)}</option>
            {/each}
          </select>
        </div>

        <label class="ai-row">
          <span class="ai-label">{$t("ai.profileName")}</span>
          <input
            class="ai-input"
            type="text"
            value={activeProfile.name}
            on:change={(e) => updateProfile({ name: e.currentTarget.value })}
          />
        </label>

        {#if isLiveFollow}
          <label class="ai-row">
            <span class="ai-label">{$t("ai.ccLiveModelOverride")}</span>
            <input
              class="ai-input"
              type="text"
              value={activeProfile.model}
              placeholder={$t("ai.ccLiveModelPlaceholder")}
              on:change={(e) => updateProfile({ model: e.currentTarget.value })}
            />
          </label>
        {:else}
          <div class="ai-row">
            <span class="ai-label">{$t("ai.protocolLabel")}</span>
            <select
              class="ai-input"
              value={activeProfile.protocol ?? "openai"}
              on:change={(e) =>
                updateProfile({ protocol: e.currentTarget.value as AiProtocol })}
            >
              <option value="openai">{$t("ai.protocolOpenai")}</option>
              <option value="anthropic">{$t("ai.protocolAnthropic")}</option>
              <option value="openai-responses">{$t("ai.protocolResponses")}</option>
            </select>
          </div>

          <label class="ai-row">
            <span class="ai-label">{$t("ai.baseUrlLabel")}</span>
            <input
              class="ai-input"
              type="text"
              value={activeProfile.baseUrl}
              placeholder="https://api.openai.com/v1"
              on:change={(e) => updateProfile({ baseUrl: e.currentTarget.value })}
            />
          </label>

          <label class="ai-row">
            <span class="ai-label">{$t("ai.proxyLabel")}</span>
            <input
              class="ai-input"
              type="text"
              value={$aiConfig.proxyUrl}
              placeholder={$t("ai.proxyPlaceholder")}
              on:change={(e) => updateAiConfig({ proxyUrl: e.currentTarget.value })}
            />
          </label>
        {/if}

        <label class="ai-row">
          <span class="ai-label">{$t("ai.visionModelLabel")}</span>
          <input
            class="ai-input"
            type="text"
            value={activeProfile.visionModel ?? ""}
            placeholder={$t("ai.visionPlaceholder")}
            on:change={(e) => updateProfile({ visionModel: e.currentTarget.value })}
          />
        </label>
      </div>
    </details>

    <div class="ai-toggles">
      <div class="ai-row">
        <span class="ai-label">{$t("ai.popoverLabel")}</span>
        <select
          class="ai-input"
          value={$aiConfig.selectionPopoverMode ?? ($aiConfig.selectionPopover ? "auto" : "off")}
          on:change={(e) => {
            const val = e.currentTarget.value as SelectionPopoverMode;
            unmutePopoverAll();
            updateAiConfig({ selectionPopoverMode: val, selectionPopover: val !== "off" });
          }}
        >
          <option value="auto">{$t("ai.popoverAuto")}</option>
          <option value="alt">{$t("ai.popoverAlt")}</option>
          <option value="off">{$t("ai.popoverOff")}</option>
        </select>
      </div>
      {#if $popoverMute.sessionMuted || $popoverMute.mutedDocKeys.length > 0}
        <div class="mute-banner">
          <span>
            {$popoverMute.sessionMuted
              ? $t("ai.popoverMutedSession")
              : $t("ai.popoverMutedDocs", $popoverMute.mutedDocKeys.length)}
          </span>
          <button type="button" class="cc-btn primary" on:click={unmutePopoverAll}>{$t("ai.popoverUnmute")}</button>
        </div>
      {/if}
      <label class="settings-row">
        <input
          type="checkbox"
          checked={$aiConfig.ghostCompletion}
          on:change={(e) => updateAiConfig({ ghostCompletion: e.currentTarget.checked })}
        />
        <span>{$t("ai.ghostLabel")}</span>
      </label>
      <label class="settings-row">
        <input
          type="checkbox"
          checked={$aiConfig.sidecarAnnotations}
          on:change={(e) => updateAiConfig({ sidecarAnnotations: e.currentTarget.checked })}
        />
        <span>{$t("ai.sidecarLabel")}</span>
      </label>
      <label class="settings-row">
        <input
          type="checkbox"
          checked={$aiConfig.persistHistory ?? true}
          on:change={(e) => updateAiConfig({ persistHistory: e.currentTarget.checked })}
        />
        <span>{$t("ai.persistLabel")}</span>
      </label>
      <div class="storage-box">
        {#if storageStats}
          <div class="storage-meta" title={storageStats.data_dir}>
            {storageStats.portable ? "data/" : "AppData"}: {storageStats.ai_history_files} AI ({formatKb(storageStats.ai_history_bytes)}) · {storageStats.annotation_files} notes · {storageStats.draft_files} drafts · {formatKb(storageStats.total_bytes)}
          </div>
        {/if}
        <div class="hist-clear-row">
          {#if isTauri}
            <button
              type="button"
              class="ai-test-btn"
              on:click={() => void handlePruneAiCache()}
            >{$t("ai.cachePrune")}</button>
          {/if}
          <button type="button" class="ai-test-btn" on:click={() => void handleClearAllAiHistory()}>
            {$t("ai.cacheClear")}
          </button>
          {#if storageStats?.data_dir}
            <button
              type="button"
              class="ai-test-btn"
              on:click={() => void copyDataDirPath()}
              title={storageStats.data_dir}
            >{copiedDataDir ? $t("ai.cacheCopied") : $t("ai.cacheCopyDir")}</button>
          {/if}
          {#if clearHistMsg}
            <span class="cc-msg ok">{clearHistMsg}</span>
          {/if}
        </div>
      </div>
    </div>

    <div class="ai-prompts">
      <div class="ai-sub">{$t("ai.customPromptsTitle")}</div>
      {#each $aiConfig.customPrompts as cp}
        <div class="cp-item">
          <span class="cp-name">{cp.name}</span>
          <span class="cp-text" title={cp.prompt}>{cp.prompt}</span>
          <button type="button" class="ai-mini" on:click={() => removeCustomPrompt(cp.id)}>×</button>
        </div>
      {/each}
      <div class="cp-add">
        <input class="ai-input sm" type="text" placeholder={$t("ai.customPromptName")} bind:value={newPromptName} />
        <input class="ai-input" type="text" placeholder={$t("ai.customPromptText")} bind:value={newPromptText} />
        <button type="button" class="ai-mini" on:click={addCustomPrompt}>+</button>
      </div>
    </div>

    <details class="ai-shortcuts">
      <summary class="ai-sub shortcut-sum">
        <span>{$t("ai.shortcutsTitle")}</span>
        <button type="button" class="sc-reset" on:click|stopPropagation|preventDefault={resetShortcuts}>{$t("ai.shortcutsReset")}</button>
      </summary>
      <div class="sc-grid">
        <label class="ai-row">
          <span class="ai-label">{$t("ai.scTogglePanel")}</span>
          <input
            class="ai-input"
            type="text"
            value={$aiConfig.shortcuts?.togglePanel ?? DEFAULT_AI_SHORTCUTS.togglePanel}
            on:change={(e) => updateShortcut("togglePanel", e.currentTarget.value)}
          />
        </label>
        <label class="ai-row">
          <span class="ai-label">{$t("ai.scInlineEdit")}</span>
          <input
            class="ai-input"
            type="text"
            value={$aiConfig.shortcuts?.inlineEdit ?? DEFAULT_AI_SHORTCUTS.inlineEdit}
            on:change={(e) => updateShortcut("inlineEdit", e.currentTarget.value)}
          />
        </label>
        <label class="ai-row">
          <span class="ai-label">{$t("ai.scSmartPaste")}</span>
          <input
            class="ai-input"
            type="text"
            value={$aiConfig.shortcuts?.smartPaste ?? DEFAULT_AI_SHORTCUTS.smartPaste}
            on:change={(e) => updateShortcut("smartPaste", e.currentTarget.value)}
          />
        </label>
        <label class="ai-row">
          <span class="ai-label">{$t("ai.scToggleGhost")}</span>
          <input
            class="ai-input"
            type="text"
            value={$aiConfig.shortcuts?.toggleGhost ?? DEFAULT_AI_SHORTCUTS.toggleGhost}
            on:change={(e) => updateShortcut("toggleGhost", e.currentTarget.value)}
          />
        </label>
      </div>
    </details>
  </div>
{/if}

<style>
  .settings-sep {
    margin: 0.3rem 0 -0.1rem;
    padding-top: 0.6rem;
    border-top: 1px solid var(--border-soft);
    font-size: 11px;
    color: var(--fg-muted);
    text-transform: uppercase;
    letter-spacing: 0.05em;
  }
  .settings-row {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    font-size: 12.5px;
    color: var(--fg-soft);
  }
  .ai-box {
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
    padding: 0.55rem 0.65rem;
    border: 1px solid var(--border-soft);
    border-radius: 6px;
    background: var(--bg-soft);
  }
  .quick-panel {
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
  }
  .quick-title {
    font-size: 11.5px;
    font-weight: 600;
    color: var(--fg-soft);
  }
  .quick-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem;
  }
  .quick-chip {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 4px 8px;
    border-radius: 999px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--fg-soft);
    font-size: 11.5px;
    cursor: pointer;
  }
  .quick-chip:hover {
    border-color: var(--accent);
    color: var(--accent);
  }
  .quick-chip.active {
    background: var(--accent-soft);
    border-color: var(--accent);
    color: var(--accent);
    font-weight: 600;
  }
  .free-pill {
    font-style: normal;
    font-size: 9.5px;
    padding: 0 4px;
    border-radius: 999px;
    background: color-mix(in srgb, #16a34a 15%, transparent);
    color: #15803d;
  }
  .ai-link-btn {
    padding: 3px 8px;
    border-radius: 4px;
    border: 1px solid var(--accent);
    background: var(--accent-soft);
    color: var(--accent);
    font-size: 11px;
    white-space: nowrap;
    cursor: pointer;
    flex-shrink: 0;
  }
  .detect-ok {
    font-size: 11px;
    color: #15803d;
  }
  .privacy-note {
    font-size: 11px;
    color: var(--fg-muted);
    line-height: 1.4;
  }
  .local-scan-row {
    display: flex;
    align-items: center;
    gap: 0.45rem;
    flex-wrap: wrap;
  }
  .primary-test {
    border-color: var(--accent);
    color: var(--accent);
    font-weight: 600;
  }
  .ai-adv {
    border-top: 1px dashed var(--border-soft);
    padding-top: 0.4rem;
  }
  .adv-sum {
    cursor: pointer;
    user-select: none;
  }
  .adv-body {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    margin-top: 0.4rem;
  }
  .cc-panel {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    padding-bottom: 0.4rem;
    border-bottom: 1px dashed var(--border-soft);
  }
  .cc-head {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    flex-wrap: wrap;
  }
  .cc-msg {
    font-size: 11.5px;
    line-height: 1.35;
  }
  .cc-msg.ok {
    color: #1a7f37;
  }
  .cc-msg.err {
    color: var(--danger);
  }
  .cc-targets {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
  }
  .cc-card {
    padding: 0.4rem 0.55rem;
    border: 1px solid var(--border-soft);
    border-radius: 5px;
    background: var(--bg);
    font-size: 11.5px;
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
  }
  .cc-card-top {
    display: flex;
    align-items: center;
    gap: 0.35rem;
    flex-wrap: wrap;
  }
  .cc-badge {
    padding: 1px 5px;
    border-radius: 4px;
    border: 1px solid var(--border-soft);
    background: var(--bg-soft);
    color: var(--fg-muted);
    font-size: 10.5px;
  }
  .cc-model {
    margin-left: auto;
    color: var(--fg-soft);
    font-family: ui-monospace, monospace;
    font-size: 11px;
  }
  .cc-card-sub {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    color: var(--fg-muted);
    font-size: 11px;
  }
  .cc-url {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .cc-card-actions {
    display: flex;
    gap: 0.35rem;
    margin-top: 0.1rem;
  }
  .cc-btn {
    padding: 2px 8px;
    border-radius: 4px;
    border: 1px solid var(--border);
    background: var(--bg-soft);
    color: var(--fg-soft);
    font-size: 11px;
    cursor: pointer;
  }
  .cc-btn:hover {
    border-color: var(--accent);
    color: var(--accent);
  }
  .cc-btn.primary {
    border-color: var(--accent);
    color: var(--accent);
    font-weight: 600;
  }
  .cc-live-hint {
    padding: 0.45rem 0.55rem;
    border-radius: 5px;
    border: 1px solid var(--border-soft);
    background: var(--bg);
    color: var(--fg-soft);
    font-size: 11.5px;
    line-height: 1.5;
  }
  .ai-row {
    display: flex;
    align-items: center;
    gap: 0.45rem;
    font-size: 12px;
  }
  .ai-label {
    width: 64px;
    flex-shrink: 0;
    color: var(--fg-muted);
  }
  .ai-input {
    flex: 1;
    min-width: 0;
    padding: 3px 6px;
    border-radius: 4px;
    border: 1px solid var(--border-soft);
    background: var(--bg);
    color: var(--fg);
    font-size: 12px;
  }
  .ai-input.sm {
    flex: 0 0 78px;
  }
  .ai-mini {
    width: 24px;
    height: 24px;
    border-radius: 4px;
    border: 1px solid var(--border-soft);
    background: var(--bg);
    color: var(--fg-soft);
    font-size: 13px;
    cursor: pointer;
    flex-shrink: 0;
  }
  .ai-mini:hover:not(:disabled) {
    background: var(--accent);
    color: #fff;
  }
  .ai-mini:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .ai-test-row {
    display: flex;
    align-items: center;
    gap: 0.5rem;
  }
  .ai-test-btn {
    padding: 3px 9px;
    border-radius: 4px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--fg);
    font-size: 12px;
    cursor: pointer;
  }
  .ai-test-btn:hover:not(:disabled) {
    border-color: var(--accent);
    color: var(--accent);
  }
  .ai-test-msg {
    font-size: 11.5px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .ai-test-msg.ok {
    color: #1a7f37;
  }
  .ai-test-msg.err {
    color: var(--danger);
  }
  .ai-toggles {
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
    padding-top: 0.25rem;
    border-top: 1px dashed var(--border-soft);
  }
  .storage-box {
    display: flex;
    flex-direction: column;
    gap: 0.3rem;
    margin-top: 0.15rem;
  }
  .storage-meta {
    font-size: 11px;
    color: var(--fg-muted);
    line-height: 1.4;
  }
  .hist-clear-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem;
  }
  .mute-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    padding: 0.35rem 0.5rem;
    border-radius: 5px;
    border: 1px dashed var(--border);
    background: var(--bg);
    font-size: 11.5px;
    color: var(--fg-soft);
  }
  .ai-prompts {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding-top: 0.25rem;
    border-top: 1px dashed var(--border-soft);
  }
  .ai-sub {
    font-size: 11px;
    color: var(--fg-muted);
  }
  .cp-item,
  .cp-add {
    display: flex;
    align-items: center;
    gap: 4px;
    font-size: 11.5px;
  }
  .cp-name {
    font-weight: 600;
    color: var(--fg);
    flex-shrink: 0;
  }
  .cp-text {
    flex: 1;
    color: var(--fg-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .ai-shortcuts {
    padding-top: 0.25rem;
    border-top: 1px dashed var(--border-soft);
  }
  .shortcut-sum {
    display: flex;
    align-items: center;
    justify-content: space-between;
    cursor: pointer;
    user-select: none;
  }
  .sc-reset {
    font-size: 11px;
    color: var(--accent);
    cursor: pointer;
    padding: 0 4px;
  }
  .sc-grid {
    margin-top: 0.35rem;
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 0.35rem 0.5rem;
  }
</style>
