<script lang="ts">
  import { slugify } from "../utils.ts";
  import type { QuizQuestion } from "./types.ts";

  export let items: QuizQuestion[] = [];
  export let answers: Record<number, number> = {};
  export let busy = false;
  export let error = "";
  export let onRunQuiz: () => void = () => {};
  export let onSelectAnswer: (qi: number, oi: number) => void = () => {};
  export let onExport: () => void = () => {};
  export let onClear: () => void = () => {};
  export let onJumpLine: (line0: number) => void = () => {};
  export let onJumpHeading: (id: string) => void = () => {};

  $: score = items.reduce((acc, q, i) => (answers[i] === q.answerIndex ? acc + 1 : acc), 0);
  $: answeredCount = Object.keys(answers).length;
</script>

<div class="quiz-pane">
  <div class="quiz-head">
    <button type="button" class="q-chip primary" on:click={onRunQuiz} disabled={busy}>
      {busy ? "正在出题..." : "🎯 基于当前文档出题"}
    </button>
    {#if items.length > 0}
      <span class="quiz-score">得分 {score}/{items.length}（已答 {answeredCount}）</span>
      <button type="button" class="q-chip" on:click={onExport} title="导出题目与解析为 Markdown">📤 导出</button>
      <button type="button" class="q-chip" on:click={onClear} title="清空当前自测记录">清空</button>
    {/if}
  </div>
  {#if error}
    <div class="q-err">⚠ {error}</div>
  {:else if items.length === 0 && !busy}
    <div class="q-welcome">点击上方按钮，AI 会针对当前文档的核心机制与易错点生成 4 道自测题，作答后可点击直达原文依据。</div>
  {:else}
    {#each items as q, qi}
      <div class="quiz-card">
        <div class="q-title">{qi + 1}. {q.question}</div>
        <div class="q-opts">
          {#each q.options as opt, oi}
            {@const picked = answers[qi]}
            <button
              type="button"
              class="q-opt"
              class:correct={picked !== undefined && oi === q.answerIndex}
              class:wrong={picked === oi && oi !== q.answerIndex}
              on:click={() => onSelectAnswer(qi, oi)}
            >{opt}</button>
          {/each}
        </div>
        {#if answers[qi] !== undefined}
          <div class="q-exp">
            <div>{q.explanation}</div>
            {#if q.line || q.headingId}
              <button
                type="button"
                class="q-link"
                on:click={() => {
                  if (q.line && q.line > 0) onJumpLine(q.line - 1);
                  else if (q.headingId) onJumpHeading(slugify(q.headingId));
                }}
              >📍 跳转到原文依据{q.line ? ` (第 ${q.line} 行)` : ""}</button>
            {/if}
          </div>
        {/if}
      </div>
    {/each}
  {/if}
</div>

<style>
  .quiz-pane {
    flex: 1;
    overflow-y: auto;
    padding: 0.6rem;
    display: flex;
    flex-direction: column;
    gap: 0.65rem;
  }
  .quiz-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }
  .q-chip {
    height: 24px;
    padding: 0 7px;
    border-radius: 5px;
    border: 1px solid var(--border-soft);
    background: var(--bg-soft);
    color: var(--fg-soft);
    font-size: 11.5px;
    cursor: pointer;
  }
  .q-chip.primary {
    background: var(--accent);
    color: #fff;
    border-color: var(--accent);
  }
  .quiz-score {
    font-size: 12px;
    color: var(--accent);
    font-weight: 600;
  }
  .q-err {
    padding: 0.45rem 0.6rem;
    border-radius: 6px;
    background: rgba(207, 34, 46, 0.1);
    color: var(--danger);
    font-size: 12px;
  }
  .q-welcome {
    padding: 0.85rem;
    border-radius: 8px;
    background: var(--bg-soft);
    color: var(--fg-soft);
    font-size: 12.5px;
    line-height: 1.6;
  }
  .quiz-card {
    padding: 0.6rem;
    border-radius: 7px;
    border: 1px solid var(--border-soft);
    background: var(--bg-soft);
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }
  .q-title {
    font-weight: 600;
    font-size: 12.5px;
    color: var(--fg);
  }
  .q-opts {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .q-opt {
    text-align: left;
    padding: 0.32rem 0.5rem;
    border-radius: 5px;
    border: 1px solid var(--border-soft);
    background: var(--bg);
    color: var(--fg-soft);
    font-size: 12px;
    cursor: pointer;
  }
  .q-opt:hover {
    border-color: var(--accent);
  }
  .q-opt.correct {
    background: rgba(26, 127, 55, 0.14);
    border-color: #1a7f37;
    color: var(--fg);
  }
  .q-opt.wrong {
    background: rgba(207, 34, 46, 0.14);
    border-color: var(--danger);
  }
  .q-exp {
    font-size: 12px;
    color: var(--fg-soft);
    line-height: 1.5;
    display: flex;
    flex-direction: column;
    gap: 4px;
    align-items: flex-start;
  }
  .q-link {
    padding: 2px 7px;
    border-radius: 4px;
    background: var(--bg);
    border: 1px solid var(--border-soft);
    color: var(--accent);
    font-size: 11.5px;
    cursor: pointer;
  }
</style>
