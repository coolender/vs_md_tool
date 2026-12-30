import type MarkdownIt from "markdown-it";
import type StateBlock from "markdown-it/lib/rules_block/state_block.mjs";
import type StateInline from "markdown-it/lib/rules_inline/state_inline.mjs";
import katex, { type KatexOptions } from "katex";

export interface MathPluginOptions {
  throwOnError?: boolean;
  errorColor?: string;
}

const TEXT_MODE_CMDS = new Set([
  "text",
  "textrm",
  "textbf",
  "textit",
  "textsf",
  "texttt",
  "textup",
  "textnormal",
  "mbox",
  "hbox",
]);

/** 命令名 → 需剥离的花括号参数个数（供裸括号启发式检查剔除文本/字体/颜色参数） */
const STRIP_TEXT_CMD_ARGS: Record<string, number> = {
  text: 1,
  textrm: 1,
  textbf: 1,
  textit: 1,
  textsf: 1,
  texttt: 1,
  textup: 1,
  textnormal: 1,
  mbox: 1,
  hbox: 1,
  mathrm: 1,
  mathbf: 1,
  operatorname: 1,
  color: 1,
  textcolor: 2,
};

/** 强数学特征 LaTeX 命令白名单（显式排除 \d \s \w \b \n \r \t 等正则/路径转义） */
const STRONG_LATEX_MATH_CMDS = new Set([
  // 希腊字母
  "alpha", "beta", "gamma", "delta", "epsilon", "varepsilon", "zeta", "eta",
  "theta", "vartheta", "iota", "kappa", "lambda", "mu", "nu", "xi", "pi",
  "varpi", "rho", "varrho", "sigma", "varsigma", "tau", "upsilon", "phi",
  "varphi", "chi", "psi", "omega",
  "Gamma", "Delta", "Theta", "Lambda", "Xi", "Pi", "Sigma", "Upsilon", "Phi",
  "Psi", "Omega",
  // 分式、根式、大算符、函数
  "frac", "dfrac", "tfrac", "cfrac", "binom", "dbinom", "tbinom", "sqrt",
  "sum", "prod", "coprod", "int", "iint", "iiint", "oint",
  "lim", "limsup", "liminf", "max", "min", "sup", "inf", "arg", "argmax", "argmin",
  "log", "ln", "lg", "exp",
  "sin", "cos", "tan", "cot", "sec", "csc",
  "arcsin", "arccos", "arctan", "sinh", "cosh", "tanh",
  "det", "dim", "ker", "deg", "gcd", "lcm", "Pr", "mod", "bmod", "pmod",
  // 伸缩定界符
  "left", "right", "middle",
  "big", "Big", "bigg", "Bigg", "bigl", "bigr", "Bigl", "Bigr",
  "biggl", "biggr", "Biggl", "Biggr",
  "langle", "rangle", "lfloor", "rfloor", "lceil", "rceil",
  "lvert", "rvert", "lVert", "rVert",
  // 运算、关系、集合、逻辑、箭头、常用符号
  "cdot", "cdots", "ldots", "vdots", "ddots", "times", "div", "pm", "mp",
  "ast", "star", "circ", "bullet", "oplus", "otimes", "odot",
  "le", "leq", "leqslant", "ge", "geq", "geqslant", "ne", "neq",
  "approx", "equiv", "cong", "simeq", "sim", "propto", "ll", "gg",
  "in", "notin", "ni", "subset", "subseteq", "supset", "supseteq",
  "subsetneq", "supsetneq", "cup", "cap", "bigcup", "bigcap",
  "setminus", "emptyset", "varnothing",
  "forall", "exists", "nexists", "neg", "lnot", "land", "lor", "wedge", "vee",
  "to", "gets", "rightarrow", "leftarrow", "leftrightarrow",
  "Rightarrow", "Leftarrow", "Leftrightarrow", "mapsto", "longmapsto",
  "longrightarrow", "longleftarrow", "Longrightarrow",
  "implies", "impliedby", "iff",
  "infty", "partial", "nabla", "aleph", "hbar", "ell", "Re", "Im", "wp",
  "angle", "perp", "parallel", "triangle", "degree", "prime", "mid", "nmid",
  // 修饰与数学字体
  "hat", "widehat", "tilde", "widetilde", "bar", "overline", "underline",
  "vec", "overrightarrow", "overleftarrow", "dot", "ddot", "dddot",
  "acute", "grave", "check", "breve", "overbrace", "underbrace",
  "overset", "underset", "stackrel",
  "mathrm", "mathbf", "mathit", "mathsf", "mathtt", "mathcal", "mathbb",
  "mathfrak", "mathscr", "boldsymbol", "bm", "operatorname",
  "displaystyle", "textstyle", "scriptstyle", "scriptscriptstyle",
  // 排版与环境
  "begin", "end", "quad", "qquad", "enspace", "thinspace",
  "boxed", "cancel", "bcancel", "xcancel", "tag", "notag", "nonumber",
  "color", "textcolor", "colorbox", "phantom", "hphantom", "vphantom",
  "substack", "sideset",
]);

const DISPLAY_ENVS = new Set([
  "equation",
  "equation*",
  "align",
  "align*",
  "aligned",
  "gather",
  "gather*",
  "gathered",
  "multline",
  "multline*",
  "split",
  "cases",
  "rcases",
  "matrix",
  "pmatrix",
  "bmatrix",
  "Bmatrix",
  "vmatrix",
  "Vmatrix",
  "array",
  "CD",
]);

const WORD_LR_DELIMS = new Set([
  "backslash",
  "langle",
  "rangle",
  "lfloor",
  "rfloor",
  "lceil",
  "rceil",
  "lvert",
  "rvert",
  "lVert",
  "rVert",
  "uparrow",
  "downarrow",
  "updownarrow",
  "Uparrow",
  "Downarrow",
  "Updownarrow",
]);

const MAX_BARE_MATH_LEN = 2000;
const MAX_BARE_BLOCK_LINES = 80;

function isAsciiLetter(ch: string): boolean {
  const code = ch.charCodeAt(0);
  return (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a);
}

function isEscapedAt(src: string, idx: number): boolean {
  let backslashes = 0;
  for (let i = idx - 1; i >= 0 && src.charCodeAt(i) === 0x5c; i--) {
    backslashes++;
  }
  return backslashes % 2 === 1;
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

/**
 * 预处理 LaTeX 文本，仅在文本模式命令（\text{} / \textrm{} / \mbox{} 等）内部
 * 将未转义的下划线 `_` 自动转为 `\_`，同时保留嵌套数学子岛（$...$、\(...\)）、
 * 已转义符号（\_、\{、\}、\\）及数学模式下标原样不变。
 */
export function normalizeLatexForKatex(raw: string): string {
  if (!raw.includes("_") || !raw.includes("\\")) return raw;

  type Frame =
    | { kind: "text" | "math" }
    | { kind: "delim"; close: "$" | "$$" | "\\)" };

  const stack: Frame[] = [];
  const currentMode = (): "text" | "math" => {
    const top = stack[stack.length - 1];
    return top && top.kind === "text" ? "text" : "math";
  };

  let out = "";
  let i = 0;
  const len = raw.length;

  while (i < len) {
    const top = stack[stack.length - 1];

    // 文本模式中嵌套的数学定界符闭合检测
    if (top && top.kind === "delim") {
      if (top.close === "$$" && raw[i] === "$" && raw[i + 1] === "$") {
        out += "$$";
        stack.pop();
        i += 2;
        continue;
      }
      if (top.close === "$" && raw[i] === "$") {
        out += "$";
        stack.pop();
        i += 1;
        continue;
      }
      if (top.close === "\\)" && raw[i] === "\\" && raw[i + 1] === ")") {
        out += "\\)";
        stack.pop();
        i += 2;
        continue;
      }
    }

    const ch = raw[i];

    if (ch === "\\") {
      if (i + 1 >= len) {
        out += ch;
        i += 1;
        continue;
      }
      const next = raw[i + 1];
      if (isAsciiLetter(next)) {
        let j = i + 1;
        while (j < len && isAsciiLetter(raw[j])) j++;
        const cmd = raw.slice(i + 1, j);
        if (TEXT_MODE_CMDS.has(cmd)) {
          let k = j;
          while (k < len && (raw[k] === " " || raw[k] === "\t")) k++;
          if (k < len && raw[k] === "{") {
            out += raw.slice(i, k + 1);
            stack.push({ kind: "text" });
            i = k + 1;
            continue;
          }
        }
        out += raw.slice(i, j);
        i = j;
        continue;
      }
      // 文本模式内遇到嵌套 \( ... \) 切换回 math 上下文
      if (currentMode() === "text" && next === "(") {
        out += "\\(";
        stack.push({ kind: "delim", close: "\\)" });
        i += 2;
        continue;
      }
      // 成对消费转义字符（如 \\、\_、\{、\}、\$）避免误判
      out += ch + next;
      i += 2;
      continue;
    }

    if (ch === "$" && currentMode() === "text") {
      if (i + 1 < len && raw[i + 1] === "$") {
        out += "$$";
        stack.push({ kind: "delim", close: "$$" });
        i += 2;
      } else {
        out += "$";
        stack.push({ kind: "delim", close: "$" });
        i += 1;
      }
      continue;
    }

    if (ch === "{") {
      out += ch;
      stack.push({ kind: currentMode() });
      i += 1;
      continue;
    }

    if (ch === "}") {
      out += ch;
      if (top && top.kind !== "delim") {
        stack.pop();
      }
      i += 1;
      continue;
    }

    if (ch === "_" && currentMode() === "text") {
      out += "\\_";
      i += 1;
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}

/** 跳过一个花括号平衡组（假设 start 指向 `{`），返回右花括号之后的索引；未闭合返回 -1 */
function skipBraceGroup(src: string, start: number): number {
  if (src[start] !== "{") return -1;
  let depth = 1;
  let i = start + 1;
  while (i < src.length) {
    const ch = src[i];
    if (ch === "\\") {
      i += 2;
      continue;
    }
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return i + 1;
    }
    i++;
  }
  return -1;
}

/** 剥离文本/字体/颜色命令的花括号参数，返回外部表达式文本供启发式判断 */
function stripTextCommandBodies(raw: string): string {
  let out = "";
  let i = 0;
  const len = raw.length;
  while (i < len) {
    const ch = raw[i];
    if (ch === "\\") {
      if (i + 1 < len && isAsciiLetter(raw[i + 1])) {
        let j = i + 1;
        while (j < len && isAsciiLetter(raw[j])) j++;
        const cmd = raw.slice(i + 1, j);
        const argCount = STRIP_TEXT_CMD_ARGS[cmd];
        if (argCount) {
          let cursor = j;
          let strippedAny = false;
          for (let a = 0; a < argCount; a++) {
            let ws = cursor;
            while (ws < len && (raw[ws] === " " || raw[ws] === "\t")) ws++;
            if (ws < len && raw[ws] === "{") {
              const after = skipBraceGroup(raw, ws);
              if (after !== -1) {
                cursor = after;
                strippedAny = true;
                continue;
              }
            }
            break;
          }
          if (strippedAny) {
            out += "{}";
            i = cursor;
            continue;
          }
        }
        out += raw.slice(i, j);
        i = j;
        continue;
      }
      if (i + 1 < len) {
        out += ch + raw[i + 1];
        i += 2;
        continue;
      }
    }
    out += ch;
    i += 1;
  }
  return out;
}

/** 检测文本中是否存在未转义的 `$`、`\\(` 或 `\\[`（跳过 `\\` 与 `\$`） */
function hasExplicitMathDelim(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "\\") {
      if (i + 1 < s.length) {
        const next = s[i + 1];
        if (next === "(" || next === "[") return true;
        i += 1;
      }
      continue;
    }
    if (ch === "$") return true;
  }
  return false;
}

/**
 * 高精度启发式门禁：判断不带反斜杠的裸 `(...)` / `[...]` 内容是否像 LaTeX 数学公式。
 * 用于在 KaTeX 试渲染前过滤普通文本、正则、路径、URL、中英文说明性括号及嵌套显式公式。
 */
export function looksLikeBareLatexMath(raw: string): boolean {
  if (!raw || raw.length > MAX_BARE_MATH_LEN || !raw.trim() || !raw.includes("\\")) {
    return false;
  }
  if (/https?:\/\//i.test(raw)) return false;
  if (raw.includes("`") || raw.includes("](")) return false;
  if (/(?:^|[\s"'=(])[A-Za-z]:\\/.test(raw)) return false;
  if (/\\\\[A-Za-z0-9_.-]+\\/.test(raw)) return false;

  const outsideText = stripTextCommandBodies(raw);

  // 外层已包含显式数学定界符时拒绝吞并，让内层 $...$ / \(...\) 正常渲染
  if (hasExplicitMathDelim(outsideText)) return false;

  // \text{...} 之外出现中文或中文标点时视为中文说明性括号
  if (/[\u4e00-\u9fff，。；：、！？《》「」『』【】]/.test(outsideText)) {
    return false;
  }

  // 移除 LaTeX 命令名后检查是否存在多词英文散文或说明性连接词
  const outsideNoCmds = outsideText.replace(/\\[A-Za-z]+/g, " ");
  if (/\b[A-Za-z]{4,}\s+[A-Za-z]{3,}\b/.test(outsideNoCmds)) return false;
  if (/\b(?:note|see|where|when|here|with|from|for|that|this|use|using|like|such)\b/i.test(outsideNoCmds)) {
    return false;
  }
  if (/\b(?:e\.g\.|i\.e\.)/i.test(outsideNoCmds)) return false;

  let hasStrongMathCmd = false;
  let hasTextCmd = false;

  // 线性扫描命令名，避免将双反斜杠 `\\delta` 误识别为 `\delta`
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] !== "\\") continue;
    if (i + 1 >= raw.length) break;
    if (!isAsciiLetter(raw[i + 1])) {
      i += 1;
      continue;
    }
    let j = i + 1;
    while (j < raw.length && isAsciiLetter(raw[j])) j++;
    const cmd = raw.slice(i + 1, j);
    if (STRONG_LATEX_MATH_CMDS.has(cmd)) hasStrongMathCmd = true;
    if (TEXT_MODE_CMDS.has(cmd)) hasTextCmd = true;
    i = j - 1;
  }

  if (hasStrongMathCmd) return true;
  return hasTextCmd && /[=<>+\-*/^_]/.test(outsideText);
}

/**
 * 匹配 `\left` / `\right` 后的伸缩定界符，返回定界符之后的索引；未匹配返回 -1。
 */
function matchLeftRightDelim(src: string, afterCmdPos: number, limit: number): number {
  let pos = afterCmdPos;
  while (pos < limit && (src[pos] === " " || src[pos] === "\t")) pos++;
  if (pos >= limit) return -1;

  const ch = src[pos];
  if (
    ch === "." ||
    ch === "(" ||
    ch === ")" ||
    ch === "[" ||
    ch === "]" ||
    ch === "|" ||
    ch === "/"
  ) {
    return pos + 1;
  }
  if (ch === "\\" && pos + 1 < limit) {
    const next = src[pos + 1];
    if (next === "{" || next === "}" || next === "|") {
      return pos + 2;
    }
    if (isAsciiLetter(next)) {
      let j = pos + 1;
      while (j < limit && isAsciiLetter(src[j])) j++;
      const word = src.slice(pos + 1, j);
      if (WORD_LR_DELIMS.has(word)) return j;
    }
  }
  return -1;
}

/** 校验行内 `$` 定界符开闭资格（沿用 @vscode/markdown-it-katex 规则，防 $100 等误触发） */
function isValidInlineDollarDelim(src: string, pos: number): {
  canOpen: boolean;
  canClose: boolean;
} {
  const prevChar = src[pos - 1];
  const char = src[pos];
  const nextChar = src[pos + 1];
  if (char !== "$") return { canOpen: false, canClose: false };

  const canOpen =
    prevChar !== "$" &&
    !isEscapedAt(src, pos) &&
    (prevChar === undefined || /^\s$/u.test(prevChar) || !/^[\w\d]$/u.test(prevChar));
  const canClose =
    nextChar !== "$" &&
    (nextChar === undefined || /^\s$/u.test(nextChar) || !/^[\w\d]$/u.test(nextChar));
  return { canOpen, canClose };
}

/** 校验单行内是否仅含平衡的未转义 `[` / `]`（跳过 `\\`、`\[`、`\]`） */
function hasBalancedSquareBrackets(s: string): boolean {
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "\\") {
      i += 1;
      continue;
    }
    if (ch === "[") depth++;
    else if (ch === "]") {
      depth--;
      if (depth < 0) return false;
    }
  }
  return depth === 0;
}

function tryRenderStrict(latex: string, displayMode: boolean): string | null {
  try {
    return katex.renderToString(latex, {
      displayMode,
      throwOnError: true,
      strict: "ignore",
    });
  } catch {
    return null;
  }
}

/* ============================ 块级解析规则 ============================ */

function parseDollarBlock(
  state: StateBlock,
  startLine: number,
  endLine: number,
  silent: boolean,
): boolean {
  const startPos = state.bMarks[startLine] + state.tShift[startLine];
  const startMax = state.eMarks[startLine];
  if (startPos + 2 > startMax) return false;
  if (state.src.slice(startPos, startPos + 2) !== "$$") return false;

  let firstLine = state.src.slice(startPos + 2, startMax);
  const firstTrimEnd = firstLine.trimEnd();
  const endIndexes = [...firstTrimEnd.matchAll(/\$\$/g)];
  let found = false;

  if (endIndexes.length === 1 && endIndexes[0].index === firstTrimEnd.length - 2) {
    firstLine = firstTrimEnd.slice(0, -2).trim();
    found = true;
  } else if (endIndexes.length > 0) {
    // 同一行含多组 $$ 或 `$$a$$ 后续文本`，交给行内规则处理
    return false;
  }

  if (silent) return true;

  let lastLine = "";
  let next = startLine;
  while (!found) {
    next++;
    if (next >= endLine) break;
    const pos = state.bMarks[next] + state.tShift[next];
    const max = state.eMarks[next];
    if (pos < max && state.tShift[next] < state.blkIndent) break;
    const line = state.src.slice(pos, max);
    const trimmed = line.trim();
    if (trimmed.endsWith("$$") && !isEscapedAt(line, line.lastIndexOf("$$"))) {
      const lastPos = line.lastIndexOf("$$");
      lastLine = line.slice(0, lastPos);
      found = true;
    }
  }

  if (!found) return false;

  const content =
    (firstLine && firstLine.trim() ? firstLine + "\n" : "") +
    state.getLines(startLine + 1, next, state.tShift[startLine], true) +
    (lastLine && lastLine.trim() ? lastLine : "");

  state.line = next + 1;
  const token = state.push("math_block", "math", 0);
  token.block = true;
  token.markup = "$$";
  token.content = normalizeLatexForKatex(content.trim());
  token.map = [startLine, state.line];
  return true;
}

function findUnescapedCloseBracket(line: string, fromIdx: number): number {
  for (let i = fromIdx; i < line.length - 1; i++) {
    if (line[i] === "\\" && line[i + 1] === "]" && !isEscapedAt(line, i)) {
      return i;
    }
  }
  return -1;
}

function parseEscapedBracketBlock(
  state: StateBlock,
  startLine: number,
  endLine: number,
  silent: boolean,
): boolean {
  const startPos = state.bMarks[startLine] + state.tShift[startLine];
  const startMax = state.eMarks[startLine];
  if (startPos + 2 > startMax) return false;
  if (state.src.slice(startPos, startPos + 2) !== "\\[") return false;

  const firstRest = state.src.slice(startPos + 2, startMax);
  const inlineClose = findUnescapedCloseBracket(firstRest, 0);
  if (inlineClose >= 0) {
    // 若闭合 `\]` 后还有非空文本，交由行内规则处理
    if (firstRest.slice(inlineClose + 2).trim().length > 0) return false;
    const inner = firstRest.slice(0, inlineClose).trim();
    if (!inner) return false;
    if (silent) return true;
    state.line = startLine + 1;
    const token = state.push("math_block", "math", 0);
    token.block = true;
    token.markup = "\\[";
    token.content = normalizeLatexForKatex(inner);
    token.map = [startLine, state.line];
    return true;
  }

  let next = startLine + 1;
  let found = false;
  let lastLine = "";
  while (next < endLine) {
    const pos = state.bMarks[next] + state.tShift[next];
    const max = state.eMarks[next];
    if (pos < max && state.tShift[next] < state.blkIndent) break;
    const line = state.src.slice(pos, max);
    const closeIdx = findUnescapedCloseBracket(line, 0);
    if (closeIdx >= 0 && line.slice(closeIdx + 2).trim().length === 0) {
      lastLine = line.slice(0, closeIdx);
      found = true;
      break;
    }
    next++;
  }

  if (!found) return false;
  if (silent) return true;

  const content =
    (firstRest.trim() ? firstRest + "\n" : "") +
    state.getLines(startLine + 1, next, state.tShift[startLine], true) +
    (lastLine.trim() ? lastLine : "");

  state.line = next + 1;
  const token = state.push("math_block", "math", 0);
  token.block = true;
  token.markup = "\\[";
  token.content = normalizeLatexForKatex(content.trim());
  token.map = [startLine, state.line];
  return true;
}

function parseBeginEnvBlock(
  state: StateBlock,
  startLine: number,
  endLine: number,
  silent: boolean,
): boolean {
  const startPos = state.bMarks[startLine] + state.tShift[startLine];
  const startMax = state.eMarks[startLine];
  const firstLine = state.src.slice(startPos, startMax);
  const beginMatch = firstLine.match(/^\\begin\s*\{([A-Za-z*]+)\}/);
  if (!beginMatch || !DISPLAY_ENVS.has(beginMatch[1])) return false;

  const stack: string[] = [];
  let next = startLine;
  let found = false;
  let lastLine = "";
  const envRe = /(\\begin|\\end)\s*\{([A-Za-z*]+)\}/g;

  outer: for (; next < endLine; next++) {
    const pos = state.bMarks[next] + state.tShift[next];
    const max = state.eMarks[next];
    if (next > startLine && pos < max && state.tShift[next] < state.blkIndent) break;
    const line = state.src.slice(pos, max);
    envRe.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = envRe.exec(line)) !== null) {
      if (isEscapedAt(line, m.index)) continue;
      if (m[1] === "\\begin") {
        stack.push(m[2]);
      } else {
        if (stack.length > 0 && stack[stack.length - 1] === m[2]) {
          stack.pop();
        } else {
          return false;
        }
        if (stack.length === 0) {
          if (line.slice(m.index + m[0].length).trim().length > 0) {
            return false;
          }
          lastLine = line;
          found = true;
          break outer;
        }
      }
    }
  }

  if (!found) return false;
  if (silent) return true;

  const content =
    next === startLine
      ? lastLine.trim()
      : (state.getLines(startLine, next, state.tShift[startLine], true) + lastLine).trim();

  state.line = next + 1;
  const token = state.push("math_block", "math", 0);
  token.block = true;
  token.markup = "\\begin";
  token.content = normalizeLatexForKatex(content);
  token.map = [startLine, state.line];
  return true;
}

function parseBareBracketBlock(
  state: StateBlock,
  startLine: number,
  endLine: number,
  silent: boolean,
): boolean {
  const startPos = state.bMarks[startLine] + state.tShift[startLine];
  const startMax = state.eMarks[startLine];
  const firstTrimmed = state.src.slice(startPos, startMax).trim();

  // 情况 1：多行独立 `[` ... `]`
  if (firstTrimmed === "[") {
    const limit = Math.min(endLine, startLine + MAX_BARE_BLOCK_LINES);
    let next = startLine + 1;
    let found = false;
    while (next < limit) {
      const pos = state.bMarks[next] + state.tShift[next];
      const max = state.eMarks[next];
      if (pos < max && state.tShift[next] < state.blkIndent) break;
      const lineTrimmed = state.src.slice(pos, max).trim();
      if (/^(`{3,}|~{3,})/.test(lineTrimmed)) break;
      if (lineTrimmed === "]") {
        found = true;
        break;
      }
      next++;
    }
    if (!found || next === startLine + 1) return false;

    const rawInner = state.getLines(startLine + 1, next, state.tShift[startLine], true).trim();
    if (!looksLikeBareLatexMath(rawInner)) return false;

    const normalized = normalizeLatexForKatex(rawInner);
    const renderedHtml = tryRenderStrict(normalized, true);
    if (renderedHtml === null) return false;

    if (silent) return true;
    state.line = next + 1;
    const token = state.push("math_block", "math", 0);
    token.block = true;
    token.markup = "[";
    token.content = normalized;
    token.meta = { renderedHtml };
    token.map = [startLine, state.line];
    return true;
  }

  // 情况 2：单行独立 `[ ... ]`
  if (
    firstTrimmed.length >= 4 &&
    firstTrimmed.startsWith("[") &&
    firstTrimmed.endsWith("]")
  ) {
    if (
      /^\[\^/.test(firstTrimmed) ||
      /^\[!/.test(firstTrimmed) ||
      /^\[\[/.test(firstTrimmed) ||
      /^\[[ xX]\]/.test(firstTrimmed)
    ) {
      return false;
    }
    if (
      firstTrimmed.includes("](") ||
      firstTrimmed.includes("]:") ||
      firstTrimmed.includes("][")
    ) {
      return false;
    }
    const rawInner = firstTrimmed.slice(1, -1).trim();
    if (!hasBalancedSquareBrackets(rawInner) || !looksLikeBareLatexMath(rawInner)) {
      return false;
    }
    const normalized = normalizeLatexForKatex(rawInner);
    const renderedHtml = tryRenderStrict(normalized, true);
    if (renderedHtml === null) return false;

    if (silent) return true;
    state.line = startLine + 1;
    const token = state.push("math_block", "math", 0);
    token.block = true;
    token.markup = "[";
    token.content = normalized;
    token.meta = { renderedHtml };
    token.map = [startLine, state.line];
    return true;
  }

  return false;
}

function parseMathBlock(
  state: StateBlock,
  startLine: number,
  endLine: number,
  silent: boolean,
): boolean {
  if (state.sCount[startLine] - state.blkIndent >= 4) return false;
  return (
    parseDollarBlock(state, startLine, endLine, silent) ||
    parseEscapedBracketBlock(state, startLine, endLine, silent) ||
    parseBeginEnvBlock(state, startLine, endLine, silent) ||
    parseBareBracketBlock(state, startLine, endLine, silent)
  );
}

/* ============================ 行内解析规则 ============================ */

/**
 * 与 markdown-it@14.1.0 rules_inline/text.mjs 保持完全一致，
 * 仅额外将 `(` (0x28) 加入终止符，确保 bare `(...)` 公式规则能在中文/标点后触发。
 */
function isTerminatorCharWithParen(ch: number): boolean {
  switch (ch) {
    case 0x0a /* \n */:
    case 0x21 /* ! */:
    case 0x23 /* # */:
    case 0x24 /* $ */:
    case 0x25 /* % */:
    case 0x26 /* & */:
    case 0x28 /* ( */:
    case 0x2a /* * */:
    case 0x2b /* + */:
    case 0x2d /* - */:
    case 0x3a /* : */:
    case 0x3c /* < */:
    case 0x3d /* = */:
    case 0x3e /* > */:
    case 0x40 /* @ */:
    case 0x5b /* [ */:
    case 0x5c /* \ */:
    case 0x5d /* ] */:
    case 0x5e /* ^ */:
    case 0x5f /* _ */:
    case 0x60 /* ` */:
    case 0x7b /* { */:
    case 0x7d /* } */:
    case 0x7e /* ~ */:
      return true;
    default:
      return false;
  }
}

function textRuleWithParen(state: StateInline, silent: boolean): boolean {
  let pos = state.pos;
  while (pos < state.posMax && !isTerminatorCharWithParen(state.src.charCodeAt(pos))) {
    pos++;
  }
  if (pos === state.pos) return false;
  if (!silent) {
    state.pending += state.src.slice(state.pos, pos);
  }
  state.pos = pos;
  return true;
}

function mathInlineDollar(state: StateInline, silent: boolean): boolean {
  const src = state.src;
  const startPos = state.pos;
  if (src.charCodeAt(startPos) !== 0x24 /* $ */) return false;

  const lastToken = state.tokens.at(-1);
  if (lastToken?.type === "html_inline" && /^<\w+.+[^/]>$/.test(lastToken.content)) {
    return false;
  }

  // 1. 行内 `$$...$$`（如表格单元格内）
  if (src.charCodeAt(startPos + 1) === 0x24) {
    if (
      src[startPos - 1] === "$" ||
      isEscapedAt(src, startPos) ||
      src[startPos + 2] === "$"
    ) {
      return false;
    }
    const contentStart = startPos + 2;
    let match = contentStart;
    while ((match = src.indexOf("$$", match)) !== -1 && match < state.posMax) {
      if (!isEscapedAt(src, match) && src[match + 2] !== "$") {
        break;
      }
      match += 2;
    }
    if (match === -1 || match >= state.posMax || match === contentStart) {
      return false;
    }
    const inner = src.slice(contentStart, match);
    if (!silent) {
      const token = state.push("math_inline", "math", 0);
      token.markup = "$$";
      token.content = normalizeLatexForKatex(inner);
      token.meta = { displayMode: true };
    }
    state.pos = match + 2;
    return true;
  }

  // 2. 行内 `$...$`
  const openDelim = isValidInlineDollarDelim(src, startPos);
  if (!openDelim.canOpen) {
    if (!silent) state.pending += "$";
    state.pos = startPos + 1;
    return true;
  }

  const start = startPos + 1;
  let match = start;
  while ((match = src.indexOf("$", match)) !== -1 && match < state.posMax) {
    if (!isEscapedAt(src, match)) break;
    match += 1;
  }

  if (match === -1 || match >= state.posMax) {
    if (!silent) state.pending += "$";
    state.pos = start;
    return true;
  }

  if (match - start === 0) {
    if (!silent) state.pending += "$$";
    state.pos = start + 1;
    return true;
  }

  const closeDelim = isValidInlineDollarDelim(src, match);
  if (!closeDelim.canClose) {
    if (!silent) state.pending += "$";
    state.pos = start;
    return true;
  }

  if (!silent) {
    const token = state.push("math_inline", "math", 0);
    token.markup = "$";
    token.content = normalizeLatexForKatex(src.slice(start, match));
    token.meta = { displayMode: false };
  }
  state.pos = match + 1;
  return true;
}

function mathInlineLatexDelim(state: StateInline, silent: boolean): boolean {
  const src = state.src;
  const pos = state.pos;
  if (pos + 3 >= state.posMax || src.charCodeAt(pos) !== 0x5c /* \ */) return false;
  if (isEscapedAt(src, pos)) return false;

  const opener = src[pos + 1];
  if (opener !== "(" && opener !== "[") return false;

  const isDisplay = opener === "[";
  const closeChar = isDisplay ? "]" : ")";
  const contentStart = pos + 2;

  let i = contentStart;
  let closeIdx = -1;
  while (i < state.posMax) {
    if (src[i] === "\\" && i + 1 < state.posMax) {
      if (src[i + 1] === closeChar) {
        closeIdx = i;
        break;
      }
      // 跳过双反斜杠及任意单字符转义（避免 `\\)` 被误判为闭合）
      i += 2;
      continue;
    }
    i += 1;
  }

  if (closeIdx < 0) return false;
  const inner = src.slice(contentStart, closeIdx);
  if (!inner.trim()) return false;

  if (!silent) {
    const token = state.push("math_inline", "math", 0);
    token.markup = isDisplay ? "\\[" : "\\(";
    token.content = normalizeLatexForKatex(inner);
    token.meta = { displayMode: isDisplay };
  }
  state.pos = closeIdx + 2;
  return true;
}

function mathInlineBareParen(state: StateInline, silent: boolean): boolean {
  const src = state.src;
  const pos = state.pos;
  if (src.charCodeAt(pos) !== 0x28 /* ( */) return false;

  // 前导字符保护：跳过函数调用 fn(\alpha)、URL、路径以及 `\\(` 转义反斜杠
  if (pos > 0) {
    const prev = src[pos - 1];
    if (/[A-Za-z0-9_/\]\\]/.test(prev)) return false;
  }

  const limit = state.posMax;
  let i = pos + 1;
  let parenDepth = 1;
  let braceDepth = 0;
  let leftDepth = 0;
  let hasBackslash = false;
  let closePos = -1;

  while (i < limit) {
    const ch = src[i];
    if (ch === "\n") return false;

    if (ch === "\\") {
      hasBackslash = true;
      if (i + 1 >= limit) return false;

      // 识别 \left<delim> 与 \right<delim>，防止 \left( ... \right) 与半开区间 \left[0,1\right) 提前闭合
      if (
        src.startsWith("left", i + 1) &&
        (i + 5 >= limit || !isAsciiLetter(src[i + 5]))
      ) {
        const afterDelim = matchLeftRightDelim(src, i + 5, limit);
        if (afterDelim > 0) {
          leftDepth++;
          i = afterDelim;
          continue;
        }
      }
      if (
        src.startsWith("right", i + 1) &&
        (i + 6 >= limit || !isAsciiLetter(src[i + 6]))
      ) {
        const afterDelim = matchLeftRightDelim(src, i + 6, limit);
        if (afterDelim > 0) {
          if (leftDepth > 0) leftDepth--;
          i = afterDelim;
          continue;
        }
      }

      const next = src[i + 1];
      if (
        next === "\\" ||
        next === "(" ||
        next === ")" ||
        next === "{" ||
        next === "}"
      ) {
        i += 2;
        continue;
      }
      i += 1;
      continue;
    }

    if (ch === "{") {
      braceDepth++;
      i += 1;
      continue;
    }
    if (ch === "}") {
      if (braceDepth > 0) braceDepth--;
      i += 1;
      continue;
    }
    if (ch === "(" && braceDepth === 0) {
      parenDepth++;
      i += 1;
      continue;
    }
    if (ch === ")" && braceDepth === 0) {
      parenDepth--;
      if (parenDepth === 0) {
        closePos = i;
        break;
      }
      i += 1;
      continue;
    }
    i += 1;
  }

  if (closePos < 0 || !hasBackslash) return false;
  const rawInner = src.slice(pos + 1, closePos);
  if (!looksLikeBareLatexMath(rawInner)) return false;

  const normalized = normalizeLatexForKatex(rawInner);
  const renderedHtml = tryRenderStrict(normalized, false);
  if (renderedHtml === null) return false;

  if (!silent) {
    const token = state.push("math_inline", "math", 0);
    token.markup = "(";
    token.content = normalized;
    token.meta = { displayMode: false, renderedHtml };
  }
  state.pos = closePos + 1;
  return true;
}

/**
 * 为 markdown-it 注册增强版 KaTeX 数学公式支持：
 * - 标准 `$...$` / `$$...$$`
 * - LaTeX 定界符 `\(...\)` / `\[...\]`
 * - 顶层显示环境 `\begin{equation|align|aligned|cases|...}...\end{...}`
 * - 裸括号 `(...)` / `[...]`（经启发式过滤 + KaTeX 严格试渲染，零误判、零红字报错）
 * - `\text{var_name}` 等文本模式命令内未转义下划线自动兼容
 */
export function mathPlugin(md: MarkdownIt, options: MathPluginOptions = {}): void {
  const throwOnError = options.throwOnError ?? false;
  const errorColor = options.errorColor ?? "#cf222e";

  const renderLatex = (latex: string, displayMode: boolean): string => {
    const normalized = normalizeLatexForKatex(latex);
    const katexOpts: KatexOptions = {
      displayMode,
      throwOnError,
      errorColor,
      strict: "ignore",
    };
    try {
      return katex.renderToString(normalized, katexOpts);
    } catch (error) {
      return `<span class="katex-error" title="${escapeHtml(latex)}">${escapeHtml(String(error))}</span>`;
    }
  };

  md.block.ruler.before("fence", "math_block", parseMathBlock, {
    alt: ["paragraph", "reference", "blockquote", "list"],
  });

  md.inline.ruler.at("text", textRuleWithParen);
  md.inline.ruler.before("escape", "math_inline_bare_paren", mathInlineBareParen);
  md.inline.ruler.before("math_inline_bare_paren", "math_inline_latex_delim", mathInlineLatexDelim);
  md.inline.ruler.before("math_inline_latex_delim", "math_inline_dollar", mathInlineDollar);

  md.renderer.rules.math_inline = (tokens, idx) => {
    const token = tokens[idx];
    const meta = token.meta as { displayMode?: boolean; renderedHtml?: string } | undefined;
    if (meta?.renderedHtml) return meta.renderedHtml;
    return renderLatex(token.content, Boolean(meta?.displayMode));
  };

  md.renderer.rules.math_block = (tokens, idx) => {
    const token = tokens[idx];
    const meta = token.meta as { renderedHtml?: string } | undefined;
    const line = token.attrGet("data-line");
    const lineAttr = line != null ? ` data-line="${escapeHtml(line)}"` : "";
    const html = meta?.renderedHtml ?? renderLatex(token.content, true);
    return `<div class="katex-block"${lineAttr}>${html}</div>\n`;
  };
}
