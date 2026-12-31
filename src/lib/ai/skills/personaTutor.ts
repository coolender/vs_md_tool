export type TutorMode = "socratic" | "cloze" | "drill" | "elder" | "life" | "career";

export const TUTOR_MODES: {
  id: TutorMode;
  icon: string;
  label: string;
  shortLabel: string;
  desc: string;
  isEditPlan?: boolean;
}[] = [
  { id: "cloze", icon: "✏️", label: "自动划考点挖空", shortLabel: "划挖空", desc: "生成 vsm-edit Diff，一键给关键公式/考点套上 ==遮罩== 方便背诵", isEditPlan: true },
  { id: "socratic", icon: "🎓", label: "初高中名师精讲", shortLabel: "名师精讲", desc: "苏格拉底式启发推导、核心考点拆解与易错陷阱提示（支持 KaTeX）" },
  { id: "drill", icon: "📝", label: "举一反三变式卷", shortLabel: "变式出题", desc: "生成基础/真题/拔高 3 道变式题，答案默认折叠防偷看" },
  { id: "elder", icon: "👴", label: "长辈大白话解读", shortLabel: "大白话", desc: "把说明书/体检单/合同/科技新闻翻译成温暖清晰的口语要点与防坑提醒" },
  { id: "life", icon: "🌸", label: "女性/家庭规划师", shortLabel: "生活规划", desc: "围绕精力管理、攒钱目标或家庭日程给出可立刻执行的小步骤" },
  { id: "career", icon: "💼", label: "职场·训练·决策官", shortLabel: "职场决策", desc: "打磨 STAR 述职成果、量化训练计划或做风险收益理性矩阵" },
];

export function parseTutorMode(token?: string): TutorMode {
  const s = (token || "").trim().toLowerCase();
  switch (s) {
    case "cloze":
    case "mask":
    case "挖空":
    case "背诵":
      return "cloze";
    case "drill":
    case "quiz":
    case "exam":
    case "出题":
    case "变式":
      return "drill";
    case "elder":
    case "senior":
    case "plain":
    case "长辈":
    case "大白话":
      return "elder";
    case "life":
    case "women":
    case "family":
    case "生活":
    case "家庭":
      return "life";
    case "career":
    case "men":
    case "star":
    case "gym":
    case "职场":
    case "决策":
      return "career";
    default:
      return "socratic";
  }
}

/** 生成用于 vsm-edit 预览卡片的「自动划 ==考点== 挖空」提示词 */
export function buildAutoClozeEditPrompt(
  docContent: string,
  docPath?: string | null,
  instruction?: string,
): string {
  const truncated = docContent.length > 18_000;
  const body = truncated ? docContent.slice(0, 18_000) : docContent;
  return [
    "你是一名经验丰富的中高考教研老师。请帮用户在当前笔记中**精准圈出最值得背诵的考点**，用 `==考点==` 语法包裹，生成结构化 `vsm-edit` Diff 补丁（供用户开启「🧠 挖空背诵遮罩」与打印空白默写卷）。",
    instruction?.trim() ? `学生重点要求：${instruction.trim()}` : "",
    "",
    `【当前文档：${docPath || "学习笔记.md"}${truncated ? "（已截断前 18000 字符）" : ""}】`,
    `\`\`\`markdown\n${body}\n\`\`\``,
    "",
    "严格要求：",
    "1. 每处挖空应短小精准（关键公式、定义词、年份/事件、英语搭配、易错结论），不要把整段文字全涂黄；",
    "2. 已经存在 `==...==` 的地方不要重复嵌套；不要修改标题行与代码块；",
    "3. 只输出一个 ```vsm-edit JSON 代码块（`search` 必须逐字匹配原文）：",
    "```vsm-edit",
    `{
  "summary": "自动标出核心背诵挖空（==考点==）",
  "edits": [
    {
      "summary": "🧠 挖空：补充考点简述",
      "mode": "replace",
      "search": "原文逐字片段",
      "replace": "带 ==核心考点== 包裹的片段"
    }
  ]
}`,
    "```",
  ]
    .filter(Boolean)
    .join("\n");
}

/** 构建面向全人群的 /tutor 辅导与顾问提示词 */
export function buildPersonaTutorPrompt(opts: {
  mode: TutorMode;
  docContent: string;
  docPath?: string | null;
  instruction?: string;
}): string {
  if (opts.mode === "cloze") {
    return buildAutoClozeEditPrompt(opts.docContent, opts.docPath, opts.instruction);
  }
  const truncated = opts.docContent.length > 18_000;
  const body = truncated ? opts.docContent.slice(0, 18_000) : opts.docContent;

  const roleText: Record<Exclude<TutorMode, "cloze">, string> = {
    socratic: [
      "你是一位耐心、通透的初高中金牌老师。请结合文档内容做**苏格拉底式启发精讲**：",
      "1. 用最通俗的生活类比一句话讲清本质；",
      "2. 拆解核心公式/概念推导链（数学公式用标准 `$...$` / `$$...$$`）；",
      "3. 点出 2~3 个考场最易失分的坑点与口诀；",
      "4. 最后提 1 个启发思考题，引导孩子自己想通下一步。",
    ].join("\n"),
    drill: [
      "你是一位中高考命题研究员。请根据文档知识点，出 **3 道阶梯式举一反三变式题**：",
      "- 第 1 题：【基础巩固】；第 2 题：【中考/高考常规】；第 3 题：【压轴拓展】。",
      "- 每道题的答案与详细解析**必须包裹在 `<details><summary>👀 查看答案与解析</summary> ... </details>` 折叠块内**，方便学生先独立作答再点开核对！",
    ].join("\n"),
    elder: [
      "请把以下文档内容翻译成**长辈一看就懂、听了放心的温暖大白话**：",
      "1. 去掉晦涩术语、英文缩写和复杂公式，每条只说一件事，分条编号；",
      "2. 先说最重要的结论「要注意什么 / 怎么操作」；",
      "3. 附 2 条贴心的安全/防诈骗/健康核实提醒（如涉及医疗，务必提醒遵医嘱）。",
    ].join("\n"),
    life: [
      "你是一位温柔且务实的女性成长、理财与家庭生活规划师。请结合文档给出：",
      "1. 关键观察（精简、无说教感、尊重个体节奏）；",
      "2. **本周就能立刻做到的 3 件微小行动**（附耗时估算）；",
      "3. 若文档含收支/睡眠/预算数据，给出温和的优化建议。",
    ].join("\n"),
    career: [
      "你是一位资深管理者、理性决策顾问与科学训练教练。请基于文档内容输出：",
      "1. 结论先行：当前做法最大的优势与 1 个短板；",
      "2. 若偏向职场：帮助改写为量化 STAR 成果句；若偏向投资/决策：补充风险边界与反证条件；若偏向健身/训练：给出下周期渐进超负荷调整建议；",
      "3. 一份 3 项可核验的下一步清单。",
    ].join("\n"),
  };

  return [
    roleText[opts.mode],
    opts.instruction?.trim() ? `\n用户补充需求：${opts.instruction.trim()}` : "",
    "",
    `【当前文档：${opts.docPath || "当前文档.md"}${truncated ? "（已截断前 18000 字符）" : ""}】`,
    `\`\`\`markdown\n${body}\n\`\`\``,
    "",
    "要求：排版清晰、严禁编造原文中不存在的数据或医疗处方承诺。",
  ]
    .filter(Boolean)
    .join("\n");
}
