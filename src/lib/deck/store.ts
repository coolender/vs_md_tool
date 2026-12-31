import { writable } from "svelte/store";

export interface SlideDeckOpenState {
  markdown?: string;
  title?: string;
}

export const slideDeckState = writable<SlideDeckOpenState | null>(null);

export function openSlideDeck(opts?: SlideDeckOpenState) {
  slideDeckState.set(opts ?? {});
}

export function closeSlideDeck() {
  slideDeckState.set(null);
}
