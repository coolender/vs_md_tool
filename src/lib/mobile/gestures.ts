/**
 * 移动端手势数学识别纯函数（零 DOM 依赖，100% 可单测）。
 * 覆盖：双指捏合调字号、电子书左右滑屏翻章、左右边缘 16% 轻点翻章。
 */

export interface Point2D {
  x: number;
  y: number;
}

export type ChapterTurnDir = "prev" | "next" | null;

export interface SwipeInput {
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  durationMs: number;
  wasMultiTouch: boolean;
  insideScrollableBlock: boolean;
}

export interface EdgeTapInput {
  clientX: number;
  clientY: number;
  startX: number;
  startY: number;
  durationMs: number;
  rectLeft: number;
  rectWidth: number;
  wasMultiTouch: boolean;
  hasSelection: boolean;
  isInteractiveTarget: boolean;
}

export function touchDistance(p1: Point2D, p2: Point2D): number {
  const dx = p2.x - p1.x;
  const dy = p2.y - p1.y;
  return Math.hypot(dx, dy);
}

export function computePinchFontSize(
  startFontSize: number,
  startDist: number,
  currentDist: number,
  minSize = 10,
  maxSize = 36,
): number | null {
  if (!Number.isFinite(startDist) || !Number.isFinite(currentDist) || startDist < 24) {
    return null;
  }
  const ratio = currentDist / startDist;
  if (!Number.isFinite(ratio) || ratio <= 0) return null;
  const raw = Math.round(startFontSize * ratio);
  return Math.max(minSize, Math.min(maxSize, raw));
}

export function detectChapterSwipe(input: SwipeInput): ChapterTurnDir {
  if (input.wasMultiTouch || input.insideScrollableBlock) return null;
  if (input.durationMs < 0 || input.durationMs > 750) return null;
  const dx = input.endX - input.startX;
  const dy = input.endY - input.startY;
  if (Math.abs(dx) < 64) return null;
  if (Math.abs(dx) < Math.abs(dy) * 1.6) return null;
  return dx < 0 ? "next" : "prev";
}

export function detectEdgeTap(input: EdgeTapInput): ChapterTurnDir {
  if (input.wasMultiTouch || input.hasSelection || input.isInteractiveTarget) return null;
  if (input.durationMs < 0 || input.durationMs > 280) return null;
  if (!Number.isFinite(input.rectWidth) || input.rectWidth <= 0) return null;
  const move = Math.hypot(input.clientX - input.startX, input.clientY - input.startY);
  if (move >= 10) return null;

  const relX = (input.clientX - input.rectLeft) / input.rectWidth;
  if (relX < 0 || relX > 1) return null;
  if (relX <= 0.16) return "prev";
  if (relX >= 0.84) return "next";
  return null;
}
