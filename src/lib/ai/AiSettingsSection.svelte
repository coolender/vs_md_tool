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
  import { PROVIDER_PRESETS } from "./presets.ts";
  import { completeAiChat, detectCcSwitchConfigs } from "./client.ts";
  import {
    clearAllAiHistory,
    getStorageStats,
    pruneAiCache,
    type StorageStats,
  } from "./history.ts";
  import { isTauri } from "../tauri/fs.ts";
  import { t, tr } from "../i18n/index.ts";
  import type {
    AiProfile,
    AiProtocol,
    AiShortcuts,
    CcSwitchDetectResult,
    CustomPrompt,
    DetectedCcTarget,
    SelectionPopoverMode,
  } from "./types.ts";

  let testing = false;
  let testMsg = "";
  let testOk = false;
  let newPromptName = "";
  let newPromptText = "";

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

  $: activeProfile = getActiveProfile($aiConfig);
  $: isLiveFollow =
    activeProfile.liveSource === "claude" || activeProfile.liveSource === "codex";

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
      name: preset.name,
      baseUrl: preset.baseUrl,
      model: preset.defaultModel,
      protocol: preset.protocol ?? "openai",
      liveSource: preset.liveSource ?? "",
      authMode: "auto",
    });
    testMsg = "";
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
      testMsg = `✓ 连接成功 (${ms}ms): ${reply.trim().slice(0, 32)}`;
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
    if (!window.confirm("确定清空所有文档缓存的 AI 对话、自测与 X 光记录吗？")) return;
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
    <div class="cc-panel">
      <div class="cc-head">
        <button
          type="button"
          class="ai-test-btn"
          on:click={detectCcSwitch}
          disabled={ccDetecting}
        >
          {ccDetecting ? "检测中..." : `🔄 ${$t("ai.syncCcSwitch")}`}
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
                <span class="cc-badge">{target.mode === "proxy" ? "本地代理" : "直连线路"}</span>
                <span class="cc-badge">{target.protocol}</span>
                <span class="cc-model">{target.model}</span>
              </div>
              <div class="cc-card-sub">
                <span class="cc-url" title={target.baseUrl}>{target.baseUrl}</span>
                <span>密钥: {target.hasApiKey ? `已就绪 (${target.maskedKey})` : "无"}</span>
              </div>
              <div class="cc-card-actions">
                <button
                  type="button"
                  class="cc-btn primary"
                  on:click={() => useCcLiveTarget(target)}
                >⚡ 实时跟随</button>
                <button
                  type="button"
                  class="cc-btn"
                  on:click={() => importCcStaticCopy(target)}
                >📥 导入副本</button>
              </div>
            </div>
          {/each}
        </div>
      {/if}
    </div>

    <div class="ai-row">
      <span class="ai-label">模型配置</span>
      <select
        class="ai-input"
        value={$aiConfig.activeProfileId}
        on:change={(e) => updateAiConfig({ activeProfileId: e.currentTarget.value })}
      >
        {#each $aiConfig.profiles as p}
          <option value={p.id}>
            {p.name} ({p.model || (p.liveSource ? "自动跟随" : "未设模型")})
          </option>
        {/each}
      </select>
      <button type="button" class="ai-mini" on:click={addProfile} title="新建配置">+</button>
      <button
        type="button"
        class="ai-mini"
        disabled={$aiConfig.profiles.length <= 1}
        on:click={deleteActiveProfile}
        title="删除当前配置"
      >−</button>
    </div>

    <div class="ai-row">
      <span class="ai-label">服务预设</span>
      <select
        class="ai-input"
        value={activeProfile.presetId}
        on:change={(e) => applyPreset(e.currentTarget.value)}
      >
        {#each PROVIDER_PRESETS as pr}
          <option value={pr.id}>{pr.name}</option>
        {/each}
      </select>
    </div>

    <label class="ai-row">
      <span class="ai-label">配置名</span>
      <input
        class="ai-input"
        type="text"
        value={activeProfile.name}
        on:change={(e) => updateProfile({ name: e.currentTarget.value })}
      />
    </label>

    {#if isLiveFollow}
      <div class="cc-live-hint">
        当前处于 <strong>CC Switch 实时跟随（{activeProfile.liveSource === "claude" ? "Claude Code" : "Codex"}）</strong>：
        每次请求都会实时读取
        <code>{activeProfile.liveSource === "claude" ? "~/.claude/settings.json" : "~/.codex/config.toml"}</code>
        中的接口地址、协议格式、密钥与当前模型，在 CC Switch 托盘切换供应商或开关本地代理后会立即生效（本地 `127.0.0.1` 自动绕过系统代理）。
      </div>

      <label class="ai-row">
        <span class="ai-label">模型覆盖</span>
        <input
          class="ai-input"
          type="text"
          value={activeProfile.model}
          placeholder="留空 = 自动跟随 CC Switch 当前模型"
          on:change={(e) => updateProfile({ model: e.currentTarget.value })}
        />
      </label>

      <label class="ai-row">
        <span class="ai-label">视觉模型</span>
        <input
          class="ai-input"
          type="text"
          value={activeProfile.visionModel ?? ""}
          placeholder="可选：用于 Ctrl+Shift+V 截图转公式/表格"
          on:change={(e) => updateProfile({ visionModel: e.currentTarget.value })}
        />
      </label>
    {:else}
      <div class="ai-row">
        <span class="ai-label">接口协议</span>
        <select
          class="ai-input"
          value={activeProfile.protocol ?? "openai"}
          on:change={(e) =>
            updateProfile({ protocol: e.currentTarget.value as AiProtocol })}
        >
          <option value="openai">OpenAI 兼容 (/v1/chat/completions)</option>
          <option value="anthropic">Anthropic 原生 (/v1/messages)</option>
          <option value="openai-responses">OpenAI Responses (/v1/responses · Codex)</option>
        </select>
      </div>

      <label class="ai-row">
        <span class="ai-label">Base URL</span>
        <input
          class="ai-input"
          type="text"
          value={activeProfile.baseUrl}
          placeholder="https://api.deepseek.com 或 http://127.0.0.1:15721"
          on:change={(e) => updateProfile({ baseUrl: e.currentTarget.value })}
        />
      </label>

      <label class="ai-row">
        <span class="ai-label">API Key</span>
        <input
          class="ai-input"
          type="password"
          value={activeProfile.apiKey}
          placeholder={activeProfile.presetId === "ollama"
            ? "本地 Ollama 可留空"
            : "sk-...（127.0.0.1 本地代理可留空）"}
          on:change={(e) => updateProfile({ apiKey: e.currentTarget.value })}
        />
      </label>

      <label class="ai-row">
        <span class="ai-label">模型名</span>
        <input
          class="ai-input"
          type="text"
          value={activeProfile.model}
          placeholder="deepseek-chat / claude-sonnet-4-5 / gpt-4o"
          on:change={(e) => updateProfile({ model: e.currentTarget.value })}
        />
      </label>

      <label class="ai-row">
        <span class="ai-label">视觉模型</span>
        <input
          class="ai-input"
          type="text"
          value={activeProfile.visionModel ?? ""}
          placeholder="可选：用于 Ctrl+Shift+V 截图转公式/表格"
          on:change={(e) => updateProfile({ visionModel: e.currentTarget.value })}
        />
      </label>

      <label class="ai-row">
        <span class="ai-label">代理 URL</span>
        <input
          class="ai-input"
          type="text"
          value={$aiConfig.proxyUrl}
          placeholder="可选，如 http://127.0.0.1:7890（127.0.0.1/localhost 自动直连）"
          on:change={(e) => updateAiConfig({ proxyUrl: e.currentTarget.value })}
        />
      </label>
    {/if}

    <div class="ai-test-row">
      <button type="button" class="ai-test-btn" on:click={runTestConnection} disabled={testing}>
        {testing ? tr("ai.testing") : `🔌 ${tr("ai.testConn")}`}
      </button>
      {#if testMsg}
        <span class="ai-test-msg" class:ok={testOk} class:err={!testOk}>{testMsg}</span>
      {/if}
    </div>

    <div class="ai-toggles">
      <div class="ai-row">
        <span class="ai-label">划词浮窗</span>
        <select
          class="ai-input"
          value={$aiConfig.selectionPopoverMode ?? ($aiConfig.selectionPopover ? "auto" : "off")}
          on:change={(e) => {
            const val = e.currentTarget.value as SelectionPopoverMode;
            unmutePopoverAll();
            updateAiConfig({ selectionPopoverMode: val, selectionPopover: val !== "off" });
          }}
        >
          <option value="auto">划词自动弹出</option>
          <option value="alt">按住 Alt 划词弹出（防误触）</option>
          <option value="off">关闭</option>
        </select>
      </div>
      {#if $popoverMute.sessionMuted || $popoverMute.mutedDocKeys.length > 0}
        <div class="mute-banner">
          <span>
            当前处于临时静音（{$popoverMute.sessionMuted
              ? "本次启动静音"
              : `${$popoverMute.mutedDocKeys.length} 篇文档暂停`}）
          </span>
          <button type="button" class="cc-btn primary" on:click={unmutePopoverAll}>🔊 立即恢复</button>
        </div>
      {/if}
      <label class="settings-row">
        <input
          type="checkbox"
          checked={$aiConfig.ghostCompletion}
          on:change={(e) => updateAiConfig({ ghostCompletion: e.currentTarget.checked })}
        />
        <span>启用编辑光标幽灵续写（Tab 采纳，快捷键 Alt+\）</span>
      </label>
      <label class="settings-row">
        <input
          type="checkbox"
          checked={$aiConfig.sidecarAnnotations}
          on:change={(e) => updateAiConfig({ sidecarAnnotations: e.currentTarget.checked })}
        />
        <span>启用无侵入伴生批注（虚拟荧光笔，不修改原文件）</span>
      </label>
      <label class="settings-row">
        <input
          type="checkbox"
          checked={$aiConfig.persistHistory ?? true}
          on:change={(e) => updateAiConfig({ persistHistory: e.currentTarget.checked })}
        />
        <span>自动保存每篇文档的 AI 对话、自测与 X 光记录（独立缓存，不修改原文档）</span>
      </label>
      <div class="storage-box">
        {#if storageStats}
          <div class="storage-meta" title={storageStats.data_dir}>
            本地缓存（{storageStats.portable ? "便携 data/" : "应用数据目录"}）：AI 历史 {storageStats.ai_history_files} 篇 ({formatKb(storageStats.ai_history_bytes)}) · 伴生批注 {storageStats.annotation_files} 篇 · 草稿 {storageStats.draft_files} 份 · 共 {formatKb(storageStats.total_bytes)}
          </div>
        {/if}
        <div class="hist-clear-row">
          {#if isTauri}
            <button
              type="button"
              class="ai-test-btn"
              on:click={() => void handlePruneAiCache()}
              title="仅删除源文档已不存在的失效 AI 缓存，或清理超出 200 篇上限的最旧记录，不影响正在阅读的文档"
            >🧹 清理失效记录</button>
          {/if}
          <button type="button" class="ai-test-btn" on:click={() => void handleClearAllAiHistory()}>
            🗑 清空全部 AI 缓存
          </button>
          {#if storageStats?.data_dir}
            <button
              type="button"
              class="ai-test-btn"
              on:click={() => void copyDataDirPath()}
              title={storageStats.data_dir}
            >{copiedDataDir ? "✓ 已复制路径" : "📋 复制数据目录"}</button>
          {/if}
          {#if clearHistMsg}
            <span class="cc-msg ok">{clearHistMsg}</span>
          {/if}
        </div>
      </div>
    </div>

    <div class="ai-prompts">
      <div class="ai-sub">自定义划词指令</div>
      {#each $aiConfig.customPrompts as cp}
        <div class="cp-item">
          <span class="cp-name">{cp.name}</span>
          <span class="cp-text" title={cp.prompt}>{cp.prompt}</span>
          <button type="button" class="ai-mini" on:click={() => removeCustomPrompt(cp.id)}>×</button>
        </div>
      {/each}
      <div class="cp-add">
        <input class="ai-input sm" type="text" placeholder="按钮名" bind:value={newPromptName} />
        <input class="ai-input" type="text" placeholder="提示词内容" bind:value={newPromptText} />
        <button type="button" class="ai-mini" on:click={addCustomPrompt}>+</button>
      </div>
    </div>

    <details class="ai-shortcuts">
      <summary class="ai-sub shortcut-sum">
        <span>快捷键自定义</span>
        <button type="button" class="sc-reset" on:click|stopPropagation|preventDefault={resetShortcuts}>恢复默认</button>
      </summary>
      <div class="sc-grid">
        <label class="ai-row">
          <span class="ai-label">AI 抽屉</span>
          <input
            class="ai-input"
            type="text"
            value={$aiConfig.shortcuts?.togglePanel ?? DEFAULT_AI_SHORTCUTS.togglePanel}
            on:change={(e) => updateShortcut("togglePanel", e.currentTarget.value)}
          />
        </label>
        <label class="ai-row">
          <span class="ai-label">指令改写</span>
          <input
            class="ai-input"
            type="text"
            value={$aiConfig.shortcuts?.inlineEdit ?? DEFAULT_AI_SHORTCUTS.inlineEdit}
            on:change={(e) => updateShortcut("inlineEdit", e.currentTarget.value)}
          />
        </label>
        <label class="ai-row">
          <span class="ai-label">智能粘贴</span>
          <input
            class="ai-input"
            type="text"
            value={$aiConfig.shortcuts?.smartPaste ?? DEFAULT_AI_SHORTCUTS.smartPaste}
            on:change={(e) => updateShortcut("smartPaste", e.currentTarget.value)}
          />
        </label>
        <label class="ai-row">
          <span class="ai-label">幽灵续写</span>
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
  .cc-live-hint code {
    font-size: 11px;
    padding: 0 3px;
    border-radius: 3px;
    background: var(--bg-soft);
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
