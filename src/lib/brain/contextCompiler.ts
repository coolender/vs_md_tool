import { estimateTokens } from "../code/contextPack.ts";
import type { VaultNoteMeta } from "./graphEngine.ts";

export type CompiledArtifactFormat =
  | "context-pack"
  | "skill-md"
  | "deep-research"
  | "action-plan";

export interface RedactionResult {
  text: string;
  redactedCount: number;
  findings: string[];
}

export interface CompileSourceNote {
  meta: VaultNoteMeta;
  content: string;
}

export interface CompileArtifactOptions {
  format: CompiledArtifactFormat;
  title?: string;
  notes: CompileSourceNote[];
  tokenBudget?: number;
  redactSecrets?: boolean;
  maskPii?: boolean;
  extraGoal?: string;
}

export interface CompiledArtifactResult {
  markdown: string;
  chars: number;
  estimatedTokens: number;
  includedNotes: number;
  totalNotes: number;
  truncated: boolean;
  redactedCount: number;
  findings: string[];
}

interface RedactRule {
  label: string;
  regex: RegExp;
  replace: string | ((match: string, ...groups: string[]) => string);
}

const SECRET_RULES: RedactRule[] = [
  {
    label: "PEM 私钥",
    regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    replace: "[REDACTED_PRIVATE_KEY]",
  },
  {
    label: "OpenAI/通用 sk- 密钥",
    regex: /\bsk-[A-Za-z0-9_-]{20,}\b/g,
    replace: "[REDACTED_API_KEY]",
  },
  {
    label: "GitHub Token",
    regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{22,}\b/g,
    replace: "[REDACTED_GITHUB_TOKEN]",
  },
  {
    label: "Google AIza 密钥",
    regex: /\bAIza[0-9A-Za-z_-]{30,}\b/g,
    replace: "[REDACTED_GOOGLE_KEY]",
  },
  {
    label: "AWS Access Key",
    regex: /\bAKIA[0-9A-Z]{16}\b/g,
    replace: "[REDACTED_AWS_KEY]",
  },
  {
    label: "Slack Token",
    regex: /\bxox[baprs]-[0-9A-Za-z-]{16,}\b/g,
    replace: "[REDACTED_SLACK_TOKEN]",
  },
  {
    label: "HTTP Authorization 凭据",
    regex: /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{16,}/gi,
    replace: (_m, scheme: string) => `${scheme} [REDACTED_TOKEN]`,
  },
  {
    label: "敏感键值配置",
    regex:
      /\b((?:api_?key|access_?token|auth_?token|client_?secret|secret_?key|password|passwd|db_?pass|private_?key)\s*[:=]\s*)(["']?)([^\s"'`,;]{8,})\2/gi,
    replace: (_m, prefix: string, quote: string) => `${prefix}${quote}[REDACTED]${quote}`,
  },
];

const PII_RULES: RedactRule[] = [
  {
    label: "邮箱地址",
    regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    replace: "[REDACTED_EMAIL]",
  },
  {
    label: "中国大陆手机号",
    regex: /(?<!\d)1[3-9]\d{9}(?!\d)/g,
    replace: "[REDACTED_PHONE]",
  },
  {
    label: "IPv4 地址",
    regex: /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/g,
    replace: (match: string) =>
      match === "127.0.0.1" || match === "0.0.0.0" || match === "255.255.255.0"
        ? match
        : "[REDACTED_IP]",
  },
];

/** 对送往大模型或对外分享的 Markdown 执行本地脱敏盾处理（纯正则、零联网） */
export function redactSensitiveContent(
  input: string,
  opts?: { maskPii?: boolean },
): RedactionResult {
  if (!input) return { text: "", redactedCount: 0, findings: [] };
  let text = input;
  let redactedCount = 0;
  const findingSet = new Set<string>();

  const applyRules = (rules: RedactRule[]) => {
    for (const rule of rules) {
      let hit = false;
      text = text.replace(rule.regex, (...args) => {
        const match = args[0] as string;
        const replacement =
          typeof rule.replace === "function"
            ? rule.replace(match, ...(args.slice(1, -2) as string[]))
            : rule.replace;
        if (replacement !== match) {
          redactedCount++;
          hit = true;
        }
        return replacement;
      });
      if (hit) findingSet.add(rule.label);
    }
  };

  applyRules(SECRET_RULES);
  if (opts?.maskPii) applyRules(PII_RULES);

  return {
    text,
    redactedCount,
    findings: [...findingSet],
  };
}

function slugifySkillName(title: string): string {
  const ascii = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return ascii || "vsm-compiled-skill";
}

function buildExcerpt(content: string, maxLines = 18): string {
  const body = content.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").trim();
  const lines = body.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length <= maxLines) return lines.join("\n");
  return `${lines.slice(0, maxLines).join("\n")}\n...`;
}

/** 将选中知识库笔记编译为 4 类 AI 时代高价值产物（带 Token 预算控制与本地脱敏盾） */
export function compileKnowledgeArtifact(opts: CompileArtifactOptions): CompiledArtifactResult {
  const tokenBudget = Math.max(2_000, opts.tokenBudget ?? 16_000);
  const doRedact = opts.redactSecrets ?? true;
  const maskPii = opts.maskPii ?? false;
  const title = (opts.title || "").trim() || "知识库 AI 编译产物";
  const goal = (opts.extraGoal || "").trim();

  let redactedCount = 0;
  const findingSet = new Set<string>();
  const sanitize = (raw: string) => {
    if (!doRedact && !maskPii) return raw;
    const r = redactSensitiveContent(raw, { maskPii });
    redactedCount += r.redactedCount;
    r.findings.forEach((f) => findingSet.add(f));
    return r.text;
  };

  if (opts.format === "action-plan") {
    const openItems: string[] = [];
    const doneItems: string[] = [];
    for (const n of opts.notes) {
      for (const tk of n.meta.tasks) {
        const line = `- [${tk.done ? "x" : " "}] ${sanitize(tk.text)}  <!-- source: ${n.meta.rel_path}:L${tk.line} -->`;
        if (tk.done) doneItems.push(line);
        else openItems.push(line);
      }
    }
    const md = [
      `# ${title} — 跨文档执行行动清单`,
      "",
      `> 汇总来源：${opts.notes.length} 篇笔记 · 待办 **${openItems.length}** 项 · 已完成 **${doneItems.length}** 项`,
      goal ? `> 聚焦目标：${sanitize(goal)}` : "",
      "",
      "## 待推进事项",
      openItems.length > 0 ? openItems.join("\n") : "- （暂无未完成待办）",
      "",
      "## 已完成记录",
      doneItems.length > 0 ? doneItems.join("\n") : "- （暂无已完成记录）",
    ]
      .filter((s, idx, arr) => !(s === "" && arr[idx - 1] === ""))
      .join("\n");

    return {
      markdown: md,
      chars: md.length,
      estimatedTokens: estimateTokens(md),
      includedNotes: opts.notes.length,
      totalNotes: opts.notes.length,
      truncated: false,
      redactedCount,
      findings: [...findingSet],
    };
  }

  const sections: string[] = [];
  if (opts.format === "skill-md") {
    const slug = slugifySkillName(title);
    const desc = sanitize(
      goal || `由 VsMReader 基于 ${opts.notes.length} 篇本地笔记编译生成的专属领域规则与工作流手册。`,
    );
    sections.push(
      [
        "---",
        `name: ${slug}`,
        `description: ${desc.replace(/\r?\n/g, " ")}`,
        "---",
        "",
        `# ${title}`,
        "",
        "## 使用时机",
        goal
          ? `- 当任务涉及「${sanitize(goal)}」时优先遵循本规范。`
          : `- 处理与以下 ${opts.notes.length} 篇核心知识库文档相关的设计、写作或研发任务时加载。`,
        "",
        "## 知识索引",
        ...opts.notes.map(
          (n) =>
            `- \`${n.meta.rel_path}\` — **${n.meta.title}**${
              n.meta.tags.length ? ` (${n.meta.tags.map((t) => `#${t}`).join(" ")})` : ""
            }`,
        ),
      ].join("\n"),
    );
  } else if (opts.format === "deep-research") {
    sections.push(
      [
        `# Deep Research Brief：${title}`,
        "",
        goal ? `**研究问题**：${sanitize(goal)}` : "**研究目标**：综合本地知识库交叉提炼事实、矛盾点与行动建议。",
        `**样本规模**：${opts.notes.length} 篇文档 · Token 预算上限约 ${tokenBudget.toLocaleString()}`,
        "",
        "## 建议输出结构（可直接投喂任意大模型）",
        "1. **核心结论（TL;DR）** — 必须标注来源文件名 `[来源: rel_path]`",
        "2. **跨文档共识与分歧对照表**",
        "3. **盲区与缺失证据清单**",
        "4. **可量化落地的下一步计划（P0/P1）**",
      ].join("\n"),
    );
  } else {
    sections.push(
      [
        `# AI 知识上下文包：${title}`,
        "",
        `> 包含 ${opts.notes.length} 篇笔记（目标预算 ${tokenBudget.toLocaleString()} Tokens，已开启本地敏感信息脱敏盾）。`,
        goal ? `> 本次任务说明：${sanitize(goal)}` : "",
      ]
        .filter(Boolean)
        .join("\n"),
    );
  }

  let runningTokens = estimateTokens(sections.join("\n\n"));
  let includedNotes = 0;
  let truncated = false;
  const bodyBlocks: string[] = [];

  for (const n of opts.notes) {
    const raw = opts.format === "deep-research" ? buildExcerpt(n.content, 36) : n.content.trim();
    const safeBody = sanitize(raw);
    const fence = safeBody.includes("```") ? "````" : "```";
    const headingLine =
      opts.format === "skill-md"
        ? `### 规则源：${n.meta.title} (\`${n.meta.rel_path}\`)`
        : `### \`${n.meta.rel_path}\` — ${n.meta.title}`;
    const metaInfo = [
      n.meta.tags.length ? `标签：${n.meta.tags.map((t) => `#${t}`).join(" ")}` : "",
      n.meta.headings.length ? `章节：${n.meta.headings.slice(0, 6).join(" / ")}` : "",
    ]
      .filter(Boolean)
      .join(" · ");

    const block = [
      headingLine,
      metaInfo ? `> ${metaInfo}` : "",
      `${fence}markdown`,
      safeBody,
      fence,
    ]
      .filter(Boolean)
      .join("\n");

    const blockTokens = estimateTokens(block);
    if (runningTokens + blockTokens > tokenBudget && includedNotes > 0) {
      truncated = true;
      bodyBlocks.push(
        `> ... 已触达 Token 预算上限（约 ${tokenBudget.toLocaleString()}），其余 ${opts.notes.length - includedNotes} 篇笔记未展开。`,
      );
      break;
    }
    bodyBlocks.push(block);
    runningTokens += blockTokens;
    includedNotes++;
  }

  if (bodyBlocks.length > 0) {
    const secTitle =
      opts.format === "skill-md"
        ? "## 核心规范与操作步骤"
        : opts.format === "deep-research"
          ? "## 原始资料摘录"
          : `## 精选文档正文（${includedNotes}/${opts.notes.length}）`;
    sections.push(`${secTitle}\n\n${bodyBlocks.join("\n\n")}`);
  }

  if (redactedCount > 0) {
    sections.push(
      `---\n\n> 🛡️ **VsMReader 本地脱敏盾**：已自动遮蔽 **${redactedCount}** 处敏感信息（${[...findingSet].join("、")}）。`,
    );
  }

  const markdown = sections.join("\n\n");
  return {
    markdown,
    chars: markdown.length,
    estimatedTokens: estimateTokens(markdown),
    includedNotes,
    totalNotes: opts.notes.length,
    truncated,
    redactedCount,
    findings: [...findingSet],
  };
}
