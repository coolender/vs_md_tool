<script lang="ts">
  import { matchHunkInDoc, computeSimpleLineDiff, type DocEditHunk, type DocEditPlan } from "./docEdit.ts";

  export let plan: DocEditPlan;
  export let docContent: string;
  export let selections: Record<string, boolean> = {};
  export let onToggleHunk: (hunkId: string) => void = () => {};
  export let onApplySelected: () => void = () => {};
  export let onApplySingle: (hunkId: string) => void = () => {};
  export let onRevert: () => void = () => {};
  export let onJumpLine: (line0: number) => void = () => {};

  function isChecked(hunkId: string): boolean {
    return selections[hunkId] ?? true;
  }

  $: checkedCount = plan.hunks.filter((h) => isChecked(h.id)).length;

  function diffPreviewLines(hunk: DocEditHunk, content: string) {
    const m = matchHunkInDoc(content, hunk);
    let before = hunk.search;
    if (m.ok && hunk.mode === "replace") {
      before = content.slice(m.from, m.to);
    } else if (hunk.mode === "prepend" || hunk.mode === "append") {
      before = "";
    } else if (hunk.mode === "replace_all") {
      before = content.slice(0, 1200) + (content.length > 1200 ? "\n…" : "");
    }
    const all = computeSimpleLineDiff(before, hunk.replace);
    return {
      match: m,
      lines: all.slice(0, 80),
      total: all.length,
    };
  }
</script>

<div class="edit-plan-card" class:applied={plan.applied}>
  <div class="ep-head">
    <span class="ep-title">✏️ {plan.summary}（{plan.hunks.length} 处）</span>
    <div class="ep-head-btns">
      {#if plan.applied && plan.snapshotBefore !== undefined}
        <button type="button" class="ep-btn" on:click={onRevert}>↩ 撤回本次修改</button>
      {/if}
      <button
        type="button"
        class="ep-btn primary"
        disabled={checkedCount === 0}
        on:click={onApplySelected}
      >✓ 应用所选 ({checkedCount})</button>
    </div>
  </div>
  <div class="ep-hunks">
    {#each plan.hunks as hunk (hunk.id)}
      {@const preview = diffPreviewLines(hunk, docContent)}
      {@const wasApplied = Boolean(plan.appliedHunkIds?.includes(hunk.id))}
      <div class="ep-hunk" class:unmatched={!preview.match.ok && !wasApplied}>
        <div class="eph-bar">
          <label class="eph-check">
            <input
              type="checkbox"
              checked={isChecked(hunk.id)}
              on:change={() => onToggleHunk(hunk.id)}
            />
            <span class="eph-sum">{hunk.summary}</span>
          </label>
          <span class="eph-mode">{hunk.mode}</span>
          {#if wasApplied}
            <span class="eph-status ok">已应用</span>
          {:else if preview.match.ok}
            <span class="eph-status ok">已匹配</span>
          {:else}
            <span class="eph-status warn" title={preview.match.reason ?? ""}>未匹配</span>
          {/if}
          {#if preview.match.ok}
            <button
              type="button"
              class="eph-act"
              on:click={() => onJumpLine(preview.match.line0)}
              title="跳转到对应源码行"
            >↗ L{preview.match.line0 + 1}</button>
          {/if}
          <button
            type="button"
            class="eph-act apply"
            disabled={!preview.match.ok}
            on:click={() => onApplySingle(hunk.id)}
          >应用</button>
        </div>
        <div class="eph-diff">
          {#each preview.lines as dline}
            <div class="dl {dline.kind}">
              <span class="dl-sig">{dline.kind === "add" ? "+" : dline.kind === "del" ? "-" : " "}</span>
              <span class="dl-txt">{dline.text || " "}</span>
            </div>
          {/each}
          {#if preview.total > preview.lines.length}
            <div class="dl ctx">… 仅预览前 {preview.lines.length} / {preview.total} 行</div>
          {/if}
        </div>
      </div>
    {/each}
  </div>
</div>

<style>
  .edit-plan-card {
    margin-top: 0.45rem;
    border: 1px solid color-mix(in srgb, var(--accent) 55%, var(--border));
    border-radius: 7px;
    background: var(--bg-soft);
    overflow: hidden;
  }
  .edit-plan-card.applied {
    border-color: rgba(26, 127, 55, 0.55);
  }
  .ep-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    padding: 5px 8px;
    background: color-mix(in srgb, var(--accent-soft) 50%, var(--bg-soft));
    border-bottom: 1px solid var(--border-soft);
    font-size: 11.5px;
  }
  .ep-title {
    font-weight: 600;
    color: var(--fg);
  }
  .ep-head-btns {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .ep-btn {
    height: 22px;
    padding: 0 7px;
    border-radius: 4px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--fg);
    font-size: 11px;
    cursor: pointer;
  }
  .ep-btn.primary {
    background: var(--accent);
    border-color: var(--accent);
    color: #fff;
  }
  .ep-btn:disabled {
    opacity: 0.45;
    cursor: default;
  }
  .ep-hunks {
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding: 6px;
  }
  .ep-hunk {
    border: 1px solid var(--border-soft);
    border-radius: 5px;
    background: var(--bg);
    overflow: hidden;
  }
  .ep-hunk.unmatched {
    border-color: rgba(207, 34, 46, 0.45);
  }
  .eph-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 5px;
    padding: 3px 6px;
    background: var(--bg-soft);
    border-bottom: 1px solid var(--border-soft);
    font-size: 11px;
  }
  .eph-check {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    flex: 1;
    min-width: 0;
    cursor: pointer;
  }
  .eph-sum {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 500;
    color: var(--fg);
  }
  .eph-mode {
    font-family: var(--font-mono);
    font-size: 10px;
    color: var(--fg-muted);
    padding: 0 4px;
    border-radius: 3px;
    background: var(--bg);
  }
  .eph-status {
    font-size: 10px;
    padding: 0 5px;
    border-radius: 3px;
  }
  .eph-status.ok {
    background: rgba(26, 127, 55, 0.14);
    color: #1a7f37;
  }
  .eph-status.warn {
    background: rgba(207, 34, 46, 0.14);
    color: var(--danger);
  }
  .eph-act {
    font-size: 10.5px;
    color: var(--accent);
    cursor: pointer;
    padding: 1px 4px;
    border-radius: 3px;
  }
  .eph-act.apply {
    border: 1px solid color-mix(in srgb, var(--accent) 45%, transparent);
    background: var(--accent-soft);
  }
  .eph-act:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .eph-diff {
    max-height: 180px;
    overflow: auto;
    font-family: var(--font-mono);
    font-size: 11px;
    line-height: 1.45;
  }
  .dl {
    display: flex;
    gap: 6px;
    padding: 0 6px;
    white-space: pre-wrap;
    word-break: break-word;
  }
  .dl.del {
    background: rgba(207, 34, 46, 0.12);
    color: var(--danger);
  }
  .dl.add {
    background: rgba(26, 127, 55, 0.12);
    color: var(--fg);
  }
  .dl.ctx {
    color: var(--fg-muted);
  }
  .dl-sig {
    flex-shrink: 0;
    width: 10px;
    opacity: 0.7;
    user-select: none;
  }
  .dl-txt {
    flex: 1;
    min-width: 0;
  }
</style>
