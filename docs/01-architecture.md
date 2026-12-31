# 墨枢（NovelCraft IDE）— 整体架构与规划（Phase 1）

> **产品定位**：面向中文长篇网文与虚构文学创作者的 **Antigravity IDE 原生小说创作插件套件**。  
> **核心理念**：把现代 AI IDE 的工程降维打击能力（句级 Diff、Git 平行分支、结构化项目管理、上下文工程、订阅 Agent 协同）装进一套**类 Word / 作家助手手感、Obsidian 级纯文本无损同步**的中文沉浸创作台里。

---

## 1. 核心设计原则（不可动摇的架构红线）

1. **零外部模型 API（Subscription-Native）**
   - 绝大多数作者只有 Antigravity / AI 订阅，没有高昂的按量付费 API Key。
   - **插件自身绝不发起任何外部 LLM API 请求、不需要用户填 API Key**。
   - 算力硬切分：
     - **确定性本地引擎（0 Token，毫秒级）**：中文字数/时速统计、敏感词/违禁词/AI味套话扫描、人名别名实体索引、中文三段式语义 Diff、Git 快照与分支管理、百万字上下文包拼装、多平台排版导出。
     - **高价值推理与创作（100% 复用 Antigravity 订阅 Agent）**：扩写、润色、情绪张力强化、逻辑防吃书审计、写后人物/伏笔状态抽取。

2. **富文本心流手感 × Markdown/Git 1:1 无损同步**
   - 写正文时呈现**类 Word / 作家助手**的纯净精排体验（首行缩进 `2em`、宣纸/羊皮纸/深夜护眼纸面、无杂乱 Markdown 符号干扰、气泡工具栏、斜杠菜单、实体悬停卡）。
   - 底层存储保持 **100% 规范化纯文本 Markdown + YAML Frontmatter**，通过自研 **Canonical Novel Markdown Codec** 保证：
     - 未改动段落与 Frontmatter 原始文本严格保真，**绝不产生无意义的 Git 格式噪音 Diff**；
     - 支持一键秒切「源码透视 / 原生 Markdown 视图」，随时使用 Antigravity IDE 原生 `Ctrl+I` 行内改写或 Tab 补全。

3. **一套内核 + 一套前端 UI + 双宿主可扩展架构**
   - Phase 1 主攻 **Antigravity IDE（VS Code 1.107.0 底座）** 的 `.vsix` 扩展 + Antigravity 原生 Plugin（MCP Server + Skills + Rules + Subagents + Hooks）。
   - 前端 React UI 仅依赖抽象 `HostBridge` 接口，Phase 2/3 可无缝复用为 Antigravity App（2.0）的 MCP App 或独立 Tauri 桌面端。

---

## 2. Monorepo 架构设计

```text
小说写作IDE/
├── package.json                      # Bun workspaces 根配置与统一脚本
├── tsconfig.base.json                # 严格 TypeScript 公共编译配置
├── AGENTS.md                         # 面向 Codex / Antigravity 的工程开发规范
├── docs/
│   ├── 01-architecture.md            # 整体架构（本文件）
│   ├── 02-ui-ux-spec.md              # 中文排版、富文本手感与进阶交互设计规范
│   ├── 03-data-and-mcp-spec.md       # 小说工程数据规范、Codec 与 MCP/Plugin 契约
│   └── 04-implementation-plan.md     # 分阶段施工清单与验收标准
├── packages/
│   ├── core/                         # @novelcraft/core —— 本地确定性写作内核 (0 Token)
│   │   └── src/
│   │       ├── types/                # 统一领域模型与 DTO 类型定义
│   │       ├── codec/                # Canonical Novel Markdown 编解码器 & Frontmatter 保真
│   │       ├── repo/                 # 小说工程初始化、卷章树、设定卡、伏笔台账读写
│   │       ├── index/                # 实体索引器（Aho-Corasick/多模匹配、别称映射、出场定位、全书重命名）
│   │       ├── lint/                 # 中文字数统计、违禁词扫描、AI味套话扫描、句式重复检查
│   │       ├── diff/                 # 中文三段式语义 Diff 引擎（段落对齐 + 分句 + Intl.Segmenter 词级清洗）
│   │       ├── context/              # 百万字防吃书上下文预算拼装引擎（6 大模块按需剪裁）
│   │       ├── git/                  # Git 平行剧情线 & 隐形 Pre-AI 防丢快照引擎
│   │       └── export/               # 多平台净稿导出器（起点/番茄/晋江/通用 TXT）
│   ├── ui/                           # @novelcraft/ui —— React + TipTap 中文精排创作前端
│   │   └── src/
│   │       ├── bridge/               # HostBridge 抽象接口（VS Code Adapter + 独立浏览器 Mock Adapter）
│   │       ├── editor/               # TipTap 富文本精排内核 + 装饰器（实体悬停、违禁词/AI味、行内批注、斜杠/艾特菜单）
│   │       ├── diff/                 # 中文句级 Diff 审稿台（Inline 修订态 + Side-by-Side 对照态 + 键盘流 J/K/A/R）
│   │       ├── drawers/              # 上下文监视器、人物百科、伏笔台账、平行剧情线 & 时光机快照、导出预览
│   │       └── themes/               # 四套护眼纸张主题与中文排版 CSS 变量体系
│   ├── vscode-ext/                   # @novelcraft/vscode-ext —— Antigravity IDE (.vsix) 扩展壳
│   │   └── src/
│   │       ├── extension.ts          # 扩展入口、命令注册、专注布局切换
│   │       ├── editor/               # CustomTextEditorProvider（接管 chapters/**/*.md + 外部 AI 改稿监听）
│   │       ├── views/                # 4 个侧边栏 TreeView（卷章大纲 / 设定百科 / 伏笔台账 / 平行剧情线）
│   │       ├── bridge/               # Webview <-> Core 通信路由 + 零 API Agent 任务桥接
│   │       └── statusbar/            # 底部状态栏（当前世界线 | 字数/目标 | 质检数 | 专注布局开关）
│   └── antigravity-plugin/           # Antigravity 原生插件包（MCP Server + Skills + Rules + Agents + Hooks + Theme）
│       ├── plugin.json
│       ├── mcp_config.json
│       ├── hooks.json
│       ├── rules/AGENTS.md
│       ├── skills/                   # chapter-drafting, prose-polish-diff, consistency-audit, worldbook-sync
│       ├── agents/                   # chief-editor.md, lore-keeper.md
│       ├── themes/ink-paper.json
│       └── src/mcp-server.ts         # Stdio MCP Server，调用 @novelcraft/core 暴露全部工具
└── scripts/
    └── install-local.ps1             # 一键打包 .vsix 并安装到本机 Antigravity IDE / 挂载原生插件
```

---

## 3. 核心协同闭环（Antigravity IDE 零 API 工作流）

### 3.1 写作前：防吃书上下文拼装
- 作者在编辑器打开 `chapters/vol-01/ch-003.md`，右侧「上下文监视器」自动展示当前章的 6 大上下文块（文风规范、卷纲目标、前情摘要、上章衔接尾段、涉及人物当前态、临近待回收伏笔）及精确 Token 估算（默认控制在 **5k~8k Token** 内）。
- 作者可手动勾选/取消勾选某个角色卡或伏笔。

### 3.2 写作中：零 API 召唤订阅 Agent 改稿
- **方式 A（富文本选区触发）**：选中任意段落 → 悬浮气泡菜单点【去 AI 味润色】/【拉高情绪张力】/【扩写细节】/【逻辑挑刺】 → 本地引擎毫秒级把「选中原文 + 上下文包 + 目标指令」写入 `.novel/tasks/active-task.md`，自动复制极简触发口令（如 `请按 .novel/tasks/active-task.md 的要求完成本次改稿任务`）到剪贴板并自动尝试聚焦 Antigravity 聊天框 + 弹窗引导，用户只需 `Ctrl+V` 回车即可由订阅模型完成改稿。
- **方式 B（原生快捷键）**：点击编辑器右上角「切源码视图」，直接使用 Antigravity IDE 原生 `Ctrl+I` 行内改写，改完一键切回富文本精排视图。
- **方式 C（对话直接驱动）**：直接在 Antigravity 对话框说“帮我写第 4 章”或“审计第 3 章有没有吃书”，Agent 自动触发对应 Skill 并调用 MCP 工具读取精简上下文。

### 3.3 改稿安全网与句级 Diff 审稿
- **改前自动防丢**：
  - Antigravity Plugin 的 `PreToolUse` Hook 在 Agent 编辑任何 `chapters/**/*.md` 前，自动调用轻量脚本将当前章节快照写入 Git 隐藏引用 `refs/novel/pre-ai/<chapter-id>/<timestamp>`（不污染正常提交历史），同时保存 `.novel/cache/last-baseline/<chapter-id>.md`。
  - VS Code 扩展在触发改稿前也会主动打一次本地基线快照。
- **改后自动质检与审稿弹窗**：
  - Agent 修改文件后，`PostToolUse` Hook 立即跑本地确定性扫描（字数变化、违禁词、AI 味词），直接反馈给 Agent 自纠。
  - 编辑器端 `FileSystemWatcher` / `TextDocument` 变更监听立即察觉外部改动，顶部弹出柔和琥珀色条幅：**「检测到 AI 改稿（共 X 处句级变化）— [进入句级审稿] [全部采纳] [还原改前稿]」**。
  - 点击「进入句级审稿」，直接进入中文三段式 Diff 视图，用键盘 `J/K` 巡检、`A` 采纳、`R` 拒绝、`E` 原地微调，完成后一键定稿落盘。

### 3.4 平行剧情线（Git 彻底去极客化）
- 底层完全基于真实 Git 分支与提交，但 UI 严格以小说概念呈现：
  - `main` → **主线世界**
  - `story/<slug>` → **平行剧情线**（如 `林风黑化线`）
  - 切换平行剧情线时，**章节正文 + 人物当前状态卡 + 伏笔台账**同步切换；若当前有未保存修改，底层自动建立临时快照保护，零数据丢失。
  - 支持任意两条剧情线对同一章节做**中文句级对照与跨线采纳**（比如把黑化线里一段极佳的心理描写 cherry-pick 合并回主线）。

---

## 4. 目标运行环境约束（本机实测基线）

- **OS**: Windows 11 (`zh-CN`)
- **Target IDE**: Antigravity IDE (`D:\Antigravity\bin\antigravity-ide.cmd`, VS Code 内核版本 `1.107.0`)
- **Toolchain**: `bun 1.3.14`、`node v24.14.0`、`git 2.53.0`
- **VS Code Extension Engine**: `"engines": { "vscode": "^1.95.0" }`（兼容 Antigravity IDE 1.107.0 与标准 VS Code）
- **Packaging Constraint**: 扩展宿主代码与 MCP Server 均通过 `esbuild` 打包为单文件 CJS/ESM 产物，Webview UI 通过 `Vite` 打包为独立静态资源，确保 `.vsix` 与本地插件脱离 `node_modules` 也能稳定运行。
