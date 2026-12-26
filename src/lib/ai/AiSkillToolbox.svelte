<script lang="ts">
  import { AI_SKILLS, AI_SKILL_CATEGORIES, type AiSkillDef } from "./scenes.ts";

  export let open = false;
  export let isDesktop = true;
  export let pinnedIds: string[] = [];
  export let onRunSkill: (skill: AiSkillDef) => void = () => {};
  export let onTogglePin: (skillId: string) => void = () => {};
  export let onClose: () => void = () => {};

  let query = "";

  $: normalizedQ = query.trim().toLowerCase();
  $: availableSkills = AI_SKILLS.filter((s) => !s.desktopOnly || isDesktop);
  $: filteredByCat = AI_SKILL_CATEGORIES.map((cat) => ({
    ...cat,
    items: availableSkills.filter((s) => {
      if (s.category !== cat.id) return false;
      if (!normalizedQ) return true;
      return (
        s.name.toLowerCase().includes(normalizedQ) ||
        s.slash.toLowerCase().includes(normalizedQ) ||
        s.desc.toLowerCase().includes(normalizedQ)
      );
    }),
  })).filter((g) => g.items.length > 0);
</script>

{#if open}
  <!-- svelte-ignore a11y-no-static-element-interactions, a11y-click-events-have-key-events -->
  <div
    class="tb-popover"
    role="menu"
    tabindex="-1"
    on:click|stopPropagation
    on:keydown={(e) => {
      if (e.key === "Escape") onClose();
    }}
  >
    <div class="tb-head">
      <input
        class="tb-search"
        type="text"
        bind:value={query}
        placeholder="搜索技能或 /指令（如 svg / audit / agent / git）..."
      />
      <button type="button" class="tb-close" on:click={onClose} title="收起工具箱">×</button>
    </div>

    <div class="tb-body">
      {#if filteredByCat.length === 0}
        <div class="tb-empty">未找到匹配的 AI 技能</div>
      {:else}
        {#each filteredByCat as group (group.id)}
          <div class="tb-group">
            <div class="tb-cat">{group.label}</div>
            {#each group.items as skill (skill.id)}
              {@const pinned = pinnedIds.includes(skill.id)}
              <div class="tb-row">
                <button
                  type="button"
                  class="tb-item"
                  role="menuitem"
                  on:click={() => {
                    onRunSkill(skill);
                    onClose();
                  }}
                >
                  <span class="tb-icon">{skill.icon}</span>
                  <div class="tb-text">
                    <div class="tb-top">
                      <span class="tb-name">{skill.name}</span>
                      <span class="tb-slash">{skill.slash}</span>
                    </div>
                    <div class="tb-desc">{skill.desc}</div>
                  </div>
                </button>
                <button
                  type="button"
                  class="tb-pin"
                  class:pinned
                  title={pinned ? "取消钉选到「⭐ 常用」" : "钉选到「⭐ 常用」场景栏"}
                  on:click|stopPropagation={() => onTogglePin(skill.id)}
                >{pinned ? "★" : "☆"}</button>
              </div>
            {/each}
          </div>
        {/each}
      {/if}
    </div>
  </div>
{/if}

<style>
  .tb-popover {
    position: absolute;
    right: 0.4rem;
    top: calc(100% + 4px);
    width: min(320px, calc(100% - 0.8rem));
    max-height: 360px;
    display: flex;
    flex-direction: column;
    border-radius: 8px;
    border: 1px solid var(--border);
    background: var(--bg-elevated, var(--bg));
    box-shadow: 0 12px 32px rgba(0, 0, 0, 0.22);
    z-index: 95;
    overflow: hidden;
  }
  .tb-head {
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 6px;
    border-bottom: 1px solid var(--border-soft);
    background: var(--bg-soft);
  }
  .tb-search {
    flex: 1;
    min-width: 0;
    height: 24px;
    padding: 0 7px;
    border-radius: 4px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--fg);
    font-size: 11.5px;
    outline: none;
  }
  .tb-close {
    width: 22px;
    height: 22px;
    border-radius: 4px;
    color: var(--fg-muted);
    cursor: pointer;
  }
  .tb-close:hover {
    background: var(--bg);
    color: var(--fg);
  }
  .tb-body {
    overflow-y: auto;
    padding: 6px;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .tb-empty {
    padding: 12px 6px;
    text-align: center;
    font-size: 12px;
    color: var(--fg-muted);
  }
  .tb-group {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .tb-cat {
    padding: 2px 4px;
    font-size: 10.5px;
    font-weight: 600;
    color: var(--fg-muted);
  }
  .tb-row {
    display: flex;
    align-items: center;
    gap: 2px;
    border-radius: 5px;
  }
  .tb-row:hover {
    background: var(--bg-soft);
  }
  .tb-item {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: flex-start;
    gap: 6px;
    padding: 4px 5px;
    text-align: left;
    cursor: pointer;
  }
  .tb-icon {
    font-size: 13px;
    line-height: 1.3;
    flex-shrink: 0;
  }
  .tb-text {
    flex: 1;
    min-width: 0;
  }
  .tb-top {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .tb-name {
    font-size: 12px;
    font-weight: 600;
    color: var(--fg);
  }
  .tb-slash {
    font-family: var(--font-mono);
    font-size: 10.5px;
    color: var(--accent);
  }
  .tb-desc {
    font-size: 10.5px;
    color: var(--fg-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .tb-pin {
    width: 24px;
    height: 24px;
    border-radius: 4px;
    color: var(--fg-muted);
    font-size: 13px;
    flex-shrink: 0;
    cursor: pointer;
  }
  .tb-pin:hover,
  .tb-pin.pinned {
    color: #d97706;
  }
  :global([data-theme="dark"]) .tb-pin:hover,
  :global([data-theme="dark"]) .tb-pin.pinned {
    color: #fbbf24;
  }
</style>
