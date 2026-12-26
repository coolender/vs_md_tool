/** 构建将文字/数据表格转化为自适应亮暗主题纯矢量 <svg> 信息图/数据图的提示词 */
export function buildSvgChartPrompt(opts: {
  docContent: string;
  selection?: string;
  instruction?: string;
  locale?: "zh" | "en";
}): string {
  const sourceText = opts.selection?.trim()
    ? opts.selection.trim().slice(0, 6000)
    : opts.docContent.slice(0, 6000);
  const hint = opts.instruction?.trim()
    ? `\n用户补充要求：${opts.instruction.trim()}`
    : "";

  const baseRules = [
    "设计规范（必须严格遵守）：",
    '1. 先输出 1 句简明图注说明，然后**直接输出裸的 `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 720 400" width="100%">...</svg>`**（不要用 ```svg 或 ```html 代码块包裹！），高度按内容合理调整；',
    "2. **严禁出现空行或过多缩进**，严禁包含 `<script>`、`<iframe>`、`<foreignObject>`、事件属性（`on*`）或外部 URL；",
    "3. **自适应亮/暗主题配色**：",
    '   - 卡片背景用 `fill="var(--bg-soft, #f6f8fa)"` 与 `stroke="var(--border, #d0d7de)"`',
    '   - 主文字用 `fill="var(--fg, #1f2328)"`，副文字/坐标轴用 `fill="var(--fg-soft, #656d76)"`',
    '   - 数据/强调色从 `#0969da`（蓝）、`#10b981`（绿）、`#f59e0b`（琥珀）、`#8b5cf6`（紫）、`#ef4444`（红）中协调选取；',
    "4. 优先根据内容选择最合适的图型：",
    "   - 对比数据/表格 → 柱状图、横向条形图或对比卡片",
    "   - 趋势变化 → 折线图/面积图",
    "   - 占比构成 → 环形图/堆叠条",
    "   - 步骤/演化/架构 → 横向时间轴或分层信息卡；",
    "5. 留出充足内边距、圆角（`rx=\"10\"`）、清晰字体层级（标题 16-18px，正文 12-13px，标注 11px），中文避免重叠遮挡。",
  ];

  return [
    opts.locale === "en"
      ? "Convert the content below into a crisp, publication-quality pure vector `<svg>` chart or infographic."
      : "请把下面这段内容/表格转化为一张视觉清晰、可直接嵌入 Markdown 并适配导出的纯矢量 `<svg>` 图表或信息卡。",
    hint,
    "",
    ...baseRules,
    "",
    opts.selection?.trim() ? "【选中待可视化内容】" : "【文档内容】",
    sourceText,
  ]
    .filter(Boolean)
    .join("\n");
}

/** 自动剥离模型误加的 ```svg / ```xml / ```html 外层围栏 */
export function unwrapSvgCodeFence(raw: string): string {
  return raw.replace(
    /```(?:svg|xml|html)?\s*(<svg\b[\s\S]*?<\/svg\s*>)\s*```/gi,
    (_m, svg: string) => svg.trim(),
  );
}

/** 从文本中提取首个完整的 <svg>...</svg> 矢量块 */
export function extractInlineSvg(text: string): string | null {
  const unwrapped = unwrapSvgCodeFence(text);
  const m = /<svg\b[\s\S]*?<\/svg\s*>/i.exec(unwrapped);
  return m ? m[0].trim() : null;
}
