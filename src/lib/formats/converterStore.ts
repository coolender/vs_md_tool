import { writable } from "svelte/store";

export const ebookConverterOpen = writable<boolean>(false);

export function openEbookConverter(): void {
  ebookConverterOpen.set(true);
}

export function closeEbookConverter(): void {
  ebookConverterOpen.set(false);
}
