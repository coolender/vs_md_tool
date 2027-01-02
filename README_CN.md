<div align="center">

# VsMReader

**~7.8 MB 绿色免安装 · 原生极速 Markdown 阅读 / 写作 / 知识库 · 可选场景化 AI 工作台**

告别动辄 150 MB+ 的卡顿编辑器，也告别“只能看不能改”的简陋阅读器。<br/>
打开即读、随手即写、防丢不卡，需要时一键唤醒懂你文档与代码库的 AI 副驾驶。

[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](./LICENSE)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Android%20%7C%20iOS-lightgrey)](https://github.com/coolender/vs_md_tool/releases)
[![Tauri 2](https://img.shields.io/badge/Tauri-2%20%2B%20Svelte%205-orange)](https://tauri.app/)
[![Portable Size](https://img.shields.io/badge/Windows%20Portable-~7.8%20MB-brightgreen)](https://gitee.com/coolender/vs_md_tool/releases)
[![Privacy](https://img.shields.io/badge/AI-默认静默%20%7C%20零联网-success)](docs/AI_GUIDE_CN.md)
[![GitHub Downloads](https://img.shields.io/github/downloads/coolender/vs_md_tool/total)](https://github.com/coolender/vs_md_tool/releases)

**简体中文** | [English](README.md) · [⬇️ Gitee 国内高速下载](https://gitee.com/coolender/vs_md_tool/releases) · [⬇️ GitHub Releases](https://github.com/coolender/vs_md_tool/releases) · [📱 移动端构建指南](docs/MOBILE_BUILD_GUIDE_CN.md) · [📚 完整功能手册](docs/USER_MANUAL_CN.md) · [▶️ 90s 视频教程](docs/media/vsmreader-quickstart.mp4) · [🤖 AI 助手指南](docs/AI_GUIDE_CN.md)

</div>

---

## ⬇️ 立即下载（免编译，开箱即用）

前往 Releases 页面选择对应系统文件即可运行；两个镜像源内容完全一致：

| 文件 | 适用平台 | 说明 |
|------|----------|------|
| **`vsmreader.exe`** | **Windows（强烈推荐）** | 🟢 绿色单文件（约 7.8 MB），双击即用、免安装、不写注册表 |
| `VsMReader_*_x64-setup.exe` | Windows | NSIS 安装包，双击向导安装（无需管理员权限） |
| `VsMReader_*_aarch64.dmg` | macOS · Apple Silicon (M1/M2/M3/M4) | 拖入 Applications 即可使用 |
| `VsMReader_*_x64.dmg` | macOS · Intel | 拖入 Applications 即可使用 |
| `vsmreader_android_arm64.apk` | Android (ARM64) | 手机端直装包（约 12.3 MB，下载 zip 约 7.6 MB），含本地书架、扫码传书与锁屏原生听书 |
| `vsmreader_ios_arm64*.ipa` | iOS (ARM64) | 约 6.5 MB，签名版或 AltStore / SideStore / Sideloadly 侧载包（含锁屏原生听书） |

- **国内用户推荐**：[Gitee Releases](https://gitee.com/coolender/vs_md_tool/releases)
- **海外 / macOS 用户推荐**：[GitHub Releases](https://github.com/coolender/vs_md_tool/releases)
- **移动端尝鲜构建**：正式发版（推送 `v*` 标签）后全平台安装包会自动汇总至 Releases；在正式发版前，可登录 GitHub 前往 [Actions 工作流页](https://github.com/coolender/vs_md_tool/actions)（`Build Android APK` / `Build iOS IPA`）下载最新成功运行的 **Artifacts** 压缩包并解压安装。

> 💡 **U 盘便携模式**：在 Windows 绿色版 `vsmreader.exe` 同级目录新建一个空的 `portable.txt`，设置、书签、草稿与 AI 缓存全部自动保存在 exe 旁的 `data/` 文件夹，随身带走不留痕迹。

---

## 🎬 界面预览与 90 秒入门视频

![VsMReader 动态功能导览](docs/media/vsmreader-tour.gif)

- **▶️ [90 秒中文配音入门视频教程（1280×720 · 1.38 MB MP4）](docs/media/vsmreader-quickstart.mp4)** — 零基础带你走完分栏公式、18 款模板、挖空背诵、长辈大字听书、SVG 看板、套图变现、公众号排版、付费墙与 AI/Git。
- **📚 [《VsMReader v0.6.0 完整功能手册》（含时间轴章节与全快捷键表）](docs/USER_MANUAL_CN.md)**

<details>
<summary><b>📸 点击展开 8 张实拍功能截图</b></summary>

| 分栏阅读与 KaTeX 公式 | 挖空背诵遮罩与空白默写卷 |
|---|---|
| ![分栏阅读与公式](docs/media/01-split-math.png) | ![挖空背诵遮罩](docs/media/02-cloze-recall.png) |

| 全人群场景空间（18 款模板） | 长辈大字暖纸护眼模式 |
|---|---|
| ![全人群场景空间](docs/media/03-persona-hub.png) | ![长辈大字护眼](docs/media/04-elder-care.png) |

| 表格与打卡自动 SVG 趋势图 | 创作者变现工坊（1080px 套图） |
|---|---|
| ![表格自动 SVG 看板](docs/media/05-tracker-svg.png) | ![创作者变现工坊](docs/media/06-creator-studio.png) |

| 知识图谱 & 脱敏 SKILL.md 编译器 | 16:9 交互演示影院 & 提词器 |
|---|---|
| ![知识图谱与编译器](docs/media/07-knowledge-graph.png) | ![16:9 演示影院](docs/media/08-slide-cinema.png) |

</details>

---

## 🤔 为什么选择 VsMReader？

| 对比维度 | **VsMReader** | 常见 Electron Markdown 工具 | 普通文本编辑器 / 纯阅读器 |
|---|---|---|---|
| **体积与启动速度** | **~7.8 MB 原生桌面 / ~12.3 MB Android / ~6.5 MB iOS**，毫秒启动 | 通常 150 MB~400 MB，启动慢、占内存 | 轻但排版/编辑能力弱 |
| **隐私与联网策略** | **本地优先 · 默认零联网**（未启用 AI / 语音不加载组件） | 常内置云同步/遥测 | 离线但缺知识库与导出 |
| **阅读、电子书与富标签** | **16 种格式解析（EPUB/MOBI/AZW3/FB2/TXT/PDF/DOCX/HTML/IPYNB/CSV/JSONL）** + Shiki / KaTeX / Mermaid / **多行 `<svg>`** / Callout / `<think>` / 脚注 | 需装插件或仅限 Markdown | 渲染简陋 |
| **听书与移动端体验** | **全局悬浮听书 + 原生锁屏后台 TTS**（Android `MediaSession` / iOS `MPNowPlayingInfoCenter`）+ 拇指导航壳 + **扫码秒传 & WebDAV 同步** | 依赖浏览器前台，息屏断流 | 无听书与移动端 |
| **防丢失保护** | 每标签独立撤销栈 + 节流自动保存 + 崩溃草稿恢复 + 原子写盘 + **三选一未保存关闭确认** + **分级无损文件关联** | 视软件而定 | 误关易丢内容 |
| **代码 + 文档联动** | 目录树（含代码速览）、大纲、`[[双链]]` 反链、Rust 原生全文/代码检索、**Git 侧栏与 Diff 工作台（历史/跨版本/远端分支/Blame/AI 打包）**、**类 PyCharm Code Peek 源码与 Compare with Local 并排 Diff** | 一般不支持原生 Git 历史对比 | 无双链与源码直览 |
| **AI 副驾驶体验** | **场景化工作台（19 项技能按需懒加载）** + 结构化 Diff 改文档 + **只读代码深潜 Agent** + **AI 代码走查 `/review`** + **Git 区间同步 `/git`** + **爆款变现 `/viral`** + **全人群辅导 `/tutor`** + **路演幻灯 `/slides`** + **跨文档脱敏综合 `/synth`** | 多为单一聊天框或强绑定订阅 | 无 |

---

## 🎯 不同人群，打开即顺手

### 📖 深度阅读者
- **三模式丝滑切换**：分栏 / 阅读 / 编辑（`Ctrl+\`、`Ctrl+Shift+\`），每个标签独立记忆模式与滚动位置。
- **随手缩放字号**：工具栏 `− / 字号 / +` 按钮、**`Ctrl+鼠标滚轮`**、`Ctrl++` / `Ctrl+-` / `Ctrl+0`，屏幕中央带实时字号 HUD 提示。
- **丰富的富标签可视化**：完整支持 Shiki 代码高亮（20+ 语言）、KaTeX 数学公式、Mermaid 流程图、**安全白名单 HTML 标签**（`<kbd>` / `<mark>` / `<details>` / `<sub>` / `<sup>` / HTML 表格等）、**自定义容器**（`:::tip` / `:::warning` / `:::details`）、**Obsidian 可折叠 Callout**（`> [!tip]-`）、**AI 推理 `<think>` 折叠块**、脚注 `[^1]` 与**内联/围栏 `<svg>` 矢量图灯箱放大**。
- **阅读不迷路**：标题大纲滚动联动高亮、阅读进度条、返回顶部、`Alt+←` / `Alt+→` 导航历史前进后退、一键直达 `#章节`。
- **全格式与电子书按章阅读（零新增重型依赖）**：内置纯前端按需懒加载解析引擎，支持 **Markdown / TXT（UTF-8 / UTF-16 / GB18030 / Big5 智能鉴别与手动切换分章）/ EPUB 2&3 / MOBI / AZW3 / FB2 / 原生 PDF 伴读分栏 / DOCX / HTML / IPYNB / CSV / TSV / JSONL** 共 16 种格式，支持阅读进度自动持久化与源文档防误写保护。
- **大文档增量渲染与效率打磨**：顶层块级增量 Diff + Mermaid SVG LRU 缓存 + >150 KB 自适应防抖；Markdown 表格 CJK 等宽管道符自动对齐与 `Tab` / `Shift+Tab` 跳格续行；从网页 / ChatGPT / Excel 粘贴 `text/html` 自动智能剪藏（KaTeX 防重影、表格对齐与任务清单还原）；支持 `[[双链]]`、`#标题`、`/` 快捷补全与**多级可折叠目录树**（快速检索与新建/重命名/删除）。

### 🎧 全局沉浸听书 & 手机端跨屏随身书架
- **全局悬浮听书栏**：可拖动/收起迷你胶囊，支持正文悬停 `🔊` 与右键**点哪读哪**、15m/30m/60m/读完本章停睡眠定时、跨章自动连播、断点续听持久化（`tts_progress.json`）；默认零联网系统语音，也支持按需开启 **OpenAI 兼容 AI 拟人语音**（双句预取，异常自动回退离线语音）。
- **原生锁屏后台 TTS 插件（Android & iOS）**：最小化自研 Tauri v2 移动插件，把整章/跨章句段队列交由原生连续播报避免 WebView 冻结断流 —— Android 采用 Kotlin `TextToSpeech` + `MediaSession` 前台通知栏与蓝牙耳机操控（来电/拔耳机自动暂停），iOS 采用 Swift `AVSpeechSynthesizer` + `UIBackgroundModes: audio` + `MPNowPlayingInfoCenter` 锁屏灵动岛控制（含语速非线性校准与隐私清单）。
- **自适应移动端拇指 UI 壳 & 跨端传书同步**：窄屏与手机端自动切换底部拇指导航栏、支持双指捏合调字号及滑屏/左右边缘轻点翻章；内置**本地书架 Vault**、**局域网扫码秒传 LAN Drop**（零 CDN 临时随机端口 + 一次性 Token）以及 **WebDAV 双向同步**（坚果云 / Nextcloud / NAS / Alist，自动按最新时间戳合并阅读与听书进度，双端冲突保留 `.conflict-*` 备份）。

### 📚 TXT / Markdown → MOBI & EPUB 电子书制作工坊
- 一键将 `.txt` / `.md` 编译为 **Kindle `.mobi`** 与 **标准 `.epub`**（EPUB 2+3 双兼容，首条无压缩 `mimetype`）：支持编码切换鉴别、4 种分章模式与硬折行合并、3 配色 Canvas 极简封面生成、章节正文实时预览、3 字节哈希加速 PalmDOC LZ77 压缩与导出后一键打开。
- **Windows 分级无损文件关联**：在设置面板按文档 / 电子书 / 数据分组管理默认关联，改写前备份原 `ProgId`，取消关联绝不误删系统 `ShellNew` 与其他软件项。

### ✍️ 写作者与笔记整理者
- **多文件不串眼、关闭不误删**：强化**焦点标签页高对比视觉区分**；单标签或整窗关闭有未保存内容时，弹出清晰的**未保存三选一确认弹窗**（保存并关闭 / 不保存关闭 / 取消）。
- **AI 直接修改文档（Diff 可控、可撤销）**：在 AI 面板用 `/edit <指令>` 或点 **`✏️ 改文档`**，生成红绿 Diff 补丁预览卡片，支持逐块勾选或一键应用，且完整支持 **`Ctrl+Z` 撤销**，绝不盲改。
- **全文 AI 审校体检雷达（`/audit`）**：扫描错别字、术语一致性与逻辑盲区，联动 Diff 一键修复。
- **文字/表格秒变 `<svg>` 矢量信息卡（`/svg` & 划词 `🖼 SVG图`）**：生成自适应亮/暗主题的纯矢量图，支持点击灯箱放大与一键插入文档。
- **智能双链织网（`/wikilink`）**：自动扫描同目录笔记并生成 `[[双链]]` 织网 Diff 补丁，配合侧栏**反向链接**轻松搭建本地知识库。
- **创作者变现工坊（`💰 工坊` / `Ctrl+Shift+M`）**：**100% 离线可用、零新依赖、懒加载独立分块**，一次写作直出多平台资产：
  - **📕 小红书 / 社交套图**：5 款主题 × 3 种画幅（`3:4` / `4:5` / `9:16`），围栏感知自动分页，一键复制或批量导出 **1080px 高清 PNG**（含封面与二维码变现尾卡）。
  - **💚 公众号高赞排版**：4 款内联主题 + 外链自动转文末参考脚注 + 阅读时长条 + 作者变现名片与赞赏/关注二维码；支持导出带名片的**独立落地页 HTML**。
  - **🔒 付费专栏试读截断**：支持 `<!-- paywall -->` 显式标记或按比例智能拆分（绝不截断代码块），自动统计锁定章节/代码数生成高转化试读预览。
  - **📦 `brand.json` 发行版预置**：导出 `brand.json` 放到 `vsmreader.exe` 同级目录发给学员或客户，对方打开即自动展示你的专属作者名片与专栏入口。
- **一次写作，多处发布**：原生导出**独立单文件 HTML**、**PDF 打印**、零依赖 **Word (`.docx`)** 与**一键复制微信公众号排版**。

### 🎯 全人群场景空间（`🎯 场景` / `Ctrl+Shift+L` · 100% 离线可用）
- **初高中生提分**：4 款模板（康奈尔公式笔记、高频错题本、艾宾浩斯背诵卡、月考成绩趋势）；一键开启 **`🧠 挖空背诵遮罩`**（点击 `==考点==` 逐个揭晓）与 **打印空白默写卷**；状态栏 **`🍅` 课堂/模考/番茄倒计时**；AI `/tutor cloze` 自动划考点挖空、`/tutor drill` 出 3 道折叠答案变式卷。
- **长辈关怀与健康**：3 款模板（血压血糖用药记录、医院复查随身清单、防诈骗大字口诀）；一键开启 **`👓 长辈大字护眼模式`**（20–32px 暖纸大字、高对比、独立不污染原设置）与 **`🔊 原生离线语音听书`**（自动跳过代码块并朗读公式）。
- **女性 / 男性 / 家庭生活**：周期护肤与情绪日志、独立攒钱表、胶囊衣橱旅行清单、产检育儿记录、力量训练 PR 日志、理性投资风控日志、STAR 职场述职、自驾露营清单、装修预算防超支与备菜清单；内置 **`📊 打卡与表格自动看板`**，一键生成自适应亮/暗主题的纯 `<svg>` 折线/柱状趋势图插入文档。

### 🧠 AI 时代知识操作系统（v0.7.0 新增 · 100% 离线可用、零新增依赖）
- **⌘ 全局全能指令面板（`Ctrl+Shift+P` / `F1` / 阅读区 `Ctrl+K`）**：统一模糊检索命令（`>`）、打开标签、目录文件、当前文档大纲与 `==高亮考点==`（`#`）、18 款人群模板（`@`）与 **19 项 AI 技能**（`/`）。
- **🧠 第二大脑知识图谱 & AI 上下文 / `SKILL.md` 编译器（`Ctrl+Shift+K`）**：原生 Rust `scan_knowledge_graph` 扫描（防符号链接越界、自动跳过 `.env`/私钥），提供 **交互式 SVG 力导向星图**、**断链一键补建与孤岛体检**、**跨文档待办总览**，以及带 **密钥/Token/PEM/可选 PII 本地脱敏盾** 的 Token 预算编译器（一键导出 `Context Pack`、`SKILL.md` / `AGENTS.md`、`Deep Research Brief` 与行动清单），并可联动 `/synth`。
- **🎬 16:9 交互演示影院与 `.slides.html` 导出（`Ctrl+Shift+Enter`）**：围栏与数学块感知分页（支持 `---` / `##`），内置 6 款演讲主题、**`N` 讲稿提词器 + 计时器**、**`G` 总览网格**、**`L` 激光笔**、**`🔊` 系统离线语音自动翻页联播**与 **零依赖双击即播 `.slides.html` 导出**，并可联动 `/slides` 一键把长文重排成演讲级 PPT。

### 💻 开发者与技术文档维护者
- **多目录联合问答 + 类 PyCharm 源码直览（Code Peek v0.7.2 增强）**：同时绑定多个代码仓库与文档目录问答；主工具栏采用**单行紧凑响应式布局**（1280px 不折行、窄屏自动图标化防遮挡）。文件树内置 `</>` 代码开关，点击正文引用或代码文件弹出 **Code Peek**（含 **源码 / `± 对比 Diff` / `🕰️ 历史` / `Blame`** 四标签）：支持 **`ƒ 符号`** 可搜索跳转、`Shift+点击` 行范围引用与 **`🚀 IDE`** 一键跳 Cursor/VS Code；**`± 对比 Diff`** 支持在任意提交 / 本地与远端分支 / 标签 / `Local` 间互比、`↔` 互换、**`◫ 并排` / `⬓ 统一`（默认并排）**、`↑/↓` 改动块跳转、**`⤢ 全文`**、脱敏 **`🤖 AI 解读`** 与干净工作区一键快捷对比；**`🕰️ 历史`** 支持筛选、分支/标签徽章、**`⚖ 与 Local`** / **`📌 设为 A`** 双提交互比及 **`📄 快照`** 高亮预览（同时修复 `git_list_refs` 在 `for-each-ref` 中 `%x1f`/`%x1e` 导致引用列表为空的历史缺陷）。
- **原生 Diff & Git 工作台（`± Diff` / `Ctrl+Shift+D` / `Ctrl+Shift+G`）**：完全离线可用（零新依赖），支持 **文档/文本/剪贴板/双代码块并排与统一 Diff**、**Git 工作区暂存/提交（自动跳过 `.env` 等敏感文件与锁文件）**、**任意两提交/标签/工作区跨版本 Diff 及历史 `.md` 恢复**、**Repomix 风格 AI 上下文打包（目录树 + 符号地图 + 脱敏 Diff + Token 估算）**。
- **只读代码深潜 Agent（`/agent`）**：多步自主检索关联代码库并附带真实行号证据（严格路径穿越校验与 `list_workspace_files` 白名单防护，跳过 `.env` 等凭据）。
- **AI 代码走查（`/review`）与 Git 区间同步文档（`/git [base..target]`）**：内置 Rust 只读 `git_get_diff` / `get_git_diff_summary`（自动过滤 `.env*`、敏感凭据与 lockfile），支持工作区、单提交或跨版本区间审查缺陷与安全风险，或一键生成同步更新文档的 Diff 补丁与 Conventional Commits 提交信息草稿。
- **多会话 AI 标签、`/compact` 与多独立悬浮窗**：AI 面板支持多会话标签页、一键清空历史、**`/compact` 压缩长对话上下文**，还可随时拆出**多个独立悬浮 AI 窗口**并行对照分析。
- **无缝接力你已有的工具**：支持 **CC Switch 实时跟随（`⚡ 实时跟随`）**，并可默认锁定 **🔒 只读分析模式** 一键带着多目录上下文拉起 Claude Code / Codex / Gemini CLI / OpenCode / Cursor / VS Code。

---

## 🧩 场景化 AI 工作台（默认静默，按需加载）

为了避免功能多了界面臃肿，VsMReader 的 AI 面板采用**场景驱动 + 工具箱收纳 + 重型技能按需懒加载**设计：

| 场景模式 | 自动切换时机 / 核心定位 | 默认高频技能按钮（每栏精简 4 项） |
|---|---|---|
| **✨ 自动跟随** | 默认模式，智能感知环境 | 有代码关联目录 → `研发`；编辑/分栏 → `写作`；纯阅读 → `阅读` |
| **📖 阅读** | 啃长文、读论文、记读书笔记 | `📝 导读` · `🗺️ 脑图` · `🖍️ X光` · `🎯 自测` |
| **✍️ 写作** | 写文档、改稿、配图、审校 | `✏️ 改文档` · `🧹 体检` · `📊 SVG图` · `🎭 透镜` |
| **💻 研发** | 对照源码、走查、同步文档 | `🕵️ 深潜` · `🧐 走查` · `🔄 Git同步` · `🔍 核验` |
| **⭐ 常用** | 按个人习惯自定义钉选（最多 8 个） | 在 **`⊞ 工具箱`** 中自由钉选任意技能 |

> 点击 **`⊞`** 打开完整技能工具箱（共 **19 项技能**，覆盖阅读理解 / 写作与可视化 / 研发与代码库 / 知识库整理）。重型技能（代码深潜、代码走查、全文体检、SVG 图表、爆款变现 `/viral`、名师/挖空 `/tutor`、路演幻灯 `/slides`、跨文档综合 `/synth`、Git 同步、智能双链）均采用**独立分块按需懒加载**，关闭 AI 开关时零网络、零加载开销。

👉 **[查看《AI 助手完整使用指南》（3 步开启 + 全部技巧）](docs/AI_GUIDE_CN.md)**

---

## ⌨️ 高频快捷键速查

| 快捷键 | 功能 | 快捷键 | 功能 |
|--------|------|--------|------|
| `Ctrl+N` / `Ctrl+O` | 新建 / 打开 | `Ctrl+\` / `Ctrl+Shift+\` | 分栏↔编辑 / 分栏↔阅读 |
| `Ctrl+S` / `Ctrl+Shift+S` | 保存 / 另存为 | `Ctrl+B` | 切换侧栏 / 加粗（编辑区） |
| `Ctrl+W` / `Ctrl+Shift+T` | 关闭标签 / 恢复已关标签（编辑器内插表格） | `Ctrl+I` / `` Ctrl+` `` / `Ctrl+Shift+H` | 斜体 / 行内代码 / `==标黄==` |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | 切换标签 | `Ctrl+K` / `Ctrl+1`~`6` | 插入链接 / H1~H6 标题 |
| **`Ctrl+滚轮`** / **`Ctrl++`** / **`Ctrl+-`** / **`Ctrl+0`** | **字号缩放 / 重置为 16px** | `Ctrl+F` / `Ctrl+Shift+F` | 页内查找 / 目录全文检索 |
| `Ctrl+Shift+D` / `Ctrl+Shift+G` | 打开 Diff & Git 工作台 / 侧栏 Git 视图 | `Ctrl+Shift+M` / `Ctrl+Shift+L` | 创作者变现工坊 / 全人群场景空间 |
| **`Ctrl+Shift+P`** / **`F1`** | **全局全能指令面板（Omnibar）** | **`Ctrl+Shift+K`** / **`Ctrl+Shift+Enter`** | **知识图谱 & SKILL 编译器 / 16:9 演示影院** |
| `Ctrl+Shift+E` / `Ctrl+P` | 导出 HTML / PDF 打印 | `Alt+←` / `Alt+→` | 文档跳转后退 / 前进 |
| `Ctrl+J` | 打开/关闭 AI 面板（开启 AI 后） | `Ctrl+Shift+A` / `Ctrl+Shift+V` / `Alt+\` | AI 改写 / 智能粘贴 / 幽灵续写 |

> macOS 上 `Ctrl` 对应 `Cmd`。

---

## 📚 完整使用手册

<details>
<summary><b>一、安装、U 盘便携模式与 Windows .md 文件关联</b></summary>

### 方式 A：绿色版（推荐）
下载 `vsmreader.exe` 放到任意目录，**双击即可运行**，不写注册表、不进系统目录、不驻留后台；删掉 exe 即可彻底卸载。  
数据默认存在 `%APPDATA%\com.vsmreader.app\`（macOS 为 `~/Library/Application Support/com.vsmreader.app/`）；在 exe 同级新建空 `portable.txt` 后，数据自动随 exe 存于 `data/` 目录。

### 方式 B：安装包
运行 `VsMReader_*_x64-setup.exe`，按向导安装（无需管理员权限），自动创建开始菜单快捷方式。

### Windows 设置双击 `.md` 默认打开
1. 启动 VsMReader，点击工具栏右侧 **`.md`** 按钮注册关联。
2. 右键任意 `.md` → 打开方式 → 选择其他应用 → 选 VsMReader → 勾选「始终使用此应用打开 .md 文件」（或在系统「设置 → 应用 → 默认应用」中按文件类型设置）。
3. 取消关联：再次点击已变成 `✓ .md` 的按钮即可。

> Windows 10/11 不允许程序强行抢占默认打开方式，需手动确认一次；macOS 安装 `.dmg` 后自动走系统文件关联。

</details>

<details>
<summary><b>二、界面布局、三模式与编辑增强</b></summary>

### 界面概览
```
┌─────────────────────────────────────────────────────────────────────────┐
│ 新建 打开▾ 保存 另存 导出 ↶ ↷ A- 16px A+ 文件名.md ● 分栏|阅读|编辑 ☾ 中 ⚙ .md │ ← 工具栏
├─────────────────────────────────────────────────────────────────────────┤
│ 焦点标签 ●×  其他标签 ×  +  ▾                                         ⚠ │ ← 标签栏
├────────────┬────────────────────────────────────────────────────────────┤
│ 大纲/文件/ │                                                            │
│ 搜索/反链  │                    编辑区  /  预览区                        │
├────────────┴────────────────────────────────────────────────────────────┤
│ 1,234 字 · 56 行 · 约 5 分钟             C:\path\to\file.md    ← 状态栏 │
└─────────────────────────────────────────────────────────────────────────┘
```

- **三种模式**：`分栏`（左右联动滚动）/ `阅读`（默认全屏沉浸）/ `编辑`（专注源码），每个标签独立记忆模式与光标位置。
- **格式快捷键**（包裹选区不丢字）：`Ctrl+B` 加粗、`Ctrl+I` 斜体、`` Ctrl+` `` 行内代码、`Ctrl+Shift+H` 高亮、`Ctrl+K` 链接、`Ctrl+1`~`6` 标题、`Ctrl+8` 分割线、`Ctrl+Shift+T` 表格模板、`Ctrl+/` 注释 toggle。
- **顺手编辑细节**：列表/任务列表自动续行与空项回车取消、括号/引号自动配对与高亮、`Tab`/`Shift+Tab` 缩进、`Alt+↑/↓` 移行、`Shift+Alt+↑/↓` 复制行、`Ctrl+D` 删行。
- **拖放与粘贴**：拖入图片/文件自动生成 Markdown 链接；选中文本粘贴 URL 自动变成 `[文字](url)`；粘贴剪贴板图片自动存入 `images/` 并插入相对路径。
- **本地链接与双链**：外链用系统浏览器打开；`#标题` 页内定位；本地 `.md`/目录直接新标签打开；`[[文档名]]`、`[[文档名|别名]]`、`[[文档名#章节]]` 同目录直达或一键新建，侧栏「反链」自动聚合引用关系。

</details>

<details>
<summary><b>三、富标签可视化、排版渲染与多格式导出</b></summary>

- **代码高亮**：Shiki（VS Code 同款引擎），20+ 常用语言，带语言角标、自动折行开关与一键复制，跟随亮/暗主题。
- **公式与图表**：KaTeX 数学公式（支持 `$...$` / `$$...$$`、`\(...\)` / `\[...\]`、`\begin{equation|align|aligned|cases|...}` 显示环境、启发式识别裸 `(...)` / `[...]` 公式，并自动容错 `\text{var_name}` 未转义下划线）；Mermaid ` ```mermaid ` 懒加载并支持点击大图缩放。
- **丰富标签可视化（内置严格安全白名单清洗，防 XSS）**：
  - 安全 HTML 标签：`<details>`/`<summary>`、`<kbd>`、`<mark>`、`<sub>`/`<sup>`、`<div>`/`<span>` 对齐、`<img width>`、HTML 表格等。
  - 自定义容器：`:::tip`、`:::info`、`:::warning`、`:::caution`、`:::details` 等。
  - GitHub / Obsidian Callout：支持 `> [!NOTE]` / `[!TIP]` / `[!IMPORTANT]` / `[!WARNING]` / `[!CAUTION]` 以及**可折叠写法** `> [!tip]-` / `> [!warning]+`。
  - AI 推理块：`<think>` / `<thinking>` / `<reasoning>` / `<thought>` 自动转为可折叠卡片（兼容流式未闭合尾部）。
  - 脚注：`[^1]` 与 `[^1]: 脚注说明` 自动互链排版。
  - 多行 `<svg>` 矢量图：支持围栏 ```` ```svg ```` 与内联 `<svg>` 自动预处理（不受空行/缩进中断影响），适配亮/暗主题变量并支持点击灯箱放大。
- **本地图片与任务列表**：相对/绝对路径图片直显；预览区复选框点击直接回写源码。
- **YAML Frontmatter 与文本高亮**：文首 Frontmatter 自动折叠卡片；支持 `==标黄==` 与 `<mark>`。
- **多格式导出**：独立单文件 **HTML**（内联 CSS/KaTeX/Mermaid SVG/本地图片 Base64）、**PDF / 打印**、零依赖 **Word (`.docx`)**、**一键复制微信公众号排版**。

</details>

<details>
<summary><b>四、全方位防丢保护与关闭确认</b></summary>

- **每标签独立撤销栈**：切换标签互不污染 undo/redo 历史、光标与滚动位置。
- **节流自动保存**：锚定"最近一次保存"计时（默认 5 分钟，可调 1 秒~10 分钟），持续打字仍会按间隔落盘；原子写盘防损坏。
- **未命名草稿与崩溃恢复**：未命名标签自动保存草稿到 `drafts/`，异常退出重启后静默恢复为脏标签（另存或确认关闭后自动清理）。
- **保存失败提醒与外部变动检测**：失败时状态栏与工具栏显示红色 `⚠`；每 2 秒检测磁盘改动（干净标签自动重载，脏标签弹窗由你决定；自身写盘带 4 秒抑制窗口）。
- **三选一未保存关闭确认弹窗**：关闭**单个未保存标签**或**整个窗口**时，统一弹出清晰列表化确认框（保存并关闭 / 不保存关闭 / 取消）。

</details>

<details>
<summary><b>五、AI 助手快速开启（3 步）</b></summary>

1. 打开右上角 **`⚙ 设置` → 勾选「启用 AI 助手」**（默认关闭，零请求、零组件加载）。
2. **接入模型**（二选一）：
   - **已有 CC Switch / Claude Code / Codex**：点 **`🔄 检测并同步本机 CC Switch`** → 选 **`⚡ 实时跟随`**，托盘切换线路/模型零重启自动生效。
   - **直连 API 或本地 Ollama**：在 preset 中选择 DeepSeek / OpenAI / Anthropic / Ollama，填好 Key 与模型名（本地 Ollama 可留空 Key）。
3. 点 **`🔌 测试连接`**，看到绿色成功后按 **`Ctrl+J`** 或工具栏 **`✨ AI 助手`** 开始使用。

支持常用斜杠指令：`/summary`、`/mindmap`、`/xray`、`/quiz`、`/tutor`、`/edit`、`/audit`、`/svg`、`/slides`、`/viral`、`/lens`、`/agent`、`/review`、`/verify`、`/git`、`/tools`、`/guide`、`/wikilink`、`/synth`、`/compact`。完整玩法见 [AI 助手完整使用指南](docs/AI_GUIDE_CN.md)。

</details>

<details>
<summary><b>六、常见问题（FAQ）</b></summary>

- **Q：不使用 AI 会联网吗？** 不会。默认关闭状态下零网络请求、零 AI 组件加载。
- **Q：AI 对话、批注和审阅会乱改原文件吗？** 不会。全部保存在独立缓存中，只有你主动点「插入」「固化标黄」或在 Diff 卡片中勾选/采纳时才会改动正文，且支持 `Ctrl+Z` 撤销。
- **Q：关联本地代码库时，`.env` 等敏感文件会被扫到吗？** 不会。代码搜索与只读 `get_git_diff_summary` 均自动跳过 `.env*`、凭据/私钥文件及常见 lockfile（但主动发给云端 API 的代码片段仍会发往所配置服务商，涉密代码建议用本地 Ollama）。
- **Q：大文件卡顿怎么办？** 超大文件（>100 KB）建议切到「编辑」模式专心修改，完成后再切回分栏预览。
- **Q：复制文字时不想总弹出划词 AI 工具条？** 点浮窗 **`🔕`** 或面板顶部 **`🪄 划词`**，切换为「按住 `Alt` 划词弹出」、仅本文档静音、本次启动静音或永久关闭。
- **Q：主题和阅读排版能自定义吗？** 支持暗色/亮色/跟随系统三态切换，并在「设置 → 阅读区排版」自定义字体栈、字号、行高、最大宽度与全局自定义 CSS。

</details>

<details>
<summary><b>七、从源码构建与云端发版</b></summary>

### 环境要求
- [Node.js](https://nodejs.org/) 18+ 与 pnpm
- [Rust](https://www.rust-lang.org/) stable 工具链
- Windows：Visual Studio C++ Build Tools / WebView2；macOS：Xcode Command Line Tools

### 本地构建命令
```bash
pnpm install        # 安装依赖
pnpm tauri dev      # 开发模式（热重载）
pnpm tauri build    # 生产打包（Windows 产出 vsmreader.exe 与 NSIS 安装包；macOS 产出 .dmg）
```

### 发布流程（自动全平台构建）
- 仓库已内置 `.github/workflows/build-release.yml`：将版本号同步更新后推送 `v*` 标签到 GitHub，**GitHub Actions** 会自动并行构建 Windows（绿色版 `vsmreader.exe` + NSIS `setup.exe`）、macOS（`aarch64.dmg` + `x64.dmg`）、Android（`vsmreader_android_arm64.apk`）与 iOS（`vsmreader_ios_arm64*.ipa`）并生成 Draft Release，确认后点 Publish 即可。
- 同时提供独立手动工作流 `.github/workflows/build-android.yml` 与 `.github/workflows/build-ios.yml`（支持免证书侧载版或配置签名 Secrets 直传 TestFlight）。
- 移动端本地工程模板初始化后可运行 `pnpm mobile:patch`（支持 `--app-store` 严格 ATS 模式）幂等修补原生配置，详见 [《移动端工程初始化、云端构建与 iOS 提审指南》](docs/MOBILE_BUILD_GUIDE_CN.md)。
- 再将产出安装包同步上传至 [Gitee Releases](https://gitee.com/coolender/vs_md_tool/releases)，供国内用户高速下载。

</details>

---

## ❤️ 支持作者与商务合作

如果 VsMReader 帮你节省了时间或提升了创作与变现效率，欢迎点亮 **Star** 或分享给朋友：
- **GitHub**：[coolender/vs_md_tool](https://github.com/coolender/vs_md_tool)
- **Gitee 镜像**：[coolender/vs_md_tool](https://gitee.com/coolender/vs_md_tool)
- **定制与合作**：支持企业/团队品牌定制发行版（预置 `brand.json`、专属主题/工作流模板、私有部署咨询），欢迎通过仓库 Issues 联系交流。

## 🛠️ 技术栈

- **前端**：Svelte 5 + TypeScript + Vite · CodeMirror 6 · markdown-it + Shiki + KaTeX + Mermaid
- **后端**：Tauri 2（Rust）· 单实例 / 窗口状态记忆 / 分级无损文件关联 / 原子写盘 / 本地书架 / LAN Drop 传书 / WebDAV 同步 / 只读 Git 摘要 / 原生全文检索 / 最小化原生锁屏后台 TTS 插件（Kotlin + Swift）

## 📄 许可证

[MIT License](./LICENSE) — 可自由使用、修改与分发。
