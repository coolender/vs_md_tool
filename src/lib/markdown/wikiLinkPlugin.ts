import type MarkdownIt from "markdown-it";

/**
 * 双向链接插件：解析 `[[文档名]]`、`[[文档名|别名]]`、`[[文档名#章节]]`、`[[#章节]]`
 * 输出带有 `class="wiki-link"` 与 `data-wiki-target` / `data-wiki-anchor` 属性的 `<a>` 标签，
 * 供阅读区点击跳转或自动新建文档（不触发网页导航）。
 */
export function wikiLinkPlugin(md: MarkdownIt) {
  md.inline.ruler.before("link", "wiki_link", (state, silent) => {
    const start = state.pos;
    const max = state.posMax;
    if (start + 4 >= max) return false;

    const src = state.src;
    if (src.charCodeAt(start) !== 0x5b || src.charCodeAt(start + 1) !== 0x5b) {
      return false;
    }
    // 跳过 `![[...]]` 嵌入语法
    if (start > 0 && src.charCodeAt(start - 1) === 0x21) {
      return false;
    }

    const closeIdx = src.indexOf("]]", start + 2);
    if (closeIdx < 0 || closeIdx >= max) return false;

    const inner = src.slice(start + 2, closeIdx);
    if (!inner.trim() || inner.includes("\n") || inner.includes("\r") || inner.includes("[[")) {
      return false;
    }

    const pipeIdx = inner.indexOf("|");
    const linkPart = (pipeIdx >= 0 ? inner.slice(0, pipeIdx) : inner).trim();
    const aliasPart = pipeIdx >= 0 ? inner.slice(pipeIdx + 1).trim() : "";

    const hashIdx = linkPart.indexOf("#");
    const target = (hashIdx >= 0 ? linkPart.slice(0, hashIdx) : linkPart).trim();
    const anchor = hashIdx >= 0 ? linkPart.slice(hashIdx + 1).trim() : "";

    if (!target && !anchor) return false;

    const label =
      aliasPart ||
      (target && anchor ? `${target}#${anchor}` : target || anchor);

    if (!silent) {
      const openTok = state.push("wiki_link_open", "a", 1);
      openTok.attrSet("class", "wiki-link");
      openTok.attrSet("href", "#wiki");
      openTok.attrSet("data-wiki-target", target);
      if (anchor) openTok.attrSet("data-wiki-anchor", anchor);
      openTok.attrSet(
        "title",
        target ? `打开双向链接：${target}${anchor ? `#${anchor}` : ""}` : `跳转到 #${anchor}`,
      );

      const textTok = state.push("text", "", 0);
      textTok.content = label;

      state.push("wiki_link_close", "a", -1);
    }

    state.pos = closeIdx + 2;
    return true;
  });
}
