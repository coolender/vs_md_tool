import { writable, get } from "svelte/store";

export type UnsavedCloseChoice = "save" | "discard" | "cancel";

export interface UnsavedCloseTabInfo {
  id: string;
  name: string;
  path: string | null;
}

export interface UnsavedCloseRequest {
  title: string;
  subtitle?: string;
  tabs: UnsavedCloseTabInfo[];
}

export interface UnsavedCloseState {
  request: UnsavedCloseRequest;
  resolve: (choice: UnsavedCloseChoice) => void;
}

export const unsavedCloseState = writable<UnsavedCloseState | null>(null);

/** 弹出三选一未保存关闭确认弹窗（保存并关闭 / 不保存 / 取消） */
export function requestUnsavedConfirm(
  request: UnsavedCloseRequest,
): Promise<UnsavedCloseChoice> {
  if (get(unsavedCloseState) !== null) {
    return Promise.resolve("cancel");
  }
  return new Promise<UnsavedCloseChoice>((resolve) => {
    unsavedCloseState.set({ request, resolve });
  });
}

export function resolveUnsavedConfirm(choice: UnsavedCloseChoice): void {
  const cur = get(unsavedCloseState);
  if (!cur) return;
  unsavedCloseState.set(null);
  cur.resolve(choice);
}
