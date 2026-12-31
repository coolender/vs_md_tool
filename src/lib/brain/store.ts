import { writable } from "svelte/store";

export type BrainHubTab = "graph" | "doctor" | "tasks" | "compiler";

export interface BrainHubOpenState {
  tab: BrainHubTab;
}

export const brainHubState = writable<BrainHubOpenState | null>(null);

export function openBrainHub(tab: BrainHubTab = "graph") {
  brainHubState.set({ tab });
}

export function closeBrainHub() {
  brainHubState.set(null);
}
