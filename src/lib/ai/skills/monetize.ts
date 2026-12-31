import type { CreatorProfile } from "../../monetize/profile.ts";

export type ViralChannel = "all" | "xhs" | "wechat" | "video" | "paid" | "thread" | "pitch";

export const VIRAL_CHANNELS: {
  id: ViralChannel;
  label: string;
  shortLabel: string;
  icon: string;
  desc: string;
}[] = [
  { id: "xhs", label: "小红书种草笔记", shortLabel: "小红书", icon: "📕", desc: "5 组爆款标题 + 分页卡片文案 + 高转化标签" },
  { id: "wechat", label: "公众号高赞爆文", shortLabel: "公众号", icon: "💚", desc: "打开率标题 + 黄金开头 + 金句 + 关注/赞赏尾注" },
  { id: "video", label: "90s 短视频口播脚本", shortLabel: "短视频", icon: "🎬", desc: "前 3 秒强钩子 + 画面分镜 + 口播逐字稿" },
  { id: "paid", label: "付费专栏 / 课程售卖页", shortLabel: "付费变现", icon: "💎", desc: "产品定位 + 定价锚点 + 小报童/知识星球售卖文案" },
  { id: "thread", label: "知乎 / X / 社区实战帖", shortLabel: "社区帖", icon: "🧵", desc: "高信任度技术复盘与自然引流钩子" },
  { id: "pitch", label: "商业发布稿 / 客户价值周报", shortLabel: "商业发布", icon: "📣", desc: "基于文档或 Git 变更提炼 ROI、发布说明与赞助简报" },
  { id: "all", label: "一人公司全平台变现矩阵", shortLabel: "全平台", icon: "🚀", desc: "一次输入同时输出多平台分发与转化全案" },
];

export function parseViralChannel(token?: string): ViralChannel {
  const s = (token || "").trim().toLowerCase();
  switch (s) {
    case "xhs":
    case "xiaohongshu":
    case "rednote":
    case "小红书":
      return "xhs";
    case "wechat":
    case "mp":
    case "gzh":
    case "公众号":
      return "wechat";
    case "video":
    case "douyin":
    case "reels":
    case "短视频":
      return "video";
    case "paid":
    case "column":
    case "course":
    case "付费":
      return "paid";
    case "thread":
    case "zhihu":
    case "x":
    case "twitter":
      return "thread";
    case "pitch":
    case "pr":
    case "release":
    case "sponsor":
      return "pitch";
    default:
      return "all";
  }
}

function formatProfileContext(p?: Partial<CreatorProfile>): string {
  if (!p) return "";
  const lines: string[] = [];
  if (p.authorName?.trim()) lines.push(`作者：${p.authorName.trim()}${p.roleTitle?.trim() ? `（${p.roleTitle.trim()}）` : ""}`);
  if (p.slogan?.trim()) lines.push(`定位/Slogan：${p.slogan.trim()}`);
  if (p.columnName?.trim()) {
    lines.push(`主推付费产品：${p.columnName.trim()}${p.columnPrice?.trim() ? ` · 定价 ${p.columnPrice.trim()}` : ""}${p.columnUrl?.trim() ? ` · 链接 ${p.columnUrl.trim()}` : ""}`);
  }
  if (p.consultingTitle?.trim()) {
    lines.push(`商业服务/咨询：${p.consultingTitle.trim()}${p.consultingContact?.trim() ? `（${p.consultingContact.trim()}）` : ""}`);
  }
  if (p.wechatMp?.trim()) lines.push(`公众号：${p.wechatMp.trim()}`);
  if (p.xiaohongshu?.trim()) lines.push(`小红书：${p.xiaohongshu.trim()}`);
  return lines.length > 0 ? `【创作者变现名片】\n${lines.join("\n")}` : "";
}

function channelInstructions(channel: ViralChannel): string {
  switch (channel) {
    case "xhs":
      return [
        "请基于文档内容改写为可直接发布的**小红书高赞种草/干货图文全案**：",
        "1. **5 个爆款备选标题**（情绪价值 + 数字结果 + 痛点反差，20 字内）；",
        "2. **分页卡片文案（P1 封面 → P5/P6 干货 → 尾页引导）**，每页用 `---` 分隔，方便直接粘贴回 VsMReader「社交套图」导出 1080×1440 高清 PNG；",
        "3. **正文配文（300 字内）+ 互动评论区置顶钩子 + 8~10 个精准 Hashtag**。",
      ].join("\n");
    case "wechat":
      return [
        "请改写为**微信公众号高打开率、高转发、高转化爆文包**：",
        "1. **5 个高打开率标题**（悬念 / 利益 / 反常识 / 案例 / 清单各 1 个）+ 摘要文案；",
        "2. **黄金前 3 行钩子开头**（直击痛点与本文回报）；",
        "3. **3~5 句可截图传播的核心金句**；",
        "4. **文末强转化尾注**（引导点赞在看、关注公众号、订阅专栏或预约咨询）。",
      ].join("\n");
    case "video":
      return [
        "请改编为 **90 秒短视频口播脚本**（适配视频号 / 抖音 / B站竖屏 / Shorts）：",
        "1. **前 3 秒留人强钩子**（给出 2 种风格：痛点扎心版 / 反常识结论版）；",
        "2. **分镜口播表格**（列：时间段 | 画面/文字贴片 | 口播逐字稿 | 节奏提示）；",
        "3. **结尾 10 秒关注与私域/资料包转化话术** + 封面大字建议。",
      ].join("\n");
    case "paid":
      return [
        "请把这份技术文档/经验总结打磨为**可直接售卖的知识付费方案与高转化 Landing Page 文案**：",
        "1. **产品化包装**：将零散笔记提炼为可交付的「微课 / 小报童专栏 / 模板包 / 咨询服务」，给出目标人群、核心痛点与 **3 档定价建议**（引流价/主推价/VIP 陪跑价）；",
        "2. **高转化售卖页全文**（大标题 + 适合谁/不适合谁 + 交付大纲 + 买前疑问 FAQ + 稀缺/早鸟行动号召）；",
        "3. **免费试读截断建议**：指出原文哪一段最适合放 `<!-- paywall -->` 制造最强付费解锁欲望。",
      ].join("\n");
    case "thread":
      return [
        "请改写为**高信任度社区实战长帖**（同时适配知乎高赞回答、X/Twitter Thread、掘金/V2EX）：",
        "1. **X / Twitter Thread 版**（6~8 条推文编号，第 1 条强结论 Hook，最后 1 条自然承接关注/产品链接）；",
        "2. **知乎 / 社区回答开篇模板**（先给可验证的结论与踩坑对比，杜绝硬广感，末尾附自然资料引导）。",
      ].join("\n");
    case "pitch":
      return [
        "请将文档与（如有）最近 Git 代码变更提炼为**商业价值发布稿与变现沟通素材**：",
        "1. **面向用户/老板的更新价值周报**（突出省时、降本、提效、防风险等可量化结果，淡化纯技术实现琐事）；",
        "2. **对外 Release Notes / 产品发布短文**（适合发公众号、社群、朋友圈与 GitHub Releases）；",
        "3. **商业合作 / 赞助商（Sponsor）简报 pitch**（3~4 句说明产品壁垒、用户画像与合作权益）。",
      ].join("\n");
    default:
      return [
        "请作为一人公司首席内容与商业增长官，基于当前文档输出**可直接落地的多平台变现矩阵全案**：",
        "1. **变现切入点诊断**（这篇内容最值钱的 1 个卖点 + 最适合承接的产品形态与定价区间）；",
        "2. **小红书方案**：3 个标题 + 封面大字 + 核心卡片拆解；",
        "3. **公众号方案**：3 个高打开标题 + 黄金开头 + 文末转化尾注；",
        "4. **短视频脚本钩子**：前 3 秒开场 + 60 秒核心骨架；",
        "5. **付费试读建议**：标出最适合插入 `<!-- paywall -->` 的黄金位置与解锁话术。",
      ].join("\n");
  }
}

/** 构建 /viral 多平台爆款裂变与知识付费变现改写提示词 */
export function buildViralMatrixPrompt(opts: {
  channel: ViralChannel;
  docContent: string;
  docPath?: string | null;
  profile?: Partial<CreatorProfile>;
  gitDiff?: string;
  instruction?: string;
}): string {
  const maxDoc = 18_000;
  const truncated = opts.docContent.length > maxDoc;
  const body = truncated ? opts.docContent.slice(0, maxDoc) : opts.docContent;
  const profileCtx = formatProfileContext(opts.profile);
  const diffBlock = opts.gitDiff?.trim()
    ? `【近期代码变更（已脱敏，供提炼商业价值）】\n\`\`\`diff\n${opts.gitDiff.trim().slice(0, 10_000)}\n\`\`\``
    : "";

  return [
    "你是一名精通内容增长、知识付费与独立开发者商业化的一人公司增长顾问。",
    channelInstructions(opts.channel),
    opts.instruction?.trim() ? `\n用户补充要求：${opts.instruction.trim()}` : "",
    profileCtx ? `\n${profileCtx}` : "",
    diffBlock ? `\n${diffBlock}` : "",
    "",
    `【原始素材：${opts.docPath || "当前文档.md"}${truncated ? "（已截断前 18000 字符）" : ""}】`,
    `\`\`\`markdown\n${body}\n\`\`\``,
    "",
    "约束：",
    "- 严禁编造原文中不存在的数据、案例或虚假收益承诺；",
    "- 语言自然、有真实感、避免“赋能/抓手/闭环”等空话；",
    "- 输出可直接复制发布的排版与 Markdown 结构。",
  ]
    .filter(Boolean)
    .join("\n");
}
