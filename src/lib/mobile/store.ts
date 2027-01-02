/**
 * 移动端自适应外壳状态（零 DOM 硬依赖，可在 Node 环境下单测）。
 */

import { writable, derived } from "svelte/store";
import { isMobile } from "../tauri/fs.ts";

export const MOBILE_BREAKPOINT = 640;

export type MobileNavTab = "shelf" | "read" | "tts" | "edit" | "ai";
export type LibraryModalTab = "shelf" | "landrop" | "webdav";

export interface LibraryModalState {
  tab: LibraryModalTab;
}

export function shouldUseMobileShell(
  isMobileDevice: boolean,
  viewportWidth: number,
  forcePreview: boolean,
): boolean {
  if (isMobileDevice || forcePreview) return true;
  return viewportWidth > 0 && viewportWidth < MOBILE_BREAKPOINT;
}

export const viewportWidth = writable<number>(
  typeof window !== "undefined" ? window.innerWidth : 1280,
);
export const forceMobileShell = writable<boolean>(false);

export const isMobileShell = derived(
  [viewportWidth, forceMobileShell],
  ([$vw, $force]) => shouldUseMobileShell(isMobile, $vw, $force),
);

export const mobileActiveTab = writable<MobileNavTab>("read");
export const mobileTocOpen = writable<boolean>(false);
export const mobileEditSheetOpen = writable<boolean>(false);
export const libraryModalState = writable<LibraryModalState | null>(null);

export function openLibraryModal(tab: LibraryModalTab = "shelf"): void {
  mobileTocOpen.set(false);
  mobileEditSheetOpen.set(false);
  libraryModalState.set({ tab });
}

export function closeLibraryModal(): void {
  libraryModalState.set(null);
}

export function toggleMobileShellPreview(): void {
  forceMobileShell.update((v) => !v);
}
