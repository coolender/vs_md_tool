import {
  Decoration,
  type DecorationSet,
  EditorView,
  WidgetType,
  keymap,
} from "@codemirror/view";
import { Prec, StateEffect, StateField } from "@codemirror/state";
import { get } from "svelte/store";
import { aiConfig, getActiveProfile, pendingDiff } from "./store.ts";
import { streamAiChat, stripCodeFence } from "./client.ts";
import { buildInlineEditPrompt } from "./presets.ts";
import type { DiffProposal } from "./types.ts";

export const syncDiffEffect = StateEffect.define<DiffProposal | null>();

let activeDiffCancel: (() => Promise<void>) | null = null;
let activeViewRef: EditorView | null = null;

export function applyDiffAccept(view: EditorView): boolean {
  const proposal = get(pendingDiff);
  if (!proposal || proposal.streaming) return false;
  const from = Math.max(0, Math.min(proposal.from, view.state.doc.length));
  const to = Math.max(from, Math.min(proposal.to, view.state.doc.length));
  view.dispatch({
    changes: { from, to, insert: proposal.proposed },
    selection: { anchor: from + proposal.proposed.length },
    scrollIntoView: true,
  });
  pendingDiff.set(null);
  view.focus();
  return true;
}

export function applyDiffInsertBelow(view: EditorView): boolean {
  const proposal = get(pendingDiff);
  if (!proposal || proposal.streaming) return false;
  const to = Math.max(0, Math.min(proposal.to, view.state.doc.length));
  const insert = `\n\n${proposal.proposed}`;
  view.dispatch({
    changes: { from: to, insert },
    selection: { anchor: to + insert.length },
    scrollIntoView: true,
  });
  pendingDiff.set(null);
  view.focus();
  return true;
}

export function rejectDiff(view?: EditorView | null): boolean {
  const proposal = get(pendingDiff);
  if (!proposal) return false;
  if (activeDiffCancel) {
    void activeDiffCancel();
    activeDiffCancel = null;
  }
  pendingDiff.set(null);
  view?.focus();
  return true;
}

class DiffCardWidget extends WidgetType {
  constructor(readonly proposal: DiffProposal) {
    super();
  }
  eq(other: DiffCardWidget) {
    return (
      other.proposal.from === this.proposal.from &&
      other.proposal.to === this.proposal.to &&
      other.proposal.proposed === this.proposal.proposed &&
      other.proposal.streaming === this.proposal.streaming &&
      other.proposal.error === this.proposal.error
    );
  }
  toDOM(view: EditorView) {
    const card = document.createElement("div");
    card.className = "cm-ai-diff-card";

    const head = document.createElement("div");
    head.className = "cm-ai-diff-head";
    const title = document.createElement("span");
    title.textContent = this.proposal.streaming
      ? `✨ ${this.proposal.promptLabel}（生成中...）`
      : this.proposal.error
        ? `⚠ ${this.proposal.promptLabel}`
        : `✨ ${this.proposal.promptLabel} · Enter 接受 / Esc 放弃`;
    head.appendChild(title);

    const actions = document.createElement("div");
    actions.className = "cm-ai-diff-actions";

    if (!this.proposal.streaming && !this.proposal.error) {
      const btnAccept = document.createElement("button");
      btnAccept.type = "button";
      btnAccept.className = "cm-diff-btn primary";
      btnAccept.textContent = "✓ 接受替换";
      btnAccept.onmousedown = (e) => e.preventDefault();
      btnAccept.onclick = () => applyDiffAccept(view);
      actions.appendChild(btnAccept);

      if (this.proposal.to > this.proposal.from) {
        const btnBelow = document.createElement("button");
        btnBelow.type = "button";
        btnBelow.className = "cm-diff-btn";
        btnBelow.textContent = "↓ 插入下方";
        btnBelow.onmousedown = (e) => e.preventDefault();
        btnBelow.onclick = () => applyDiffInsertBelow(view);
        actions.appendChild(btnBelow);
      }
    }

    const btnCancel = document.createElement("button");
    btnCancel.type = "button";
    btnCancel.className = "cm-diff-btn";
    btnCancel.textContent = this.proposal.streaming ? "⏹ 停止" : "✕ 放弃";
    btnCancel.onmousedown = (e) => e.preventDefault();
    btnCancel.onclick = () => rejectDiff(view);
    actions.appendChild(btnCancel);

    head.appendChild(actions);
    card.appendChild(head);

    if (this.proposal.error) {
      const err = document.createElement("div");
      err.className = "cm-ai-diff-err";
      err.textContent = this.proposal.error;
      card.appendChild(err);
      return card;
    }

    const body = document.createElement("div");
    body.className = "cm-ai-diff-body";

    if (this.proposal.original.trim()) {
      const del = document.createElement("pre");
      del.className = "cm-diff-del";
      del.textContent = `- ${this.proposal.original}`;
      body.appendChild(del);
    }

    const ins = document.createElement("pre");
    ins.className = "cm-diff-ins";
    ins.textContent = this.proposal.proposed || "…";
    body.appendChild(ins);

    card.appendChild(body);
    return card;
  }
  ignoreEvent() {
    return true;
  }
}

const diffField = StateField.define<DiffProposal | null>({
  create: () => null,
  update(val, tr) {
    for (const e of tr.effects) {
      if (e.is(syncDiffEffect)) return e.value;
    }
    return val;
  },
  provide: (f) =>
    EditorView.decorations.from(f, (val): DecorationSet => {
      if (!val) return Decoration.none;
      return Decoration.set([
        Decoration.widget({
          widget: new DiffCardWidget(val),
          block: true,
          side: 1,
        }).range(val.to),
      ]);
    }),
});

export function startInlineAiRewrite(
  view: EditorView,
  instruction: string,
  range?: { from: number; to: number },
  promptLabel?: string,
): void {
  const cfg = get(aiConfig);
  if (!cfg.enabled) {
    alert("请先在设置中启用 AI 助手并配置模型。");
    return;
  }

  activeViewRef = view;
  if (activeDiffCancel) {
    void activeDiffCancel();
    activeDiffCancel = null;
  }

  const sel = view.state.selection.main;
  const from = range ? range.from : sel.from;
  const to = range ? range.to : sel.to;
  const original = from < to ? view.state.sliceDoc(from, to) : "";

  const ctxStart = Math.max(0, from - 1200);
  const ctxEnd = Math.min(view.state.doc.length, to + 600);
  const surrounding = view.state.sliceDoc(ctxStart, ctxEnd);

  const label = promptLabel || instruction.slice(0, 28);
  pendingDiff.set({
    from,
    to,
    original,
    proposed: "",
    streaming: true,
    promptLabel: label,
  });

  try {
    const { promise, cancel } = streamAiChat({
      profile: getActiveProfile(cfg),
      proxyUrl: cfg.proxyUrl,
      messages: [
        {
          role: "user",
          content: buildInlineEditPrompt(original, instruction, surrounding),
        },
      ],
      temperature: 0.3,
      onDelta(_d, full) {
        const cur = get(pendingDiff);
        if (!cur) return;
        pendingDiff.set({ ...cur, proposed: full });
      },
    });
    activeDiffCancel = cancel;

    void promise
      .then((finalText) => {
        activeDiffCancel = null;
        const cur = get(pendingDiff);
        if (!cur) return;
        pendingDiff.set({
          ...cur,
          proposed: stripCodeFence(finalText),
          streaming: false,
        });
      })
      .catch((e) => {
        activeDiffCancel = null;
        const cur = get(pendingDiff);
        if (!cur) return;
        pendingDiff.set({
          ...cur,
          streaming: false,
          error: String(e instanceof Error ? e.message : e),
        });
      });
  } catch (e) {
    pendingDiff.set({
      from,
      to,
      original,
      proposed: "",
      streaming: false,
      promptLabel: label,
      error: String(e instanceof Error ? e.message : e),
    });
  }
}

function handleSlashOrAccept(view: EditorView): boolean {
  const proposal = get(pendingDiff);
  if (proposal && !proposal.streaming && !proposal.error) {
    return applyDiffAccept(view);
  }

  const cfg = get(aiConfig);
  if (!cfg.enabled) return false;

  const sel = view.state.selection.main;
  if (!sel.empty) return false;
  const line = view.state.doc.lineAt(sel.head);
  const m = line.text.match(/^\s*\/ai\s+(.+)$/i);
  if (!m) return false;

  startInlineAiRewrite(
    view,
    m[1].trim(),
    { from: line.from, to: line.to },
    `/ai ${m[1].trim().slice(0, 22)}`,
  );
  return true;
}

export function getActiveInlineDiffView(): EditorView | null {
  return activeViewRef;
}

export const inlineDiffExtension = [
  diffField,
  Prec.high(
    keymap.of([
      { key: "Enter", run: handleSlashOrAccept },
      { key: "Escape", run: (v) => rejectDiff(v) },
    ]),
  ),
];
