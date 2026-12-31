import { writable, get } from "svelte/store";

export type PersonaAudienceId =
  | "student"
  | "elder"
  | "women"
  | "men"
  | "family"
  | "creator";

export type PersonaStudioTab = "templates" | "modes" | "tracker" | "advisor";

export interface PersonaStudioState {
  tab: PersonaStudioTab;
  audience?: PersonaAudienceId;
}

export const personaStudioState = writable<PersonaStudioState | null>(null);

export function openPersonaStudio(
  tab: PersonaStudioTab = "templates",
  audience?: PersonaAudienceId,
): void {
  personaStudioState.set({ tab, audience });
}

export function closePersonaStudio(): void {
  personaStudioState.set(null);
}

// ── 长辈关怀大字护眼模式（不污染用户原本保存的 themePrefs） ──
export const elderCareMode = writable<boolean>(false);
export const elderFontSize = writable<number>(24);

function syncElderDom(on: boolean, px: number) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.dataset.elderCare = on ? "true" : "false";
  root.style.setProperty("--elder-font-size", `${Math.max(20, Math.min(32, Math.round(px)))}px`);
}

export function setElderCareMode(on: boolean): void {
  elderCareMode.set(on);
  syncElderDom(on, get(elderFontSize));
}

export function toggleElderCareMode(): boolean {
  const next = !get(elderCareMode);
  setElderCareMode(next);
  return next;
}

export function setElderFontSize(px: number): void {
  const clamped = Math.max(20, Math.min(32, Math.round(px)));
  elderFontSize.set(clamped);
  syncElderDom(get(elderCareMode), clamped);
}

// ── 初高中主动回忆挖空背诵遮罩（基于 ==考点== 语法，零破坏原文档） ──
export interface ClozeModeState {
  active: boolean;
  revealedCount: number;
  totalCount: number;
  revealAll: boolean;
}

export const clozeMode = writable<ClozeModeState>({
  active: false,
  revealedCount: 0,
  totalCount: 0,
  revealAll: false,
});

export function setClozeActive(active: boolean): void {
  clozeMode.update((s) => ({
    ...s,
    active,
    revealAll: false,
    revealedCount: active ? 0 : s.revealedCount,
  }));
}

export function toggleClozeMode(): boolean {
  const next = !get(clozeMode).active;
  setClozeActive(next);
  return next;
}

export function setClozeRevealAll(revealAll: boolean): void {
  clozeMode.update((s) => ({
    ...s,
    revealAll,
    revealedCount: revealAll ? s.totalCount : 0,
  }));
}

export function updateClozeCounts(revealedCount: number, totalCount: number): void {
  clozeMode.update((s) =>
    s.revealedCount === revealedCount && s.totalCount === totalCount
      ? s
      : { ...s, revealedCount, totalCount },
  );
}

// ── 课堂 / 番茄专注倒计时（单模块定时器，避免泄漏） ──
export interface FocusTimerState {
  running: boolean;
  secondsLeft: number;
  totalSeconds: number;
  label: string;
  completedCount: number;
}

export const focusTimer = writable<FocusTimerState>({
  running: false,
  secondsLeft: 25 * 60,
  totalSeconds: 25 * 60,
  label: "25m 番茄",
  completedCount: 0,
});

let _timerHandle: ReturnType<typeof setInterval> | null = null;

function clearTimerHandle() {
  if (_timerHandle !== null) {
    clearInterval(_timerHandle);
    _timerHandle = null;
  }
}

function tickFocusTimer() {
  focusTimer.update((s) => {
    if (!s.running) {
      clearTimerHandle();
      return s;
    }
    if (s.secondsLeft <= 1) {
      clearTimerHandle();
      return {
        ...s,
        running: false,
        secondsLeft: 0,
        completedCount: s.completedCount + 1,
      };
    }
    return { ...s, secondsLeft: s.secondsLeft - 1 };
  });
}

export function startFocusTimer(minutes: number, label?: string): void {
  clearTimerHandle();
  const secs = Math.max(60, Math.round(minutes * 60));
  focusTimer.update((s) => ({
    ...s,
    running: true,
    secondsLeft: secs,
    totalSeconds: secs,
    label: label || `${minutes}m 专注`,
  }));
  _timerHandle = setInterval(tickFocusTimer, 1000);
}

export function toggleFocusTimer(): void {
  const cur = get(focusTimer);
  if (cur.running) {
    clearTimerHandle();
    focusTimer.update((s) => ({ ...s, running: false }));
  } else {
    const startSecs = cur.secondsLeft > 0 ? cur.secondsLeft : cur.totalSeconds;
    focusTimer.update((s) => ({ ...s, running: true, secondsLeft: startSecs }));
    clearTimerHandle();
    _timerHandle = setInterval(tickFocusTimer, 1000);
  }
}

export function stopFocusTimer(): void {
  clearTimerHandle();
  focusTimer.update((s) => ({
    ...s,
    running: false,
    secondsLeft: s.totalSeconds,
  }));
}

export function formatTimerSeconds(totalSecs: number): string {
  const s = Math.max(0, Math.floor(totalSecs));
  const mm = String(Math.floor(s / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return `${mm}:${ss}`;
}
