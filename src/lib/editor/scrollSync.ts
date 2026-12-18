/**
 * 源码 ↔ 预览 滚动同步：
 * 优先基于渲染元素上的 `data-line` 源码行号做分段线性插值（精准应对大图/Mermaid/表格），
 * 无锚点时回退按总滚动比例映射。
 */
export function syncScroll(
  source: HTMLElement,
  target: HTMLElement,
  getSourceTopLine?: () => number | null,
  targetContentEl?: HTMLElement | null,
) {
  let syncing = false;

  function apply() {
    if (syncing) return;
    syncing = true;

    const topLine = getSourceTopLine?.() ?? null;
    if (topLine != null && targetContentEl) {
      const anchors = targetContentEl.querySelectorAll<HTMLElement>("[data-line]");
      if (anchors.length > 0) {
        let prevEl: HTMLElement | null = null;
        let prevLine = 0;
        let nextEl: HTMLElement | null = null;
        let nextLine = Infinity;

        for (let i = 0; i < anchors.length; i++) {
          const el = anchors[i];
          const ln = Number(el.getAttribute("data-line"));
          if (!Number.isFinite(ln)) continue;
          if (ln <= topLine) {
            prevEl = el;
            prevLine = ln;
          } else {
            nextEl = el;
            nextLine = ln;
            break;
          }
        }

        const targetRect = target.getBoundingClientRect();
        const offsetInTarget = (el: HTMLElement) =>
          el.getBoundingClientRect().top - targetRect.top + target.scrollTop;

        let computedTop: number | null = null;
        if (prevEl && nextEl && nextLine > prevLine) {
          const ratio = (topLine - prevLine) / (nextLine - prevLine);
          const y0 = offsetInTarget(prevEl);
          const y1 = offsetInTarget(nextEl);
          computedTop = y0 + ratio * (y1 - y0);
        } else if (prevEl && !nextEl) {
          const y0 = offsetInTarget(prevEl);
          const tmax = Math.max(0, target.scrollHeight - target.clientHeight);
          const smax = Math.max(0, source.scrollHeight - source.clientHeight);
          const tailRatio = smax > 0 ? Math.min(1, source.scrollTop / smax) : 0;
          computedTop = y0 + tailRatio * Math.max(0, tmax - y0);
        } else if (!prevEl && nextEl) {
          computedTop = 0;
        }

        if (computedTop != null) {
          target.scrollTop = Math.max(0, computedTop);
          requestAnimationFrame(() => {
            syncing = false;
          });
          return;
        }
      }
    }

    const smax = source.scrollHeight - source.clientHeight;
    const tmax = target.scrollHeight - target.clientHeight;
    const ratio = smax > 0 ? source.scrollTop / smax : 0;
    target.scrollTop = tmax > 0 ? ratio * tmax : 0;
    requestAnimationFrame(() => {
      syncing = false;
    });
  }

  source.addEventListener("scroll", apply, { passive: true });
  return () => source.removeEventListener("scroll", apply);
}
