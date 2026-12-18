import type MarkdownIt from "markdown-it";
import type StateInline from "markdown-it/lib/rules_inline/state_inline.mjs";

const EQUAL_MARKER = 0x3d; // '='
const HTML_MARK_MARKER = 0x1003d; // 合成 marker，用于平衡 <mark> ... </mark>
const HTML_MARK_RE = /^<(\/)?mark\s*>/i;

/**
 * 解析 `==高亮==`（兼容中文、加粗嵌套与标点，不依赖 CommonMark 标点边界限制）。
 */
function tokenizeEqualMark(state: StateInline, silent: boolean): boolean {
  const start = state.pos;
  if (state.src.charCodeAt(start) !== EQUAL_MARKER) return false;

  let pos = start;
  while (pos < state.posMax && state.src.charCodeAt(pos) === EQUAL_MARKER) {
    pos++;
  }
  const count = pos - start;

  // 单个 '=' 让普通文本消费
  if (count === 1) return false;

  // 三个及以上连续 '='（如 === / ====）直接整段消费为纯文本，
  // 防止 return false 后推进 1 字符把尾部两个 '=' 误匹配成标记。
  if (count > 2) {
    if (!silent) {
      const token = state.push("text", "", 0);
      token.content = state.src.slice(start, pos);
    }
    state.pos = pos;
    return true;
  }

  // 刚好两个 '='：仅用空白符判断开闭资格（空格两侧如 `a == b` 不误触发）
  const isWhiteSpace = state.md.utils.isWhiteSpace;
  const canOpen = pos < state.posMax && !isWhiteSpace(state.src.charCodeAt(pos));
  const canClose = start > 0 && !isWhiteSpace(state.src.charCodeAt(start - 1));

  if (!silent) {
    const token = state.push("text", "", 0);
    token.content = "==";
    if (canOpen || canClose) {
      state.delimiters.push({
        marker: EQUAL_MARKER,
        length: 0,
        token: state.tokens.length - 1,
        end: -1,
        open: canOpen,
        close: canClose,
      });
    }
  }

  state.pos = pos;
  return true;
}

/**
 * 解析成对的 `<mark>` / `</mark>` 标签（在 markdown-it 保持 html:false 时安全启用）。
 * 仅处理裸 `<mark>` 与 `</mark>`（不接受属性，避免 XSS），未配对标签保持转义文本。
 */
function tokenizeHtmlMark(state: StateInline, silent: boolean): boolean {
  const start = state.pos;
  if (state.src.charCodeAt(start) !== 0x3c /* '<' */) return false;

  const rest = state.src.slice(start, state.posMax);
  const match = HTML_MARK_RE.exec(rest);
  if (!match) return false;

  const isClose = Boolean(match[1]);
  const raw = match[0];

  if (!silent) {
    const token = state.push("text", "", 0);
    token.content = raw;
    state.delimiters.push({
      marker: HTML_MARK_MARKER,
      length: 0,
      token: state.tokens.length - 1,
      end: -1,
      open: !isClose,
      close: isClose,
    });
  }

  state.pos = start + raw.length;
  return true;
}

function applyDelimiters(
  state: StateInline,
  delimiters: StateInline["delimiters"],
): void {
  for (let i = 0; i < delimiters.length; i++) {
    const startDelim = delimiters[i];
    if (
      startDelim.marker !== EQUAL_MARKER &&
      startDelim.marker !== HTML_MARK_MARKER
    ) {
      continue;
    }
    if (startDelim.end === -1) continue;

    const endDelim = delimiters[startDelim.end];
    const markup = startDelim.marker === EQUAL_MARKER ? "==" : "<mark>";

    const openToken = state.tokens[startDelim.token];
    openToken.type = "mark_open";
    openToken.tag = "mark";
    openToken.nesting = 1;
    openToken.markup = markup;
    openToken.content = "";

    const closeToken = state.tokens[endDelim.token];
    closeToken.type = "mark_close";
    closeToken.tag = "mark";
    closeToken.nesting = -1;
    closeToken.markup = startDelim.marker === EQUAL_MARKER ? "==" : "</mark>";
    closeToken.content = "";
  }
}

function postProcessMark(state: StateInline): boolean {
  applyDelimiters(state, state.delimiters);
  const tokensMeta = state.tokens_meta;
  for (let i = 0; i < tokensMeta.length; i++) {
    const meta = tokensMeta[i];
    if (meta && meta.delimiters) {
      applyDelimiters(state, meta.delimiters);
    }
  }
  return false;
}

/**
 * 为 markdown-it 添加高亮标黄支持：`==文本==` 与安全配对的 `<mark>文本</mark>`。
 */
export function markPlugin(md: MarkdownIt): void {
  md.inline.ruler.before("emphasis", "mark", tokenizeEqualMark);
  md.inline.ruler.before("emphasis", "mark_html", tokenizeHtmlMark);
  md.inline.ruler2.after("balance_pairs", "mark", postProcessMark);
}
