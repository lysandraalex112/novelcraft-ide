# 墨枢开发规划与验收清单

最新排期与分批验收见 [开发计划与交付条件](08-delivery.md)。

> **下一阶段重构提案（待评审）**：针对「PC 桌面端 M3 视觉纯化、隐藏式原生 Gemini 侧栏协同、Word/IntelliJ 级正文手感及四大纯人手可视化资产工作台」的完整设计方案见 [07-pc-m3-and-human-workbench-plan.md](07-pc-m3-and-human-workbench-plan.md)。

墨枢面向 **Antigravity IDE 中的中文长篇写作**。接下来优先保证作者能放心落笔，再让作者从光标所在的人名、设定或伏笔出发，查到全书出处、当时的状态和相关改稿记录。

| 计划版本 | 作者能完成的事 | 依赖 |
| --- | --- | --- |
| 0.5.2 | 安心输入、恢复草稿、切换正文标识，按光标查词条 | 0.5.1 写作与审稿回归用例 |
| 0.6.0 | 从正文跳到定义、查全书引用、预览改名、定位问题 | 0.5.2 的位置追踪、恢复与增量扫描 |
| 0.7.0 | 按章节和场景查看人物当时的状态、认知和未回收伏笔 | 0.6.0 的实体索引、场景大纲和来源定位 |
| 0.8.0 | 并行管理多份改稿工单，按任务核对上下文、原稿和结果 | 0.5.2 的冲突恢复与 0.7.0 的时点查询 |

## 当前基线

[0.5.1 实测记录](05-0.5.1-acceptance.md)与 [0.5.2 实测记录](06-0.5.2-acceptance.md)已覆盖保存重开、采纳继续输入、删段恢复、净排撤销、六组公式、三方合并与同段冲突解决、异常退出恢复预览、工单覆盖归档保护、`Alt+F12` 光标查词条、关闭重开现场恢复、三档正文标识（沉浸/写作/考据）、Material 3 深浅色与窄分栏实测，以及百万字书稿的增量扫描基准（40.9×–130.6× 提速与 6 小时等效连续编辑内存平稳）。待人工补测项：使用真实 Windows 微软拼音与搜狗输入法实机签收候选翻页；真实订阅助手的线上自动执行与状态回传亦待验证。

下列复选框表示尚待交付的工作。完成后勾选，并附对应测试或实测记录。每个版本内先处理可能丢稿、误改原文或泄露后续剧情的问题。

## 0.5.2　可靠输入与正文标识

### 先保护原稿

- [x] **同步冲突与崩溃恢复**　保留上次同步基线、本地未同步稿和外部新稿。互不重叠的修改可合并，同段冲突逐处选择。异常退出后可先预览恢复稿，再决定恢复或导出。（见 `packages/core/src/merge.ts`、`recovery.ts`、`reliability.test.ts` 与 [0.5.2 实测记录](06-0.5.2-acceptance.md)）
- [ ] **中文输入法**　用微软拼音和搜狗输入法验证候选翻页、回车上屏、取消输入、连续引号、粘贴、撤销与重做。组合输入期间暂停标点替换、审稿快捷键和可能移动光标的装饰更新。（代码加固、组合期装饰/提交暂停、连续引号与撤销已在 Antigravity IDE 验证，保留此项待人工用微软拼音/搜狗输入法实机签收物理候选翻页）
- [x] **工单覆盖保护**　当前工单共用 `.novel/tasks/active-task.md`。多任务版本交付前，生成第二份工单时先保留旧稿并提示去向，取消操作须保留原文件。（见 `writeActiveTaskWithBackup` 与 [0.5.2 实测记录](06-0.5.2-acceptance.md)）

### 再改善连续写作

- [x] **按光标查词条**　修正 [Alt+F12 的定位逻辑](../packages/ui/src/main.tsx)。优先匹配选区或光标命中的实体。无命中时提供选择或提示，避免直接打开全章首个词条。（见 `resolveCaretEntity`、`EntityQuickPick` 与 [0.5.2 实测记录](06-0.5.2-acceptance.md)）
- [x] **恢复工作现场**　按书稿、剧情线和章节记忆光标、滚动位置、当前审稿项、展开的考据对象。原段已变更时回到最近可定位的段落。（见 `resolveRestoredCaret`、`extension.ts` 与 [0.5.2 实测记录](06-0.5.2-acceptance.md)）
- [x] **增量扫描**　修改文字时仅重扫受影响的段落及依赖项。单纯移动光标只更新相关显示。用同一份百万字书稿记录优化前后的开章时间、输入延迟、扫描段数与连续编辑数小时的内存变化。（见 `IncrementalChapterLinter`、`IncrementalCitationScanner`、`scripts/benchmark-1m.ts` 与 [0.5.2 实测记录](06-0.5.2-acceptance.md)）
- [x] **Material 3 精修**　遵循[宿主界面规范](DESIGN.md)，收紧工具栏分段控件和章标题留白，降低常态高亮饱和度，靠近词条时再增强。保留宿主原生侧栏、标签、分栏与状态栏。（见 `packages/ui/src/material.css` 与 [0.5.2 实测记录](06-0.5.2-acceptance.md)）
- [x] **三档正文标识**　在现有行内标识和段号开关基础上增加以下预设，切换只改变显示。（见 [0.5.2 实测记录](06-0.5.2-acceptance.md)）

| 预设 | 正文与段号区 |
| --- | --- |
| 沉浸 | 正文保持素净，异常只在段号区提示 |
| 写作（默认） | 人物淡色点线、设定引用和伏笔上标，悬停可查详情 |
| 考据 | 展开引用关系、数据校验、批注和待核对的矛盾 |

**验收场景**　在《青云问道》中把光标放到「苏晴」上，即使本章首次命中的是「林风」，也应打开苏晴的词条。三档切换与进出审稿时，正文左边界、行宽、选区和阅读位置保持稳定，磁盘无变化。再模拟同段并发改写和异常退出，确认两份修改都能找回，未改动的 YAML、空白和换行保持原样。

## 0.6.0　从光标到全书

- [ ] **原生导航**　为正文、设定卡、别名与伏笔建立可回到原段的索引。通过宿主命令面板提供下列操作，快捷键仅在相应编辑上下文生效。

| 操作 | 预期行为 |
| --- | --- |
| `F12` / `Alt+F12` | 跳转到定义 / 就地预览，关闭后回到原选区 |
| `Shift+F12` | 按卷章列出全书引用，显示命中片段并定位原段 |
| `F2` | 预览全书改名，分列本名、别名和同名歧义，可逐项排除、取消或撤销 |
| 宿主快速打开 `Ctrl+P` | 保留原生文件搜索，提供章节、人物、地点和事件的快速检索入口 |

- [ ] **目录、大纲与段号区**　卷章树优先展示中文章名、字数及完成状态，保留实际文件名供查阅。大纲按场景、事件和视角导航，场景头可显示时间、地点、出场人物。段号区可标记待续写、待考据、待润色，并查看可追溯的段落修改历史。
- [ ] **问题与审稿**　将可定位的质检结果汇入宿主问题面板，为后续时间线矛盾、伏笔遗漏预留来源跳转。长修改可从旁注展开到独立编辑器分栏，切换时保持当前审稿项。
- [ ] **分开小说与学术考据**　复用同一套索引，按工程类型组织考据台。先接入已有资料，动态状态与时间线在 0.7.0 补齐。同段共现单列为关联线索，只有明确记录的关系才展示为因果或论证依赖。

| 小说工程 | 学术工程 |
| --- | --- |
| 人物档案、人物关系、出场记录 | 概念词条、论证依赖、文献引用 |
| 状态演变、伏笔追踪、剧情矛盾、世界时间线 | 版本演变、待验证假设、论证冲突、研究时间线 |

**验收场景**　从同名人物中选定一人，查引用、排除误命中、预览改名。取消后文件不变，执行后仅勾选处发生变化，撤销后原稿逐字节一致。小说工程中两人仅同段出现时，考据台只提示共现。切换学术样例后仍能追溯引文和数据来源。

## 0.7.0　按故事时间还原人物与伏笔

- [ ] **动态人物档案**　按剧情线、章、场景记录位置、境界、伤势、物品、人物关系的变化。悬停卡展示当时状态、最近出场、未回收伏笔，并能回到每条记录的原文。
- [ ] **区分叙述顺序与故事时间**　支持倒叙、插叙和分支。区分已经发生的事实、角色当时已知的信息、作者掌握的后续设定。缺少依据时标为待核实。
- [ ] **伏笔与矛盾追踪**　串联埋设、推进、计划回收和实际回收的段落。检查时间冲突、物品提前出现、角色提前知情及逾期伏笔，提示附双方出处，交由作者判断。

**验收场景**　测试书中第三章人物受伤，第十章才得知秘密，第一百章获得法宝。回到第三章，人物卡和改稿上下文均不得出现后两项。切换到未获得法宝的支线，主线状态不得串入。调整事件位置后，相关提示应随之更新。

## 0.8.0　多任务改稿与审阅

- [ ] **独立工单**　每个任务有独立标识，保存目标章节、选段、原稿快照、要求、上下文、结果及审阅记录。保留旧工单入口的兼容性，让新口令明确指向具体任务，同步更新配套技能。
- [ ] **上下文可控**　提交前可预览和勾选人物、伏笔、文风与原典片段，查看各项来源和预算占用。按当前剧情线、场景和视角过滤信息。
- [ ] **状态有据可查**　区分草稿、已生成、已提交、待审阅、已完成与失败。仅在收到可核实的回执后更新执行状态。宿主无法回传时保留手动复制口令和导入结果的路径。
- [ ] **逐任务审阅**　允许作者继续写其他章节。结果返回时对照任务基线与当前稿，已变化的段落进入三方合并，可逐条采纳、拒绝、微调和撤销。

**验收场景**　连续创建两份工单，先返回第二份，期间作者继续改写第一份的目标段。重开工程后，两份工单的原稿、结果、状态各自独立，旧结果无法静默覆盖新稿。分别记录本地模拟与真实 Antigravity 订阅助手验证结果。

## 每版交付检查

1. 遵守 [AGENTS.md](../AGENTS.md)。核心保持纯 Node.js，界面通过 `HostBridge` 与宿主通信并保留浏览器模拟实现。AI 协作只使用 Antigravity 订阅能力。
2. 执行 `bun run typecheck`、`bun test`、`bun run build` 和 `bun run package`。涉及保存和跨文件修改时覆盖中文及空格路径、混合换行、未修改的 Frontmatter 与书稿根目录隔离。
3. 在隔离配置的 Antigravity IDE 中安装本版 VSIX，复测保存、关闭重开、继续输入、撤销及该版本验收场景。界面改动覆盖浅色、深色和窄分栏，记录实测环境、结果、截图与未覆盖项。

---

## 早期工程清单（存档）

原 Stage 0–3 保留用于追溯早期设计。下文中的目录、宿主版本、界面布局和勾选状态仅反映当时的计划。当前排期以上方版本规划为准，已交付范围见各版验收记录。

<details>
<summary>展开原始脚手架、核心、前端与集成清单</summary>

---

## Stage 0：工程脚手架与离线依赖准备（由编排 Agent 完成）
- [x] 写入 `docs/01-architecture.md`、`docs/02-ui-ux-spec.md`、`docs/03-data-and-mcp-spec.md`、`docs/04-implementation-plan.md`
- [ ] 写入根 `AGENTS.md`、`README.md`、`package.json`（Bun Workspaces）、`tsconfig.base.json`、`.gitignore`
- [ ] 创建 4 个子包的初始 `package.json` 与 `tsconfig.json`
- [ ] 运行 `bun install` 完成全部依赖下载与锁文件固化（使 Codex 在无网沙箱内可完全离线开发与单测）
- [ ] 初始化本地 `git` 仓库并创建初始提交

---

## Stage 1：`@novelcraft/core` 本地确定性内核（Codex 6.3 Astra High）
### 交付物
1. `src/types/index.ts`：完整强类型契约（工程配置、章节文档、实体卡、伏笔、质检结果、中文 Diff、上下文包、Git 分支/快照、导出预设、HostBridge 消息协议）。
2. `src/codec/markdownCodec.ts`：Canonical Novel Markdown 编解码器（Frontmatter 逐字节保真、块/内联规范化、`<!-- @note: ... -->` 作者批注解析、`smartFormatChineseProse` 中文智能净排）。
3. `src/repo/projectRepo.ts`：小说工程初始化（`initNovelProject`，含精美示范古风玄幻工程《青云问道》2 章 + 3 个人物/地点/道具卡 + 伏笔台账 + 词库 + 自动 Git init）、卷章扫描、设定与伏笔 CRUD、实体状态更新。
4. `src/index/entityIndexer.ts`：基于多模匹配的实体与别称扫描器（支持悬停卡数据组装、全书出场检索、全书安全重命名重构 `renameEntityAcrossBook`）。
5. `src/lint/novelLinter.ts`：精准中文字数统计（纯汉字/含标点/排除 Markdown 与批注）、内置高质量中文 AI 味套话词典与示例违禁词库、违禁词/AI味/连续重复词定位扫描。
6. `src/diff/chineseDiff.ts`：三段式中文语义 Diff 引擎（段落对齐 → 对话引号感知分句 → `Intl.Segmenter('zh-CN', { granularity: 'word' })` 词级清洗与碎片合并）+ `applyHunkDecisions` 选择性重构器。
7. `src/context/contextBuilder.ts`：百万字防吃书 6 模块上下文拼装器（支持 Token 估算与按实体/伏笔勾选定制）+ 零 API 任务工单生成器（`.novel/tasks/active-task.md`）。
8. `src/git/storyGit.ts`：Git 平行剧情线与隐形防丢快照封装（支持 `main` / `story/*`、中文别名元数据、自动暂存保护切换、`refs/novel/pre-ai/*` 隐形快照、跨分支单章读取）。
9. `src/export/exporter.ts`：起点 / 番茄 / 晋江 / 通用 TXT 净稿导出器。
10. `tests/*.test.ts`：覆盖 Codec 幂等性、中文三段式 Diff 与选择性合并、实体索引与全书改名、上下文预算拼装、真实临时 Git 仓库分支切换与快照回滚、Linter 与导出的完整单测。

### 验收标准
- `bun run --filter @novelcraft/core typecheck` 零错误
- `bun test packages/core` 全部通过

---

## Stage 2：`@novelcraft/ui` 中文精排创作与审稿前端（Codex 6.3 Astra High）
### 交付物
1. `src/bridge/hostBridge.ts`：统一通信层（支持 `acquireVsCodeApi()` 宿主通信 + 独立浏览器开发模式 Mock Bridge，确保脱离 VS Code 也能独立预览和调试）。
2. `src/styles/themes.css`：四套护眼纸张主题（宣纸护眼 / 羊皮手稿 / 霜白极简 / 深夜墨玉）+ 三套中文排版字体栈 + 严格 `2em` 首行缩进、居中稿纸栏、打字机模式与段落聚光灯样式。
3. `src/editor/NovelEditor.tsx`：基于 **TipTap（ProseMirror）** 打造的类 Word / 作家助手纯净富文本编辑器：
   - 折叠式顶部「本章信息卡」（编辑标题/POV/状态/摘要/目标，隐藏原始 YAML）；
   - 自定义 ProseMirror 装饰器插件：实体柔和下划线 + 250ms 悬停「人物状态卡片」弹窗（含跳转设定卡/查出场/全书重命名）、违禁词红波浪线、AI 味淡黄虚线、内联作者批注气泡；
   - `/` 斜杠菜单（场景分隔/书信引用/作者批注/召唤AI续写）、`@` 实体联想快插、选区气泡工具栏（加粗/斜体/批注 + 6 个零 API 订阅 Agent 快捷改稿动作）；
   - 中文标点智能辅助（`--` → `——`、`...` → `……`、成对中文引号）与一键智能净排；
   - 打字机居中滚动开关、段落聚光灯开关、顶部「检测到 AI 改稿」柔和提示条幅。
4. `src/diff/ProseDiffView.tsx`：中文句级 Diff 审稿台：
   - 「行内修订」与「双栏对照」一键切换；
   - 词级精细高亮 + 修改理由气泡；
   - 逐句「✓ 采纳 / ✕ 拒绝 / ✎ 微调」按钮 + 键盘极速流（`J/K/A/R/E/Shift+A/Shift+R`）；
   - 对比源下拉选择器（AI 改前快照 / 历史快照 / 任意平行剧情线）。
5. `src/drawers/` 五大右侧滑出抽屉：
   - `ContextInspectorDrawer.tsx`（6 模块 Token 可视化占比条 + 角色/伏笔开关 + 预览复制上下文）
   - `EntityWikiDrawer.tsx`（设定百科快查 + 快速新建设定卡 + 本章出场清单）
   - `ForeshadowingDrawer.tsx`（伏笔台账状态管理 + 逾期预警 + 关联当前章）
   - `TimelineBranchDrawer.tsx`（平行剧情线切换/创建/跨线对比 + 时光机快照预览回滚）
   - `ExportModal.tsx`（多平台净稿实时预览、一键复制与导出）
6. `vite.config.ts`：支持开发预览（`vite`）与 VS Code Webview 单包输出（`dist/webview/`）。

### 验收标准
- `bun run --filter @novelcraft/ui typecheck` 零错误
- `bun run --filter @novelcraft/ui build` 产出干净的 `dist/webview/assets/*`

---

## Stage 3：`@novelcraft/vscode-ext` 与 `antigravity-plugin` 集成打包（Codex 6.3 Astra High）
### 交付物
1. `packages/vscode-ext/`：
   - `package.json`：完整扩展清单（`engines.vscode: "^1.95.0"`、自定义图标活动栏 `novelcraft`、4 个 TreeView、自定义编辑器 `novelcraft.chapterEditor` 绑定 `chapters/**/*.md`、命令与快捷键）。
   - `src/editor/NovelCustomEditorProvider.ts`：完整实现 `vscode.CustomTextEditorProvider`，与 `vscode.TextDocument` 双向防回环同步，支持外部 Agent 改稿自动识别（读取 `.novel/cache/last-baseline/` 或 Git `HEAD` 自动计算句级 Diff 并弹出审稿条幅）、一键切原生 Markdown 源码视图。
   - `src/views/`：4 个侧边栏 TreeView（卷章大纲、设定百科、伏笔台账、平行剧情线）及右键快捷操作。
   - `src/statusbar/NovelStatusBar.ts`：4 枚底部状态栏胶囊（当前世界线 | 字数与今日目标 | 质检微标 | 专注码字布局一键切换）。
   - `src/commands/`：一键建书向导（含示例书）、零 API Agent 任务桥接（写 `.novel/tasks/active-task.md` + 复制口令 + 尝试聚焦聊天框 + 引导提示）、全书实体重命名重构、专注写作布局切换与还原。
   - `esbuild` 打包脚本：产出单文件 `dist/extension.js` 并自动拷贝 `packages/ui/dist/webview/` 到 `dist/webview/`。
2. `packages/antigravity-plugin/`：
   - `src/mcp-server.ts` + `esbuild` 单文件打包 `dist/mcp-server.cjs`（完整 Stdio MCP Server，暴露全部 10 个核心工具）。
   - `src/hook-handler.ts` + `esbuild` 单文件打包 `dist/hook-handler.cjs`（供 `hooks.json` 的 `PreToolUse` / `PostToolUse` 毫秒级调用：编辑章节前自动打 `pre-ai` 隐形快照并存基线，编辑后自动质检并反馈违禁词/AI味）。
   - `plugin.json`、`mcp_config.json`、`hooks.json`、`rules/AGENTS.md`、4 个 `skills/*/SKILL.md`、2 个 `agents/*.md`、`themes/ink-paper.json`、`assets/logo.svg`。
3. `scripts/install-local.ps1`：一键构建全部包、打包 `.vsix`、并提供清晰命令安装到本机 `antigravity-ide` 与挂载 Antigravity Plugin。

### 验收标准
- 根级 `bun run typecheck`、`bun test`、`bun run build` 全部通过
- MCP Server stdio 冒烟测试（发送 `initialize` + `tools/list` JSON-RPC 验证全部工具注册正常）
- `.vsix` 成功打包并可校验产物结构完整

</details>
