export interface VaultTaskItem {
  line: number;
  done: boolean;
  text: string;
}

export interface VaultLinkRef {
  raw_target: string;
  line: number;
  kind: "wikilink" | "mdlink";
}

export interface VaultNoteMeta {
  path: string;
  rel_path: string;
  title: string;
  size: number;
  words: number;
  tags: string[];
  headings: string[];
  tasks: VaultTaskItem[];
  outgoing: VaultLinkRef[];
}

export interface VaultGraphEdge {
  source_rel: string;
  target_rel: string;
  kind: "wikilink" | "mdlink";
  line: number;
}

export interface VaultBrokenLink {
  source_path: string;
  source_rel: string;
  raw_target: string;
  line: number;
  kind: "wikilink" | "mdlink";
}

export interface VaultGraphScan {
  root: string;
  notes: VaultNoteMeta[];
  edges: VaultGraphEdge[];
  broken_links: VaultBrokenLink[];
  orphan_rel_paths: string[];
  total_tasks: number;
  done_tasks: number;
}

export interface GraphLayoutNode {
  meta: VaultNoteMeta;
  x: number;
  y: number;
  r: number;
  inDegree: number;
  outDegree: number;
  degree: number;
  isFocus: boolean;
  isNeighbor: boolean;
  isOrphan: boolean;
}

export interface GraphLayoutEdge {
  source: GraphLayoutNode;
  target: GraphLayoutNode;
  kind: "wikilink" | "mdlink";
  line: number;
  highlighted: boolean;
}

export interface GraphLayoutResult {
  width: number;
  height: number;
  nodes: GraphLayoutNode[];
  edges: GraphLayoutEdge[];
  allTags: { tag: string; count: number }[];
}

function stripMdExt(name: string): string {
  return name.replace(/\.(markdown|mdx|md|txt)$/i, "");
}

function normSlashLower(s: string): string {
  return s.replace(/\\/g, "/").trim().toLowerCase();
}

function isHexColor(tag: string): boolean {
  return /^(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(tag);
}

function pushTag(tags: string[], raw: string) {
  const cleaned = raw.trim().replace(/^#/, "").replace(/^["',;.()]+|["',;.()]+$/g, "");
  if (!cleaned || cleaned.length > 32) return;
  if (/^\d+$/.test(cleaned)) return;
  if (isHexColor(cleaned) && !/[\u4e00-\u9fff]/.test(cleaned)) return;
  if (!tags.some((t) => t.toLowerCase() === cleaned.toLowerCase())) {
    tags.push(cleaned);
  }
}

function countWords(text: string): number {
  const cjk = (text.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const ascii = (text.replace(/[\u4e00-\u9fff]/g, " ").match(/[A-Za-z0-9_]+/g) ?? []).length;
  return cjk + ascii;
}

/** 解析单篇 Markdown 文档元数据（标签、标题、待办、出链），供无文件系统环境下构建多标签图谱 */
export function parseNoteMetadata(
  content: string,
  relPath: string,
  fullPath = relPath,
): VaultNoteMeta {
  const lines = content.split(/\r?\n/);
  const tags: string[] = [];
  const headings: string[] = [];
  const tasks: VaultTaskItem[] = [];
  const outgoing: VaultLinkRef[] = [];

  let bodyStart = 0;
  if (lines[0]?.trim() === "---") {
    let endIdx = 0;
    for (let i = 1; i < Math.min(lines.length, 60); i++) {
      const t = lines[i].trim();
      if (t === "---" || t === "...") {
        endIdx = i + 1;
        break;
      }
    }
    if (endIdx > 0) {
      bodyStart = endIdx;
      let inTagList = false;
      for (let i = 1; i < endIdx - 1; i++) {
        const trimmed = lines[i].trim();
        if (trimmed.startsWith("tags:")) {
          const val = trimmed.slice(5).trim();
          if (!val) {
            inTagList = true;
          } else {
            inTagList = false;
            const inner = val.replace(/^\[|\]$/g, "");
            for (const part of inner.split(/[,，]/)) pushTag(tags, part);
          }
        } else if (inTagList) {
          if (trimmed.startsWith("- ")) pushTag(tags, trimmed.slice(2));
          else if (trimmed && !trimmed.startsWith("#")) inTagList = false;
        }
      }
    }
  }

  let title = stripMdExt(relPath.replace(/\\/g, "/").split("/").pop() || relPath);
  let foundH1 = false;
  let inFence = false;

  for (let i = bodyStart; i < lines.length; i++) {
    const line = lines[i];
    const lineNo = i + 1;
    const trimStart = line.trimStart();
    if (/^(```|~~~)/.test(trimStart)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    const hMatch = trimStart.match(/^(#{1,3})\s+(.+)$/);
    if (hMatch) {
      const hText = hMatch[2].trim();
      if (hMatch[1].length === 1 && !foundH1 && hText) {
        title = hText;
        foundH1 = true;
      }
      if (headings.length < 40 && hText) headings.push(hText.slice(0, 80));
      continue;
    }

    // 任务清单
    const taskMatch = trimStart.match(/^[-*]\s+\[([ xX])\]\s+(.+)$/);
    if (taskMatch && tasks.length < 40) {
      tasks.push({
        line: lineNo,
        done: taskMatch[1].toLowerCase() === "x",
        text: taskMatch[2].trim().slice(0, 180),
      });
    }

    // [[WikiLink]]
    const wikiRe = /(!?)\[\[([^\]]+)\]\]/g;
    let wm: RegExpExecArray | null;
    while ((wm = wikiRe.exec(line)) !== null) {
      if (wm[1] === "!") continue;
      const docPart = wm[2].split("|")[0].split("#")[0].trim();
      if (docPart) outgoing.push({ raw_target: docPart, line: lineNo, kind: "wikilink" });
    }

    // [text](relative-md-link)
    const mdRe = /(!?)\[[^\]]*\]\(([^)]+)\)/g;
    let mm: RegExpExecArray | null;
    while ((mm = mdRe.exec(line)) !== null) {
      if (mm[1] === "!") continue;
      const rawHref = mm[2].trim().replace(/^<|>$/g, "").split(/\s+/)[0] ?? "";
      const lower = rawHref.toLowerCase();
      if (
        !rawHref ||
        rawHref.startsWith("#") ||
        /^(https?:|mailto:|data:|blob:|tel:|javascript:)/.test(lower)
      ) {
        continue;
      }
      const pathOnly = rawHref.split("#")[0].split("?")[0].trim();
      const fname = pathOnly.split(/[\\/]/).pop() ?? "";
      if (/\.(md|markdown|mdx|txt)$/i.test(pathOnly) || (fname && !fname.includes("."))) {
        outgoing.push({ raw_target: pathOnly, line: lineNo, kind: "mdlink" });
      }
    }

    // #tag（跳过行内代码、链接括号与 [[...]]）
    const cleanedLine = line
      .replace(/`[^`]*`/g, " ")
      .replace(/\[\[[^\]]*\]\]/g, " ")
      .replace(/\]\([^)]*\)/g, "] ");
    const tagRe = /(^|[\s(（[，。；：|,])#([\w\u4e00-\u9fff][\w\u4e00-\u9fff/-]{0,31})/g;
    let tm: RegExpExecArray | null;
    while ((tm = tagRe.exec(cleanedLine)) !== null) {
      pushTag(tags, tm[2]);
    }
  }

  return {
    path: fullPath,
    rel_path: relPath,
    title,
    size: content.length,
    words: countWords(content),
    tags,
    headings,
    tasks,
    outgoing,
  };
}

/** 浏览器/未打开本地目录时，基于当前打开的所有标签构建内存知识图谱 */
export function buildGraphFromTabs(
  tabItems: { path: string | null; name: string; content: string }[],
): VaultGraphScan {
  const notes: VaultNoteMeta[] = [];
  let total_tasks = 0;
  let done_tasks = 0;

  for (let i = 0; i < tabItems.length; i++) {
    const t = tabItems[i];
    const rel = t.name || (t.path ? t.path.split(/[\\/]/).pop() ?? `Note-${i + 1}.md` : `Note-${i + 1}.md`);
    const meta = parseNoteMetadata(t.content, rel, t.path ?? rel);
    total_tasks += meta.tasks.length;
    done_tasks += meta.tasks.filter((tk) => tk.done).length;
    notes.push(meta);
  }

  const byRelStem = new Map<string, number>();
  const byStem = new Map<string, number>();
  notes.forEach((n, idx) => {
    const relStem = stripMdExt(normSlashLower(n.rel_path));
    byRelStem.set(relStem, idx);
    const stem = relStem.split("/").pop() ?? relStem;
    if (!byStem.has(stem)) byStem.set(stem, idx);
  });

  const edges: VaultGraphEdge[] = [];
  const edgeSeen = new Set<string>();
  const broken_links: VaultBrokenLink[] = [];
  const inDeg = new Array<number>(notes.length).fill(0);
  const outDeg = new Array<number>(notes.length).fill(0);

  notes.forEach((note, srcIdx) => {
    for (const link of note.outgoing) {
      const key = stripMdExt(normSlashLower(link.raw_target)).replace(/^\.\//, "");
      const stem = key.split("/").pop() ?? key;
      const dstIdx = byRelStem.get(key) ?? byStem.get(stem);
      if (dstIdx === undefined) {
        broken_links.push({
          source_path: note.path,
          source_rel: note.rel_path,
          raw_target: link.raw_target,
          line: link.line,
          kind: link.kind,
        });
      } else if (dstIdx !== srcIdx) {
        const edgeId = `${srcIdx}->${dstIdx}:${link.kind}`;
        if (!edgeSeen.has(edgeId)) {
          edgeSeen.add(edgeId);
          outDeg[srcIdx]++;
          inDeg[dstIdx]++;
          edges.push({
            source_rel: note.rel_path,
            target_rel: notes[dstIdx].rel_path,
            kind: link.kind,
            line: link.line,
          });
        }
      }
    }
  });

  const orphan_rel_paths =
    notes.length > 1
      ? notes.filter((_, i) => inDeg[i] === 0 && outDeg[i] === 0).map((n) => n.rel_path)
      : [];

  return {
    root: "(当前打开标签)",
    notes,
    edges,
    broken_links,
    orphan_rel_paths,
    total_tasks,
    done_tasks,
  };
}

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

/** 确定性力导向布局（70 次迭代，零外部依赖，适合 SVG 交互渲染） */
export function layoutForceGraph(
  scan: VaultGraphScan,
  opts?: {
    width?: number;
    height?: number;
    focusRelPath?: string | null;
    tagFilter?: string;
    query?: string;
  },
): GraphLayoutResult {
  const width = opts?.width ?? 920;
  const height = opts?.height ?? 540;
  const padX = Math.min(110, Math.round(width * 0.12));
  const padY = 60;
  const pad = padX;
  const tagFilter = (opts?.tagFilter ?? "").trim().toLowerCase();
  const query = (opts?.query ?? "").trim().toLowerCase();

  // 统计全库标签频次
  const tagCounts = new Map<string, number>();
  for (const n of scan.notes) {
    for (const tg of n.tags) {
      tagCounts.set(tg, (tagCounts.get(tg) ?? 0) + 1);
    }
  }
  const allTags = [...tagCounts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
    .slice(0, 24);

  const visibleNotes = scan.notes.filter((n) => {
    if (tagFilter && !n.tags.some((t) => t.toLowerCase() === tagFilter)) return false;
    if (query) {
      const hay = `${n.title} ${n.rel_path} ${n.tags.join(" ")}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  const visibleSet = new Set(visibleNotes.map((n) => n.rel_path));
  const visibleEdges = scan.edges.filter(
    (e) => visibleSet.has(e.source_rel) && visibleSet.has(e.target_rel),
  );

  const inDeg = new Map<string, number>();
  const outDeg = new Map<string, number>();
  for (const e of visibleEdges) {
    outDeg.set(e.source_rel, (outDeg.get(e.source_rel) ?? 0) + 1);
    inDeg.set(e.target_rel, (inDeg.get(e.target_rel) ?? 0) + 1);
  }

  const focus = opts?.focusRelPath ?? null;
  const neighbors = new Set<string>();
  if (focus) {
    for (const e of visibleEdges) {
      if (e.source_rel === focus) neighbors.add(e.target_rel);
      if (e.target_rel === focus) neighbors.add(e.source_rel);
    }
  }

  const orphanSet = new Set(scan.orphan_rel_paths);
  const cx = width / 2;
  const cy = height / 2;
  const radiusInit = Math.min(width, height) * 0.34;

  const nodes: GraphLayoutNode[] = visibleNotes.map((meta, idx) => {
    const idg = inDeg.get(meta.rel_path) ?? 0;
    const odg = outDeg.get(meta.rel_path) ?? 0;
    const deg = idg + odg;
    const seed = hashString(meta.rel_path);
    const angle =
      (visibleNotes.length > 0 ? (idx / visibleNotes.length) * Math.PI * 2 : 0) +
      ((seed % 100) / 100) * 0.25;
    const ring = visibleNotes.length === 1 ? 0 : radiusInit * (0.55 + ((seed >> 4) % 45) / 100);
    return {
      meta,
      x: cx + Math.cos(angle) * ring,
      y: cy + Math.sin(angle) * ring,
      r: Math.min(26, 9 + Math.sqrt(deg) * 4.5 + (meta.rel_path === focus ? 3 : 0)),
      inDegree: idg,
      outDegree: odg,
      degree: deg,
      isFocus: meta.rel_path === focus,
      isNeighbor: neighbors.has(meta.rel_path),
      isOrphan: orphanSet.has(meta.rel_path),
    };
  });

  const nodeByRel = new Map<string, GraphLayoutNode>();
  for (const n of nodes) nodeByRel.set(n.meta.rel_path, n);

  const pairs: { s: GraphLayoutNode; t: GraphLayoutNode }[] = [];
  for (const e of visibleEdges) {
    const s = nodeByRel.get(e.source_rel);
    const t = nodeByRel.get(e.target_rel);
    if (s && t) pairs.push({ s, t });
  }

  // 确定性 Fruchterman-Reingold 风格力导向迭代
  if (nodes.length > 1) {
    const area = Math.max(10_000, (width - pad * 2) * (height - pad * 2));
    const k = Math.sqrt(area / nodes.length) * 0.85;
    const dispX = new Float64Array(nodes.length);
    const dispY = new Float64Array(nodes.length);
    const idxByRel = new Map<string, number>();
    nodes.forEach((n, i) => idxByRel.set(n.meta.rel_path, i));

    for (let iter = 0; iter < 70; iter++) {
      dispX.fill(0);
      dispY.fill(0);
      const temp = Math.max(2, (1 - iter / 70) * 32);

      // 斥力
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          let dx = nodes[i].x - nodes[j].x;
          let dy = nodes[i].y - nodes[j].y;
          let dist = Math.hypot(dx, dy);
          if (dist < 0.01) {
            dx = 0.5;
            dy = 0.5;
            dist = Math.hypot(dx, dy);
          }
          const force = (k * k) / dist;
          const fx = (dx / dist) * force;
          const fy = (dy / dist) * force;
          dispX[i] += fx;
          dispY[i] += fy;
          dispX[j] -= fx;
          dispY[j] -= fy;
        }
      }

      // 引力
      for (const p of pairs) {
        const i = idxByRel.get(p.s.meta.rel_path)!;
        const j = idxByRel.get(p.t.meta.rel_path)!;
        const dx = p.s.x - p.t.x;
        const dy = p.s.y - p.t.y;
        const dist = Math.max(0.01, Math.hypot(dx, dy));
        const force = (dist * dist) / Math.max(10, k * 1.4);
        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;
        dispX[i] -= fx;
        dispY[i] -= fy;
        dispX[j] += fx;
        dispY[j] += fy;
      }

      // 向心重力 + 位置更新并限幅
      for (let i = 0; i < nodes.length; i++) {
        dispX[i] += (cx - nodes[i].x) * 0.06;
        dispY[i] += (cy - nodes[i].y) * 0.06;
        const len = Math.hypot(dispX[i], dispY[i]);
        if (len > 0.01) {
          const step = Math.min(len, temp);
          nodes[i].x += (dispX[i] / len) * step;
          nodes[i].y += (dispY[i] / len) * step;
        }
        nodes[i].x = Math.max(padX, Math.min(width - padX, nodes[i].x));
        nodes[i].y = Math.max(padY, Math.min(height - padY, nodes[i].y));
      }
    }
  }

  const edges: GraphLayoutEdge[] = visibleEdges
    .map((e) => {
      const source = nodeByRel.get(e.source_rel);
      const target = nodeByRel.get(e.target_rel);
      if (!source || !target) return null;
      const highlighted = Boolean(focus && (e.source_rel === focus || e.target_rel === focus));
      return { source, target, kind: e.kind, line: e.line, highlighted };
    })
    .filter((e): e is GraphLayoutEdge => e !== null);

  return { width, height, nodes, edges, allTags };
}
