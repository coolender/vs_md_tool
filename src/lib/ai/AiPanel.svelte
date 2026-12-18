<script lang="ts">
  import { onMount, onDestroy, tick } from "svelte";
  import { get } from "svelte/store";
  import {
    aiConfig,
    aiPanelOpen,
    updateAiConfig,
    getActiveProfile,
    activeXRay,
    pendingAiAction,
    openAiSettings,
    popoverMute,
    docMuteKey,
    mutePopoverForDoc,
    mutePopoverForSession,
    unmutePopoverDoc,
    unmutePopoverAll,
    getLinkedDirEntriesForDoc,
    getLinkedReposForDoc,
    addLinkedRepoForDoc,
    toggleLinkedRepoForDoc,
    removeLinkedRepoForDoc,
  } from "./store.ts";
  import {
    detectCodingTools,
    launchCodingTool,
    buildCodingHandoffPrompt,
  } from "./tools.ts";
  import { openCodePeek, parseCodeReference } from "./codePeek.ts";
  import {
    loadDocAiSession,
    saveDocAiSession,
    clearDocAiSession,
    formatSingleAiReplyAsNote,
    formatChatHistoryToMarkdown,
    formatQuizToMarkdown,
  } from "./history.ts";
  import {
    streamAiChat,
    completeAiChat,
    detectCcSwitchConfigs,
    extractJsonBlock,
    type AiWireMessage,
  } from "./client.ts";
  import {
    buildCopilotSystemPrompt,
    buildLensPrompt,
    buildMindmapPrompt,
    buildTextToDiagramPrompt,
    buildXRayPrompt,
    buildQuizPrompt,
    buildDocVsCodePrompt,
    buildFolderGuidePrompt,
  } from "./presets.ts";
  import {
    buildSingleDocContext,
    retrieveMultiDocContext,
    gatherRepoCodeContextWithSources,
    gatherLinkedDocsContext,
    scanFolderAndBrokenLinks,
    type DocCandidate,
  } from "./context.ts";
  import {
    currentAnnotations,
    removeSidecarAnnotation,
    clearSidecarAnnotations,
    exportAnnotationsToMarkdown,
  } from "./annotations.ts";
  import { renderTo } from "../markdown/render.ts";
  import { doc, tabs, activeId, openNew, setContent } from "../stores/doc.ts";
  import { outline, activeHeadingId } from "../stores/outline.ts";
  import { settings } from "../stores/settings.ts";
  import { isTauri, openDirectory, readTextFile, saveAsFile } from "../tauri/fs.ts";
  import { basename, slugify } from "../utils.ts";
  import type {
    AiActionDispatch,
    AiResponseMeta,
    AiScopeMode,
    ChatMessage,
    ComposerDockMode,
    DetectedCcTarget,
    ExternalToolInfo,
    MindmapNodeLink,
    QuizQuestion,
    SelectionPopoverMode,
    XRayItem,
  } from "./types.ts";

  export let onJumpHeading: (id: string) => void = () => {};
  export let onJumpLine: (line0: number) => void = () => {};
  export let onOpenLocalLink: (href: string) => void = () => {};
  export let onInsertIntoDoc: (mdText: string, asPrependCallout?: boolean) => void = () => {};
  export let onSolidifyXRay: () => void = () => {};
  export let onOpenLightbox: (svgHtml: string) => void = () => {};
  export let isWide = false;
  export let onToggleWide: () => void = () => {};
  export let isFloating = false;
  export let onToggleFloat: () => void = () => {};

  $: effectiveComposerDock = (
    isFloating && composerDock === "float" ? "bottom" : composerDock
  ) as ComposerDockMode;

  let inputHeight = $aiConfig.inputHeight ?? 76;
  let resizingInput = false;
  let composerDock: ComposerDockMode = $aiConfig.composerDock ?? "bottom";
  let aiToolsCollapsed = Boolean($aiConfig.aiToolsCollapsed);
  let floatX = $aiConfig.composerFloatPos?.x ?? 24;
  let floatY = $aiConfig.composerFloatPos?.y ?? 240;
  let floatW = $aiConfig.composerFloatPos?.width ?? 360;
  let draggingFloat = false;
  let resizingFloat = false;
  let histIndex = -1;
  let histDraft = "";

  $: if (!resizingInput && !resizingFloat) {
    inputHeight = Math.max(48, Math.min(360, $aiConfig.inputHeight ?? 76));
  }
  $: if (!draggingFloat && !resizingFloat && $aiConfig.composerDock) {
    composerDock = $aiConfig.composerDock;
  }

  interface PickerFileItem {
    path: string;
    rel_path: string;
    title: string;
    sourceLabel: string;
    is_code: boolean;
  }

  let panelTab: "chat" | "quiz" | "notes" = "chat";
  let scopeMode: AiScopeMode = $aiConfig.defaultScopeMode ?? "single";
  let extraFilePaths: string[] = [];
  let showFilePicker = false;
  let filePickerQuery = "";
  let filePickerIncludeCode = true;
  let workspaceFiles: PickerFileItem[] = [];

  // 关联源码仓库与外部编程工具状态
  let recentDirsOpen = false;
  let codingToolsOpen = false;
  let codingTools: ExternalToolInfo[] = [];
  let codingToolsLoading = false;
  let handoffSelection = "";
  let selectedToolWorkDir = "";
  let expandedSourcesMap: Record<string, boolean> = {};
  let toolToast = "";
  let toolToastTimer: ReturnType<typeof setTimeout> | null = null;

  $: linkedEntries = getLinkedDirEntriesForDoc($aiConfig, $doc.path);
  $: linkedRepos = linkedEntries.filter((e) => e.enabled).map((e) => e.path);
  $: recentSuggestions = ($aiConfig.recentLinkedDirs ?? []).filter(
    (r) =>
      !linkedEntries.some(
        (e) =>
          e.path.replace(/\\/g, "/").toLowerCase() ===
          r.replace(/\\/g, "/").toLowerCase(),
      ),
  );
  $: {
    const curDocDir = docDir($doc.path);
    const validTargets = [...linkedRepos, ...(curDocDir ? [curDocDir] : [])];
    if (!selectedToolWorkDir || !validTargets.includes(selectedToolWorkDir)) {
      selectedToolWorkDir = validTargets[0] ?? "";
    }
  }
  $: codingToolReadOnly = $aiConfig.codingToolReadOnly ?? true;
  $: filteredPickerFiles = workspaceFiles
    .filter((wf) => {
      const q = filePickerQuery.trim().toLowerCase();
      if (!q) return true;
      return (
        wf.rel_path.toLowerCase().includes(q) ||
        wf.title.toLowerCase().includes(q) ||
        wf.sourceLabel.toLowerCase().includes(q)
      );
    })
    .slice(0, 80);

  let messages: ChatMessage[] = [];
  let inputText = "";
  let streaming = false;
  let activeCancel: (() => Promise<void>) | null = null;
  let msgListEl: HTMLElement;
  let lastTabId = $activeId;
  let lastDocPath: string | null = $doc.path;
  let lastSessionKey = "";
  let sessionLoadSeq = 0;

  // 费曼闯关自测状态
  let quizItems: QuizQuestion[] = [];
  let quizAnswers: Record<number, number> = {};
  let quizBusy = false;
  let quizError = "";

  // X-Ray 状态
  let xrayBusy = false;

  // 划词浮窗控制菜单
  let popoverCtrlOpen = false;
  $: popMode =
    $aiConfig.selectionPopoverMode ?? ($aiConfig.selectionPopover ? "auto" : "off");
  $: isDocPopMuted = $popoverMute.mutedDocKeys.includes(docMuteKey($activeId, $doc.path));
  $: isPopTemporarilyMuted = $popoverMute.sessionMuted || isDocPopMuted;
  $: popStatusActive = popMode !== "off" && !isPopTemporarilyMuted;
  $: popStatusLabel = isPopTemporarilyMuted
    ? "🔕 划词静音"
    : popMode === "off"
      ? "🪄 划词关"
      : popMode === "alt"
        ? "🪄 Alt划词"
        : "🪄 划词";

  // CC Switch 实时模型指示状态
  let liveTarget: DetectedCcTarget | null = null;
  let liveBusy = false;
  let lastLiveKey = "";

  $: activeProfile = getActiveProfile($aiConfig);
  $: isLiveProfile =
    activeProfile.liveSource === "claude" || activeProfile.liveSource === "codex";

  async function refreshLiveInfo() {
    if (!isTauri || !isLiveProfile) {
      liveTarget = null;
      return;
    }
    liveBusy = true;
    try {
      const res = await detectCcSwitchConfigs();
      liveTarget =
        res.targets.find((t) => t.source === activeProfile.liveSource) ?? null;
    } catch {
      liveTarget = null;
    } finally {
      liveBusy = false;
    }
  }

  $: {
    const key = isLiveProfile ? `${activeProfile.id}:${activeProfile.liveSource}` : "";
    if (key !== lastLiveKey) {
      lastLiveKey = key;
      if (key) void refreshLiveInfo();
      else liveTarget = null;
    }
  }

  function persistSession(
    tabId: string = $activeId,
    docPath: string | null = $doc.path,
  ) {
    void saveDocAiSession(
      tabId,
      docPath,
      {
        messages,
        quizItems,
        quizAnswers,
        xrayItems: get(activeXRay),
      },
      $aiConfig.persistHistory ?? true,
    );
  }

  async function restoreSession(tabId: string, docPath: string | null) {
    const mySeq = ++sessionLoadSeq;
    const loaded = await loadDocAiSession(
      tabId,
      docPath,
      $aiConfig.persistHistory ?? true,
    );
    if (mySeq !== sessionLoadSeq) return;
    messages = loaded.messages;
    quizItems = loaded.quizItems;
    quizAnswers = loaded.quizAnswers;
    activeXRay.set(loaded.xrayItems);
    await tick();
    scrollBottom();
  }

  $: {
    const curKey = `${$activeId}|${$doc.path ?? ""}`;
    if (curKey !== lastSessionKey) {
      if (lastSessionKey) {
        persistSession(lastTabId, lastDocPath);
      }
      lastTabId = $activeId;
      lastDocPath = $doc.path;
      lastSessionKey = curKey;
      void restoreSession($activeId, $doc.path);
    }
  }

  // 接收外部动作（划词浮窗 / 快捷键）
  $: if ($pendingAiAction) {
    const act = $pendingAiAction;
    pendingAiAction.set(null);
    void handleDispatchedAction(act);
  }

  onMount(() => {
    lastTabId = $activeId;
    lastDocPath = $doc.path;
    lastSessionKey = `${$activeId}|${$doc.path ?? ""}`;
    if (typeof window !== "undefined") {
      if (!$aiConfig.composerFloatPos) {
        floatW = Math.min(420, Math.max(300, window.innerWidth - 60));
        floatX = Math.max(16, window.innerWidth - floatW - 28);
        floatY = Math.max(80, window.innerHeight - 210);
      } else {
        floatW = Math.max(260, Math.min(720, $aiConfig.composerFloatPos.width));
        floatX = Math.max(8, Math.min(window.innerWidth - 180, $aiConfig.composerFloatPos.x));
        floatY = Math.max(8, Math.min(window.innerHeight - 100, $aiConfig.composerFloatPos.y));
      }
    }
    void restoreSession($activeId, $doc.path);
  });

  onDestroy(() => {
    persistSession(lastTabId, lastDocPath);
    if (activeCancel) void activeCancel();
    if (toolToastTimer) clearTimeout(toolToastTimer);
    document.body.style.userSelect = "";
    document.body.style.cursor = "";
  });

  function docDir(path: string | null): string | null {
    if (!path) return null;
    const i = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
    return i > 0 ? path.slice(0, i) : null;
  }

  /** Svelte action：使用软件自带 renderTo 渲染 AI 回复（含 Shiki/KaTeX/Mermaid），并处理图谱与源码点击联动 */
  function renderAiMarkdown(
    node: HTMLElement,
    params: { content: string; links?: MindmapNodeLink[] },
  ) {
    let cur = params;
    const render = async () => {
      await renderTo(cur.content, node, docDir($doc.path));
      if (isTauri) {
        node.querySelectorAll("code").forEach((el) => {
          if (el.closest("pre") || el.closest("a")) return;
          const txt = el.textContent?.trim() ?? "";
          if (parseCodeReference(txt)) {
            el.classList.add("code-ref-inline");
            if (!el.getAttribute("title")) {
              el.setAttribute("title", "点击速览源码");
            }
          }
        });
      }
    };
    void render();

    const onClick = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;

      const copyBtn = target.closest(".code-copy-btn") as HTMLButtonElement | null;
      if (copyBtn) {
        e.preventDefault();
        const code =
          copyBtn.closest(".code-block")?.querySelector("pre code, pre")?.textContent ?? "";
        void navigator.clipboard?.writeText(code);
        copyBtn.textContent = "✓";
        setTimeout(() => (copyBtn.textContent = "Copy"), 1200);
        return;
      }

      const a = target.closest("a");
      if (a) {
        e.preventDefault();
        const href = (a.getAttribute("href") ?? "").trim();
        if (!href) return;
        if (href.startsWith("#")) {
          onJumpHeading(decodeURIComponent(href.slice(1)));
        } else if (isTauri && parseCodeReference(href)) {
          void openCodePeek(href, $doc.path, linkedRepos, false);
        } else if (!/^(https?:|mailto:|tel:|ftp:)/i.test(href)) {
          onOpenLocalLink(href);
        } else {
          window.open(href, "_blank", "noopener,noreferrer");
        }
        return;
      }

      const codeEl = target.closest("code");
      if (codeEl && !codeEl.closest("pre") && !codeEl.closest("a")) {
        const selText = window.getSelection()?.toString().trim() ?? "";
        const rawCode = codeEl.textContent?.trim() ?? "";
        if (!selText && isTauri && parseCodeReference(rawCode)) {
          void openCodePeek(rawCode, $doc.path, linkedRepos, true);
          return;
        }
      }

      // 全景脑图点击节点联动原文跳转
      const mermaidBox = target.closest(".mermaid");
      if (mermaidBox) {
        const nodeEl = target.closest(".node, .edgeLabel, g[id]") as HTMLElement | null;
        const label = nodeEl?.textContent?.trim() ?? "";
        if (label && cur.links?.length) {
          const hit =
            cur.links.find((l) => label.includes(l.label) || l.label.includes(label)) ??
            null;
          if (hit?.target) {
            if (hit.target.startsWith("#")) onJumpHeading(hit.target.slice(1));
            else onOpenLocalLink(hit.target);
            return;
          }
        }
        // 回退按大纲文本匹配
        if (label) {
          const matchedOutline = get(outline).find(
            (o) => label.includes(o.text) || o.text.includes(label),
          );
          if (matchedOutline) {
            onJumpHeading(matchedOutline.id);
            return;
          }
        }
        const svg = mermaidBox.querySelector("svg");
        if (svg) onOpenLightbox(svg.outerHTML);
      }
    };

    node.addEventListener("click", onClick);
    return {
      update(next: { content: string; links?: MindmapNodeLink[] }) {
        const changed = next.content !== cur.content;
        cur = next;
        if (changed) void render();
      },
      destroy() {
        node.removeEventListener("click", onClick);
      },
    };
  }

  const CODE_ATTACHMENT_RE = /\.(py|rs|ts|tsx|js|jsx|svelte|go|java|c|cpp|h|hpp|cs|yaml|yml|toml|json|sql|sh|ps1|ini|cfg|conf|proto|vue|rb|php|kt|swift|lua|r|bat|cmd)$/i;

  async function buildAttachedCodeSnippets(paths: string[]): Promise<string> {
    const blocks: string[] = [];
    for (const p of paths) {
      if (!CODE_ATTACHMENT_RE.test(p)) continue;
      try {
        const content = await readTextFile(p);
        blocks.push(
          `[源码文件: ${basename(p)}]\n\`\`\`\n${content.slice(0, 6000)}\n\`\`\``,
        );
      } catch {
        /* skip */
      }
    }
    return blocks.join("\n\n");
  }

  async function buildContextForQuery(
    userQuery: string,
  ): Promise<{ context: string; sources: string[] }> {
    const curHeadingId = get(activeHeadingId);
    const sources: string[] = [];
    const seenSource = new Set<string>();
    const addSource = (s: string) => {
      if (s && !seenSource.has(s)) {
        seenSource.add(s);
        sources.push(s);
      }
    };

    const mdAttachments = extraFilePaths.filter((p) => !CODE_ATTACHMENT_RE.test(p));
    const codeAttachmentText = await buildAttachedCodeSnippets(extraFilePaths);
    for (const p of extraFilePaths) {
      addSource(`@${basename(p)}`);
    }

    const candidates: DocCandidate[] = [];
    const includedPaths: string[] = [];
    const curDir = docDir($doc.path);
    let baseDocContext = "";

    if (scopeMode === "tabs") {
      const tabList = get(tabs);
      for (const t of tabList) {
        if (t.path) includedPaths.push(t.path);
        candidates.push({
          path: t.path ?? t.name,
          relPath: t.path ? basename(t.path) : t.name,
          content: t.content,
        });
      }
      addSource(`已开标签(${tabList.length})`);
    } else if (scopeMode === "folder" && curDir && isTauri) {
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        const list = await invoke<{ path: string; rel_path: string }[]>(
          "list_workspace_files",
          { dir: curDir, includeCode: false, maxFiles: 40 },
        );
        for (const f of list) {
          includedPaths.push(f.path);
          try {
            const content = await readTextFile(f.path);
            candidates.push({ path: f.path, relPath: f.rel_path, content });
          } catch {
            /* skip */
          }
        }
        if (candidates.length > 0) addSource(`同目录文档(${candidates.length})`);
      } catch {
        /* ignore */
      }
    } else {
      if ($doc.path) includedPaths.push($doc.path);
      addSource($doc.path ? basename($doc.path) : "当前文档");
      if (mdAttachments.length === 0) {
        baseDocContext = buildSingleDocContext(
          $doc.content,
          $doc.path,
          curHeadingId,
          linkedRepos.length > 0 ? 10500 : 14000,
          userQuery,
        );
      } else {
        candidates.push({
          path: $doc.path ?? "current.md",
          relPath: $doc.path ? basename($doc.path) : "当前文档",
          content: $doc.content,
        });
      }
    }

    for (const p of mdAttachments) {
      if (candidates.some((c) => c.path === p)) continue;
      includedPaths.push(p);
      try {
        const content = await readTextFile(p);
        candidates.push({ path: p, relPath: basename(p), content });
      } catch {
        /* skip */
      }
    }

    if (!baseDocContext && candidates.length > 0) {
      baseDocContext = retrieveMultiDocContext(userQuery, candidates, 8);
    }

    let linkedCodeText = "";
    let linkedDocsText = "";
    if (linkedRepos.length > 0 && isTauri) {
      const codeRes = await gatherRepoCodeContextWithSources(
        $doc.path,
        `${userQuery}\n${baseDocContext.slice(0, 4500)}`,
        linkedRepos,
      );
      linkedCodeText = codeRes.text;
      for (const s of codeRes.sources) addSource(s);

      const docsRes = await gatherLinkedDocsContext(
        userQuery,
        linkedRepos,
        includedPaths,
      );
      linkedDocsText = docsRes.text;
      for (const s of docsRes.sources) addSource(s);
    }

    const context = [
      baseDocContext,
      linkedCodeText ? `[关联目录源码片段]\n${linkedCodeText}` : "",
      linkedDocsText ? `[关联目录参考文档]\n${linkedDocsText}` : "",
      codeAttachmentText ? `[手动附加源码文件]\n${codeAttachmentText}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");

    return { context, sources };
  }

  async function sendChat(
    userDisplay: string,
    actualPrompt: string,
    opts?: { skipContext?: boolean; parseMindmap?: boolean },
  ) {
    if (streaming) return;
    panelTab = "chat";

    const userMsg: ChatMessage = {
      id: `m-${Date.now()}-u`,
      role: "user",
      content: userDisplay,
      createdAt: Date.now(),
    };
    const botMsgId = `m-${Date.now()}-a`;
    const botMsg: ChatMessage = {
      id: botMsgId,
      role: "assistant",
      content: "",
      streaming: true,
      createdAt: Date.now(),
    };

    messages = [...messages, userMsg, botMsg];
    await tick();
    scrollBottom();

    streaming = true;
    const t0 = performance.now();
    let streamMeta: AiResponseMeta = {};
    let replySources: string[] | undefined;
    try {
      const built = opts?.skipContext
        ? { context: "", sources: [] }
        : await buildContextForQuery(actualPrompt);
      const context = built.context;
      if (built.sources.length > 0) replySources = built.sources;
      const wireMessages: AiWireMessage[] = [
        { role: "system", content: buildCopilotSystemPrompt($settings.locale) },
      ];

      // 附带最近 4 轮历史（去掉流式空消息）
      const recentHist = messages
        .slice(0, -2)
        .filter((m) => !m.error && m.content.trim())
        .slice(-6);
      for (const h of recentHist) {
        wireMessages.push({ role: h.role, content: h.content });
      }

      const finalUserText = context
        ? `${actualPrompt}\n\n---\n参考上下文：\n${context}`
        : actualPrompt;
      wireMessages.push({ role: "user", content: finalUserText });

      const { promise, cancel } = streamAiChat({
        profile: activeProfile,
        proxyUrl: $aiConfig.proxyUrl,
        messages: wireMessages,
        temperature: 0.35,
        onMeta(meta) {
          streamMeta = { ...streamMeta, ...meta };
        },
        onDelta(_d, full) {
          messages = messages.map((m) =>
            m.id === botMsgId ? { ...m, content: full } : m,
          );
          scrollBottom();
        },
      });
      activeCancel = cancel;

      const finalText = await promise;
      const elapsedMs = Math.round(performance.now() - t0);
      const finalMeta: AiResponseMeta = {
        ...streamMeta,
        model: streamMeta.model || activeProfile.model.trim() || liveTarget?.model || "",
        elapsedMs,
      };
      let displayText = finalText;
      let mindmapLinks: MindmapNodeLink[] | undefined;

      if (opts?.parseMindmap) {
        const parsed = extractJsonBlock<MindmapNodeLink[]>(finalText);
        if (Array.isArray(parsed)) {
          mindmapLinks = parsed.filter((x) => x?.label && x?.target);
          displayText = finalText.replace(/```json[\s\S]*?```/gi, "").trim();
        }
      }

      messages = messages.map((m) =>
        m.id === botMsgId
          ? {
              ...m,
              content: displayText,
              streaming: false,
              mindmapLinks,
              sources: replySources,
              meta: finalMeta,
            }
          : m,
      );
      persistSession();
    } catch (e) {
      messages = messages.map((m) =>
        m.id === botMsgId
          ? {
              ...m,
              streaming: false,
              error: String(e instanceof Error ? e.message : e),
            }
          : m,
      );
      persistSession();
    } finally {
      streaming = false;
      activeCancel = null;
      await tick();
      scrollBottom();
    }
  }

  async function handleDispatchedAction(act: AiActionDispatch) {
    const sel = act.selection?.trim() ?? "";
    switch (act.action) {
      case "explain":
        await sendChat(`💡 解释选中内容：\n> ${sel}`, `请结合当前文档上下文，通俗清晰地解释下面这段内容（如含公式或代码请逐步拆解）：\n\n${sel}`);
        break;
      case "translate":
        await sendChat(
          `🌐 翻译选中内容`,
          `请将下面内容翻译（若是英文/外文则译成自然准确的中文，若是中文则译成地道英文，保留专业术语和 Markdown 格式）：\n\n${sel}`,
          { skipContext: true },
        );
        break;
      case "diagram":
        await sendChat(`📊 图解选中流程`, buildTextToDiagramPrompt(sel), { skipContext: true });
        break;
      case "docVsCode":
        await runDocVsCodeCheck(sel);
        break;
      case "handoff":
        panelTab = "chat";
        handoffSelection = sel;
        codingToolsOpen = true;
        if (codingTools.length === 0) void refreshCodingTools();
        break;
      case "mindmap":
        await runMindmap();
        break;
      case "xray":
        await runXRay();
        break;
      case "quiz":
        await runQuiz();
        break;
      case "lens":
        if (act.lens) await runLens(act.lens);
        break;
      case "ask":
        if (act.prompt && sel) {
          await sendChat(`${act.prompt}\n> ${sel}`, `${act.prompt}\n\n${sel}`);
        } else if (sel) {
          panelTab = "chat";
          inputText = `针对下面这段内容，请帮我分析：\n> ${sel}\n\n我的问题是：`;
        }
        break;
    }
  }

  async function runSummary() {
    await sendChat(
      "📝 生成导读总结",
      "请为当前文档生成一份精炼的「TL;DR 导读总结」：1) 一句话核心主旨；2) 3~5 条关键结论（附原文 `[章节](#id)` 跳转链接）；3) 适合重点关注的部分。",
    );
  }

  async function runMindmap() {
    const ctx = buildSingleDocContext($doc.content, $doc.path, get(activeHeadingId));
    await sendChat("🗺️ 生成全景交互脑图", buildMindmapPrompt(ctx), {
      skipContext: true,
      parseMindmap: true,
    });
  }

  async function runLens(lens: "architect" | "newbie" | "editor") {
    const names = {
      architect: "🏗️ 挑刺架构师审阅",
      newbie: "🌱 新人读者审阅",
      editor: "✂️ 精简主编审阅",
    };
    await sendChat(names[lens], buildLensPrompt(lens));
  }

  async function runXRay() {
    if (xrayBusy) return;
    panelTab = "chat";
    xrayBusy = true;
    try {
      const raw = await completeAiChat({
        profile: activeProfile,
        proxyUrl: $aiConfig.proxyUrl,
        messages: [
          {
            role: "user",
            content: buildXRayPrompt($doc.content.slice(0, 14000)),
          },
        ],
        temperature: 0.2,
      });
      const parsed = extractJsonBlock<XRayItem[]>(raw);
      if (!Array.isArray(parsed) || parsed.length === 0) {
        throw new Error("未提取到有效 X 光高亮片段");
      }
      const clean = parsed.filter(
        (x) =>
          x &&
          (x.category === "conclusion" ||
            x.category === "definition" ||
            x.category === "pitfall") &&
          typeof x.quote === "string" &&
          x.quote.trim().length >= 4,
      );
      activeXRay.set(clean);
      persistSession();
    } catch (e) {
      alert(`X 光导读失败: ${String(e instanceof Error ? e.message : e)}`);
    } finally {
      xrayBusy = false;
    }
  }

  async function runDocVsCodeCheck(target?: string) {
    if ((!$doc.path && linkedRepos.length === 0) || !isTauri) {
      alert("源码核验需要打开本地文档，或点击「📂 + 关联目录」绑定代码/资料目录。");
      return;
    }
    const checkText =
      target ||
      buildSingleDocContext($doc.content, $doc.path, get(activeHeadingId), 6000, inputText);
    const { text: codeSnippets } = await gatherRepoCodeContextWithSources(
      $doc.path,
      checkText,
      linkedRepos,
    );
    if (!codeSnippets) {
      const hint =
        linkedRepos.length === 0
          ? "，建议先点击上方「📂 + 关联目录」选择项目源码根目录后再核验。"
          : "，可划选含具体函数/文件名（如 `main.py`）的段落再试。";
      await sendChat(
        "🔍 源码一致性核验",
        `未能从代码目录自动匹配到 \`${$doc.path ? basename($doc.path) : "当前内容"}\` 中的标识符${hint}`,
        { skipContext: true },
      );
      return;
    }
    await sendChat(
      target ? `🔍 核验源码一致性：\n> ${target.slice(0, 120)}` : "🔍 全文源码一致性核验",
      buildDocVsCodePrompt(checkText, $doc.path ?? "当前文档", codeSnippets),
      { skipContext: true },
    );
  }

  async function runFolderGuide() {
    if (!$doc.path || !isTauri) {
      alert("请先打开目录内的任意一个本地 Markdown 文档。");
      return;
    }
    try {
      const { dirName, filesMeta, brokenLinks } = await scanFolderAndBrokenLinks($doc.path);
      if (filesMeta.length === 0) {
        alert("当前目录未扫描到 Markdown 文件。");
        return;
      }
      await sendChat(
        `📑 生成「${dirName}」目录导览与断链巡检`,
        buildFolderGuidePrompt(dirName, filesMeta, brokenLinks),
        { skipContext: true },
      );
    } catch (e) {
      alert(`扫描目录失败: ${String(e instanceof Error ? e.message : e)}`);
    }
  }

  async function runQuiz() {
    if (quizBusy) return;
    panelTab = "quiz";
    quizBusy = true;
    quizError = "";
    quizAnswers = {};
    try {
      const raw = await completeAiChat({
        profile: activeProfile,
        proxyUrl: $aiConfig.proxyUrl,
        messages: [
          {
            role: "user",
            content: buildQuizPrompt($doc.content.slice(0, 14000), $outline),
          },
        ],
        temperature: 0.3,
      });
      const parsed = extractJsonBlock<QuizQuestion[]>(raw);
      if (!Array.isArray(parsed) || parsed.length === 0) {
        throw new Error("出题格式解析失败，请重试");
      }
      quizItems = parsed;
      persistSession();
    } catch (e) {
      quizError = String(e instanceof Error ? e.message : e);
    } finally {
      quizBusy = false;
    }
  }

  function selectQuizAnswer(qi: number, oi: number) {
    quizAnswers = { ...quizAnswers, [qi]: oi };
    persistSession();
  }

  function clearQuiz() {
    quizItems = [];
    quizAnswers = {};
    quizError = "";
    persistSession();
  }

  function exportQuizToTab() {
    if (quizItems.length === 0) return;
    const mdOut = formatQuizToMarkdown($doc.path, quizItems, quizAnswers);
    openNew();
    setContent(mdOut);
  }

  function exportChatToTab() {
    if (messages.length === 0) return;
    const mdOut = formatChatHistoryToMarkdown($doc.path, messages);
    openNew();
    setContent(mdOut);
  }

  function openReplyInNewTab(msg: ChatMessage) {
    const mdOut = formatSingleAiReplyAsNote(msg.content, $doc.path);
    openNew();
    setContent(mdOut);
  }

  async function saveReplyAsFile(msg: ChatMessage) {
    const mdOut = formatSingleAiReplyAsNote(msg.content, $doc.path);
    await saveAsFile(mdOut);
  }

  function handleSolidifyClick() {
    onSolidifyXRay();
    activeXRay.set([]);
    persistSession();
  }

  function exportNotesToTab() {
    const mdOut = exportAnnotationsToMarkdown($doc.path, $currentAnnotations);
    openNew();
    setContent(mdOut);
  }

  function showToolToast(msg: string) {
    toolToast = msg;
    if (toolToastTimer) clearTimeout(toolToastTimer);
    toolToastTimer = setTimeout(() => {
      toolToast = "";
      toolToastTimer = null;
    }, 4500);
  }

  async function linkSourceRepo() {
    const dir = await openDirectory("选择要关联的源代码库或文档资料目录（可多次添加多个）");
    if (!dir) return;
    addLinkedRepoForDoc($doc.path, dir);
    recentDirsOpen = false;
    if (showFilePicker) {
      void loadWorkspacePickerFiles();
    }
    showToolToast(`✓ 已关联目录：${basename(dir)}（当前文档及所有上下文范围已自动联合检索）`);
  }

  function attachRecentDir(dir: string) {
    addLinkedRepoForDoc($doc.path, dir);
    recentDirsOpen = false;
    if (showFilePicker) {
      void loadWorkspacePickerFiles();
    }
    showToolToast(`✓ 已恢复关联目录：${basename(dir)}`);
  }

  async function refreshCodingTools() {
    if (!isTauri || codingToolsLoading) return;
    codingToolsLoading = true;
    try {
      codingTools = await detectCodingTools();
    } catch {
      codingTools = [];
    } finally {
      codingToolsLoading = false;
    }
  }

  function toggleCodingToolsMenu() {
    codingToolsOpen = !codingToolsOpen;
    if (codingToolsOpen && codingTools.length === 0) {
      void refreshCodingTools();
    }
  }

  async function handleLaunchCodingTool(tool: ExternalToolInfo) {
    if (!tool.available) return;
    let workDir = selectedToolWorkDir || linkedRepos[0] || docDir($doc.path) || "";
    if (!workDir) {
      const picked = await openDirectory("请选择要在其中打开编程工具的根目录");
      if (!picked) return;
      addLinkedRepoForDoc($doc.path, picked);
      workDir = picked;
    }
    const extraDirs = linkedRepos.filter(
      (d) =>
        d.replace(/\\/g, "/").toLowerCase() !== workDir.replace(/\\/g, "/").toLowerCase(),
    );
    const hid = get(activeHeadingId);
    const activeHeading = hid
      ? get(outline).find((o) => o.id === hid)?.text ?? null
      : null;
    const lastUserMsg =
      [...messages].reverse().find((m) => m.role === "user")?.content ?? "";
    const question = inputText.trim() || lastUserMsg;

    const prompt = buildCodingHandoffPrompt({
      docPath: $doc.path,
      docName: $doc.path ? basename($doc.path) : "未命名文档",
      repoDir: workDir,
      extraDirs,
      selection: handoffSelection,
      question,
      activeHeading,
      readOnly: codingToolReadOnly,
    });

    try {
      await navigator.clipboard?.writeText(prompt);
    } catch {
      /* ignore */
    }

    try {
      await launchCodingTool(
        tool.id,
        workDir,
        prompt,
        $doc.path,
        codingToolReadOnly,
        extraDirs,
      );
      codingToolsOpen = false;
      handoffSelection = "";
      const extraNote = extraDirs.length > 0 ? ` + ${extraDirs.length} 个关联目录` : "";
      showToolToast(
        `✓ 已${codingToolReadOnly ? "以只读模式" : ""}在 ${basename(workDir)}${extraNote} 启动 ${tool.name}（上下文已复制）`,
      );
    } catch (e) {
      alert(`启动失败：${String(e instanceof Error ? e.message : e)}`);
    }
  }

  async function loadWorkspacePickerFiles() {
    if (!isTauri) {
      workspaceFiles = [];
      return;
    }
    const dir = docDir($doc.path);
    const roots: { path: string; label: string; includeCode: boolean; limit: number }[] = [];
    for (const r of linkedRepos) {
      roots.push({ path: r, label: basename(r), includeCode: true, limit: 600 });
    }
    if (dir) {
      roots.push({
        path: dir,
        label: "当前目录",
        includeCode: filePickerIncludeCode,
        limit: 300,
      });
    }
    if (roots.length === 0) {
      workspaceFiles = [];
      return;
    }
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const seen = new Set<string>();
      const combined: PickerFileItem[] = [];
      for (const root of roots) {
        const list = await invoke<{
          path: string;
          rel_path: string;
          title: string;
          is_code: boolean;
        }[]>("list_workspace_files", {
          dir: root.path,
          includeCode: root.includeCode,
          maxFiles: root.limit,
        }).catch(() => []);
        for (const f of list) {
          const norm = f.path.replace(/\\/g, "/").toLowerCase();
          if (seen.has(norm)) continue;
          seen.add(norm);
          combined.push({
            path: f.path,
            rel_path: f.rel_path,
            title: f.title,
            sourceLabel: root.label,
            is_code: f.is_code,
          });
        }
      }
      workspaceFiles = combined;
    } catch {
      workspaceFiles = [];
    }
  }

  async function toggleFilePicker() {
    showFilePicker = !showFilePicker;
    if (!showFilePicker) return;
    await loadWorkspacePickerFiles();
  }

  function toggleExtraFile(p: string) {
    if (extraFilePaths.includes(p)) {
      extraFilePaths = extraFilePaths.filter((x) => x !== p);
    } else {
      extraFilePaths = [...extraFilePaths, p];
    }
  }

  function scrollBottom() {
    if (msgListEl) msgListEl.scrollTop = msgListEl.scrollHeight;
  }

  function startInputResize(e: PointerEvent) {
    if (e.button !== 0) return;
    e.preventDefault();
    resizingInput = true;
    document.body.style.userSelect = "none";
    document.body.style.cursor = "row-resize";
    const startY = e.clientY;
    const startH = inputHeight;
    const dir = effectiveComposerDock === "top" ? 1 : -1;
    const onMove = (ev: PointerEvent) => {
      inputHeight = Math.max(48, Math.min(360, Math.round(startH + dir * (ev.clientY - startY))));
    };
    const finish = () => {
      if (!resizingInput) return;
      resizingInput = false;
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      updateAiConfig({ inputHeight });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
  }

  function resetInputHeight() {
    inputHeight = 76;
    updateAiConfig({ inputHeight: 76 });
  }

  function setComposerDock(modeVal: ComposerDockMode) {
    composerDock = modeVal;
    if (modeVal === "float" && typeof window !== "undefined") {
      if (!$aiConfig.composerFloatPos) {
        floatW = Math.min(420, Math.max(300, window.innerWidth - 60));
        floatX = Math.max(16, window.innerWidth - floatW - 28);
        floatY = Math.max(80, window.innerHeight - inputHeight - 130);
      } else {
        floatX = Math.max(8, Math.min(window.innerWidth - 180, floatX));
        floatY = Math.max(8, Math.min(window.innerHeight - 100, floatY));
      }
    }
    updateAiConfig({
      composerDock: modeVal,
      ...(modeVal === "float" ? { composerFloatPos: { x: floatX, y: floatY, width: floatW } } : {}),
    });
  }

  function startFloatDrag(e: PointerEvent) {
    if (e.button !== 0) return;
    const el = e.target as HTMLElement | null;
    if (el?.closest("button")) return;
    e.preventDefault();
    draggingFloat = true;
    document.body.style.userSelect = "none";
    const offX = e.clientX - floatX;
    const offY = e.clientY - floatY;
    const onMove = (ev: PointerEvent) => {
      floatX = Math.max(8, Math.min(window.innerWidth - Math.min(floatW, 200), ev.clientX - offX));
      floatY = Math.max(8, Math.min(window.innerHeight - 80, ev.clientY - offY));
    };
    const finish = () => {
      if (!draggingFloat) return;
      draggingFloat = false;
      document.body.style.userSelect = "";
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      updateAiConfig({ composerFloatPos: { x: floatX, y: floatY, width: floatW } });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
  }

  function startFloatResize(e: PointerEvent) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    resizingFloat = true;
    document.body.style.userSelect = "none";
    const sx = e.clientX;
    const sy = e.clientY;
    const sw = floatW;
    const sh = inputHeight;
    const onMove = (ev: PointerEvent) => {
      floatW = Math.max(260, Math.min(window.innerWidth - floatX - 10, Math.round(sw + (ev.clientX - sx))));
      inputHeight = Math.max(48, Math.min(360, Math.round(sh + (ev.clientY - sy))));
    };
    const finish = () => {
      if (!resizingFloat) return;
      resizingFloat = false;
      document.body.style.userSelect = "";
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      updateAiConfig({ inputHeight, composerFloatPos: { x: floatX, y: floatY, width: floatW } });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
  }

  function toggleToolsCollapsed() {
    aiToolsCollapsed = !aiToolsCollapsed;
    updateAiConfig({ aiToolsCollapsed });
  }

  function submitChatInput() {
    const q = inputText.trim();
    if (!q || streaming) return;
    inputText = "";
    histIndex = -1;
    histDraft = "";
    void sendChat(q, q);
  }

  function handleComposerKeydown(e: KeyboardEvent) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      submitChatInput();
      return;
    }
    const userHist = messages.filter((m) => m.role === "user").map((m) => m.content);
    if (userHist.length === 0) return;
    if (e.key === "ArrowUp" && (!inputText || histIndex >= 0)) {
      const ta = e.currentTarget as HTMLTextAreaElement;
      if (ta.selectionStart === 0 || !inputText || histIndex >= 0) {
        e.preventDefault();
        if (histIndex < 0) histDraft = inputText;
        histIndex = Math.min(userHist.length - 1, histIndex + 1);
        inputText = userHist[userHist.length - 1 - histIndex];
      }
    } else if (e.key === "ArrowDown" && histIndex >= 0) {
      e.preventDefault();
      histIndex--;
      inputText = histIndex < 0 ? histDraft : userHist[userHist.length - 1 - histIndex];
    }
  }

  function jumpToQuote(quote: string) {
    const idx = $doc.content.indexOf(quote);
    if (idx < 0) return;
    const line0 = $doc.content.slice(0, idx).split(/\r?\n/).length - 1;
    onJumpLine(line0);
  }

  function setPopMode(modeVal: SelectionPopoverMode) {
    unmutePopoverAll();
    updateAiConfig({ selectionPopoverMode: modeVal, selectionPopover: modeVal !== "off" });
    popoverCtrlOpen = false;
  }

  function toggleDocMute() {
    if (isDocPopMuted) unmutePopoverDoc($activeId, $doc.path);
    else mutePopoverForDoc($activeId, $doc.path);
    popoverCtrlOpen = false;
  }

  function toggleSessionMute() {
    if ($popoverMute.sessionMuted) unmutePopoverAll();
    else mutePopoverForSession();
    popoverCtrlOpen = false;
  }

  $: quizScore = quizItems.reduce(
    (acc, q, i) => (quizAnswers[i] === q.answerIndex ? acc + 1 : acc),
    0,
  );
  $: quizAnsweredCount = Object.keys(quizAnswers).length;
</script>

<svelte:window
  on:click={(e) => {
    const el = e.target as HTMLElement | null;
    if (popoverCtrlOpen && el && !el.closest(".pop-ctrl-wrap")) {
      popoverCtrlOpen = false;
    }
    if (recentDirsOpen && el && !el.closest(".recent-repo-wrap")) {
      recentDirsOpen = false;
    }
    if (codingToolsOpen && el && !el.closest(".tool-wrap")) {
      codingToolsOpen = false;
    }
    if (showFilePicker && el && !el.closest(".at-wrap")) {
      showFilePicker = false;
    }
  }}
/>

<aside class="ai-panel">
  <div class="ai-head">
    <select
      class="prof-sel"
      value={$aiConfig.activeProfileId}
      on:change={(e) => updateAiConfig({ activeProfileId: e.currentTarget.value })}
      title="切换 AI 模型"
    >
      {#each $aiConfig.profiles as p}
        <option value={p.id}>{p.name}</option>
      {/each}
    </select>
    <button
      type="button"
      class="pill-btn"
      class:active={$aiConfig.ghostCompletion}
      on:click={() => updateAiConfig({ ghostCompletion: !$aiConfig.ghostCompletion })}
      title="开关编辑区光标幽灵续写 (Alt+\)"
    >⌨ 续写</button>
    <div class="pop-ctrl-wrap">
      <button
        type="button"
        class="pill-btn"
        class:active={popStatusActive}
        on:click|stopPropagation={() => (popoverCtrlOpen = !popoverCtrlOpen)}
        title="设置或恢复划词 AI 浮窗模式"
      >{popStatusLabel}</button>
      {#if popoverCtrlOpen}
        <div
          class="pop-ctrl-menu"
          role="menu"
          tabindex="-1"
          on:click|stopPropagation
          on:keydown={(e) => {
            if (e.key === "Escape") popoverCtrlOpen = false;
          }}
        >
          <button
            type="button"
            class="pc-item"
            class:selected={popMode === "auto" && !isPopTemporarilyMuted}
            role="menuitem"
            on:click={() => setPopMode("auto")}
          >✓ 划词自动弹出</button>
          <button
            type="button"
            class="pc-item"
            class:selected={popMode === "alt" && !isPopTemporarilyMuted}
            role="menuitem"
            on:click={() => setPopMode("alt")}
          >⌨ 按住 Alt 划词弹出</button>
          <button
            type="button"
            class="pc-item"
            class:selected={isDocPopMuted}
            role="menuitem"
            on:click={toggleDocMute}
          >{isDocPopMuted ? "🔊 恢复本文档弹出" : "📄 仅本文档暂停"}</button>
          <button
            type="button"
            class="pc-item"
            class:selected={$popoverMute.sessionMuted}
            role="menuitem"
            on:click={toggleSessionMute}
          >{$popoverMute.sessionMuted ? "🔊 恢复本次启动弹出" : "🌙 本次启动静音"}</button>
          <button
            type="button"
            class="pc-item danger"
            class:selected={popMode === "off"}
            role="menuitem"
            on:click={() => setPopMode("off")}
          >🚫 永久关闭浮窗</button>
        </div>
      {/if}
    </div>
    <button
      type="button"
      class="icon-btn"
      disabled={messages.length === 0}
      on:click={exportChatToTab}
      title="导出当前文档 AI 对话记录到新标签"
    >📤</button>
    <button
      type="button"
      class="icon-btn"
      on:click={() => {
        messages = [];
        void clearDocAiSession($activeId, $doc.path).then(() => persistSession());
      }}
      title="清空当前文档对话"
    >🗑</button>
    <button
      type="button"
      class="icon-btn"
      on:click={openAiSettings}
      title="打开 AI 设置"
    >⚙</button>
    <button
      type="button"
      class="icon-btn"
      class:active-mode={isFloating}
      on:click={onToggleFloat}
      title={isFloating ? "停靠回右侧边栏" : "切换为可拖动悬浮对话框"}
    >{isFloating ? "📌" : "🪟"}</button>
    <button
      type="button"
      class="icon-btn"
      on:click={onToggleWide}
      title={isWide ? "还原 AI 面板宽度" : "加宽 AI 面板"}
    >{isWide ? "⤡" : "⤢"}</button>
    <button
      type="button"
      class="icon-btn"
      on:click={() => aiPanelOpen.set(false)}
      title="关闭 AI 抽屉"
    >×</button>
  </div>

  {#if isLiveProfile}
    <div class="cc-live-bar">
      <span class="cc-live-dot" class:on={Boolean(liveTarget)}></span>
      <span class="cc-live-text" title={liveTarget?.baseUrl ?? ""}>
        CC Switch ({activeProfile.liveSource === "claude" ? "Claude" : "Codex"} · {liveTarget ? (liveTarget.mode === "proxy" ? "本地代理" : "直连") : "未检测"}):
        <strong>{activeProfile.model.trim() || liveTarget?.model || "未解析"}</strong>
      </span>
      <button
        type="button"
        class="cc-refresh-btn"
        on:click={() => void refreshLiveInfo()}
        disabled={liveBusy}
        title="刷新 CC Switch 当前模型与线路"
      >{liveBusy ? "…" : "↻"}</button>
    </div>
  {/if}

  <div class="ai-tabs">
    <button type="button" class="atab" class:active={panelTab === "chat"} on:click={() => (panelTab = "chat")}>💬 伴读</button>
    <button type="button" class="atab" class:active={panelTab === "quiz"} on:click={() => (panelTab = "quiz")}>🎯 自测</button>
    <button type="button" class="atab" class:active={panelTab === "notes"} on:click={() => (panelTab = "notes")}>
      👻 批注 ({$currentAnnotations.length})
    </button>
    {#if panelTab === "chat"}
      <button
        type="button"
        class="tab-collapse-btn"
        on:click={toggleToolsCollapsed}
        title={aiToolsCollapsed ? "展开上下文与工具栏" : "收起工具栏，专注阅读回复"}
      >{aiToolsCollapsed ? "▾ 工具" : "▴ 收起"}</button>
    {/if}
  </div>

  {#if panelTab === "chat"}
    {#snippet chatComposer(composerFloating: boolean)}
      {#if composerFloating}
        <!-- svelte-ignore a11y-no-static-element-interactions -->
        <div class="float-drag-bar" on:pointerdown={startFloatDrag}>
          <span class="fdb-title">⠿ 悬浮提问窗（可拖动 / 右下角缩放）</span>
          <div class="dock-btns">
            <button type="button" class="dock-btn" on:click={() => setComposerDock("top")} title="停靠到上方">⬆</button>
            <button type="button" class="dock-btn" on:click={() => setComposerDock("bottom")} title="停靠到底部">⬇</button>
          </div>
        </div>
      {/if}

      {#if extraFilePaths.length > 0}
        <div class="attached-bar">
          <span class="ab-label">已附加：</span>
          {#each extraFilePaths as fp}
            {@const isCode = CODE_ATTACHMENT_RE.test(fp)}
            <span class="ab-chip" title={fp}>
              {#if isCode && isTauri}
                <button
                  type="button"
                  class="ab-name clickable"
                  on:click={() => void openCodePeek(fp, $doc.path, linkedRepos, false)}
                  title="点击速览源码"
                >📄 {basename(fp)}</button>
              {:else}
                <span class="ab-name">{isCode ? "📄" : "📝"} {basename(fp)}</span>
              {/if}
              <button
                type="button"
                class="ab-del"
                on:click={() => toggleExtraFile(fp)}
                title="移除此附加文件"
              >×</button>
            </span>
          {/each}
          <button type="button" class="ab-clear" on:click={() => (extraFilePaths = [])}>清空</button>
        </div>
      {/if}

      {#if effectiveComposerDock === "bottom"}
        <!-- svelte-ignore a11y-no-static-element-interactions -->
        <div
          class="input-resizer"
          class:dragging={resizingInput}
          title="上下拖动调整输入框高度（双击恢复默认）"
          on:pointerdown={startInputResize}
          on:dblclick={resetInputHeight}
        ></div>
      {/if}

      <div class="input-area">
        <textarea
          class="chat-input"
          style="height: {inputHeight}px"
          bind:value={inputText}
          placeholder="针对文档提问（Enter 发送，Shift+Enter 换行，↑ 回溯历史）..."
          on:keydown={handleComposerKeydown}
        ></textarea>
        <div class="send-col">
          {#if !composerFloating}
            <div class="dock-btns">
              <button
                type="button"
                class="dock-btn"
                class:active={effectiveComposerDock === "top"}
                on:click={() => setComposerDock("top")}
                title="停靠提问窗到上方"
              >⬆</button>
              <button
                type="button"
                class="dock-btn"
                class:active={effectiveComposerDock === "bottom"}
                on:click={() => setComposerDock("bottom")}
                title="停靠提问窗到底部"
              >⬇</button>
              {#if !isFloating}
                <button
                  type="button"
                  class="dock-btn"
                  on:click={() => setComposerDock("float")}
                  title="脱离面板自由悬浮（可拖动与缩放）"
                >🎈</button>
              {/if}
            </div>
          {/if}
          {#if streaming}
            <button type="button" class="send-btn stop" on:click={() => activeCancel?.()}>⏹ 停止</button>
          {:else}
            <button
              type="button"
              class="send-btn"
              disabled={!inputText.trim()}
              on:click={submitChatInput}
            >发送</button>
          {/if}
        </div>
      </div>

      {#if effectiveComposerDock === "top"}
        <!-- svelte-ignore a11y-no-static-element-interactions -->
        <div
          class="input-resizer top-mode"
          class:dragging={resizingInput}
          title="上下拖动调整输入框高度（双击恢复默认）"
          on:pointerdown={startInputResize}
          on:dblclick={resetInputHeight}
        ></div>
      {/if}

      {#if composerFloating}
        <!-- svelte-ignore a11y-no-static-element-interactions -->
        <div
          class="float-resize-grip"
          title="拖动调整悬浮窗宽高"
          on:pointerdown={startFloatResize}
        ></div>
      {/if}
    {/snippet}

    {#if aiToolsCollapsed}
      <button type="button" class="tools-summary" on:click={toggleToolsCollapsed}>
        <span>
          📚 {scopeMode === "single" ? "当前文档" : scopeMode === "tabs" ? "已开标签" : "同目录多文档"}
          {linkedRepos.length > 0 ? ` + ${linkedRepos.length} 关联目录` : ""}
          {extraFilePaths.length > 0 ? ` + @${extraFilePaths.length}` : ""}
        </span>
        <span class="ts-expand">展开工具 ▾</span>
      </button>
    {:else}
    <div class="scope-bar">
      <select
        class="scope-sel"
        bind:value={scopeMode}
        on:change={() => updateAiConfig({ defaultScopeMode: scopeMode })}
        title="主文档检索范围（已启用的下方关联目录会在所有模式下自动叠加联合检索）"
      >
        <option value="single">文档范围：当前文档</option>
        <option value="tabs">文档范围：所有已开标签</option>
        <option value="folder">文档范围：同目录多文档</option>
      </select>
      <div class="at-wrap">
        <button type="button" class="chip" on:click|stopPropagation={toggleFilePicker}>
          @文件 {extraFilePaths.length ? `(${extraFilePaths.length})` : ""}
        </button>
        {#if showFilePicker}
          <div
            class="file-pop"
            role="menu"
            tabindex="-1"
            on:click|stopPropagation
            on:keydown={(e) => {
              if (e.key === "Escape") showFilePicker = false;
            }}
          >
            <div class="fp-head">
              <input
                class="fp-search"
                type="text"
                bind:value={filePickerQuery}
                placeholder="筛选文件（如 main.py / config.ts）..."
              />
              <div class="fp-tools">
                <label class="fp-code-toggle">
                  <input
                    type="checkbox"
                    bind:checked={filePickerIncludeCode}
                    on:change={() => void loadWorkspacePickerFiles()}
                  />
                  <span>含当前目录源码</span>
                </label>
                {#if extraFilePaths.length > 0}
                  <button type="button" class="fp-clear" on:click={() => (extraFilePaths = [])}>清空({extraFilePaths.length})</button>
                {/if}
              </div>
            </div>
            {#if filteredPickerFiles.length === 0}
              <div class="fp-empty">
                {workspaceFiles.length === 0
                  ? "暂无可选文件（可先打开文档或关联源码目录）"
                  : "无匹配文件"}
              </div>
            {:else}
              <div class="fp-list">
                {#each filteredPickerFiles as wf}
                  <label class="fp-item" title={wf.path}>
                    <input
                      type="checkbox"
                      checked={extraFilePaths.includes(wf.path)}
                      on:change={() => toggleExtraFile(wf.path)}
                    />
                    <span class="fp-path">{wf.is_code ? "📄" : "📝"} {wf.rel_path}</span>
                    {#if wf.sourceLabel !== "当前目录"}
                      <span class="fp-src">{wf.sourceLabel}</span>
                    {/if}
                  </label>
                {/each}
              </div>
            {/if}
          </div>
        {/if}
      </div>
    </div>

    {#if isTauri}
      <div class="repo-bar">
        <button
          type="button"
          class="repo-add-btn"
          on:click={() => void linkSourceRepo()}
          title="添加一个或多个代码仓库或文档资料目录，与上方文档范围自动叠加联合检索"
        >📂 + 关联目录</button>
        {#if recentSuggestions.length > 0}
          <div class="recent-repo-wrap">
            <button
              type="button"
              class="repo-recent-btn"
              on:click|stopPropagation={() => (recentDirsOpen = !recentDirsOpen)}
              title="从最近使用过的目录一键恢复关联"
            >▾</button>
            {#if recentDirsOpen}
              <div
                class="recent-repo-menu"
                role="menu"
                tabindex="-1"
                on:click|stopPropagation
                on:keydown={(e) => {
                  if (e.key === "Escape") recentDirsOpen = false;
                }}
              >
                <div class="rr-title">最近关联目录（点击一键复用）</div>
                {#each recentSuggestions as dir}
                  <button
                    type="button"
                    class="rr-item"
                    role="menuitem"
                    title={dir}
                    on:click={() => attachRecentDir(dir)}
                  >
                    <span class="rr-name">📁 {basename(dir)}</span>
                    <span class="rr-path">{dir}</span>
                  </button>
                {/each}
              </div>
            {/if}
          </div>
        {/if}
        {#if linkedEntries.length === 0}
          <span class="repo-hint">可叠加绑定多个代码库或文档目录</span>
        {:else}
          {#each linkedEntries as entry (entry.path)}
            <span
              class="repo-chip"
              class:paused={!entry.enabled}
              title={entry.enabled
                ? `${entry.path}\n点击标签可临时暂停该目录，点 × 移除`
                : `${entry.path}\n当前已暂停，点击恢复参与检索`}
            >
              <button
                type="button"
                class="rc-toggle"
                on:click={() => {
                  toggleLinkedRepoForDoc($doc.path, entry.path);
                  if (showFilePicker) void loadWorkspacePickerFiles();
                }}
              >
                {entry.enabled ? "📁" : "⏸"} <span class="rc-name">{basename(entry.path)}</span>
              </button>
              <button
                type="button"
                class="rc-del"
                on:click={() => {
                  removeLinkedRepoForDoc($doc.path, entry.path);
                  if (showFilePicker) void loadWorkspacePickerFiles();
                }}
                title="取消关联此目录"
              >×</button>
            </span>
          {/each}
        {/if}
      </div>
    {/if}

    <div class="action-chips">
      <button type="button" class="chip" on:click={runSummary} disabled={streaming}>📝 导读</button>
      <button type="button" class="chip" on:click={runMindmap} disabled={streaming}>🗺️ 脑图</button>
      <button type="button" class="chip" on:click={runXRay} disabled={xrayBusy}>
        {xrayBusy ? "扫描中..." : "🖍️ X光"}
      </button>
      {#if $activeXRay.length > 0}
        <button type="button" class="chip primary" on:click={handleSolidifyClick}>✨ 固化标黄</button>
      {/if}
      <button type="button" class="chip" on:click={() => runDocVsCodeCheck()} disabled={streaming}>🔍 核验</button>
      <button type="button" class="chip" on:click={runFolderGuide} disabled={streaming}>📑 导览</button>
      <select
        class="chip-sel"
        value=""
        disabled={streaming}
        on:change={(e) => {
          const val = e.currentTarget.value as "architect" | "newbie" | "editor" | "";
          e.currentTarget.value = "";
          if (val) void runLens(val);
        }}
      >
        <option value="">🎭 透镜审阅</option>
        <option value="architect">🏗️ 挑刺架构师</option>
        <option value="newbie">🌱 新人读者</option>
        <option value="editor">✂️ 精简主编</option>
      </select>
      {#if isTauri}
        <div class="tool-wrap">
          <button
            type="button"
            class="chip"
            class:primary={Boolean(handoffSelection)}
            on:click|stopPropagation={toggleCodingToolsMenu}
            title="携带当前文档/划词上下文与关联源码库，一键拉起 Claude Code / Codex / Cursor / VS Code"
          >🚀 编程工具 ▾</button>
          {#if codingToolsOpen}
            <div
              class="tool-menu"
              role="menu"
              tabindex="-1"
              on:click|stopPropagation
              on:keydown={(e) => {
                if (e.key === "Escape") codingToolsOpen = false;
              }}
            >
              <div class="tm-head">
                {#if linkedRepos.length + (docDir($doc.path) ? 1 : 0) > 1}
                  <select
                    class="tm-dir-sel"
                    bind:value={selectedToolWorkDir}
                    title="选择主工作目录，其余已启用关联目录将作为附加参考目录一并传入"
                  >
                    {#each linkedRepos as repo}
                      <option value={repo}>主目录：{basename(repo)}</option>
                    {/each}
                    {#if docDir($doc.path) && !linkedRepos.includes(docDir($doc.path) ?? "")}
                      <option value={docDir($doc.path)}>文档目录：{basename(docDir($doc.path) ?? "")}</option>
                    {/if}
                  </select>
                {:else}
                  <span class="tm-dir" title={selectedToolWorkDir || "未指定目录"}>
                    工作目录：{basename(selectedToolWorkDir) || "请先关联或选择目录"}
                  </span>
                {/if}
                <button
                  type="button"
                  class="tm-refresh"
                  on:click={() => void refreshCodingTools()}
                  disabled={codingToolsLoading}
                  title="重新检测已安装的编程工具"
                >{codingToolsLoading ? "…" : "↻"}</button>
              </div>
              {#if linkedRepos.filter((d) => d.replace(/\\/g, "/").toLowerCase() !== selectedToolWorkDir.replace(/\\/g, "/").toLowerCase()).length > 0}
                <div class="tm-extra">
                  📎 同时附加 {linkedRepos.filter((d) => d.replace(/\\/g, "/").toLowerCase() !== selectedToolWorkDir.replace(/\\/g, "/").toLowerCase()).length} 个关联目录作为上下文参考
                </div>
              {/if}
              <label
                class="tm-safety"
                class:unsafe={!codingToolReadOnly}
                title="开启后：Claude Code 强制进入 --permission-mode plan、Codex 启用 --sandbox read-only，并注入只读提示词约束"
              >
                <input
                  type="checkbox"
                  checked={codingToolReadOnly}
                  on:change={(e) =>
                    updateAiConfig({ codingToolReadOnly: e.currentTarget.checked })}
                />
                <span>
                  {codingToolReadOnly
                    ? "🔒 只读分析模式（防误改/误删）"
                    : "⚠️ 允许修改模式（谨慎操作）"}
                </span>
              </label>
              {#if handoffSelection}
                <div class="tm-sel">
                  <span>聚焦：{handoffSelection.slice(0, 48)}{handoffSelection.length > 48 ? "…" : ""}</span>
                  <button type="button" class="tm-clear-sel" on:click={() => (handoffSelection = "")} title="清除选中片段">×</button>
                </div>
              {/if}
              {#if codingToolsLoading && codingTools.length === 0}
                <div class="tm-empty">正在检测本机工具...</div>
              {:else}
                {#each codingTools as tool}
                  <button
                    type="button"
                    class="tm-item"
                    class:disabled={!tool.available}
                    disabled={!tool.available}
                    role="menuitem"
                    title={tool.available ? tool.resolved_path : `未检测到 ${tool.name}`}
                    on:click={() => void handleLaunchCodingTool(tool)}
                  >
                    <span class="tm-name">{tool.name}</span>
                    <span class="tm-tag">
                      {tool.available ? (tool.kind === "cli" ? "CLI" : tool.kind === "ide" ? "IDE" : "终端") : "未安装"}
                    </span>
                  </button>
                {/each}
              {/if}
            </div>
          {/if}
        </div>
      {/if}
    </div>

    {#if toolToast}
      <div class="tool-toast">{toolToast}</div>
    {/if}
    {/if}

    {#if effectiveComposerDock === "top"}
      {@render chatComposer(false)}
    {/if}

    <div class="msg-list" bind:this={msgListEl}>
      {#if messages.length === 0}
        <div class="welcome">
          <div class="w-title">✨ VsMReader AI 伴读助手</div>
          <div class="w-desc">
            支持长文导读、可点击跳转的 Mermaid 全景脑图、三色 X 光重点透视、多文档 @文件问答、费曼闯关自测与代码库一致性核验。
          </div>
          <div class="w-tips">
            提示：编辑区输入 <code>/ai 指令</code> 回车可就地改写，按 <code>Ctrl+Shift+V</code> 可粘贴截图转公式/表格。
          </div>
        </div>
      {/if}

      {#each messages as msg (msg.id)}
        <div class="msg {msg.role}">
          {#if msg.role === "user"}
            <div class="msg-user">{msg.content}</div>
          {:else if msg.error}
            <div class="msg-err">⚠ {msg.error}</div>
          {:else}
            <div
              class="prose msg-prose"
              use:renderAiMarkdown={{ content: msg.content || "…", links: msg.mindmapLinks }}
            ></div>
            {#if msg.mindmapLinks?.length}
              <div class="mindmap-links">
                {#each msg.mindmapLinks as lk}
                  <button
                    type="button"
                    class="mm-link"
                    on:click={() => {
                      if (lk.target.startsWith("#")) onJumpHeading(lk.target.slice(1));
                      else onOpenLocalLink(lk.target);
                    }}
                  >↗ {lk.label}</button>
                {/each}
              </div>
            {/if}
            {#if !msg.streaming && msg.content}
              {#if msg.sources?.length}
                {@const showAll = Boolean(expandedSourcesMap[msg.id])}
                {@const visibleSources = showAll ? msg.sources : msg.sources.slice(0, 4)}
                <div class="msg-sources">
                  <span class="ms-label">📎 参考：</span>
                  {#each visibleSources as src}
                    {#if isTauri && parseCodeReference(src)}
                      <button
                        type="button"
                        class="ms-tag clickable"
                        title={`点击速览源码：${src}`}
                        on:click={() => void openCodePeek(src, $doc.path, linkedRepos, false)}
                      >{src}</button>
                    {:else}
                      <span class="ms-tag" title={src}>{src}</span>
                    {/if}
                  {/each}
                  {#if msg.sources.length > 4}
                    <button
                      type="button"
                      class="ms-more"
                      on:click={() =>
                        (expandedSourcesMap = {
                          ...expandedSourcesMap,
                          [msg.id]: !showAll,
                        })}
                    >{showAll ? "收起" : `+${msg.sources.length - 4}`}</button>
                  {/if}
                </div>
              {/if}
              <div class="msg-actions">
                <button
                  type="button"
                  class="ma-btn"
                  on:click={() => void navigator.clipboard?.writeText(msg.content)}
                >复制</button>
                <button
                  type="button"
                  class="ma-btn"
                  on:click={() => onInsertIntoDoc(msg.content, false)}
                >插入文末</button>
                <button
                  type="button"
                  class="ma-btn"
                  on:click={() => onInsertIntoDoc(msg.content, true)}
                  title="作为 Callout 提示块插入原文档开头"
                >插为文首</button>
                <button
                  type="button"
                  class="ma-btn"
                  on:click={() => openReplyInNewTab(msg)}
                  title="在新标签页打开此回复（不修改原文档）"
                >新标签</button>
                <button
                  type="button"
                  class="ma-btn"
                  on:click={() => void saveReplyAsFile(msg)}
                  title="将此 AI 回复另存为独立 .md 文件"
                >💾 另存.md</button>
                {#if msg.meta?.elapsedMs || msg.meta?.model || msg.meta?.totalTokens}
                  <span class="msg-meta" title={msg.meta.model ?? ""}>
                    {[
                      msg.meta.model ? basename(msg.meta.model) : "",
                      msg.meta.elapsedMs != null
                        ? `${(msg.meta.elapsedMs / 1000).toFixed(1)}s`
                        : "",
                      msg.meta.totalTokens ? `${msg.meta.totalTokens} tok` : "",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                {/if}
              </div>
            {/if}
          {/if}
        </div>
      {/each}
    </div>

    {#if effectiveComposerDock === "bottom"}
      {@render chatComposer(false)}
    {:else if effectiveComposerDock === "float"}
      <div
        class="composer-float"
        style="left: {floatX}px; top: {floatY}px; width: {floatW}px;"
      >
        {@render chatComposer(true)}
      </div>
    {/if}
  {:else if panelTab === "quiz"}
    <div class="quiz-pane">
      <div class="quiz-head">
        <button type="button" class="chip primary" on:click={runQuiz} disabled={quizBusy}>
          {quizBusy ? "正在出题..." : "🎯 基于当前文档出题"}
        </button>
        {#if quizItems.length > 0}
          <span class="quiz-score">得分 {quizScore}/{quizItems.length}（已答 {quizAnsweredCount}）</span>
          <button type="button" class="chip" on:click={exportQuizToTab} title="导出题目与解析为 Markdown">📤 导出</button>
          <button type="button" class="chip" on:click={clearQuiz} title="清空当前自测记录">清空</button>
        {/if}
      </div>
      {#if quizError}
        <div class="msg-err">⚠ {quizError}</div>
      {:else if quizItems.length === 0 && !quizBusy}
        <div class="welcome">点击上方按钮，AI 会针对当前文档的核心机制与易错点生成 4 道自测题，作答后可点击直达原文依据。</div>
      {:else}
        {#each quizItems as q, qi}
          <div class="quiz-card">
            <div class="q-title">{qi + 1}. {q.question}</div>
            <div class="q-opts">
              {#each q.options as opt, oi}
                {@const picked = quizAnswers[qi]}
                <button
                  type="button"
                  class="q-opt"
                  class:correct={picked !== undefined && oi === q.answerIndex}
                  class:wrong={picked === oi && oi !== q.answerIndex}
                  on:click={() => selectQuizAnswer(qi, oi)}
                >{opt}</button>
              {/each}
            </div>
            {#if quizAnswers[qi] !== undefined}
              <div class="q-exp">
                <div>{q.explanation}</div>
                {#if q.line || q.headingId}
                  <button
                    type="button"
                    class="mm-link"
                    on:click={() => {
                      if (q.line && q.line > 0) onJumpLine(q.line - 1);
                      else if (q.headingId) onJumpHeading(slugify(q.headingId));
                    }}
                  >📍 跳转到原文依据{q.line ? ` (第 ${q.line} 行)` : ""}</button>
                {/if}
              </div>
            {/if}
          </div>
        {/each}
      {/if}
    </div>
  {:else}
    <div class="notes-pane">
      <div class="notes-head">
        <button
          type="button"
          class="chip"
          disabled={$currentAnnotations.length === 0}
          on:click={exportNotesToTab}
        >📤 导出为读书笔记 (.md)</button>
        <button
          type="button"
          class="chip"
          disabled={$currentAnnotations.length === 0}
          on:click={() => void clearSidecarAnnotations($doc.path)}
        >清空</button>
      </div>
      {#if $currentAnnotations.length === 0}
        <div class="welcome">
          阅读区划词选择「🟡/🔵/🔴」或「📌 批注」即可添加无侵入伴生批注——**绝对不会修改原 Markdown 文件**。
        </div>
      {:else}
        {#each $currentAnnotations as ann (ann.id)}
          <div class="note-card">
            <div class="nc-head">
              <span class="nc-dot {ann.color}"></span>
              <button type="button" class="nc-jump" on:click={() => jumpToQuote(ann.quote)}>跳转原文 ↗</button>
              <button
                type="button"
                class="nc-del"
                on:click={() => void removeSidecarAnnotation($doc.path, ann.id)}
              >×</button>
            </div>
            <blockquote class="nc-quote">{ann.quote}</blockquote>
            {#if ann.note}
              <div class="nc-body">{ann.note}</div>
            {/if}
          </div>
        {/each}
      {/if}
    </div>
  {/if}
</aside>

<style>
  .ai-panel {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-width: 0;
    background: var(--bg);
    font-size: 13px;
  }
  .ai-head {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 0.45rem 0.55rem;
    border-bottom: 1px solid var(--border-soft);
  }
  .prof-sel {
    flex: 1;
    min-width: 0;
    height: 26px;
    padding: 0 6px;
    border-radius: 4px;
    border: 1px solid var(--border-soft);
    background: var(--bg-soft);
    color: var(--fg);
    font-size: 12px;
  }
  .pill-btn {
    height: 24px;
    padding: 0 7px;
    border-radius: 12px;
    border: 1px solid var(--border-soft);
    color: var(--fg-soft);
    font-size: 11.5px;
    cursor: pointer;
    white-space: nowrap;
  }
  .pill-btn.active {
    background: var(--accent-soft);
    color: var(--accent);
    border-color: var(--accent);
  }
  .pop-ctrl-wrap {
    position: relative;
  }
  .pop-ctrl-menu {
    position: absolute;
    right: 0;
    top: 28px;
    width: 175px;
    padding: 4px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--bg-elevated);
    box-shadow: var(--shadow);
    z-index: 80;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .pc-item {
    width: 100%;
    text-align: left;
    padding: 4px 8px;
    border-radius: 4px;
    font-size: 12px;
    color: var(--fg-soft);
    cursor: pointer;
  }
  .pc-item:hover {
    background: var(--bg-soft);
    color: var(--fg);
  }
  .pc-item.selected {
    background: var(--accent-soft);
    color: var(--accent);
    font-weight: 600;
  }
  .pc-item.danger {
    color: var(--danger);
  }
  .icon-btn {
    width: 24px;
    height: 24px;
    border-radius: 4px;
    color: var(--fg-muted);
    cursor: pointer;
  }
  .icon-btn:hover {
    background: var(--bg-soft);
    color: var(--fg);
  }
  .icon-btn.active-mode {
    background: var(--accent-soft);
    color: var(--accent);
  }
  .cc-live-bar {
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 3px 0.55rem;
    background: var(--bg-soft);
    border-bottom: 1px solid var(--border-soft);
    font-size: 11px;
    color: var(--fg-soft);
  }
  .cc-live-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--fg-muted);
    flex-shrink: 0;
  }
  .cc-live-dot.on {
    background: #1a7f37;
  }
  .cc-live-text {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .cc-refresh-btn {
    padding: 0 4px;
    font-size: 12px;
    color: var(--fg-muted);
    cursor: pointer;
    border-radius: 3px;
  }
  .cc-refresh-btn:hover:not(:disabled) {
    color: var(--accent);
    background: var(--bg);
  }
  .msg-meta {
    margin-left: auto;
    font-size: 10.5px;
    color: var(--fg-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    max-width: 165px;
  }
  .ai-tabs {
    display: flex;
    border-bottom: 1px solid var(--border-soft);
  }
  .atab {
    flex: 1;
    padding: 0.4rem 0;
    font-size: 12px;
    color: var(--fg-muted);
    border-bottom: 2px solid transparent;
    cursor: pointer;
  }
  .atab.active {
    color: var(--fg);
    border-bottom-color: var(--accent);
    font-weight: 600;
  }
  .scope-bar {
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 0.4rem 0.55rem 0.2rem;
    position: relative;
  }
  .scope-sel {
    flex: 1;
    height: 24px;
    padding: 0 6px;
    border-radius: 4px;
    border: 1px solid var(--border-soft);
    background: var(--bg-soft);
    color: var(--fg-soft);
    font-size: 11.5px;
  }
  .at-wrap {
    position: relative;
  }
  .file-pop {
    position: absolute;
    right: 0;
    top: 28px;
    width: 270px;
    max-height: 290px;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    background: var(--bg-elevated);
    border: 1px solid var(--border);
    border-radius: 6px;
    box-shadow: var(--shadow);
    z-index: 60;
    padding: 4px;
  }
  .fp-item {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 3px 6px;
    font-size: 12px;
    color: var(--fg-soft);
    cursor: pointer;
  }
  .fp-item:hover {
    background: var(--bg-soft);
  }
  .fp-empty {
    padding: 6px;
    font-size: 12px;
    color: var(--fg-muted);
  }
  .action-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    padding: 0.3rem 0.55rem 0.45rem;
    border-bottom: 1px solid var(--border-soft);
  }
  .chip,
  .chip-sel {
    height: 24px;
    padding: 0 7px;
    border-radius: 5px;
    border: 1px solid var(--border-soft);
    background: var(--bg-soft);
    color: var(--fg-soft);
    font-size: 11.5px;
    cursor: pointer;
  }
  .chip:hover:not(:disabled),
  .chip-sel:hover:not(:disabled) {
    border-color: var(--accent);
    color: var(--accent);
  }
  .chip.primary {
    background: var(--accent);
    color: #fff;
    border-color: var(--accent);
  }
  .msg-list,
  .quiz-pane,
  .notes-pane {
    flex: 1;
    overflow-y: auto;
    padding: 0.6rem;
    display: flex;
    flex-direction: column;
    gap: 0.65rem;
  }
  .welcome {
    padding: 0.85rem;
    border-radius: 8px;
    background: var(--bg-soft);
    color: var(--fg-soft);
    font-size: 12.5px;
    line-height: 1.6;
  }
  .w-title {
    font-weight: 600;
    color: var(--fg);
    margin-bottom: 0.35rem;
  }
  .w-tips {
    margin-top: 0.45rem;
    font-size: 11.5px;
    color: var(--fg-muted);
  }
  .msg-user {
    align-self: flex-end;
    background: var(--accent-soft);
    color: var(--fg);
    padding: 0.45rem 0.65rem;
    border-radius: 8px;
    font-size: 12.5px;
    white-space: pre-wrap;
    word-break: break-word;
  }
  .msg-prose {
    font-size: 13px;
    line-height: 1.6;
  }
  .msg-err {
    padding: 0.45rem 0.6rem;
    border-radius: 6px;
    background: rgba(207, 34, 46, 0.1);
    color: var(--danger);
    font-size: 12px;
  }
  .mindmap-links {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-top: 0.35rem;
  }
  .mm-link {
    padding: 2px 7px;
    border-radius: 4px;
    background: var(--bg-soft);
    border: 1px solid var(--border-soft);
    color: var(--accent);
    font-size: 11.5px;
    cursor: pointer;
  }
  .mm-link:hover {
    border-color: var(--accent);
  }
  .msg-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 5px;
    margin-top: 0.3rem;
  }
  .ma-btn {
    font-size: 11px;
    color: var(--fg-muted);
    padding: 2px 6px;
    border-radius: 4px;
    border: 1px solid var(--border-soft);
    cursor: pointer;
  }
  .ma-btn:hover {
    color: var(--fg);
    background: var(--bg-soft);
  }
  .input-resizer {
    height: 8px;
    flex-shrink: 0;
    cursor: row-resize;
    display: flex;
    align-items: center;
    justify-content: center;
    border-top: 1px solid var(--border-soft);
    background: var(--bg);
  }
  .input-resizer::after {
    content: "";
    width: 36px;
    height: 3px;
    border-radius: 3px;
    background: var(--border);
    opacity: 0.75;
    transition: opacity 0.15s, background 0.15s, width 0.15s;
  }
  .input-resizer:hover::after,
  .input-resizer.dragging::after {
    opacity: 1;
    width: 52px;
    background: var(--accent);
  }
  .input-resizer:hover,
  .input-resizer.dragging {
    background: color-mix(in srgb, var(--accent) 10%, transparent);
  }
  .input-area {
    display: flex;
    gap: 6px;
    padding: 0.25rem 0.55rem 0.5rem;
    align-items: flex-end;
  }
  .chat-input {
    flex: 1;
    min-height: 48px;
    max-height: 360px;
    overflow-y: auto;
    box-sizing: border-box;
    resize: none;
    padding: 0.4rem 0.55rem;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--bg-soft);
    color: var(--fg);
    font-family: inherit;
    font-size: 12.5px;
    line-height: 1.45;
    outline: none;
  }
  .chat-input:focus {
    border-color: var(--accent);
  }
  .send-btn {
    height: 32px;
    padding: 0 10px;
    border-radius: 6px;
    background: var(--accent);
    color: #fff;
    font-size: 12px;
    cursor: pointer;
    flex-shrink: 0;
  }
  .send-btn.stop {
    background: var(--danger);
  }
  .send-btn:disabled {
    opacity: 0.45;
    cursor: default;
  }
  .quiz-head,
  .notes-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }
  .quiz-score {
    font-size: 12px;
    color: var(--accent);
    font-weight: 600;
  }
  .quiz-card,
  .note-card {
    padding: 0.6rem;
    border-radius: 7px;
    border: 1px solid var(--border-soft);
    background: var(--bg-soft);
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
  }
  .q-title {
    font-weight: 600;
    font-size: 12.5px;
    color: var(--fg);
  }
  .q-opts {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .q-opt {
    text-align: left;
    padding: 0.32rem 0.5rem;
    border-radius: 5px;
    border: 1px solid var(--border-soft);
    background: var(--bg);
    color: var(--fg-soft);
    font-size: 12px;
    cursor: pointer;
  }
  .q-opt:hover {
    border-color: var(--accent);
  }
  .q-opt.correct {
    background: rgba(26, 127, 55, 0.14);
    border-color: #1a7f37;
    color: var(--fg);
  }
  .q-opt.wrong {
    background: rgba(207, 34, 46, 0.14);
    border-color: var(--danger);
  }
  .q-exp {
    font-size: 12px;
    color: var(--fg-soft);
    line-height: 1.5;
    display: flex;
    flex-direction: column;
    gap: 4px;
    align-items: flex-start;
  }
  .nc-head {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .nc-dot {
    width: 10px;
    height: 10px;
    border-radius: 50%;
  }
  .nc-dot.yellow {
    background: #facc15;
  }
  .nc-dot.blue {
    background: #3b82f6;
  }
  .nc-dot.red {
    background: #ef4444;
  }
  .nc-jump {
    font-size: 11.5px;
    color: var(--accent);
    cursor: pointer;
  }
  .nc-del {
    margin-left: auto;
    color: var(--fg-muted);
    cursor: pointer;
  }
  .nc-quote {
    margin: 0;
    padding-left: 0.5rem;
    border-left: 2px solid var(--border);
    color: var(--fg-soft);
    font-size: 12px;
  }
  .nc-body {
    font-size: 12px;
    color: var(--fg);
  }
  .repo-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
    padding: 0.15rem 0.55rem 0.25rem;
  }
  .repo-add-btn {
    height: 22px;
    padding: 0 7px;
    border-radius: 4px;
    border: 1px dashed var(--border);
    background: var(--bg-soft);
    color: var(--fg-soft);
    font-size: 11px;
    cursor: pointer;
    white-space: nowrap;
  }
  .repo-add-btn:hover {
    border-color: var(--accent);
    color: var(--accent);
  }
  .repo-hint {
    font-size: 11px;
    color: var(--fg-muted);
  }
  .repo-chip {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    max-width: 175px;
    height: 22px;
    padding: 0 5px;
    border-radius: 4px;
    background: var(--accent-soft);
    border: 1px solid var(--border-soft);
    font-size: 11px;
    color: var(--fg);
  }
  .repo-chip.paused {
    background: var(--bg-soft);
    border-style: dashed;
    color: var(--fg-muted);
    opacity: 0.78;
  }
  .repo-chip.paused .rc-name {
    text-decoration: line-through;
  }
  .rc-toggle {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    min-width: 0;
    color: inherit;
    font-size: inherit;
    cursor: pointer;
  }
  .rc-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .recent-repo-wrap {
    position: relative;
  }
  .repo-recent-btn {
    height: 22px;
    padding: 0 5px;
    border-radius: 4px;
    border: 1px solid var(--border-soft);
    background: var(--bg-soft);
    color: var(--fg-soft);
    font-size: 11px;
    cursor: pointer;
  }
  .repo-recent-btn:hover {
    border-color: var(--accent);
    color: var(--accent);
  }
  .recent-repo-menu {
    position: absolute;
    left: 0;
    top: 25px;
    width: 245px;
    max-height: 220px;
    overflow-y: auto;
    padding: 4px;
    border-radius: 6px;
    border: 1px solid var(--border);
    background: var(--bg-elevated);
    box-shadow: var(--shadow);
    z-index: 82;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .rr-title {
    padding: 2px 6px 4px;
    font-size: 10.5px;
    color: var(--fg-muted);
    border-bottom: 1px solid var(--border-soft);
  }
  .rr-item {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    width: 100%;
    padding: 4px 6px;
    border-radius: 4px;
    cursor: pointer;
    text-align: left;
  }
  .rr-item:hover {
    background: var(--accent-soft);
  }
  .rr-name {
    font-size: 11.5px;
    color: var(--fg);
  }
  .rr-path {
    width: 100%;
    font-size: 10px;
    color: var(--fg-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .tm-dir-sel {
    flex: 1;
    min-width: 0;
    height: 22px;
    padding: 0 4px;
    border-radius: 4px;
    border: 1px solid var(--border-soft);
    background: var(--bg-soft);
    color: var(--fg);
    font-size: 11px;
  }
  .tm-extra {
    padding: 2px 6px;
    font-size: 10.5px;
    color: var(--fg-muted);
  }
  .msg-sources {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
    margin-top: 0.35rem;
  }
  .ms-label {
    font-size: 10.5px;
    color: var(--fg-muted);
  }
  .ms-tag {
    max-width: 160px;
    padding: 1px 5px;
    border-radius: 4px;
    background: var(--bg-soft);
    border: 1px solid var(--border-soft);
    font-size: 10.5px;
    color: var(--fg-soft);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .ms-more {
    font-size: 10.5px;
    color: var(--accent);
    cursor: pointer;
    padding: 0 3px;
  }
  .attached-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
    padding: 0.3rem 0.55rem 0.2rem;
    border-top: 1px solid var(--border-soft);
    background: var(--bg);
  }
  .ab-label {
    font-size: 11px;
    color: var(--fg-muted);
  }
  .ab-chip {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    max-width: 155px;
    height: 20px;
    padding: 0 5px;
    border-radius: 4px;
    background: var(--bg-soft);
    border: 1px solid var(--border-soft);
    font-size: 11px;
    color: var(--fg-soft);
  }
  .ab-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .ab-del {
    color: var(--fg-muted);
    cursor: pointer;
    line-height: 1;
  }
  .ab-del:hover {
    color: var(--danger);
  }
  .ab-clear {
    margin-left: auto;
    font-size: 11px;
    color: var(--accent);
    cursor: pointer;
  }
  .rc-del {
    color: var(--fg-muted);
    cursor: pointer;
    font-size: 12px;
    line-height: 1;
  }
  .rc-del:hover {
    color: var(--danger);
  }
  .fp-head {
    padding: 4px;
    border-bottom: 1px solid var(--border-soft);
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .fp-search {
    width: 100%;
    height: 24px;
    padding: 0 6px;
    border-radius: 4px;
    border: 1px solid var(--border);
    background: var(--bg-soft);
    color: var(--fg);
    font-size: 11.5px;
    outline: none;
    box-sizing: border-box;
  }
  .fp-tools {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 11px;
    color: var(--fg-muted);
  }
  .fp-code-toggle {
    display: flex;
    align-items: center;
    gap: 4px;
    cursor: pointer;
  }
  .fp-clear {
    font-size: 11px;
    color: var(--accent);
    cursor: pointer;
  }
  .fp-list {
    max-height: 210px;
    overflow-y: auto;
  }
  .fp-path {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .fp-src {
    font-size: 10px;
    padding: 1px 4px;
    border-radius: 3px;
    background: var(--bg-soft);
    color: var(--fg-muted);
    flex-shrink: 0;
  }
  .tool-wrap {
    position: relative;
  }
  .tool-menu {
    position: absolute;
    right: 0;
    top: 28px;
    width: 235px;
    padding: 5px;
    border-radius: 7px;
    border: 1px solid var(--border);
    background: var(--bg-elevated);
    box-shadow: var(--shadow);
    z-index: 85;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .tm-head {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 3px 5px 5px;
    border-bottom: 1px solid var(--border-soft);
    font-size: 11px;
    color: var(--fg-muted);
  }
  .tm-dir {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .tm-refresh {
    color: var(--fg-muted);
    cursor: pointer;
    padding: 0 4px;
  }
  .tm-safety {
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 4px 6px;
    margin: 2px 0;
    border-radius: 4px;
    background: rgba(26, 127, 55, 0.1);
    color: var(--fg);
    font-size: 11px;
    cursor: pointer;
    user-select: none;
  }
  .tm-safety.unsafe {
    background: rgba(207, 34, 46, 0.1);
    color: var(--danger);
  }
  .tm-sel {
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 3px 6px;
    border-radius: 4px;
    background: var(--accent-soft);
    font-size: 11px;
    color: var(--fg);
  }
  .tm-sel span {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .tm-clear-sel {
    color: var(--fg-muted);
    cursor: pointer;
  }
  .tm-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    width: 100%;
    padding: 5px 7px;
    border-radius: 4px;
    font-size: 12px;
    color: var(--fg);
    cursor: pointer;
    text-align: left;
  }
  .tm-item:hover:not(:disabled) {
    background: var(--accent-soft);
    color: var(--accent);
  }
  .tm-item.disabled {
    opacity: 0.48;
    cursor: not-allowed;
  }
  .tm-tag {
    font-size: 10.5px;
    color: var(--fg-muted);
  }
  .tm-empty {
    padding: 6px;
    font-size: 11.5px;
    color: var(--fg-muted);
  }
  .tool-toast {
    margin: 0.25rem 0.55rem 0;
    padding: 4px 8px;
    border-radius: 5px;
    background: rgba(26, 127, 55, 0.12);
    border: 1px solid rgba(26, 127, 55, 0.35);
    color: var(--fg);
    font-size: 11.5px;
  }
  .tab-collapse-btn {
    padding: 0 8px;
    font-size: 11px;
    color: var(--fg-muted);
    border-left: 1px solid var(--border-soft);
    cursor: pointer;
    white-space: nowrap;
  }
  .tab-collapse-btn:hover {
    color: var(--accent);
    background: var(--bg-soft);
  }
  .tools-summary {
    display: flex;
    align-items: center;
    justify-content: space-between;
    width: 100%;
    padding: 4px 0.6rem;
    background: var(--bg-soft);
    border-bottom: 1px solid var(--border-soft);
    font-size: 11.5px;
    color: var(--fg-soft);
    cursor: pointer;
    text-align: left;
  }
  .tools-summary:hover {
    color: var(--accent);
  }
  .ts-expand {
    color: var(--accent);
    font-size: 11px;
  }
  .send-col {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    justify-content: space-between;
    gap: 4px;
    flex-shrink: 0;
  }
  .dock-btns {
    display: flex;
    align-items: center;
    gap: 2px;
  }
  .dock-btn {
    width: 20px;
    height: 18px;
    border-radius: 4px;
    border: 1px solid transparent;
    color: var(--fg-muted);
    font-size: 11px;
    line-height: 1;
    cursor: pointer;
  }
  .dock-btn:hover {
    background: var(--bg-soft);
    border-color: var(--border-soft);
    color: var(--fg);
  }
  .dock-btn.active {
    background: var(--accent-soft);
    color: var(--accent);
    border-color: color-mix(in srgb, var(--accent) 45%, transparent);
  }
  .input-resizer.top-mode {
    border-top: none;
    border-bottom: 1px solid var(--border-soft);
  }
  .composer-float {
    position: fixed;
    z-index: 210;
    display: flex;
    flex-direction: column;
    border-radius: 10px;
    border: 1px solid var(--border);
    background: color-mix(in srgb, var(--bg-elevated) 92%, transparent);
    backdrop-filter: blur(14px);
    box-shadow: 0 14px 36px rgba(0, 0, 0, 0.24);
    overflow: visible;
  }
  .float-drag-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 4px 8px;
    border-bottom: 1px solid var(--border-soft);
    background: var(--bg-soft);
    border-top-left-radius: 10px;
    border-top-right-radius: 10px;
    cursor: move;
    user-select: none;
  }
  .fdb-title {
    font-size: 11px;
    color: var(--fg-muted);
  }
  .float-resize-grip {
    position: absolute;
    right: 2px;
    bottom: 2px;
    width: 12px;
    height: 12px;
    cursor: nwse-resize;
    border-right: 2px solid var(--border);
    border-bottom: 2px solid var(--border);
    border-bottom-right-radius: 3px;
    opacity: 0.7;
  }
  .float-resize-grip:hover {
    border-color: var(--accent);
    opacity: 1;
  }
  .ai-panel :global(code.code-ref-inline) {
    cursor: pointer;
    border-bottom: 1px dashed color-mix(in srgb, var(--accent) 55%, transparent);
    transition: background 0.14s, color 0.14s;
  }
  .ai-panel :global(code.code-ref-inline:hover) {
    background: var(--accent-soft);
    color: var(--accent);
  }
  .ms-tag.clickable {
    cursor: pointer;
  }
  .ms-tag.clickable:hover {
    border-color: var(--accent);
    color: var(--accent);
    background: var(--accent-soft);
  }
  .ab-name.clickable {
    cursor: pointer;
    color: var(--fg);
  }
  .ab-name.clickable:hover {
    color: var(--accent);
    text-decoration: underline;
  }
</style>
