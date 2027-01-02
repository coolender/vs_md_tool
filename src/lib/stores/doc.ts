import { writable, derived, get } from "svelte/store";
import { tr } from "../i18n/index.ts";
import { clearEditorState } from "../editor/editorState.ts";
import { clearTabMode, getTabMode, saveTabMode, type Mode } from "./mode.ts";
import { clearActiveHeading } from "./outline.ts";
import { pruneNavTab } from "./navHistory.ts";
import { cancelAutoSave, recordSave } from "./fileWatch.ts";
import { deleteDraft, type Draft } from "./drafts.ts";
import { readTextFile, saveFile, isTauri, isMobile } from "../tauri/fs.ts";
import { pushRecent } from "./recent.ts";
import { requestUnsavedConfirm } from "./closeConfirm.ts";
import { isMarkdownPath, type DocFormatKind } from "../formats/detector.ts";

/**
 * 多标签文档模型。每个标签独立持有 path / content / dirty，
 * 切换标签不丢失内容（解决"不小心把已打开文件弄没了"的问题）。
 *
 * `doc` 仍作为派生视图暴露活动标签的 {path, content, dirty}，
 * 旧代码（Editor/Preview/Toolbar 读 $doc、调用 setContent/markSaved）无需改动。
 */

export interface TabMeta {
  formatKind?: DocFormatKind;
  formatBadge?: string;
  readOnlySource?: boolean;
  companionNotePath?: string | null;
}

export interface Tab {
  id: string;
  path: string | null; // 绝对路径；null 表示未保存的新文档
  name: string; // 标签显示名
  content: string;
  dirty: boolean;
  formatKind?: DocFormatKind;
  formatBadge?: string;
  readOnlySource?: boolean;
  companionNotePath?: string | null;
}

export interface DocState {
  path: string | null;
  content: string;
  dirty: boolean;
  formatKind?: DocFormatKind;
  formatBadge?: string;
  readOnlySource?: boolean;
  companionNotePath?: string | null;
}

type TabDisposeListener = (tabId: string) => void;
const tabDisposeListeners: TabDisposeListener[] = [];

/** 注册标签销毁回调（供电子书释放 Blob URL 等资源） */
export function onTabDisposed(cb: TabDisposeListener): () => void {
  tabDisposeListeners.push(cb);
  return () => {
    const idx = tabDisposeListeners.indexOf(cb);
    if (idx >= 0) tabDisposeListeners.splice(idx, 1);
  };
}

function emitTabDisposed(id: string) {
  for (const cb of tabDisposeListeners) {
    try {
      cb(id);
    } catch {
      /* ignore */
    }
  }
}

let _seq = 0;
function nextId(): string {
  return `tab-${Date.now().toString(36)}-${(++_seq).toString(36)}`;
}

/** 生成当前语言的空白文档内容（语言切换后新建标签会用新语言） */
export function emptyContent(): string {
  return `# ${tr("doc.emptyHeading")}\n\n${tr("doc.emptyBody")}\n`;
}

/** 判断一段内容是否为"空白未命名文档"（用于打开文件时就地替换） */
function isEmptyContent(content: string): boolean {
  // 容忍标题文案随语言变化：只看结构（# 标题 + 空行 + 正文 + 空行）
  return /^# [^\n]*\n\n[^\n]*\n$/.test(content) && !content.includes("\n\n\n");
}

function createUntitled(): Tab {
  return {
    id: nextId(),
    path: null,
    name: tr("doc.untitled"),
    content: emptyContent(),
    dirty: false,
  };
}

// 初始一个空白标签，避免空列表
const initial = createUntitled();
export const tabs = writable<Tab[]>([initial]);
export const activeId = writable<string>(initial.id);

interface ClosedTab {
  path: string | null;
  name: string;
  content: string;
  mode?: Mode;
}

const MAX_CLOSED = 20;
const closedTabs: ClosedTab[] = [];
export const hasClosedTabs = writable(false);

function pushClosedTab(tab: Tab) {
  if (tab.path === null && (isEmptyContent(tab.content) || tab.content.trim() === "")) {
    return;
  }
  closedTabs.push({
    path: tab.path,
    name: tab.name,
    content: tab.content,
    mode: getTabMode(tab.id),
  });
  if (closedTabs.length > MAX_CLOSED) closedTabs.shift();
  hasClosedTabs.set(closedTabs.length > 0);
}

/** 活动标签（派生） */
export const activeTab = derived<[typeof tabs, typeof activeId], Tab>(
  [tabs, activeId],
  ([$tabs, $id]) => $tabs.find((t) => t.id === $id) ?? $tabs[0],
);

/** 兼容旧接口：doc 派生为活动标签视图 */
export const doc = derived<typeof activeTab, DocState>(activeTab, ($t) => ({
  path: $t.path,
  content: $t.content,
  dirty: $t.dirty,
  formatKind: $t.formatKind,
  formatBadge: $t.formatBadge,
  readOnlySource: $t.readOnlySource,
  companionNotePath: $t.companionNotePath,
}));

/** 更新活动标签内容（编辑器输入时调用） */
export function setContent(content: string) {
  const id = get(activeId);
  tabs.update((list) =>
    list.map((t) => {
      if (t.id !== id) return t;
      if (t.readOnlySource) return t;
      return { ...t, content, dirty: t.content !== content ? true : t.dirty };
    }),
  );
}

/** 标记指定（默认活动）标签已保存（PDF 伴读笔记不覆盖原 PDF 路径） */
export function markSaved(path: string, tabId?: string) {
  const id = tabId ?? get(activeId);
  const name = path.split(/[\\/]/).pop() ?? path;
  const list = get(tabs);
  const tab = list.find((t) => t.id === id);
  // 未命名标签转正为真实文件后，删除其草稿
  if (tab && tab.path === null) {
    void deleteDraft(tab.id);
  }
  tabs.update((ls) =>
    ls.map((t) => {
      if (t.id !== id) return t;
      if (t.formatKind === "pdf") {
        return { ...t, companionNotePath: path, dirty: false };
      }
      return {
        ...t,
        path,
        name,
        dirty: false,
        formatKind: "markdown",
        formatBadge: undefined,
        readOnlySource: false,
        companionNotePath: null,
      };
    }),
  );
  // 记录保存时刻，使自动保存计时以此次手动保存为起点
  recordSave(id);
}

/** 仅重绑定标签的文件路径与名称（保留电子书/PDF/只读源元数据，供「一键收入书架」使用） */
export function rebindTabPath(tabId: string, newPath: string): void {
  const name = newPath.split(/[\\/]/).pop() ?? newPath;
  tabs.update((ls) =>
    ls.map((t) => (t.id === tabId ? { ...t, path: newPath, name } : t)),
  );
}

/** 写入 PDF 伴读笔记到 <pdfPath>.notes.md（桌面端直接写盘，浏览器回退下载） */
export async function saveCompanionNoteForTab(tab: Tab): Promise<string | null> {
  if (!tab.path) return null;
  const target = tab.companionNotePath || `${tab.path}.notes.md`;
  if (isTauri) {
    if (isMobile) {
      const saved = await saveFile(tab.companionNotePath ?? null, tab.content);
      if (saved) markSaved(saved, tab.id);
      return saved;
    }
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke<string>("write_text_file", { path: target, content: tab.content });
    markSaved(target, tab.id);
    return target;
  }
  const saved = await saveFile(target, tab.content);
  markSaved(target, tab.id);
  return saved ?? target;
}

/** 保存一组未保存标签（未命名标签在桌面端会弹出另存为对话框；严禁覆盖只读源格式）。
 *  返回 true 表示全部保存成功，false 表示用户取消或保存失败。 */
export async function saveDirtyTabs(dirty: Tab[]): Promise<boolean> {
  for (const t of dirty) {
    if (t.readOnlySource) continue;
    try {
      if (t.formatKind === "pdf") {
        const savedNote = await saveCompanionNoteForTab(t);
        if (isTauri && !savedNote) return false;
        continue;
      }
      const saved = await saveFile(t.path, t.content);
      if (isTauri && !saved) {
        return false;
      }
      if (saved) {
        markSaved(saved, t.id);
        pushRecent(saved);
      } else {
        markSaved(t.path ?? t.name, t.id);
      }
    } catch (e) {
      alert(tr("dialog.saveFailed") + String(e));
      return false;
    }
  }
  return true;
}

/** 用磁盘上重新读取的内容覆盖指定标签（外部变动重载） */
export function reloadTabContent(id: string, content: string) {
  tabs.update((list) =>
    list.map((t) =>
      t.id === id ? { ...t, content, dirty: false } : t,
    ),
  );
}

/** 取指定标签的快照（不订阅） */
export function getTab(id: string): Tab | undefined {
  return get(tabs).find((t) => t.id === id);
}

/** 新建空白标签并切换为活动 */
export function openNew() {
  const t = createUntitled();
  tabs.update((list) => [...list, t]);
  activeId.set(t.id);
}

/** 以预设内容新建未保存的可编辑 Markdown 标签（用于「转为 .md 编辑」） */
export function openNewWithContent(name: string, content: string): string {
  const t: Tab = {
    id: nextId(),
    path: null,
    name: name.endsWith(".md") ? name : `${name}.md`,
    content,
    dirty: true,
    formatKind: "markdown",
    readOnlySource: false,
  };
  tabs.update((list) => [...list, t]);
  activeId.set(t.id);
  return t.id;
}

/**
 * 打开（或聚焦）一个文件。若该路径已在某标签中打开，则切到该标签而不新建；
 * 否则若当前活动标签是空白的未命名文档，就地替换它（避免一堆"未命名"标签）；
 * 再否则新建标签。
 */
export function openFileInTab(path: string, content: string, meta?: TabMeta) {
  const list = get(tabs);
  // 已打开同路径 → 聚焦
  const exist = list.find((t) => t.path && samePath(t.path, path));
  if (exist) {
    activeId.set(exist.id);
    return exist.id;
  }
  const name = path.split(/[\\/]/).pop() ?? path;
  const id = get(activeId);
  const active = list.find((t) => t.id === id);
  const nextMeta: TabMeta = {
    formatKind: meta?.formatKind ?? "markdown",
    formatBadge: meta?.formatBadge,
    readOnlySource: meta?.readOnlySource ?? false,
    companionNotePath: meta?.companionNotePath ?? null,
  };
  // 活动标签是空白未命名 → 就地替换
  if (active && active.path === null && !active.dirty && isEmptyContent(active.content)) {
    // 就地替换前清理旧草稿（若有）
    void deleteDraft(active.id);
    emitTabDisposed(active.id);
    tabs.update((ls) =>
      ls.map((t) =>
        t.id === id ? { ...t, path, name, content, dirty: false, ...nextMeta } : t,
      ),
    );
    return id;
  }
  // 否则新建标签
  const t: Tab = { id: nextId(), path, name, content, dirty: false, ...nextMeta };
  tabs.update((ls) => [...ls, t]);
  activeId.set(t.id);
  return t.id;
}

/** 切换到指定标签 */
export function switchTab(id: string) {
  const list = get(tabs);
  if (list.some((t) => t.id === id)) activeId.set(id);
}

/** 关闭指定标签。返回 true 表示已关闭，false 表示用户取消（有未保存修改时）。 */
export async function closeTab(id: string): Promise<boolean> {
  const list = get(tabs);
  const idx = list.findIndex((t) => t.id === id);
  if (idx < 0) return true;
  const tab = list[idx];
  if (tab.dirty) {
    const choice = await requestUnsavedConfirm({
      title: tr("dialog.closeConfirm.title"),
      subtitle: tr("dialog.closeConfirm.single", tab.name),
      tabs: [{ id: tab.id, name: tab.name, path: tab.path }],
    });
    if (choice === "cancel") return false;
    if (choice === "save") {
      const ok = await saveDirtyTabs([tab]);
      if (!ok) return false;
    }
  }
  // 记录到最近关闭栈（空白无内容页除外）
  pushClosedTab(tab);
  // 用户确认关闭 → 清理该标签的编辑器状态/模式/大纲焦点/导航历史/自动保存定时器/草稿
  clearEditorState(id);
  clearTabMode(id);
  clearActiveHeading(id);
  pruneNavTab(id);
  cancelAutoSave(id);
  void deleteDraft(id);
  emitTabDisposed(id);
  const next = list.filter((t) => t.id !== id);
  if (next.length === 0) {
    // 至少保留一个空白标签
    const blank = createUntitled();
    tabs.set([blank]);
    activeId.set(blank.id);
  } else {
    tabs.set(next);
    // 若关的是活动标签，切到相邻
    if (get(activeId) === id) {
      const newIdx = Math.min(idx, next.length - 1);
      activeId.set(next[newIdx].id);
    }
  }
  return true;
}

/** 关闭除指定标签外的所有标签。有未保存修改时统一确认一次。 */
export async function closeOthers(id: string): Promise<void> {
  const list = get(tabs);
  const keep = list.find((t) => t.id === id);
  if (!keep) return;
  const others = list.filter((t) => t.id !== id);
  const dirtyList = others.filter((t) => t.dirty);
  if (dirtyList.length > 0) {
    const choice = await requestUnsavedConfirm({
      title: tr("dialog.closeConfirm.title"),
      subtitle: tr("dialog.closeConfirm.message", dirtyList.length),
      tabs: dirtyList.map((t) => ({ id: t.id, name: t.name, path: t.path })),
    });
    if (choice === "cancel") return;
    if (choice === "save") {
      const ok = await saveDirtyTabs(dirtyList);
      if (!ok) return;
    }
  }
  // 清理被关标签的状态/模式/大纲焦点/导航历史/定时器/草稿
  for (const t of others) {
    pushClosedTab(t);
    clearEditorState(t.id);
    clearTabMode(t.id);
    clearActiveHeading(t.id);
    pruneNavTab(t.id);
    cancelAutoSave(t.id);
    void deleteDraft(t.id);
    emitTabDisposed(t.id);
  }
  tabs.set([keep]);
  activeId.set(keep.id);
}

/** 关闭所有标签并新建一个空白标签。有未保存修改时统一确认一次。 */
export async function closeAll(): Promise<void> {
  const list = get(tabs);
  const dirtyList = list.filter((t) => t.dirty);
  if (dirtyList.length > 0) {
    const choice = await requestUnsavedConfirm({
      title: tr("dialog.closeConfirm.title"),
      subtitle: tr("dialog.closeConfirm.message", dirtyList.length),
      tabs: dirtyList.map((t) => ({ id: t.id, name: t.name, path: t.path })),
    });
    if (choice === "cancel") return;
    if (choice === "save") {
      const ok = await saveDirtyTabs(dirtyList);
      if (!ok) return;
    }
  }
  // 清理所有标签的状态/模式/大纲焦点/导航历史/定时器/草稿
  for (const t of list) {
    pushClosedTab(t);
    clearEditorState(t.id);
    clearTabMode(t.id);
    clearActiveHeading(t.id);
    pruneNavTab(t.id);
    cancelAutoSave(t.id);
    void deleteDraft(t.id);
    emitTabDisposed(t.id);
  }
  const blank = createUntitled();
  tabs.set([blank]);
  activeId.set(blank.id);
}

/** 循环切换到下一个标签（Ctrl+Tab） */
export function cycleTab(dir: 1 | -1 = 1) {
  const list = get(tabs);
  if (list.length < 2) return;
  const id = get(activeId);
  const idx = list.findIndex((t) => t.id === id);
  const next = (idx + dir + list.length) % list.length;
  activeId.set(list[next].id);
}

/** 是否存在任意未保存的标签 */
export function anyDirty(): boolean {
  return get(tabs).some((t) => t.dirty);
}

/** 取所有未保存的标签 */
export function dirtyTabs(): Tab[] {
  return get(tabs).filter((t) => t.dirty);
}

/** 重新打开最近关闭的标签页 */
export async function reopenLastClosedTab(): Promise<boolean> {
  const entry = closedTabs.pop();
  hasClosedTabs.set(closedTabs.length > 0);
  if (!entry) return false;

  if (entry.path) {
    if (!isMarkdownPath(entry.path) && isTauri) {
      const { openDocumentFromPath } = await import("../formats/loader.ts");
      const openedId = await openDocumentFromPath(entry.path);
      if (openedId && entry.mode) saveTabMode(openedId, entry.mode);
      if (openedId) return true;
    }
    let content = entry.content;
    try {
      content = await readTextFile(entry.path);
    } catch {
      /* 磁盘文件暂不可读时回退缓存内容 */
    }
    const id = openFileInTab(entry.path, content);
    if (entry.mode) saveTabMode(id, entry.mode);
    return true;
  }

  const t: Tab = {
    id: nextId(),
    path: null,
    name: entry.name || tr("doc.untitled"),
    content: entry.content,
    dirty: true,
  };
  if (entry.mode) saveTabMode(t.id, entry.mode);
  tabs.update((ls) => [...ls, t]);
  activeId.set(t.id);
  return true;
}

/**
 * 启动时从草稿恢复未命名标签（崩溃/未正常关闭兜底）。
 * 复用草稿原 tabId，使后续 saveDraft 覆盖同一文件、deleteDraft 能对应清理。
 * 若当前已有会话恢复的标签，则追加合并而不覆盖它们。
 */
export function restoreDrafts(drafts: Draft[]): void {
  if (!drafts.length) return;
  const current = get(tabs);
  const restored: Tab[] = drafts
    .filter((d) => !current.some((t) => t.id === d.id))
    .map((d) => ({
      id: d.id,
      path: null,
      name: tr("doc.untitled"),
      content: d.content,
      dirty: true,
    }));
  if (!restored.length) return;

  const onlyBlank =
    current.length === 1 &&
    current[0].path === null &&
    !current[0].dirty &&
    isEmptyContent(current[0].content);

  if (onlyBlank) {
    tabs.set(restored);
    activeId.set(restored[0].id);
  } else {
    tabs.set([...current, ...restored]);
  }
}

export function samePath(a: string, b: string): boolean {
  const na = a.replace(/\\/g, "/");
  const nb = b.replace(/\\/g, "/");
  // Windows 路径不区分大小写；macOS/Linux 默认区分大小写（APFS 大小写敏感）
  const isWin =
    (typeof navigator !== "undefined" && /Win/.test(navigator.platform)) ||
    /^[A-Za-z]:\//.test(na) ||
    /^[A-Za-z]:\//.test(nb);
  return isWin ? na.toLowerCase() === nb.toLowerCase() : na === nb;
}

/** 按路径查找已打开的标签 */
export function findTabByPath(path: string): Tab | undefined {
  return get(tabs).find((t) => t.path !== null && samePath(t.path, path));
}

function replacePathPrefix(fullPath: string, oldPrefix: string, newPrefix: string): string | null {
  if (samePath(fullPath, oldPrefix)) return newPrefix;
  const nf = fullPath.replace(/\\/g, "/");
  const no = oldPrefix.replace(/\\/g, "/").replace(/\/+$/, "");
  const isWin = /^[A-Za-z]:\//.test(nf) || /^[A-Za-z]:\//.test(no);
  const cmpF = isWin ? nf.toLowerCase() : nf;
  const cmpO = isWin ? no.toLowerCase() : no;
  if (cmpF.startsWith(cmpO + "/")) {
    const tail = fullPath.slice(no.length);
    return `${newPrefix.replace(/[\\/]+$/, "")}${tail}`;
  }
  return null;
}

/** 文件或目录重命名后同步更新所有匹配的已打开标签路径与标题 */
export function syncTabsAfterRename(oldPath: string, newPath: string): void {
  tabs.update((list) =>
    list.map((t) => {
      if (!t.path) return t;
      const updated = replacePathPrefix(t.path, oldPath, newPath);
      if (!updated) return t;
      const name = updated.split(/[\\/]/).pop() ?? updated;
      return { ...t, path: updated, name };
    }),
  );
}

/** 文件或目录删除后：干净标签自动关闭，脏标签转为未保存草稿态防止丢稿 */
export function syncTabsAfterDelete(deletedPath: string): void {
  const list = get(tabs);
  const removedIds: string[] = [];
  const next: Tab[] = [];

  for (const t of list) {
    if (!t.path || !replacePathPrefix(t.path, deletedPath, "__deleted__")) {
      next.push(t);
      continue;
    }
    if (t.dirty) {
      next.push({ ...t, path: null, dirty: true });
    } else {
      removedIds.push(t.id);
    }
  }

  for (const id of removedIds) {
    clearEditorState(id);
    clearTabMode(id);
    clearActiveHeading(id);
    pruneNavTab(id);
    cancelAutoSave(id);
    void deleteDraft(id);
    emitTabDisposed(id);
  }

  if (removedIds.length === 0) {
    tabs.set(next);
    return;
  }

  if (next.length === 0) {
    const blank = createUntitled();
    tabs.set([blank]);
    activeId.set(blank.id);
    return;
  }

  tabs.set(next);
  if (removedIds.includes(get(activeId))) {
    activeId.set(next[0].id);
  }
}
