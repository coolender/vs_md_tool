export function buildSlideMakerPrompt(opts: {
  docContent: string;
  docPath?: string | null;
  instruction?: string;
}): string {
  const truncated = opts.docContent.length > 18_000;
  const body = truncated ? opts.docContent.slice(0, 18_000) : opts.docContent;
  return [
    "你是一名顶级 Keynote 演讲设计师与信息架构师。请把当前文档重排为一套**可直接播放的 16:9 演示幻灯片 Markdown**（供 VsMReader 路演影院 `Ctrl+Shift+Enter` 渲染）。",
    opts.instruction?.trim() ? `用户要求：${opts.instruction.trim()}` : "",
    "",
    `【原文档：${opts.docPath || "当前文档.md"}${truncated ? "（已截断前 18000 字符）" : ""}】`,
    `\`\`\`markdown\n${body}\n\`\`\``,
    "",
    "输出格式硬性要求：",
    "1. **用单独一行 `---` 分隔每一页幻灯片**（共 6~10 页：封面页 + 痛点/背景 + 3~5 页核心内容 + 总结/行动页）；",
    "2. 每页精炼克制：1 个清晰标题 + 3~5 条短要点（或 1 个简洁表格 / `mermaid` 流程图 / 核心公式 `$$...$$`），避免大段文字堆砌；",
    "3. **每页末尾必须附带口语化的讲稿提词备注**，格式严格为：`<!-- note: 这里写适合 20~40 秒脱稿口播的讲解词 -->`；",
    "4. 重点金句可用 `==标黄==` 强调，提示块用 `> [!TIP]`；",
    "5. 直接输出完整 Markdown 正文（**不要**在最外层再套一个 ```` ```markdown ```` 代码块），方便用户一键进入演示影院或新建标签保存！",
  ]
    .filter(Boolean)
    .join("\n");
}
