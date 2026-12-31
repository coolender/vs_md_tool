export type SynthMode = "brief" | "skill" | "gaps";

export const SYNTH_MODES: {
  id: SynthMode;
  icon: string;
  label: string;
  shortLabel: string;
  desc: string;
}[] = [
  { id: "brief", icon: "🧠", label: "跨文档深度综合简报", shortLabel: "深度简报", desc: "串联多篇笔记提炼带来源引用的共识结论、分歧对照表与行动建议" },
  { id: "skill", icon: "📜", label: "编译专属 SKILL.md 规范", shortLabel: "编译SKILL", desc: "提炼可复用的 AI 规则手册与工作流（YAML frontmatter + 严格约束）" },
  { id: "gaps", icon: "🔎", label: "矛盾与知识盲区体检", shortLabel: "盲区体检", desc: "核查多篇笔记间的口径冲突、过期假设、断链与待补充证据" },
];

export function parseSynthMode(token?: string): SynthMode {
  const s = (token || "").trim().toLowerCase();
  if (["skill", "rule", "rules", "agents", "claude", "规范", "手册"].includes(s)) return "skill";
  if (["gaps", "gap", "conflict", "audit", "矛盾", "盲区", "体检"].includes(s)) return "gaps";
  return "brief";
}

export function buildKnowledgeSynthPrompt(opts: {
  mode: SynthMode;
  compiledContext: string;
  topic?: string;
}): string {
  const truncated = opts.compiledContext.length > 26_000;
  const ctx = truncated ? opts.compiledContext.slice(0, 26_000) : opts.compiledContext;

  const roleMap: Record<SynthMode, string> = {
    brief: [
      "你是顶级的知识架构与深度研究分析师。请基于以下经过脱敏的多篇本地笔记，输出一份**跨文档综合简报**：",
      "1. **核心结论（TL;DR）**：3~5 条高密度结论，每条末尾必须标注来源 `[来源: 文件名]`；",
      "2. **跨文档共识与关键分歧对照表**（Markdown 表格）；",
      "3. **可立刻执行的下一步清单（P0 / P1）**。",
    ].join("\n"),
    skill: [
      "你是 AI Agent 工作流专家。请将以下多篇笔记中的经验、边界条件、命令与规范，提炼为一份可直接放入 `.agents/skills/` 或项目根目录 `AGENTS.md` 的标准 **`SKILL.md`**：",
      "1. 顶部包含合法 YAML frontmatter（`name`、`description`）；",
      "2. 正文结构：适用场景 → 必守铁律 / 红线 → 标准分步流程 → 验证与自检清单；",
      "3. 去除闲聊与重复表述，每条规则都必须可执行、可验证。",
    ].join("\n"),
    gaps: [
      "你是极其严谨的知识库总编与审计师。请审查以下多篇本地笔记，输出**矛盾与知识盲区体检报告**：",
      "1. **口径冲突清单**：指出不同文档之间相互矛盾的数字、版本、定义或结论（附文件名引用）；",
      "2. **知识盲区与缺失链接**：哪些主题只提了一半或缺少关键实证/模板；",
      "3. **建议补写的新笔记标题与 `[[双链]]` 织网建议**。",
    ].join("\n"),
  };

  return [
    roleMap[opts.mode],
    opts.topic?.trim() ? `\n本次聚焦主题：${opts.topic.trim()}` : "",
    "",
    `【脱敏后的知识库上下文${truncated ? "（已截断前 26000 字符）" : ""}】`,
    ctx,
    "",
    "硬性要求：严格依据上方上下文作答，绝不编造不存在的引用或文件。",
  ]
    .filter(Boolean)
    .join("\n");
}
