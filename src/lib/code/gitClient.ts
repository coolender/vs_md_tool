import { writable } from "svelte/store";
import { isTauri } from "../tauri/fs.ts";

export interface GitRepoInfo {
  is_repo: boolean;
  repo_root: string;
  branch: string;
  head_short: string;
  head_subject: string;
  staged_count: number;
  modified_count: number;
  untracked_count: number;
  ahead: number;
  behind: number;
}

export interface GitFileStatus {
  rel_path: string;
  orig_path: string | null;
  abs_path: string;
  index_status: string;
  worktree_status: string;
  staged: boolean;
  unstaged: boolean;
  kind: "modified" | "added" | "deleted" | "renamed" | "copied" | "untracked" | "conflict";
  is_sensitive: boolean;
}

export interface GitCommitItem {
  hash: string;
  short_hash: string;
  author: string;
  date: string;
  relative_date: string;
  refs: string;
  subject: string;
}

export interface GitRefItem {
  name: string;
  kind: "branch" | "remote" | "tag";
  short_hash: string;
  subject: string;
  date: string;
}

export interface GitDiffFileStat {
  path: string;
  additions: number;
  deletions: number;
  status: string;
  is_sensitive: boolean;
}

export interface GitDiffPayload {
  repo_root: string;
  old_label: string;
  new_label: string;
  unified_patch: string;
  old_content: string;
  new_content: string;
  files: GitDiffFileStat[];
  total_additions: number;
  total_deletions: number;
  truncated: boolean;
}

export interface GitBlameLine {
  line: number;
  commit_hash: string;
  short_hash: string;
  author: string;
  date: string;
  summary: string;
  is_uncommitted: boolean;
}

export type DiffWorkbenchTab = "doc" | "working" | "history" | "pack";

export interface DiffWorkbenchState {
  tab: DiffWorkbenchTab;
  repoDir?: string;
  filePath?: string;
  baseRev?: string;
  targetRev?: string;
  leftLabel?: string;
  leftContent?: string;
  rightLabel?: string;
  rightContent?: string;
  lang?: string;
}

export const activeGitInfo = writable<GitRepoInfo | null>(null);
export const diffWorkbenchState = writable<DiffWorkbenchState | null>(null);
export const diffScratchBase = writable<{ label: string; content: string; lang?: string } | null>(null);

async function invokeGit<T>(cmd: string, args: Record<string, unknown>): Promise<T> {
  if (!isTauri) {
    throw new Error("仅桌面端支持本地 Git 命令");
  }
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

export async function fetchGitRepoInfo(dir: string): Promise<GitRepoInfo> {
  if (!isTauri || !dir.trim()) {
    return {
      is_repo: false,
      repo_root: "",
      branch: "",
      head_short: "",
      head_subject: "",
      staged_count: 0,
      modified_count: 0,
      untracked_count: 0,
      ahead: 0,
      behind: 0,
    };
  }
  return invokeGit<GitRepoInfo>("git_repo_info", { dir });
}

export async function refreshActiveGitInfo(dir: string | null | undefined): Promise<GitRepoInfo | null> {
  if (!isTauri || !dir || !dir.trim()) {
    activeGitInfo.set(null);
    return null;
  }
  try {
    const info = await fetchGitRepoInfo(dir);
    activeGitInfo.set(info.is_repo ? info : null);
    return info.is_repo ? info : null;
  } catch {
    activeGitInfo.set(null);
    return null;
  }
}

export function gitListChanges(dir: string): Promise<GitFileStatus[]> {
  return invokeGit<GitFileStatus[]>("git_list_changes", { dir });
}

export function gitListCommits(
  dir: string,
  opts?: { filePath?: string; limit?: number; search?: string },
): Promise<GitCommitItem[]> {
  return invokeGit<GitCommitItem[]>("git_list_commits", {
    dir,
    filePath: opts?.filePath ?? null,
    limit: opts?.limit ?? 60,
    search: opts?.search ?? null,
  });
}

export function gitListRefs(dir: string): Promise<GitRefItem[]> {
  return invokeGit<GitRefItem[]>("git_list_refs", { dir });
}

export function gitGetDiff(
  dir: string,
  opts: {
    mode: "working" | "unstaged" | "staged" | "commit" | "range";
    baseRev?: string;
    targetRev?: string;
    filePath?: string;
    maxChars?: number;
    sanitizeForAi?: boolean;
  },
): Promise<GitDiffPayload> {
  return invokeGit<GitDiffPayload>("git_get_diff", {
    dir,
    mode: opts.mode,
    baseRev: opts.baseRev ?? null,
    targetRev: opts.targetRev ?? null,
    filePath: opts.filePath ?? null,
    maxChars: opts.maxChars ?? null,
    sanitizeForAi: opts.sanitizeForAi ?? false,
  });
}

export function gitFileAtRev(dir: string, rev: string, filePath: string): Promise<string> {
  return invokeGit<string>("git_file_at_rev", { dir, rev, filePath });
}

export function gitFileBlame(dir: string, filePath: string, maxLines = 1500): Promise<GitBlameLine[]> {
  return invokeGit<GitBlameLine[]>("git_file_blame", { dir, filePath, maxLines });
}

export function gitStageFile(dir: string, filePath: string): Promise<void> {
  return invokeGit<void>("git_stage_file", { dir, filePath });
}

export function gitUnstageFile(dir: string, filePath: string): Promise<void> {
  return invokeGit<void>("git_unstage_file", { dir, filePath });
}

export function gitStageAll(dir: string): Promise<number> {
  return invokeGit<number>("git_stage_all", { dir });
}

export function gitDiscardFile(dir: string, filePath: string): Promise<void> {
  return invokeGit<void>("git_discard_file", { dir, filePath });
}

export function gitCommitChanges(dir: string, message: string): Promise<string> {
  return invokeGit<string>("git_commit_changes", { dir, message });
}

export function openFileInIde(
  filePath: string,
  opts?: { line?: number; ideId?: "cursor" | "vscode"; workDir?: string },
): Promise<string> {
  return invokeGit<string>("open_file_in_ide", {
    filePath,
    line: opts?.line ?? 1,
    ideId: opts?.ideId ?? null,
    workDir: opts?.workDir ?? null,
  });
}

export function openDocDiffWorkbench(opts?: Partial<DiffWorkbenchState>): void {
  diffWorkbenchState.set({ tab: "doc", ...opts });
}

export function openGitWorkingWorkbench(repoDir?: string, filePath?: string): void {
  diffWorkbenchState.set({ tab: "working", repoDir, filePath });
}

export function openGitHistoryWorkbench(
  repoDir?: string,
  opts?: { filePath?: string; baseRev?: string; targetRev?: string },
): void {
  diffWorkbenchState.set({
    tab: "history",
    repoDir,
    filePath: opts?.filePath,
    baseRev: opts?.baseRev,
    targetRev: opts?.targetRev,
  });
}

export function openScratchDiffWorkbench(
  leftLabel: string,
  leftContent: string,
  rightLabel: string,
  rightContent: string,
  lang?: string,
): void {
  diffWorkbenchState.set({
    tab: "doc",
    leftLabel,
    leftContent,
    rightLabel,
    rightContent,
    lang,
  });
}

export function openContextPackWorkbench(repoDir?: string): void {
  diffWorkbenchState.set({ tab: "pack", repoDir });
}

export function closeDiffWorkbench(): void {
  diffWorkbenchState.set(null);
}
