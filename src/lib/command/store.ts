import { writable } from "svelte/store";

export interface CommandPaletteOpenState {
  initialQuery?: string;
}

export const commandPaletteState = writable<CommandPaletteOpenState | null>(null);

export function openCommandPalette(initialQuery = "") {
  commandPaletteState.set({ initialQuery });
}

export function closeCommandPalette() {
  commandPaletteState.set(null);
}
