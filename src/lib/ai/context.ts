import { extractOutline } from "../markdown/parser.ts";
import { basename, parseLocalHref, resolveLocalPath } from "../utils.ts";
import { isTauri, readTextFile } from "../tauri/fs.ts";

export interface DocCandidate {
  path: string;
  relPath: string;
  content: string;
}

interface Chunk {
  relPath: string;
  heading: string;
  headingId: string;
  text: string;
}

/** 分词：同时抽取英文/数字/标识符 token、复合路径片段与中文双字/单字 */
function tokenize(s: string): string[] {
  const out: string[] = [];
  const lower = s.toLowerCase();
  const wordRe = /[a-z0-9_./-]{2,}/g;
  let m: RegExpExecArray | null;
  while ((m = wordRe.exec(lower)) !== null) {
    const tok = m[0];
    out.push(tok);
    if (tok.includes("/") || tok.includes(".") || tok.includes("-")) {
      const segs = tok.split(/[/.\\-]+/).filter((x) => x.length >= 2);
      for (const seg of segs) out.push(seg);
    }
  }
  const cjk = lower.replace(/[^\u4e00-\u9fa5]/g, "");
  for (let i = 0; i < cjk.length; i++) {
    out.push(cjk[i]);
    if (i + 1 < cjk.length) out.push(cjk.slice(i, i + 2));
  }
  return out;
}

function splitByHeadings(doc: DocCandidate): Chunk[] {
  const outline = extractOutline(doc.content);
  const lines = doc.content.split(/\r?\n/);
  if (outline.length === 0) {
    return [
      {
        relPath: doc.relPath,
        heading: basename(doc.relPath),
        headingId: "",
        text: doc.content.slice(0, 3000),
      },
    ];
  }

  const chunks: Chunk[] = [];
  if (outline[0].line > 0) {
    const intro = lines.slice(0, outline[0].line).join("\n").trim();
    if (intro) {
      chunks.push({
        relPath: doc.relPath,
        heading: basename(doc.relPath),
        headingId: "",
        text: intro,
      });
    }
  }

  for (let i = 0; i < outline.length; i++) {
    const cur = outline[i];
    const nextLine = i + 1 < outline.length ? outline[i + 1].line : lines.length;
    const body = lines.slice(cur.line, nextLine).join("\n").trim();
    if (body) {
      chunks.push({
        relPath: doc.relPath,
        heading: cur.text,
        headingId: cur.id,
        text: body.slice(0, 2800),
      });
    }
  }
  return chunks;
}

/** 为单篇文档构造紧凑且信息完整的上下文（短文全喂；长文保留大纲+问题BM25命中章节+当前章节+首尾） */
export function buildSingleDocContext(
  content: string,
  path: string | null,
  activeHeadingId: string | null = null,
  budget = 14000,
  query = "",
): string {
  const name = path ? basename(path) : "当前文档";
  const outline = extractOutline(content);
  const outlineHeader = outline.length
    ? outline.map((o) => `${"#".repeat(o.level)} ${o.text} (#${o.id})`).join("\n")
    : "(无标题)";

  if (content.length <= budget) {
    return `文档：${name}\n\n[大纲索引]\n${outlineHeader}\n\n[全文]\n${content}`;
  }

  const lines = content.split(/\r?\n/);
  let activeSnippet = "";
  if (activeHeadingId && outline.length) {
    const idx = outline.findIndex((o) => o.id === activeHeadingId);
    if (idx >= 0) {
      const start = outline[idx].line;
      const end = idx + 1 < outline.length ? outline[idx + 1].line : lines.length;
      activeSnippet = lines.slice(start, end).join("\n").slice(0, query.trim() ? 3500 : 5500);
    }
  }

  const queryTrim = query.trim();
  const queryMatches = queryTrim
    ? retrieveMultiDocContext(
        queryTrim,
        [{ path: path ?? name, relPath: name, content }],
        4,
      ).slice(0, 6400)
    : "";

  const headPart = content.slice(0, queryMatches ? 3200 : 5000);
  const tailPart = content.slice(-(queryMatches ? 1600 : 2500));
  return (
    `文档：${name}（总长 ${content.length} 字符，已智能截取）\n\n` +
    `[完整大纲索引]\n${outlineHeader}\n\n` +
    (queryMatches ? `[与当前问题最相关的章节]\n${queryMatches}\n\n` : "") +
    (activeSnippet ? `[当前所在章节]\n${activeSnippet}\n\n` : "") +
    `[文档开头]\n${headPart}\n\n[文档末尾]\n${tailPart}`
  );
}

/**
 * 轻量 BM25 多文档分段召回（纯 TS 实现，零向量库依赖）。
 */
export function retrieveMultiDocContext(
  query: string,
  docs: DocCandidate[],
  topK = 8,
): string {
  const allChunks: Chunk[] = [];
  for (const d of docs) {
    allChunks.push(...splitByHeadings(d));
  }
  if (allChunks.length === 0) return "";

  const qTokens = Array.from(new Set(tokenize(query)));
  if (qTokens.length === 0) {
    return allChunks
      .slice(0, topK)
      .map(
        (c) =>
          `[来源: ${c.relPath}${c.headingId ? `#${c.headingId}` : ""} | 章节: ${c.heading}]\n${c.text.slice(0, 1400)}`,
      )
      .join("\n\n---\n\n");
  }

  const docTokens = allChunks.map((c) => tokenize(`${c.heading}\n${c.text}`));
  const avgLen =
    docTokens.reduce((sum, arr) => sum + arr.length, 0) / docTokens.length || 1;
  const N = allChunks.length;
  const df = new Map<string, number>();

  for (const arr of docTokens) {
    const seen = new Set(arr);
    for (const tk of seen) {
      df.set(tk, (df.get(tk) ?? 0) + 1);
    }
  }

  const k1 = 1.5;
  const b = 0.75;
  const scored = allChunks.map((chunk, i) => {
    const tokens = docTokens[i];
    const tfMap = new Map<string, number>();
    for (const tk of tokens) tfMap.set(tk, (tfMap.get(tk) ?? 0) + 1);

    let score = 0;
    for (const qk of qTokens) {
      const tf = tfMap.get(qk) ?? 0;
      if (!tf) continue;
      const nq = df.get(qk) ?? 0;
      const idf = Math.log((N - nq + 0.5) / (nq + 0.5) + 1);
      score += idf * ((tf * (k1 + 1)) / (tf + k1 * (1 - b + b * (tokens.length / avgLen))));
    }
    return { chunk, score };
  });

  scored.sort((a, b2) => b2.score - a.score);
  const picked = scored.slice(0, topK).filter((x, i) => x.score > 0 || i < 3);

  return picked
    .map(
      ({ chunk }) =>
        `[来源: ${chunk.relPath}${chunk.headingId ? `#${chunk.headingId}` : ""} | 章节: ${chunk.heading}]\n${chunk.text.slice(0, 1600)}`,
    )
    .join("\n\n---\n\n");
}

const CODE_FILE_EXT_RE =
  /([A-Za-z0-9_./\\-]+\.(?:py|rs|ts|tsx|js|jsx|svelte|go|java|c|cpp|h|hpp|cs|yaml|yml|toml|json|sql|sh|ps1|ini|cfg|conf|proto|vue|rb|php|kt|swift|lua|r|bat|cmd))\b/gi;

/** 从问题或文档段落中同时抽取显式源码路径与代码符号标识符 */
export function extractCodeReferences(text: string): {
  fileHints: string[];
  symbols: string[];
} {
  const fileSet = new Set<string>();
  const symSet = new Set<string>();
  let m: RegExpExecArray | null;

  CODE_FILE_EXT_RE.lastIndex = 0;
  while ((m = CODE_FILE_EXT_RE.exec(text)) !== null) {
    const clean = m[1].replace(/\\/g, "/").replace(/^\.\//, "").toLowerCase();
    if (clean.length >= 3) fileSet.add(clean);
    const stem = basename(clean).replace(/\.[^.]+$/, "");
    if (stem.length >= 3) symSet.add(stem);
  }

  const backtickRe = /`([A-Za-z0-9_./-]{3,80})`/g;
  while ((m = backtickRe.exec(text)) !== null) {
    const raw = m[1].split(/[\\/]/).pop()?.replace(/\(\)$/, "") ?? "";
    if (raw.length >= 3) symSet.add(raw);
  }

  const identRe = /\b([A-Z][a-zA-Z0-9]{2,}|[a-z]+_[a-z0-9_]{2,})\b/g;
  while ((m = identRe.exec(text)) !== null) {
    symSet.add(m[1]);
  }

  return {
    fileHints: Array.from(fileSet).slice(0, 12),
    symbols: Array.from(symSet).slice(0, 10),
  };
}

export interface ContextWithSources {
  text: string;
  sources: string[];
}

/** 从文档/提问中抽取文件名与代码符号，并在关联目录检索真实源码实现（同时返回命中的来源文件标签） */
export async function gatherRepoCodeContextWithSources(
  docPath: string | null,
  targetText: string,
  extraRoots: string[] = [],
): Promise<ContextWithSources> {
  if (!isTauri || (!docPath && extraRoots.length === 0)) {
    return { text: "", sources: [] };
  }
  const { invoke } = await import("@tauri-apps/api/core");

  const rootMap = new Map<string, string>();
  for (const r of extraRoots) {
    const clean = r.trim().replace(/[\\/]+$/, "");
    if (!clean) continue;
    const key = clean.replace(/\\/g, "/").toLowerCase();
    if (!rootMap.has(key)) rootMap.set(key, clean);
  }

  if (rootMap.size === 0 && docPath) {
    const docDir = await invoke<string | null>("dir_of", { path: docPath });
    if (docDir) {
      let searchRoot = docDir;
      for (let i = 0; i < 2; i++) {
        const parent = await invoke<string | null>("parent_dir", { path: searchRoot });
        if (!parent) break;
        searchRoot = parent;
      }
      rootMap.set(searchRoot.replace(/\\/g, "/").toLowerCase(), searchRoot);
    }
  }

  const roots = Array.from(rootMap.values());
  if (roots.length === 0) return { text: "", sources: [] };

  const { fileHints, symbols } = extractCodeReferences(targetText);
  if (fileHints.length === 0 && symbols.length === 0) {
    return { text: "", sources: [] };
  }

  interface WorkspaceFile {
    path: string;
    rel_path: string;
    title: string;
    size: number;
    is_code: boolean;
  }

  interface SearchHit {
    path: string;
    rel_path: string;
    line: number;
    snippet: string;
  }

  const snippetBlocks: string[] = [];
  const sourceList: string[] = [];
  const sourceSeen = new Set<string>();
  let totalChars = 0;
  const maxTotalChars = 11000;
  const maxBlocks = 8;
  const wholeFilesRead = new Set<string>();
  const seenRanges = new Set<string>();

  const appendBlock = (block: string, sourceLabel: string): boolean => {
    if (snippetBlocks.length >= maxBlocks || totalChars >= maxTotalChars) return false;
    snippetBlocks.push(block);
    totalChars += block.length;
    if (sourceLabel && !sourceSeen.has(sourceLabel)) {
      sourceSeen.add(sourceLabel);
      sourceList.push(sourceLabel);
    }
    return true;
  };

  // Phase 1: 直接文件名 / 路径匹配（例如 app.py、cfg/settings.py）
  const symbolLowerSet = new Set(symbols.map((s) => s.toLowerCase()));
  for (const root of roots) {
    if (snippetBlocks.length >= 4) break;
    const files = await invoke<WorkspaceFile[]>("list_workspace_files", {
      dir: root,
      includeCode: true,
      maxFiles: 1500,
    }).catch(() => []);

    for (const f of files) {
      if (!f.is_code) continue;
      const relLower = f.rel_path.replace(/\\/g, "/").toLowerCase();
      const nameLower = basename(relLower).toLowerCase();
      const stemLower = nameLower.replace(/\.[^.]+$/, "");

      const hitByFile = fileHints.some(
        (h) => relLower === h || relLower.endsWith(`/${h}`) || nameLower === h,
      );
      const hitByStem = symbolLowerSet.has(stemLower);
      if (!hitByFile && !hitByStem) continue;

      const normPath = f.path.replace(/\\/g, "/").toLowerCase();
      if (wholeFilesRead.has(normPath)) continue;

      const codeText = await invoke<string>("read_file_lines", {
        path: f.path,
        startLine: 1,
        endLine: 120,
      }).catch(() => "");
      if (codeText) {
        wholeFilesRead.add(normPath);
        const rootName = basename(root);
        appendBlock(
          `### [${rootName}] ${f.rel_path} (源码文件)\n\`\`\`\n${codeText}\n\`\`\``,
          `[${rootName}] ${f.rel_path}`,
        );
      }
      if (snippetBlocks.length >= 4 || totalChars >= maxTotalChars) break;
    }
  }

  // Phase 2: 按代码符号检索命中片段（补充调用处与细节）
  for (const term of symbols.slice(0, 6)) {
    if (snippetBlocks.length >= maxBlocks || totalChars >= maxTotalChars) break;
    for (const root of roots) {
      const hits = await invoke<SearchHit[]>("search_in_dir", {
        dir: root,
        query: term,
        caseSensitive: false,
        includeCode: true,
        maxResults: 15,
      }).catch(() => []);

      const codeHits = hits.filter((h) => !/\.(md|markdown|mdx|txt)$/i.test(h.rel_path));
      for (const h of codeHits.slice(0, 2)) {
        const start = Math.max(1, h.line - 12);
        const end = h.line + 20;
        const normPath = h.path.replace(/\\/g, "/").toLowerCase();
        if (wholeFilesRead.has(normPath) && end <= 120) continue;

        const key = `${normPath}:${Math.floor(start / 10)}`;
        if (seenRanges.has(key)) continue;
        seenRanges.add(key);

        const codeText = await invoke<string>("read_file_lines", {
          path: h.path,
          startLine: start,
          endLine: end,
        }).catch(() => "");
        if (codeText) {
          const rootName = basename(root);
          appendBlock(
            `### [${rootName}] ${h.rel_path} (命中 \`${term}\` @ L${h.line})\n\`\`\`\n${codeText}\n\`\`\``,
            `[${rootName}] ${h.rel_path}`,
          );
        }
        if (snippetBlocks.length >= maxBlocks || totalChars >= maxTotalChars) break;
      }
      if (snippetBlocks.length >= maxBlocks || totalChars >= maxTotalChars) break;
    }
  }

  return { text: snippetBlocks.join("\n\n"), sources: sourceList };
}

export async function gatherRepoCodeContext(
  docPath: string | null,
  targetText: string,
  extraRoots: string[] = [],
): Promise<string> {
  const res = await gatherRepoCodeContextWithSources(docPath, targetText, extraRoots);
  return res.text;
}

/** 扫描所有关联目录内的 Markdown/文本资料文档并执行 BM25 相关章节召回 */
export async function gatherLinkedDocsContext(
  query: string,
  linkedDirs: string[],
  excludePaths: string[] = [],
): Promise<ContextWithSources> {
  if (!isTauri || linkedDirs.length === 0) return { text: "", sources: [] };
  const { invoke } = await import("@tauri-apps/api/core");

  interface WorkspaceFile {
    path: string;
    rel_path: string;
    title: string;
    size: number;
    is_code: boolean;
  }

  const excluded = new Set(
    excludePaths
      .filter((p) => Boolean(p && p.trim()))
      .map((p) => p.replace(/\\/g, "/").toLowerCase()),
  );

  const candidates: DocCandidate[] = [];
  for (const dir of linkedDirs) {
    if (candidates.length >= 30) break;
    const files = await invoke<WorkspaceFile[]>("list_workspace_files", {
      dir,
      includeCode: false,
      maxFiles: 60,
    }).catch(() => []);
    const dirName = basename(dir);
    for (const f of files) {
      if (candidates.length >= 30) break;
      const norm = f.path.replace(/\\/g, "/").toLowerCase();
      if (excluded.has(norm)) continue;
      excluded.add(norm);
      try {
        const content = await readTextFile(f.path);
        candidates.push({
          path: f.path,
          relPath: `[${dirName}] ${f.rel_path}`,
          content,
        });
      } catch {
        /* skip */
      }
    }
  }

  if (candidates.length === 0) return { text: "", sources: [] };
  const retrieved = retrieveMultiDocContext(query, candidates, 5);
  if (!retrieved) return { text: "", sources: [] };

  const sources: string[] = [];
  const seen = new Set<string>();
  const re = /^\[来源:\s*([^\n|#]+)/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(retrieved)) !== null) {
    const label = m[1].trim();
    if (label && !seen.has(label)) {
      seen.add(label);
      sources.push(label);
    }
  }

  return { text: retrieved, sources: sources.slice(0, 5) };
}

/** 扫描当前文档所在目录的全部 Markdown 文件并巡检断链 */
export async function scanFolderAndBrokenLinks(docPath: string): Promise<{
  dirName: string;
  filesMeta: { relPath: string; title: string; summary: string }[];
  brokenLinks: { file: string; link: string }[];
}> {
  const { invoke } = await import("@tauri-apps/api/core");
  const dir = await invoke<string | null>("dir_of", { path: docPath });
  if (!dir) throw new Error("无法获取当前文档目录");

  interface WorkspaceFile {
    path: string;
    rel_path: string;
    title: string;
    size: number;
    is_code: boolean;
  }

  const allFiles = await invoke<WorkspaceFile[]>("list_workspace_files", {
    dir,
    includeCode: false,
    maxFiles: 120,
  });

  const existingSet = new Set(
    allFiles.map((f) => f.path.replace(/\\/g, "/").toLowerCase()),
  );

  const filesMeta: { relPath: string; title: string; summary: string }[] = [];
  const brokenLinks: { file: string; link: string }[] = [];
  const linkRe = /!?\[[^\]]*\]\(([^)]+)\)/g;

  for (const f of allFiles) {
    let content = "";
    try {
      content = await readTextFile(f.path);
    } catch {
      continue;
    }
    const cleanSummary = content
      .replace(/^---[\s\S]*?---/, "")
      .replace(/^#+\s.*$/gm, "")
      .replace(/```[\s\S]*?```/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 120);

    filesMeta.push({
      relPath: f.rel_path,
      title: f.title,
      summary: cleanSummary || "(空)",
    });

    let m: RegExpExecArray | null;
    linkRe.lastIndex = 0;
    while ((m = linkRe.exec(content)) !== null) {
      const href = m[1].trim().split(/\s+/)[0];
      if (!href || href.startsWith("#") || /^(https?:|mailto:|data:|tel:)/i.test(href)) {
        continue;
      }
      const { path: rawPath } = parseLocalHref(href);
      if (!rawPath) continue;
      const resolved = resolveLocalPath(f.path, rawPath);
      if (!resolved) continue;
      if (/\.(md|markdown|mdx|txt)$/i.test(resolved)) {
        const norm = resolved.replace(/\\/g, "/").toLowerCase();
        if (!existingSet.has(norm)) {
          // 如果指向目录外（如 ../../src/doc/README.md），再尝试实际读盘确认一次
          try {
            await readTextFile(resolved);
          } catch {
            brokenLinks.push({ file: f.rel_path, link: href });
          }
        }
      }
    }
  }

  return {
    dirName: basename(dir),
    filesMeta,
    brokenLinks,
  };
}
