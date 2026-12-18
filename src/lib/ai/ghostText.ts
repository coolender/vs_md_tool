import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
  keymap,
} from "@codemirror/view";
import { Prec, StateEffect, StateField } from "@codemirror/state";
import { get } from "svelte/store";
import { aiConfig, getActiveProfile } from "./store.ts";
import { completeAiChat, isProfileReady } from "./client.ts";
import { buildGhostPrompt } from "./presets.ts";
import { doc } from "../stores/doc.ts";
import { basename } from "../utils.ts";

interface GhostState {
  pos: number;
  text: string;
}

export const setGhostText = StateEffect.define<GhostState>();
export const clearGhostText = StateEffect.define<null>();

class GhostWidget extends WidgetType {
  constructor(readonly text: string) {
    super();
  }
  eq(other: GhostWidget) {
    return other.text === this.text;
  }
  toDOM() {
    const span = document.createElement("span");
    span.className = "cm-ghost-text";
    span.textContent = this.text;
    span.setAttribute("aria-hidden", "true");
    return span;
  }
  ignoreEvent() {
    return true;
  }
}

const ghostField = StateField.define<GhostState | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) {
      if (e.is(setGhostText)) return e.value;
      if (e.is(clearGhostText)) return null;
    }
    if (tr.docChanged || tr.selection) {
      return null;
    }
    return value;
  },
  provide: (f) =>
    EditorView.decorations.from(f, (val): DecorationSet => {
      if (!val || !val.text) return Decoration.none;
      return Decoration.set([
        Decoration.widget({
          widget: new GhostWidget(val.text),
          side: 1,
        }).range(val.pos),
      ]);
    }),
});

function acceptGhost(view: EditorView): boolean {
  const ghost = view.state.field(ghostField, false);
  if (!ghost || !ghost.text) return false;
  const head = view.state.selection.main.head;
  if (head !== ghost.pos) return false;

  view.dispatch({
    changes: { from: ghost.pos, insert: ghost.text },
    selection: { anchor: ghost.pos + ghost.text.length },
    effects: clearGhostText.of(null),
  });
  return true;
}

function dismissGhost(view: EditorView): boolean {
  const ghost = view.state.field(ghostField, false);
  if (!ghost) return false;
  view.dispatch({ effects: clearGhostText.of(null) });
  return true;
}

const ghostPlugin = ViewPlugin.fromClass(
  class {
    timer: ReturnType<typeof setTimeout> | null = null;
    seq = 0;

    constructor(readonly view: EditorView) {}

    update(update: ViewUpdate) {
      if (!update.docChanged && !update.selectionSet) return;
      this.cancel();

      const cfg = get(aiConfig);
      if (!cfg.enabled || !cfg.ghostCompletion) return;

      const sel = update.state.selection.main;
      if (!sel.empty) return;
      // 仅在用户输入文档变更后触发停顿补全
      if (!update.docChanged) return;

      const pos = sel.head;
      const line = update.state.doc.lineAt(pos);
      if (line.text.trim().length < 2) return;
      // 行尾或空白前才建议补全，不在单词中间触发
      const afterOnLine = update.state.sliceDoc(pos, line.to);
      if (afterOnLine.trim().length > 0) return;

      const profile = getActiveProfile(cfg);
      if (!isProfileReady(profile)) return;

      const mySeq = ++this.seq;
      this.timer = setTimeout(() => {
        this.timer = null;
        void this.fetchSuggestion(pos, mySeq);
      }, 1150);
    }

    async fetchSuggestion(pos: number, mySeq: number) {
      if (mySeq !== this.seq) return;
      const state = this.view.state;
      if (state.selection.main.head !== pos) return;

      const cfg = get(aiConfig);
      if (!cfg.enabled || !cfg.ghostCompletion) return;

      const prefix = state.sliceDoc(Math.max(0, pos - 1400), pos);
      const suffix = state.sliceDoc(pos, Math.min(state.doc.length, pos + 300));
      const d = get(doc);
      const docTitle = d.path ? basename(d.path) : "未命名文档";

      try {
        const raw = await completeAiChat({
          profile: getActiveProfile(cfg),
          proxyUrl: cfg.proxyUrl,
          messages: [
            { role: "user", content: buildGhostPrompt(prefix, suffix, docTitle) },
          ],
          temperature: 0.25,
          maxTokens: 96,
        });
        if (mySeq !== this.seq) return;
        if (this.view.state.selection.main.head !== pos) return;

        let suggestion = raw.replace(/\r/g, "");
        if (suggestion.startsWith("```") || !suggestion.trim()) return;
        // 避免返回过多行
        const lines = suggestion.split("\n").slice(0, 2);
        suggestion = lines.join("\n").slice(0, 140);
        if (!suggestion) return;

        this.view.dispatch({
          effects: setGhostText.of({ pos, text: suggestion }),
        });
      } catch {
        /* 幽灵续写静默失败，不弹窗打扰输入 */
      }
    }

    cancel() {
      this.seq++;
      if (this.timer) {
        clearTimeout(this.timer);
        this.timer = null;
      }
    }

    destroy() {
      this.cancel();
    }
  },
);

export const ghostTextExtension = [
  ghostField,
  ghostPlugin,
  Prec.highest(
    keymap.of([
      { key: "Tab", run: acceptGhost },
      { key: "Escape", run: dismissGhost },
    ]),
  ),
];
