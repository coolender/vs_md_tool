import { writable } from "svelte/store";

export interface NavEntry {
  tabId: string;
  path: string | null;
  headingId?: string | null;
}

const MAX_HISTORY = 50;
let stack: NavEntry[] = [];
let idx = -1;
let restoring = false;

export const canGoBack = writable(false);
export const canGoForward = writable(false);

function syncFlags() {
  canGoBack.set(idx > 0);
  canGoForward.set(idx >= 0 && idx < stack.length - 1);
}

export function isRestoringNav(): boolean {
  return restoring;
}

/** 记录一条导航位置（忽略与栈顶相同的条目，及前进/后退恢复期间触发的跳转） */
export function recordNav(entry: NavEntry): void {
  if (restoring || !entry.tabId) return;
  const top = idx >= 0 ? stack[idx] : null;
  if (
    top &&
    top.tabId === entry.tabId &&
    (top.headingId ?? null) === (entry.headingId ?? null)
  ) {
    return;
  }
  if (idx < stack.length - 1) {
    stack = stack.slice(0, idx + 1);
  }
  stack.push({ ...entry });
  if (stack.length > MAX_HISTORY) {
    stack = stack.slice(stack.length - MAX_HISTORY);
  }
  idx = stack.length - 1;
  syncFlags();
}

/** 前进或后退一步，返回目标条目（在执行回调后自动重置 restoring 标记） */
export function stepNav(dir: -1 | 1): NavEntry | null {
  const nextIdx = idx + dir;
  if (nextIdx < 0 || nextIdx >= stack.length) return null;
  idx = nextIdx;
  syncFlags();
  return stack[idx];
}

export function runWithNavRestore(fn: () => void | Promise<void>): void {
  restoring = true;
  Promise.resolve(fn()).finally(() => {
    setTimeout(() => {
      restoring = false;
    }, 80);
  });
}

/** 关闭标签时从导航栈中移除对应历史 */
export function pruneNavTab(tabId: string): void {
  const prevLen = stack.length;
  const curEntry = idx >= 0 ? stack[idx] : null;
  stack = stack.filter((e) => e.tabId !== tabId);
  if (stack.length === prevLen) return;
  if (stack.length === 0) {
    idx = -1;
  } else if (curEntry && curEntry.tabId !== tabId) {
    const found = stack.indexOf(curEntry);
    idx = found >= 0 ? found : Math.min(idx, stack.length - 1);
  } else {
    idx = Math.min(idx, stack.length - 1);
  }
  syncFlags();
}
