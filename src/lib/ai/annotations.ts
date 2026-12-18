import { writable, get } from "svelte/store";
import { isTauri } from "../tauri/fs.ts";
import { basename } from "../utils.ts";
import { hashPath, legacyHashPath } from "./history.ts";
import type { SidecarAnnotation, SidecarColor, XRayItem } from "./types.ts";

export const currentAnnotations = writable<SidecarAnnotation[]>([]);

function browserKey(path: string, useLegacy = false): string {
  return `vsmreader.ann.${useLegacy ? legacyHashPath(path) : hashPath(path)}`;
}

async function tauriAnnPath(path: string, useLegacy = false): Promise<string | null> {
  if (!isTauri) return null;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    const dir = await invoke<string | null>("app_data_dir");
    if (!dir) return null;
    const h = useLegacy ? legacyHashPath(path) : hashPath(path);
    return `${dir.replace(/[\\/]+$/, "")}/annotations/${h}.json`;
  } catch {
    return null;
  }
}

export async function loadAnnotationsForPath(path: string | null): Promise<void> {
  if (!path) {
    currentAnnotations.set([]);
    return;
  }
  if (isTauri) {
    const { invoke } = await import("@tauri-apps/api/core");
    for (const useLegacy of [false, true]) {
      const file = await tauriAnnPath(path, useLegacy);
      if (!file) continue;
      try {
        const text = await invoke<string>("read_text_file", { path: file });
        const arr = JSON.parse(text);
        if (Array.isArray(arr)) {
          currentAnnotations.set(arr);
          return;
        }
      } catch {
        /* 继续尝试兼容路径 */
      }
    }
    currentAnnotations.set([]);
    return;
  }
  for (const useLegacy of [false, true]) {
    try {
      const raw = localStorage.getItem(browserKey(path, useLegacy));
      if (raw) {
        currentAnnotations.set(JSON.parse(raw));
        return;
      }
    } catch {
      /* ignore */
    }
  }
  currentAnnotations.set([]);
}

async function persistAnnotations(path: string, list: SidecarAnnotation[]): Promise<void> {
  if (isTauri) {
    const file = await tauriAnnPath(path, false);
    const legacyFile = await tauriAnnPath(path, true);
    if (!file) return;
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      if (list.length === 0) {
        await invoke("delete_file", { path: file });
      } else {
        await invoke("write_text_file", {
          path: file,
          content: JSON.stringify(list, null, 2),
        });
      }
      if (legacyFile && legacyFile !== file) {
        await invoke("delete_file", { path: legacyFile }).catch(() => false);
      }
    } catch {
      /* ignore */
    }
    return;
  }
  try {
    if (list.length === 0) localStorage.removeItem(browserKey(path, false));
    else localStorage.setItem(browserKey(path, false), JSON.stringify(list));
    localStorage.removeItem(browserKey(path, true));
  } catch {
    /* ignore */
  }
}

export async function addSidecarAnnotation(
  path: string | null,
  item: Omit<SidecarAnnotation, "id" | "createdAt">,
): Promise<void> {
  if (!path || !item.quote.trim()) return;
  const entry: SidecarAnnotation = {
    ...item,
    id: `ann-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    createdAt: Date.now(),
  };
  const next = [...get(currentAnnotations), entry];
  currentAnnotations.set(next);
  await persistAnnotations(path, next);
}

export async function removeSidecarAnnotation(
  path: string | null,
  id: string,
): Promise<void> {
  if (!path) return;
  const next = get(currentAnnotations).filter((a) => a.id !== id);
  currentAnnotations.set(next);
  await persistAnnotations(path, next);
}

export async function clearSidecarAnnotations(path: string | null): Promise<void> {
  if (!path) return;
  currentAnnotations.set([]);
  await persistAnnotations(path, []);
}

/** 清除阅读区中的虚拟荧光笔 / X 光叠加层（绝不改动原文档） */
export function clearReadingOverlays(container: HTMLElement | null): void {
  if (!container) return;
  container.querySelectorAll(".vsm-sidecar-pin").forEach((el) => el.remove());
  container.querySelectorAll("mark.vsm-overlay-hl").forEach((m) => {
    const parent = m.parentNode;
    if (!parent) return;
    while (m.firstChild) parent.insertBefore(m.firstChild, m);
    parent.removeChild(m);
    parent.normalize();
  });
}

function xrayColor(cat: XRayItem["category"]): SidecarColor {
  return cat === "definition" ? "blue" : cat === "pitfall" ? "red" : "yellow";
}

function highlightQuoteInDom(
  container: HTMLElement,
  quote: string,
  color: SidecarColor,
  note: string,
  pinId: string | null,
  onSelectPin?: (id: string) => void,
) {
  const needle = quote.trim();
  if (needle.length < 2) return;

  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  let node: Node | null;
  while ((node = walker.nextNode())) {
    const txt = node as Text;
    const parent = txt.parentElement;
    if (!parent) continue;
    if (
      parent.closest(
        "script, style, svg, .katex-mathml, .code-toolbar, mark.vsm-overlay-hl, mark.preview-find-hit",
      )
    ) {
      continue;
    }
    const raw = txt.nodeValue ?? "";
    const idx = raw.indexOf(needle);
    if (idx < 0) continue;

    const frag = document.createDocumentFragment();
    if (idx > 0) frag.appendChild(document.createTextNode(raw.slice(0, idx)));

    const mark = document.createElement("mark");
    mark.className = `vsm-overlay-hl vsm-hl-${color}`;
    if (note) mark.title = note;
    if (pinId) mark.dataset.annId = pinId;
    mark.textContent = needle;
    frag.appendChild(mark);

    if (pinId && note) {
      const pin = document.createElement("button");
      pin.type = "button";
      pin.className = "vsm-sidecar-pin";
      pin.textContent = "📌";
      pin.title = note;
      pin.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        onSelectPin?.(pinId);
      });
      frag.appendChild(pin);
    }

    const after = raw.slice(idx + needle.length);
    if (after) frag.appendChild(document.createTextNode(after));
    txt.parentNode?.replaceChild(frag, txt);
    return;
  }
}

export function applyReadingOverlays(
  container: HTMLElement | null,
  sidecars: SidecarAnnotation[],
  xrays: XRayItem[],
  onSelectPin?: (id: string) => void,
): void {
  if (!container) return;
  clearReadingOverlays(container);

  for (const x of xrays) {
    highlightQuoteInDom(container, x.quote, xrayColor(x.category), x.note, null);
  }
  for (const a of sidecars) {
    highlightQuoteInDom(container, a.quote, a.color, a.note, a.id, onSelectPin);
  }
}

/** 将 X 光导读的摘录句固化为原文 `==...==` 标黄（自动跳过已被包裹的片段与代码块） */
export function solidifyXRayToMarkdown(source: string, xrays: XRayItem[]): string {
  let out = source;
  for (const item of xrays) {
    const q = item.quote.trim();
    if (q.length < 4) continue;
    const idx = out.indexOf(q);
    if (idx < 0) continue;
    const before = out.slice(Math.max(0, idx - 2), idx);
    const after = out.slice(idx + q.length, idx + q.length + 2);
    if (before === "==" && after === "==") continue;
    // 跳过处于 fenced code block 内的命中
    const prefix = out.slice(0, idx);
    const fenceCount = (prefix.match(/^```/gm) ?? []).length;
    if (fenceCount % 2 === 1) continue;
    out = `${out.slice(0, idx)}==${q}==${out.slice(idx + q.length)}`;
  }
  return out;
}

/** 将无侵入伴生批注导出为独立的个人读书笔记 Markdown */
export function exportAnnotationsToMarkdown(
  docPath: string | null,
  list: SidecarAnnotation[],
): string {
  const title = docPath ? basename(docPath) : "未命名文档";
  const colorName: Record<SidecarColor, string> = {
    yellow: "🟡 重点",
    blue: "🔵 概念/公式",
    red: "🔴 风险/坑点",
  };
  const body = list
    .map(
      (a, i) =>
        `### ${i + 1}. ${colorName[a.color]}\n\n> ${a.quote.replace(/\n/g, "\n> ")}\n\n${a.note ? `**批注**：${a.note}\n` : ""}`,
    )
    .join("\n");
  return `# 《${title}》读书笔记\n\n- 原文路径：\`${docPath ?? "未保存"}\`\n- 导出时间：${new Date().toLocaleString()}\n\n---\n\n${body}`;
}
