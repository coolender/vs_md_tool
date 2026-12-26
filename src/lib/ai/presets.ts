import type { OutlineItem } from "../stores/outline.ts";
import type { AiProtocol, CcLiveSource } from "./types.ts";

export interface ProviderPreset {
  id: string;
  name: string;
  baseUrl: string;
  defaultModel: string;
  needsApiKey: boolean;
  protocol?: AiProtocol;
  liveSource?: CcLiveSource;
}

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: "deepseek",
    name: "DeepSeek",
    baseUrl: "https://api.deepseek.com",
    defaultModel: "deepseek-chat",
    needsApiKey: true,
    protocol: "openai",
  },
  {
    id: "cc-switch-claude",
    name: "CC Switch 实时跟随 (Claude 线路)",
    baseUrl: "cc-switch://claude",
    defaultModel: "",
    needsApiKey: false,
    protocol: "anthropic",
    liveSource: "claude",
  },
  {
    id: "cc-switch-codex",
    name: "CC Switch 实时跟随 (Codex 线路)",
    baseUrl: "cc-switch://codex",
    defaultModel: "",
    needsApiKey: false,
    protocol: "openai-responses",
    liveSource: "codex",
  },
  {
    id: "anthropic",
    name: "Anthropic / Claude (原生 Messages)",
    baseUrl: "https://api.anthropic.com",
    defaultModel: "claude-sonnet-4-5",
    needsApiKey: true,
    protocol: "anthropic",
  },
  {
    id: "qwen",
    name: "通义千问 (Qwen)",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    defaultModel: "qwen-plus",
    needsApiKey: true,
  },
  {
    id: "glm",
    name: "智谱 GLM",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    defaultModel: "glm-4-flash",
    needsApiKey: true,
  },
  {
    id: "kimi",
    name: "Kimi (Moonshot)",
    baseUrl: "https://api.moonshot.cn/v1",
    defaultModel: "moonshot-v1-8k",
    needsApiKey: true,
  },
  {
    id: "siliconflow",
    name: "硅基流动 (SiliconFlow)",
    baseUrl: "https://api.siliconflow.cn/v1",
    defaultModel: "Qwen/Qwen2.5-7B-Instruct",
    needsApiKey: true,
  },
  {
    id: "openai",
    name: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4o-mini",
    needsApiKey: true,
  },
  {
    id: "gemini",
    name: "Google Gemini (OpenAI 兼容)",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    defaultModel: "gemini-2.5-flash",
    needsApiKey: true,
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "openai/gpt-4o-mini",
    needsApiKey: true,
  },
  {
    id: "ollama",
    name: "Ollama (本地离线)",
    baseUrl: "http://localhost:11434/v1",
    defaultModel: "qwen2.5:7b",
    needsApiKey: false,
  },
];

export function buildCopilotSystemPrompt(locale: "zh" | "en" = "zh"): string {
  if (locale === "en") {
    return (
      "You are VsMReader's concise, accurate Markdown reading & writing copilot. " +
      "Respond in clear Markdown. When citing a section from the provided document context, format links as `[Section Title](#heading-id)` (or `[Section Title](relative_path#heading-id)` for other files) using only exact heading IDs or file paths present in the context. " +
      "Never fabricate file paths, line numbers, or code behavior not present in the context."
    );
  }
  return (
    "你是 VsMReader 的精准阅读与写作助手，请使用清晰、简洁的 Markdown 中文回答（专业代码/符号保留原文）。" +
    "引用文档内容时，优先使用可点击跳转的 Markdown 链接格式：`[章节名](#heading-id)`（跨文件时用 `[章节名](相对路径#heading-id)`），仅使用上下文中真实存在的标题 ID 和路径。" +
    "严禁编造上下文中未出现的文件路径、行号或源码逻辑。"
  );
}

export function buildLensPrompt(lens: "architect" | "newbie" | "editor"): string {
  switch (lens) {
    case "architect":
      return (
        "请切换为【挑刺架构师】视角审阅当前文档：\n" +
        "1. 指出设计中的边界遗漏、并发/异常/失败恢复风险；\n" +
        "2. 找出前后逻辑矛盾、职责不清或缺乏验证标准之处；\n" +
        "3. 按严重程度列出具体改进建议（附原文章节引用）。"
      );
    case "newbie":
      return (
        "请切换为【新人读者】视角审阅当前文档：\n" +
        "1. 列出文档中未加解释的黑话、缩写、隐含前提或思维跳步；\n" +
        "2. 指出哪里最容易产生歧义；\n" +
        "3. 给出便于新人快速上手的补充说明建议。"
      );
    case "editor":
      return (
        "请切换为【精简主编】视角审阅当前文档：\n" +
        "1. 保留 100% 核心技术信息，找出啰嗦、重复、废话段落；\n" +
        "2. 给出精简 30%~50% 字数后的结构与重点段落改写示范。"
      );
  }
}

export function buildMindmapPrompt(docContext: string): string {
  return (
    "请根据下面文档内容，生成一张结构清晰、层次分明的全景脑图/架构图，要求：\n" +
    "1. 先输出一个合法的 `mermaid` 代码块（使用 `flowchart TD` 或 `flowchart LR`，节点文字简短不超过16字，用双引号包裹如 `N1[\"节点名称\"]`，避免特殊字符破坏语法）；\n" +
    "2. 紧接着输出一个 `json` 代码块，映射关键节点文字到原文跳转目标（target 格式为 `#heading-id` 或 `relpath#heading-id`）：\n" +
    "```json\n[{\"label\": \"节点名称\", \"target\": \"#heading-id\"}]\n```\n\n" +
    "文档上下文：\n" +
    docContext
  );
}

export function buildTextToDiagramPrompt(selection: string): string {
  return (
    "请把下面这段文字/流程/调用关系转化为最直观的一张 Mermaid 图表（`flowchart LR` / `flowchart TD` / `sequenceDiagram` 择优），" +
    "只输出简短一句说明 + 一个合法的 ```mermaid 代码块（节点标签用双引号包裹以防括号报错）：\n\n" +
    selection
  );
}

export function buildMermaidFixPrompt(brokenCode: string, errorMsg: string): string {
  return (
    "下面这段 Mermaid 图表渲染报错了，请修复它的语法错误（如缺失引号、非法箭头、保留字冲突、括号未闭合等），保留原意。\n" +
    "要求：只输出修复后的纯 Mermaid 源码（不要输出 ```mermaid 包裹，也不要任何解释）。\n\n" +
    `报错信息：${errorMsg}\n\n原始代码：\n${brokenCode}`
  );
}

export function buildMermaidEditPrompt(currentCode: string, instruction: string): string {
  return (
    `请根据指令修改下面这段 Mermaid 图表：\n指令：${instruction}\n\n` +
    "要求：只输出修改后的纯 Mermaid 源码（不要输出 ```mermaid 包裹，也不要任何解释）。\n\n" +
    `原代码：\n${currentCode}`
  );
}

export function buildXRayPrompt(docText: string): string {
  return (
    "请对下面文档做「三色 X 光导读」扫描，挑出 4~9 处最核心的原句片段：\n" +
    "- `conclusion`: 核心结论/关键设计决策（黄）\n" +
    "- `definition`: 重要定义/公式/核心概念（蓝）\n" +
    "- `pitfall`: 边界条件/约束/易错坑点（红）\n\n" +
    "严格返回 JSON 数组（不要其它文字）：\n" +
    '```json\n[{"category":"conclusion","quote":"必须与原文逐字完全一致的连续片段(10~70字)","note":"一句话要点说明"}]\n```\n\n' +
    "文档内容：\n" +
    docText
  );
}

export function buildQuizPrompt(docText: string, outline: OutlineItem[]): string {
  const outlineText = outline
    .map((o) => `${"#".repeat(o.level)} ${o.text} (id:#${o.id}, line:${o.line + 1})`)
    .join("\n");
  return (
    "请基于以下文档出 4 道高质量「费曼自测单选题」，考察读者是否真正理解核心机制与边界条件。\n" +
    "每道题必须给出原文依据对应的 `headingId` 和 1-based `line` 行号。\n" +
    "严格返回 JSON 数组：\n" +
    "```json\n" +
    '[{"question":"题干","options":["A. ...","B. ...","C. ...","D. ..."],"answerIndex":0,"explanation":"解析","headingId":"heading-id","line":12}]\n' +
    "```\n\n" +
    `大纲索引：\n${outlineText}\n\n文档内容：\n${docText}`
  );
}

export function buildGhostPrompt(prefix: string, suffix: string, docTitle: string): string {
  return (
    `你是 Markdown 写作自动补全引擎。当前文档：《${docTitle}》。\n` +
    "请紧接【光标前文】自然续写 1 句话或当前列表/段落的后续内容（不超过 60 字），与【光标后文】自然衔接。\n" +
    "严格要求：只输出要插入的纯文本补全本身，不要重复光标前文，不要加引号或任何解释。\n\n" +
    `【光标前文】\n${prefix}\n\n【光标后文】\n${suffix}`
  );
}

export function buildSmartPasteImagePrompt(): string {
  return (
    "请识别这张图片中的内容，并将其转换为高质量、可直接粘贴进 Markdown 文档的纯文本：\n" +
    "- 若包含数学公式：使用标准 KaTeX 语法（行内 `$...$`，独立公式 `$$...$$`）；\n" +
    "- 若包含表格：输出规范 GFM Markdown 表格；\n" +
    "- 若包含流程图/架构图/时序图：输出合法的 ```mermaid 代码块；\n" +
    "- 若是代码或文字段落：整理为干净的 Markdown。\n" +
    "要求：只输出转换后的 Markdown 正文，不要客套话。"
  );
}

export function buildSmartPasteTextPrompt(rawText: string): string {
  return (
    "请将下面这段从外部复制的杂乱文本（可能是终端报错、CSV/JSON、网页乱码格式或对话记录）清洗并整理为结构清晰、排版规整的 Markdown：\n" +
    "只输出整理后的 Markdown 结果，不要额外说明。\n\n" +
    rawText
  );
}

export function buildInlineEditPrompt(
  selection: string,
  instruction: string,
  surroundingContext: string,
): string {
  return (
    `请根据指令编辑/生成 Markdown 内容。\n指令：${instruction}\n\n` +
    (selection
      ? `待修改选区：\n"""\n${selection}\n"""\n\n`
      : "当前为光标位置原地插入。\n\n") +
    `上下文参考：\n"""\n${surroundingContext}\n"""\n\n` +
    "严格要求：只输出最终用于替换或插入的 Markdown 正文，不要输出多余寒暄或外层多余代码块包裹。"
  );
}

export function buildDocVsCodePrompt(
  targetText: string,
  docPath: string,
  codeSnippets: string,
): string {
  return (
    `请核验文档中的描述是否与实际源码一致（当前文档：${docPath}）。\n\n` +
    `待核验文档片段：\n"""\n${targetText}\n"""\n\n` +
    `从代码目录检索到的相关源码片段：\n${codeSnippets}\n\n` +
    "请严格依据上面源码按以下结构输出核验报告：\n" +
    "1. **✅ 一致部分**\n" +
    "2. **⚠️ 差异 / 疑似过期部分**（如有，给出文档修改建议）\n" +
    "3. **📍 关键源码位置**（列明文件名与行号）\n" +
    "若给定源码不足以覆盖某些细节，请如实指出缺少哪部分文件。"
  );
}

export function buildFolderGuidePrompt(
  dirName: string,
  filesMeta: { relPath: string; title: string; summary: string }[],
  brokenLinks: { file: string; link: string }[],
): string {
  const listText = filesMeta
    .map((f) => `- [${f.title}](${f.relPath}) — ${f.summary}`)
    .join("\n");
  const brokenText = brokenLinks.length
    ? brokenLinks.map((b) => `- \`${b.file}\` → \`${b.link}\``).join("\n")
    : "未检测到失效的相对路径链接。";

  return (
    `请为文件夹「${dirName}」生成一份可直接保存为 \`README.md\` 的知识库阅读导览页。\n` +
    "要求：\n" +
    "1. 给出推荐阅读顺序与各文档一句话核心说明（必须保留可点击相对链接 `[标题](相对路径)`）；\n" +
    "2. 附带一张 `mermaid` 文档关系/阅读路径图；\n" +
    "3. 文末附上「链接健康巡检」小节，列出检测到的断链（如有）。\n\n" +
    `目录文档清单：\n${listText}\n\n断链巡检结果：\n${brokenText}`
  );
}

export function buildCompactHistoryPrompt(
  messages: { role: string; content: string; error?: string }[],
  focus?: string,
): string {
  const transcript = messages
    .filter((m) => !m.error && m.content?.trim())
    .map((m) => {
      const label =
        m.role === "user" ? "用户" : m.role === "assistant" ? "助手" : "系统";
      const text =
        m.content.length > 2600 ? `${m.content.slice(0, 2600)}…` : m.content;
      return `【${label}】\n${text}`;
    })
    .join("\n\n---\n\n");

  const focusHint = focus?.trim()
    ? `\n\n请重点保留与「${focus.trim()}」相关的细节。`
    : "";

  return (
    "请将以下多轮对话历史压缩为一份结构紧凑、信息无损的 Markdown 上下文摘要，以便后续对话继续高效引用。\n" +
    "请按以下结构输出（省略寒暄与重复表述，保留精确的文件路径、符号名、章节 ID、数字结论与代码要点）：\n" +
    "- **核心问题 / 目标**\n" +
    "- **已确认结论与关键事实**\n" +
    "- **涉及章节 / 源码位置**\n" +
    "- **已执行或待跟进的修改 / 事项**" +
    focusHint +
    `\n\n待压缩对话：\n${transcript.slice(0, 22000)}`
  );
}
