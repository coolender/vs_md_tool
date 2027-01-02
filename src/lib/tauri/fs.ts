/**
 * 文件系统操作封装。
 * 桌面端优先调用 Rust 侧命令（read_text_file / write_text_file），
 * 这样不受 fs 插件 scope 限制——任意路径都能读写，是保存/打开正常工作的关键。
 * 仅在非 Tauri 环境（浏览器预览）回退到 Web API。
 */
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { basename } from "../utils.ts";
import { OPEN_ACCEPT_ATTR, OPEN_DOC_FILTERS } from "../formats/detector.ts";

const MARKDOWN_FILTERS = [
  { name: "Markdown", extensions: ["md", "markdown", "mdx", "txt"] },
];

/** 是否运行在 Tauri 桌面环境 */
export const isTauri =
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/** 是否 Android（移动端文件语义不同：沙盒 + SAF） */
export const isAndroid =
  isTauri &&
  typeof navigator !== "undefined" &&
  /Android/i.test(navigator.userAgent);

/** 是否移动端（Android 或 iOS） */
export const isMobile = isTauri && (isAndroid || (/iPad|iPhone|iPod/i.test(navigator.userAgent)));

/** 是否 Windows 桌面端（用于 .md 文件关联等 Windows 专属功能） */
export const isWindows =
  isTauri &&
  typeof navigator !== "undefined" &&
  /Win/.test(navigator.platform);

export interface OpenResult {
  path: string;
  name: string;
  content: string;
}

export interface OpenRawResult {
  path: string;
  name: string;
  bytes?: Uint8Array;
  text?: string;
}

/** 仅弹出打开对话框并返回选中的文件路径（桌面端）/ 原始字节（浏览器回退） */
export async function pickDocumentForOpen(): Promise<OpenRawResult | null> {
  if (isTauri) {
    const path = await openDialog({
      multiple: false,
      filters: OPEN_DOC_FILTERS,
    });
    if (!path || Array.isArray(path)) return null;
    return { path, name: basename(path) };
  }
  return openFileBrowserRaw();
}

/** 是否为 Android SAF content:// URI（须走 plugin-fs，普通沙盒路径走 Rust 命令） */
export function isContentUri(path: string): boolean {
  return /^content:\/\//i.test(path.trim());
}

function shouldUseMobilePluginFs(path: string): boolean {
  const trimmed = path.trim();
  return isMobile && (isContentUri(trimmed) || /^file:\/\//i.test(trimmed));
}

/** 读取任意路径的原始二进制字节（常规路径走 Tauri ipc::Response 零 JSON 开销；SAF/content URI 走 plugin-fs） */
export async function readBinaryFile(path: string): Promise<Uint8Array> {
  if (isTauri) {
    if (shouldUseMobilePluginFs(path)) {
      const fsMod = await import("@tauri-apps/plugin-fs");
      const raw = await fsMod.readFile(path);
      return raw instanceof Uint8Array ? raw : new Uint8Array(raw);
    }
    const res = await invoke<ArrayBuffer | Uint8Array>("read_binary_file", { path });
    if (res instanceof Uint8Array) return res;
    return new Uint8Array(res);
  }
  throw new Error("浏览器环境不支持读取本地二进制路径");
}

/** 调用 Rust 侧 invoke（懒加载，避免非 Tauri 环境报错） */
async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke: fn } = await import("@tauri-apps/api/core");
  return fn<T>(cmd, args);
}

/** 打开文件对话框并读取内容 */
export async function openFile(): Promise<OpenResult | null> {
  if (isTauri) {
    // 移动端：dialog.open 在 Android 上返回的是 SAF content URI（如
    // content://com.android.providers.../primary%3ADocuments%2Ffoo.md）。
    // Rust 侧 read_text_file 走 std::fs 无法直接读 content URI，
    // 因此移动端改用 fs 插件 readTextFile（它内部已适配 SAF）。
    const path = await openDialog({
      multiple: false,
      filters: MARKDOWN_FILTERS,
    });
    if (!path || Array.isArray(path)) return null;
    let content: string;
    if (shouldUseMobilePluginFs(path)) {
      const fsMod = await import("@tauri-apps/plugin-fs");
      content = await fsMod.readTextFile(path);
    } else {
      content = await invoke<string>("read_text_file", { path });
    }
    return { path, name: basename(path), content };
  }
  return openFileBrowser();
}

/** 打开文件夹选择框（用于关联源代码库或工作区目录） */
export async function openDirectory(
  title = "选择源代码库或文件夹",
): Promise<string | null> {
  if (!isTauri) return null;
  const picked = await openDialog({
    directory: true,
    multiple: false,
    title,
  });
  return typeof picked === "string" && picked.trim() ? picked : null;
}

/** 读取指定路径文件内容（用于最近文件、二次双击打开等） */
export async function readTextFile(path: string): Promise<string> {
  if (isTauri) {
    // 移动端仅 SAF content:// 与 file:// 走 fs 插件；内置书架 library/ 等常规沙盒路径走 Rust 命令。
    if (shouldUseMobilePluginFs(path)) {
      const fsMod = await import("@tauri-apps/plugin-fs");
      return fsMod.readTextFile(path);
    }
    return invoke<string>("read_text_file", { path });
  }
  throw new Error("浏览器环境不支持读取本地路径");
}

/** 保存文件。path 为 null 时弹另存对话框。返回保存的路径。 */
export async function saveFile(
  path: string | null,
  content: string,
): Promise<string | null> {
  if (isTauri) {
    let target = path;
    if (!target) {
      target = await saveDialog({ filters: MARKDOWN_FILTERS });
      if (!target) return null;
    }
    if (shouldUseMobilePluginFs(target)) {
      // 移动端 target 为 SAF content:// 或 file:// 时走 fs 插件；书架内常规路径走 Rust 原子写入。
      const fsMod = await import("@tauri-apps/plugin-fs");
      await fsMod.writeTextFile(target, content);
    } else {
      await invoke<string>("write_text_file", { path: target, content });
    }
    return target;
  }
  downloadBlob(content, path ? basename(path) : "untitled.md");
  return path;
}

/** 另存为：始终弹对话框 */
export async function saveAsFile(content: string): Promise<string | null> {
  if (isTauri) {
    const target = await saveDialog({ filters: MARKDOWN_FILTERS });
    if (!target) return null;
    if (shouldUseMobilePluginFs(target)) {
      const fsMod = await import("@tauri-apps/plugin-fs");
      await fsMod.writeTextFile(target, content);
    } else {
      await invoke<string>("write_text_file", { path: target, content });
    }
    return target;
  }
  downloadBlob(content, "untitled.md");
  return null;
}

/** 浏览器回退实现（二进制优先，支持电子书 / DOCX 等格式本地体验） */
function openFileBrowserRaw(): Promise<OpenRawResult | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = OPEN_ACCEPT_ATTR;
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return resolve(null);
      const reader = new FileReader();
      reader.onload = () => {
        const buf = reader.result;
        if (buf instanceof ArrayBuffer) {
          resolve({
            path: file.name,
            name: file.name,
            bytes: new Uint8Array(buf),
          });
        } else {
          resolve({
            path: file.name,
            name: file.name,
            text: String(buf ?? ""),
          });
        }
      };
      reader.onerror = () => resolve(null);
      reader.readAsArrayBuffer(file);
    };
    input.click();
  });
}

function openFileBrowser(): Promise<OpenResult | null> {
  return openFileBrowserRaw().then((res) => {
    if (!res) return null;
    if (typeof res.text === "string") {
      return { path: res.path, name: res.name, content: res.text };
    }
    return {
      path: res.path,
      name: res.name,
      content: res.bytes ? new TextDecoder("utf-8").decode(res.bytes) : "",
    };
  });
}

function downloadBlob(text: string, filename: string) {
  const blob = new Blob([text], { type: "text/markdown" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
