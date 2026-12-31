import { writable, get } from "svelte/store";

export interface TtsSegment {
  index: number;
  text: string;
  domBlockIndex: number;
}

export interface TtsState {
  supported: boolean;
  playing: boolean;
  paused: boolean;
  rate: number;
  voiceURI: string;
  currentSegment: number;
  totalSegments: number;
  activeDomBlock: number;
}

function isSpeechSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "speechSynthesis" in window &&
    typeof SpeechSynthesisUtterance !== "undefined"
  );
}

export const ttsState = writable<TtsState>({
  supported: isSpeechSupported(),
  playing: false,
  paused: false,
  rate: 1.0,
  voiceURI: "",
  currentSegment: 0,
  totalSegments: 0,
  activeDomBlock: -1,
});

const LATEX_WORDS: [RegExp, string][] = [
  [/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, "$1 除以 $2"],
  [/\\sqrt\{([^{}]+)\}/g, "根号 $1"],
  [/\\Delta/g, "Delta "],
  [/\\alpha/g, "alpha "],
  [/\\beta/g, "beta "],
  [/\\gamma/g, "gamma "],
  [/\\theta/g, "theta "],
  [/\\pi/g, "pi "],
  [/\\sum/g, "求和 "],
  [/\\max/g, "最大值 "],
  [/\\min/g, "最小值 "],
  [/\\times/g, " 乘以 "],
  [/\\cdot/g, " 乘以 "],
  [/\\leq|\\le/g, " 小于等于 "],
  [/\\geq|\\ge/g, " 大于等于 "],
  [/\\neq|\\ne/g, " 不等于 "],
  [/\\approx/g, " 约等于 "],
  [/\\text\{([^{}]+)\}/g, "$1"],
  [/\\mathrm\{([^{}]+)\}/g, "$1"],
  [/\\left|\\right/g, ""],
];

/** 清洗 Markdown / LaTeX 符号为适合语音朗读的自然文本 */
export function cleanTextForSpeech(raw: string): string {
  if (!raw) return "";
  let s = raw
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\[\[([^|\]]+)\|([^\]]+)\]\]/g, "$2")
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/==([\s\S]*?)==/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/`([^`]+)`/g, "$1");

  for (const [re, rep] of LATEX_WORDS) {
    s = s.replace(re, rep);
  }
  s = s
    .replace(/\$\$/g, " ")
    .replace(/\$/g, " ")
    .replace(/\\[()[\]]/g, " ")
    .replace(/\\[A-Za-z]+/g, " ")
    .replace(/[{}_^#>*~|]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return s;
}

function splitLongText(text: string, maxLen = 180): string[] {
  const clean = text.trim();
  if (!clean) return [];
  if (clean.length <= maxLen) return [clean];
  const parts = clean.split(/(?<=[。！？；.!?;])/);
  const out: string[] = [];
  let buf = "";
  for (const p of parts) {
    const t = p.trim();
    if (!t) continue;
    if (buf.length > 0 && buf.length + t.length > maxLen) {
      out.push(buf);
      buf = t;
    } else {
      buf += (buf ? " " : "") + t;
    }
  }
  if (buf) out.push(buf);
  return out;
}

/** 纯函数：从 Markdown 提取可朗读句段（忽略 Frontmatter 与代码块），供单元测试直接验证 */
export function extractSpeakableFromMarkdown(md: string): string[] {
  if (!md) return [];
  const norm = md
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/^---\n[\s\S]*?\n---\n?/, "");
  const out: string[] = [];
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;

  for (const rawLine of norm.split("\n")) {
    const trim = rawLine.trim();
    if (inFence) {
      if (new RegExp(`^${fenceChar}{${fenceLen},}\\s*$`).test(trim)) {
        inFence = false;
      }
      continue;
    }
    const fm = rawLine.match(/^\s*(`{3,}|~{3,})/);
    if (fm) {
      inFence = true;
      fenceChar = fm[1][0];
      fenceLen = fm[1].length;
      continue;
    }
    if (!trim || /^(-{3,}|\*{3,}|_{3,})$/.test(trim) || /^<!--.*-->$/.test(trim)) {
      continue;
    }
    if (/^\|[-:\s|]+\|$/.test(trim)) continue;
    const cleaned = cleanTextForSpeech(trim.replace(/^\s*(?:[-*+]|\d+\.)\s+(?:\[[ xX]\]\s+)?/, ""));
    if (!cleaned) continue;
    out.push(...splitLongText(cleaned, 180));
  }
  return out;
}

/** 从已渲染的 prose 容器提取可朗读段落，并标记 data-tts-block 以实现逐段同步高亮 */
export function extractSpeakableFromContainer(container: HTMLElement): TtsSegment[] {
  const segments: TtsSegment[] = [];
  container.querySelectorAll("[data-tts-block]").forEach((el) => el.removeAttribute("data-tts-block"));
  const blocks = container.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6, p, li, blockquote");
  let domIdx = 0;

  blocks.forEach((el) => {
    if (
      el.closest(".code-block") ||
      el.closest(".mermaid") ||
      el.closest("details.frontmatter") ||
      el.closest(".footnotes")
    ) {
      return;
    }
    // 跳过已被外层 blockquote 包含的内部 p，避免重复朗读
    if (el.tagName === "P" && el.parentElement?.tagName === "BLOCKQUOTE") return;
    if (el.tagName === "P" && el.parentElement?.tagName === "LI") return;
    const raw = el.textContent ?? "";
    const cleaned = cleanTextForSpeech(raw);
    if (!cleaned) return;
    const currentDom = domIdx++;
    el.setAttribute("data-tts-block", String(currentDom));
    for (const chunk of splitLongText(cleaned, 180)) {
      segments.push({
        index: segments.length,
        text: chunk,
        domBlockIndex: currentDom,
      });
    }
  });

  return segments;
}

let _queue: TtsSegment[] = [];
let _cursor = 0;
let _stoppedByUser = true;
let _runToken = 0;

export function listAvailableVoices(): SpeechSynthesisVoice[] {
  if (!isSpeechSupported()) return [];
  const voices = window.speechSynthesis.getVoices();
  return [...voices].sort((a, b) => {
    const aZh = /^zh/i.test(a.lang) ? 0 : 1;
    const bZh = /^zh/i.test(b.lang) ? 0 : 1;
    if (aZh !== bZh) return aZh - bZh;
    return a.name.localeCompare(b.name);
  });
}

function speakCurrent(token: number) {
  if (!isSpeechSupported() || token !== _runToken || _stoppedByUser) return;
  if (_cursor < 0 || _cursor >= _queue.length) {
    stopTts();
    return;
  }
  const seg = _queue[_cursor];
  const st = get(ttsState);
  const utter = new SpeechSynthesisUtterance(seg.text);
  utter.rate = st.rate;
  utter.lang = /[\u4e00-\u9fff]/.test(seg.text) ? "zh-CN" : "en-US";
  if (st.voiceURI) {
    const found = window.speechSynthesis.getVoices().find((v) => v.voiceURI === st.voiceURI);
    if (found) utter.voice = found;
  }

  ttsState.update((s) => ({
    ...s,
    playing: true,
    paused: false,
    currentSegment: _cursor,
    totalSegments: _queue.length,
    activeDomBlock: seg.domBlockIndex,
  }));

  utter.onend = () => {
    if (token !== _runToken || _stoppedByUser) return;
    _cursor++;
    speakCurrent(token);
  };
  utter.onerror = () => {
    if (token !== _runToken || _stoppedByUser) return;
    _cursor++;
    speakCurrent(token);
  };

  window.speechSynthesis.speak(utter);
}

export function startTtsForContainer(
  container: HTMLElement | null,
  opts?: { rate?: number; voiceURI?: string },
): boolean {
  if (!isSpeechSupported() || !container) return false;
  const segs = extractSpeakableFromContainer(container);
  if (segs.length === 0) return false;
  stopTts();
  _runToken++;
  const token = _runToken;
  _stoppedByUser = false;
  _queue = segs;
  _cursor = 0;
  ttsState.update((s) => ({
    ...s,
    supported: true,
    rate: opts?.rate ?? s.rate,
    voiceURI: opts?.voiceURI ?? s.voiceURI,
    totalSegments: segs.length,
    currentSegment: 0,
  }));
  speakCurrent(token);
  return true;
}

export function pauseOrResumeTts(): void {
  if (!isSpeechSupported()) return;
  const st = get(ttsState);
  if (!st.playing && !st.paused) return;
  if (st.paused) {
    window.speechSynthesis.resume();
    ttsState.update((s) => ({ ...s, playing: true, paused: false }));
  } else {
    window.speechSynthesis.pause();
    ttsState.update((s) => ({ ...s, playing: false, paused: true }));
  }
}

export function stepTts(delta: number): void {
  if (!isSpeechSupported() || _queue.length === 0) return;
  _runToken++;
  const token = _runToken;
  window.speechSynthesis.cancel();
  _cursor = Math.max(0, Math.min(_queue.length - 1, _cursor + delta));
  _stoppedByUser = false;
  speakCurrent(token);
}

export function setTtsRate(rate: number): void {
  const clamped = Math.max(0.6, Math.min(2.0, Number(rate.toFixed(2))));
  ttsState.update((s) => ({ ...s, rate: clamped }));
  if (get(ttsState).playing && _queue.length > 0) {
    stepTts(0);
  }
}

export function setTtsVoice(voiceURI: string): void {
  ttsState.update((s) => ({ ...s, voiceURI }));
}

export function stopTts(): void {
  _stoppedByUser = true;
  _runToken++;
  _queue = [];
  _cursor = 0;
  if (isSpeechSupported()) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      /* ignore */
    }
  }
  ttsState.update((s) => ({
    ...s,
    playing: false,
    paused: false,
    currentSegment: 0,
    totalSegments: 0,
    activeDomBlock: -1,
  }));
}
