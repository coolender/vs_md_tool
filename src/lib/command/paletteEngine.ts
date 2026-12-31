export type PaletteCategory =
  | "command"
  | "tab"
  | "file"
  | "outline"
  | "template"
  | "skill";

export interface PaletteItem {
  id: string;
  category: PaletteCategory;
  icon: string;
  title: string;
  subtitle?: string;
  shortcut?: string;
  keywords?: string;
  priority?: number;
  run?: () => void | Promise<void>;
}

export interface ParsedPaletteQuery {
  mode: "all" | "command" | "outline" | "template" | "skill";
  query: string;
}

export function parsePaletteQuery(raw: string): ParsedPaletteQuery {
  const s = (raw ?? "").trimStart();
  if (s.startsWith(">")) return { mode: "command", query: s.slice(1).trim() };
  if (s.startsWith("#")) return { mode: "outline", query: s.slice(1).trim() };
  if (s.startsWith("@")) return { mode: "template", query: s.slice(1).trim() };
  if (s.startsWith("/")) return { mode: "skill", query: s.slice(1).trim() };
  return { mode: "all", query: s.trim() };
}

/** 轻量模糊匹配评分：支持精确前缀、子串、词界及子序列加权 */
export function fuzzyScore(query: string, text: string, keywords = ""): number {
  const q = (query ?? "").trim().toLowerCase();
  if (!q) return 1;

  const t = (text ?? "").toLowerCase();
  const hay = `${t} ${(keywords ?? "").toLowerCase()}`;

  if (t === q) return 200;
  if (t.startsWith(q)) return 150 - Math.min(30, t.length - q.length);

  const subIdx = t.indexOf(q);
  if (subIdx >= 0) {
    const atBoundary = subIdx === 0 || /[\s/_.:-]/.test(t[subIdx - 1]);
    return (atBoundary ? 120 : 92) - Math.min(25, subIdx);
  }

  const kwIdx = hay.indexOf(q);
  if (kwIdx >= 0) return 70;

  // 子序列匹配
  let qi = 0;
  let score = 0;
  let streak = 0;
  for (let i = 0; i < hay.length && qi < q.length; i++) {
    if (hay[i] === q[qi]) {
      streak++;
      score += 4 + Math.min(streak * 2, 10);
      qi++;
    } else {
      streak = 0;
    }
  }
  if (qi < q.length) return 0;
  return score;
}

const DEFAULT_CATEGORY_WEIGHT: Record<PaletteCategory, number> = {
  command: 12,
  tab: 10,
  skill: 9,
  outline: 8,
  template: 7,
  file: 5,
};

export function rankPaletteItems<T extends PaletteItem>(
  items: T[],
  rawQuery: string,
  limit = 60,
): { mode: ParsedPaletteQuery["mode"]; items: T[] } {
  const { mode, query } = parsePaletteQuery(rawQuery);
  const filtered =
    mode === "all" ? items : items.filter((item) => item.category === mode);

  const scored: { item: T; score: number }[] = [];
  for (const item of filtered) {
    const fs = fuzzyScore(query, item.title, `${item.subtitle ?? ""} ${item.keywords ?? ""}`);
    if (fs <= 0) continue;
    const total =
      fs + (item.priority ?? 0) + (query ? 0 : DEFAULT_CATEGORY_WEIGHT[item.category] ?? 0);
    scored.push({ item, score: total });
  }

  scored.sort((a, b) => b.score - a.score || a.item.title.localeCompare(b.item.title));
  return { mode, items: scored.slice(0, limit).map((x) => x.item) };
}
