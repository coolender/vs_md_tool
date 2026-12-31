import type { AiSceneId, ResolvedAiScene } from "./types.ts";

export type AiSkillCategory = "read" | "write" | "dev" | "kb";

export interface AiSkillDef {
  id: string;
  name: string;
  shortLabel: string;
  icon: string;
  slash: string;
  usage: string;
  desc: string;
  category: AiSkillCategory;
  desktopOnly?: boolean;
  needsInput?: boolean;
}

export interface AiSceneMeta {
  id: AiSceneId;
  label: string;
  shortLabel: string;
  desc: string;
}

export const AI_SCENE_OPTIONS: AiSceneMeta[] = [
  { id: "auto", label: "✨ 自动跟随", shortLabel: "✨ 自动", desc: "按关联代码库与编辑/阅读模式自动切换" },
  { id: "read", label: "📖 阅读场景", shortLabel: "📖 阅读", desc: "导读、脑图、X光重点与费曼自测" },
  { id: "write", label: "✍️ 写作场景", shortLabel: "✍️ 写作", desc: "Diff 改文档、全文体检、SVG 图表与审阅" },
  { id: "dev", label: "💻 研发场景", shortLabel: "💻 研发", desc: "代码深潜 Agent、源码核验、Git 同步与编程工具" },
  { id: "custom", label: "⭐ 自定义常用", shortLabel: "⭐ 常用", desc: "展示你在工具箱中钉选的技能（最多 8 个）" },
];

export const AI_SKILL_CATEGORIES: { id: AiSkillCategory; label: string }[] = [
  { id: "read", label: "📖 阅读理解" },
  { id: "write", label: "✍️ 写作与可视化" },
  { id: "dev", label: "💻 研发与代码库" },
  { id: "kb", label: "🗂️ 知识库整理" },
];

export const AI_SKILLS: AiSkillDef[] = [
  // 阅读理解
  {
    id: "summary",
    name: "导读总结",
    shortLabel: "📝 导读",
    icon: "📝",
    slash: "/summary",
    usage: "/summary",
    desc: "提炼核心主旨与关键结论，附章节直达链接",
    category: "read",
  },
  {
    id: "mindmap",
    name: "全景脑图",
    shortLabel: "🗺️ 脑图",
    icon: "🗺️",
    slash: "/mindmap",
    usage: "/mindmap",
    desc: "生成可点击跳转原文的 Mermaid 思维导图",
    category: "read",
  },
  {
    id: "xray",
    name: "三色 X 光",
    shortLabel: "🖍️ X光",
    icon: "🖍️",
    slash: "/xray",
    usage: "/xray",
    desc: "自动标注核心结论、关键定义与易错坑点",
    category: "read",
  },
  {
    id: "quiz",
    name: "费曼自测",
    shortLabel: "🎯 自测",
    icon: "🎯",
    slash: "/quiz",
    usage: "/quiz",
    desc: "基于当前文档生成 4 道选择题与原文解析",
    category: "read",
  },
  {
    id: "studyTutor",
    name: "名师/顾问",
    shortLabel: "🎓 辅导",
    icon: "🎓",
    slash: "/tutor",
    usage: "/tutor [cloze|socratic|drill|elder|life|career] [要求]",
    desc: "初高中精讲/自动划 ==挖空==/变式题/长辈大白话/生活与职场顾问",
    category: "read",
  },

  // 写作与可视化
  {
    id: "editDoc",
    name: "修改文档",
    shortLabel: "✏️ 改文档",
    icon: "✏️",
    slash: "/edit",
    usage: "/edit <修改指令>",
    desc: "生成红绿 Diff 补丁预览，勾选应用且支持撤回",
    category: "write",
    needsInput: true,
  },
  {
    id: "docAudit",
    name: "全文体检",
    shortLabel: "🧹 体检",
    icon: "🧹",
    slash: "/audit",
    usage: "/audit [重点方向]",
    desc: "扫描错别字、术语一致性、逻辑盲区并一键修复",
    category: "write",
  },
  {
    id: "svgChart",
    name: "SVG 图表",
    shortLabel: "📊 SVG图",
    icon: "📊",
    slash: "/svg",
    usage: "/svg [图表说明]",
    desc: "将文字或表格转为自适应亮/暗主题的纯矢量图表",
    category: "write",
  },
  {
    id: "lens",
    name: "透镜审阅",
    shortLabel: "🎭 透镜",
    icon: "🎭",
    slash: "/lens",
    usage: "/lens <architect|newbie|editor>",
    desc: "切换挑刺架构师 / 新人读者 / 精简主编视角审稿",
    category: "write",
  },
  {
    id: "viralPack",
    name: "爆款变现",
    shortLabel: "💰 变现",
    icon: "💰",
    slash: "/viral",
    usage: "/viral [xhs|wechat|video|paid|thread|pitch] [要求]",
    desc: "一键改写小红书图文、公众号爆文、短视频脚本与付费专栏售卖页",
    category: "write",
  },

  // 研发与代码库
  {
    id: "codeAgent",
    name: "代码深潜",
    shortLabel: "🕵️ 深潜",
    icon: "🕵️",
    slash: "/agent",
    usage: "/agent <技术问题>",
    desc: "只读多步自主搜索关联代码库并附真实行号证据",
    category: "dev",
    desktopOnly: true,
    needsInput: true,
  },
  {
    id: "docVsCode",
    name: "源码核验",
    shortLabel: "🔍 核验",
    icon: "🔍",
    slash: "/verify",
    usage: "/verify",
    desc: "核对文档描述与关联代码库的实际实现差异",
    category: "dev",
    desktopOnly: true,
  },
  {
    id: "gitSync",
    name: "Git 同步文档",
    shortLabel: "🔄 Git同步",
    icon: "🔄",
    slash: "/git",
    usage: "/git [base..target] [说明]",
    desc: "只读分析 Git 变更（支持跨版本范围）并生成同步文档 Diff 补丁",
    category: "dev",
    desktopOnly: true,
  },
  {
    id: "gitReview",
    name: "AI 代码走查",
    shortLabel: "🧐 走查",
    icon: "🧐",
    slash: "/review",
    usage: "/review [commit|base..target] [重点]",
    desc: "基于安全脱敏 Git Diff 进行只读缺陷、安全与性能审查",
    category: "dev",
    desktopOnly: true,
  },
  {
    id: "codingTools",
    name: "编程工具",
    shortLabel: "🚀 编程工具",
    icon: "🚀",
    slash: "/tools",
    usage: "/tools",
    desc: "带上下文只读拉起 Claude Code / Codex / Cursor / VS Code",
    category: "dev",
    desktopOnly: true,
  },

  // 知识库整理
  {
    id: "folderGuide",
    name: "目录导览",
    shortLabel: "📑 导览",
    icon: "📑",
    slash: "/guide",
    usage: "/guide",
    desc: "生成目录 README 导览地图并巡检本地断链",
    category: "kb",
    desktopOnly: true,
  },
  {
    id: "wikiLinker",
    name: "自动双链",
    shortLabel: "🕸️ 双链",
    icon: "🕸️",
    slash: "/wikilink",
    usage: "/wikilink",
    desc: "扫描同目录笔记并生成 [[双链]] 织网 Diff 补丁",
    category: "kb",
    desktopOnly: true,
  },
  {
    id: "knowledgeSynth",
    name: "跨文档综合",
    shortLabel: "🧠 综合",
    icon: "🧠",
    slash: "/synth",
    usage: "/synth [brief|skill|gaps] [主题]",
    desc: "汇总脱敏多篇笔记生成深度简报、SKILL.md 规范或矛盾盲区体检",
    category: "kb",
  },
  {
    id: "slideMaker",
    name: "路演幻灯片",
    shortLabel: "🎬 幻灯",
    icon: "🎬",
    slash: "/slides",
    usage: "/slides [受众/风格/页数]",
    desc: "将长文重排为带 --- 分页与 <!-- note: --> 讲稿的 16:9 演示文稿",
    category: "write",
  },
];

export const SCENE_PRESETS: Record<ResolvedAiScene, string[]> = {
  read: ["summary", "mindmap", "xray", "quiz"],
  write: ["editDoc", "docAudit", "svgChart", "lens"],
  dev: ["codeAgent", "gitReview", "gitSync", "docVsCode"],
};

export function getSkillById(id: string): AiSkillDef | undefined {
  return AI_SKILLS.find((s) => s.id === id);
}

export function resolveAiScene(
  configured: AiSceneId | undefined,
  editorMode: "split" | "read" | "edit",
  hasLinkedRepos: boolean,
): ResolvedAiScene | "custom" {
  if (configured && configured !== "auto") {
    return configured;
  }
  if (hasLinkedRepos) return "dev";
  if (editorMode === "edit" || editorMode === "split") return "write";
  return "read";
}

export function getVisibleSkillsForScene(
  scene: ResolvedAiScene | "custom",
  pinnedIds: string[] | undefined,
  isDesktop: boolean,
): AiSkillDef[] {
  const ids =
    scene === "custom"
      ? pinnedIds && pinnedIds.length > 0
        ? pinnedIds
        : SCENE_PRESETS.read
      : SCENE_PRESETS[scene];
  const out: AiSkillDef[] = [];
  for (const id of ids) {
    const def = getSkillById(id);
    if (!def) continue;
    if (def.desktopOnly && !isDesktop) continue;
    out.push(def);
  }
  return out;
}
