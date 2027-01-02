import type { DocEditHunk, DocEditPlan } from "./docEdit.ts";
export type { DocEditHunk, DocEditPlan };

export type AiProtocol = "openai" | "anthropic" | "openai-responses";
export type AiAuthMode = "auto" | "bearer" | "x-api-key";
export type CcLiveSource = "" | "claude" | "codex";
export type SelectionPopoverMode = "auto" | "alt" | "off";

export interface DetectedCcTarget {
  source: "claude" | "codex";
  label: string;
  mode: "proxy" | "direct";
  protocol: AiProtocol;
  authMode: AiAuthMode;
  baseUrl: string;
  model: string;
  hasApiKey: boolean;
  maskedKey: string;
  apiKey: string;
}

export interface CcSwitchDetectResult {
  ccSwitchInstalled: boolean;
  localProxyEnabled: boolean;
  targets: DetectedCcTarget[];
}

export interface DetectedLocalProvider {
  id: "ollama" | "lmstudio";
  name: string;
  baseUrl: string;
  models: string[];
}

export interface AiProfile {
  id: string;
  name: string;
  presetId: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  visionModel?: string;
  protocol?: AiProtocol;
  authMode?: AiAuthMode;
  liveSource?: CcLiveSource;
}

export interface AiResponseMeta {
  model?: string;
  elapsedMs?: number;
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
}

export interface AiShortcuts {
  togglePanel: string;
  inlineEdit: string;
  smartPaste: string;
  toggleGhost: string;
}

export interface CustomPrompt {
  id: string;
  name: string;
  prompt: string;
  target: "chat" | "selection" | "rewrite";
}

export type AiScopeMode = "single" | "tabs" | "folder";
export type AiSceneId = "auto" | "read" | "write" | "dev" | "custom";
export type ResolvedAiScene = "read" | "write" | "dev";
export type ComposerDockMode = "bottom" | "top" | "float";
export type AiPanelMode = "docked" | "floating";

export interface FloatingRect {
  x: number;
  y: number;
  width: number;
}

export interface FloatingPanelRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LinkedDirEntry {
  path: string;
  enabled: boolean;
}

export interface AiTtsConfig {
  enabled: boolean; // 默认 false：关闭时零网络请求，完全走系统离线 Web Speech
  baseUrl: string; // 留空则自动复用当前激活 AI Profile 的 baseUrl；也可独立填 http://127.0.0.1:8880/v1 等
  apiKey: string; // 留空则自动复用当前激活 AI Profile 的 apiKey
  model: string; // 默认 "tts-1"
  voice: string; // 默认 "alloy"
  responseFormat?: "mp3" | "wav" | "opus";
}

export interface AiConfig {
  enabled: boolean; // 默认 false：未启用时完全静默
  activeProfileId: string;
  profiles: AiProfile[];
  proxyUrl: string;
  selectionPopover: boolean;
  selectionPopoverMode?: SelectionPopoverMode;
  ghostCompletion: boolean;
  sidecarAnnotations: boolean;
  persistHistory?: boolean;
  panelWidth: number;
  panelMode?: AiPanelMode;
  panelFloatRect?: FloatingPanelRect;
  inputHeight?: number;
  composerDock?: ComposerDockMode;
  composerFloatPos?: FloatingRect;
  aiToolsCollapsed?: boolean;
  customPrompts: CustomPrompt[];
  shortcuts?: AiShortcuts;
  /** 按文档所在目录（或 __global__）记忆关联的源码仓库/资料目录（兼容旧版 string[] 与新版开关对象） */
  linkedRepos?: Record<string, (string | LinkedDirEntry)[]>;
  /** 最近关联过的目录历史（全局复用，最多 10 条） */
  recentLinkedDirs?: string[];
  /** 记住上次选择的文档上下文范围 */
  defaultScopeMode?: AiScopeMode;
  /** AI 工作台场景视角（auto / read / write / dev / custom） */
  activeScene?: AiSceneId;
  /** 自定义场景下钉选的快捷技能 ID 列表 */
  pinnedSkills?: string[];
  /** 启动外部编程工具时是否默认使用只读分析模式（防误改/误删源码） */
  codingToolReadOnly?: boolean;
  /** 可选 AI 拟人语音 TTS 配置（OpenAI 兼容 /v1/audio/speech，默认关闭零请求） */
  tts?: AiTtsConfig;
}

export interface ExternalToolInfo {
  id: "claude" | "codex" | "gemini" | "opencode" | "cursor" | "vscode" | "terminal";
  name: string;
  kind: "cli" | "ide" | "terminal";
  available: boolean;
  resolved_path: string;
}

export type ChatRole = "user" | "assistant" | "system";

export interface MindmapNodeLink {
  label: string;
  target: string;
}

export interface ChatMessage {
  id: string;
  role: ChatRole;
  content: string;
  streaming?: boolean;
  error?: string;
  mindmapLinks?: MindmapNodeLink[];
  sources?: string[];
  meta?: AiResponseMeta;
  editPlan?: DocEditPlan;
  isCompacted?: boolean;
  createdAt: number;
}

export interface AiChatThread {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messages: ChatMessage[];
  compactedSummary?: string;
}

export interface AiFloatingWindow {
  windowId: string;
  title: string;
  threadId: string | null;
  x: number;
  y: number;
  width: number;
  height: number;
  maximized: boolean;
  preMaxRect?: FloatingPanelRect | null;
  zIndex: number;
}

export type XRayCategory = "conclusion" | "definition" | "pitfall";

export interface XRayItem {
  category: XRayCategory;
  quote: string;
  note: string;
}

export interface QuizQuestion {
  question: string;
  options: string[];
  answerIndex: number;
  explanation: string;
  headingId?: string;
  line?: number;
}

export type SidecarColor = "yellow" | "blue" | "red";

export interface SidecarAnnotation {
  id: string;
  quote: string;
  color: SidecarColor;
  note: string;
  createdAt: number;
  kind: "user" | "ai";
}

export interface DiffProposal {
  from: number;
  to: number;
  original: string;
  proposed: string;
  streaming: boolean;
  promptLabel: string;
  error?: string;
}

export interface AiActionDispatch {
  action:
    | "ask"
    | "editDoc"
    | "svgChart"
    | "docAudit"
    | "codeAgent"
    | "gitSync"
    | "gitReview"
    | "viralPack"
    | "studyTutor"
    | "slideMaker"
    | "knowledgeSynth"
    | "wikiLinker"
    | "explain"
    | "translate"
    | "diagram"
    | "docVsCode"
    | "mindmap"
    | "xray"
    | "quiz"
    | "lens"
    | "handoff";
  selection?: string;
  prompt?: string;
  lens?: "architect" | "newbie" | "editor";
  channel?: string;
  tutorMode?: string;
  synthMode?: string;
  compiledContext?: string;
}

export interface DocAiSession {
  version: 1 | 2;
  docPath?: string;
  updatedAt: number;
  activeThreadId?: string;
  threads?: AiChatThread[];
  messages: ChatMessage[];
  quizItems: QuizQuestion[];
  quizAnswers: Record<number, number>;
  xrayItems: XRayItem[];
}
