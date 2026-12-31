# 小说工程数据规范、无损编解码器与 MCP/Plugin 契约（03-data-and-mcp-spec）

> 本文件定义所有数据落盘格式、Canonical Novel Markdown Codec 规则、中文三段式 Diff 算法数据结构、以及 Antigravity Plugin（MCP / Skills / Rules / Hooks）的严格契约。

---

## 1. 标准小说工程目录规范

```text
<novel-workspace>/
├── .git/                         # 真实 Git 仓库（承载平行剧情线与隐形防丢快照）
├── .gitignore                    # 忽略 .novel/cache/ 与 .novel/tasks/
├── .novel/
│   ├── config.yaml               # 工程全局配置
│   ├── lexicon/
│   │   ├── banned_words.txt      # 违禁词/敏感词清单（每行一词，支持 # 注释）
│   │   └── ai_cliches.txt        # "AI味"高频套话与风格禁词清单
│   ├── proposals/                # 可选：Agent 写入的改稿意图说明 (<chapterId>.meta.json)
│   ├── tasks/                    # (gitignored) 零 API 协同生成的 active-task.md
│   └── cache/                    # (gitignored) 本地索引缓存、last-baseline/、统计日志
├── book/
│   ├── bible.md                  # 世界观总纲、力量体系、地理概览
│   ├── style_guide.md            # 作者文风准则、视角规范、用词禁忌
│   ├── outline.md                # 全书总纲与分卷主线
│   └── timeline.yaml             # 重大事件时间轴
├── entities/
│   ├── characters/               # 人物卡 (*.md + YAML frontmatter)
│   ├── factions/                 # 势力/宗门 (*.md + YAML frontmatter)
│   ├── locations/                # 地点/场景 (*.md + YAML frontmatter)
│   └── items/                    # 道具/功法/设定词条 (*.md + YAML frontmatter)
├── plots/
│   ├── foreshadowing.yaml        # 全书伏笔台账
│   └── arcs/                     # 分卷细纲 (*.md)
└── chapters/
    └── vol-01-<slug>/
        ├── _volume.yaml          # 分卷元数据
        ├── ch-001.md             # 章节正文
        └── ch-002.md
```

---

## 2. 核心 YAML & Frontmatter Schema

### 2.1 `.novel/config.yaml`
```yaml
title: 青云问道
author: 作者名
genre: 东方玄幻
targetPlatform: qidian            # qidian | fanqie | jjwxc | custom
dailyWordGoal: 4000
chapterWordGoal: 3000
defaultBranchName: 主线世界
contextBudget:
  maxTokens: 6500
  recentSummariesCount: 4
  previousTailChars: 750
typography:
  theme: xuan-paper               # xuan-paper | parchment | frost-white | ink-jade
  fontFamily: serif               # serif | kaiti | sans
  fontSize: 17
  lineHeight: 1.9
  paragraphSpacing: 0.85
  firstLineIndent: true
  pageWidth: 720
  typewriterMode: false
  focusSpotlight: false
```

### 2.2 章节 Frontmatter (`chapters/vol-XX/ch-XXX.md`)
```yaml
---
id: ch-001
title: 断桥听雪
volumeId: vol-01
order: 1
pov: 林风
status: drafting                  # outline | drafting | revising | published
summary: 林风在断桥截杀黑衣客，左臂中寒毒，意外得残缺玉简。
goal: 建立主角隐忍性格与寒毒隐患，引出玉简伏笔。
characters: [lin_feng, su_qing]
locations: [duanqiao]
foreshadowingRefs: [fs-001]
updatedAt: "2026-12-19T12:00:00Z"
---
正文段落一……

正文段落二……
```

### 2.3 实体卡 (`entities/{characters|factions|locations|items}/<id>.md`)
```yaml
---
id: lin_feng
type: character                   # character | faction | location | item
name: 林风
aliases: [风哥, 林师兄, 青衫客]
role: 主角
tags: [外门弟子, 剑修]
currentState:
  realm: 筑基初期
  location: 青云镇断桥
  health: 左臂寒毒未清
  status: 潜伏调查中
  inventory: [青钢剑, 残缺玉简]
  relations:
    su_qing: 互相试探的同门
history:
  - chapter: ch-001
    event: 断桥夜战，左臂中寒毒，得残缺玉简
---
## 性格底色与对话风格
克制寡言，动怒前习惯摩挲剑柄……
```

### 2.4 伏笔台账 (`plots/foreshadowing.yaml`)
```yaml
items:
  - id: fs-001
    title: 残缺玉简里的剑诀残篇
    description: 黑衣客临死前紧攥半枚玄黑玉简，刻有非青云宗制式的古篆。
    plantedChapter: ch-001
    expectedResolveChapter: ch-015
    resolvedChapter: null
    status: open                  # open | hinted | resolved | abandoned
    relatedEntities: [lin_feng, yujian_canpian]
```

---

## 3. Canonical Novel Markdown Codec（1:1 无损同步规范）

为了同时满足「TipTap 纯富文本手感」与「Git / Markdown 无损同步」，`packages/core/src/codec/` 实现严格的编解码契约：

1. **解析（`parseNovelDocument(raw: string): ParsedNovelDocument`）**
   - 精确切分顶部 YAML Frontmatter（记录 `rawFrontmatter` 原始字节串与换行符风格 `eol: '\n' | '\r\n'`），并解析为强类型 `ChapterMeta`。
   - 将正文区解析为规范块列表（`NovelBlock[]`）：
     - `paragraph`（含内联 runs：`text` / `bold` / `italic` / `strike` / `authorNote`）
     - `heading`（`level: 2 | 3`）
     - `blockquote`
     - `sceneBreak`（对应 `***`）
   - 内联作者批注语法统一为 `<!-- @note: 批注内容 -->`，在 TipTap 中渲染为优雅气泡角标，**不计入正文字数、导出时自动剔除**。
2. **序列化（`serializeNovelDocument(doc, originalRaw?)`）**
   - **Frontmatter 保真规则**：对比 `meta` 与原始解析结果，若元数据无任何实质变更，**逐字节原样输出 `rawFrontmatter`**，彻底杜绝 YAML key 排序或引号风格变动造成的 Git 噪音。
   - **正文规范化规则**：
     - 块间统一以单个空行分隔；
     - 场景分隔统一为 `***`；
     - 严禁对中文标点（如 `。`、`、`、`——`、`……`、`（）`）做多余反斜杠转义；
     - 若 `serialize(parse(raw))` 在用户未编辑的段落上比较相等，保证往返幂等（Round-trip Idempotent）。
   - 提供 `smartFormatChineseProse(text)` 工具：一键清理段首冗余全角/半角空格、统一连续空行、可选将误打的英文引号/省略号/破折号规范化为中文标点。

---

## 4. 中文三段式语义 Diff 引擎规范（`packages/core/src/diff/`）

传统 `git diff` 按行对比，中文一整段即一行，导致改两字整段标红。本引擎采用三阶段算法：

```ts
export interface ProseDiffResult {
  chapterId: string;
  baseLabel: string;            // 例如 "AI 改前快照" / "平行线：黑化线"
  targetLabel: string;          // 例如 "当前正文"
  stats: {
    totalHunks: number;
    addedChars: number;
    removedChars: number;
    unchangedParagraphs: number;
  };
  blocks: ProseDiffBlock[];     // 按段落排列，未改段落折叠/原样展示
}

export interface SentenceHunk {
  id: string;                   // 稳定唯一 ID，供逐句采纳/拒绝
  paragraphIndex: number;
  kind: 'equal' | 'replace' | 'insert' | 'delete';
  baseText: string;
  targetText: string;
  tokens: DiffToken[];          // 经 Intl.Segmenter('zh-CN', { granularity: 'word' }) 细化的词级片段
  reason?: string;              // 可选：来自 .novel/proposals/<chapterId>.meta.json 的修改说明
  decision: 'pending' | 'accepted' | 'rejected' | 'edited';
  editedText?: string;
}
```

### 算法三阶段
1. **阶段 1 — 段落对齐**：提取正文中全部段落，使用 LCS + Sorensen-Dice 字符二元组相似度（阈值 `>= 0.35`）配对“修改过的同一段落”，区分真正的“新增段/删除段/修改段”。
2. **阶段 2 — 中文智能分句**：对配对的修改段，按中文句末标点 `[。！？!?…]` 切分，且**正确处理紧随其后的闭合引号/括号**（如 `“你敢！”` 保持为完整一句，不把引号孤立到下一句），并在对话段落内保持自然句边界。
3. **阶段 3 — 句内中文分词微调**：对配对的修改句，调用 Node.js / Chromium 原生内置的 `new Intl.Segmenter('zh-CN', { granularity: 'word' })` 切词，基于词序列计算 LCS Diff，再做邻接碎片合并（若两处相邻改动之间只夹着 1 个单字或标点则合并为连续高亮块），避免“碎花屏”视觉。
4. **选择性合并器（`applyHunkDecisions(diffResult, decisions)`）**：根据作者对每个 `SentenceHunk` 的 `accepted` / `rejected` / `edited` 决定，无损重构最终正文字符串！

---

## 5. Git 平行剧情线 & 隐形防丢快照引擎规范（`packages/core/src/git/`）

1. **命名约定**：
   - 主线分支：`main`（若仓库为 `master` 自动兼容识别）
   - 平行剧情线分支：`story/<slug>`，并在 `.git/config` 或 `.novel/branches.yaml` 中记录中文显示名与剧情分叉简介（解决 Windows 文件系统或 Git 分支名中英文混排问题）。
   - 隐形防丢快照引用：`refs/novel/snapshots/<chapterId>/<timestamp>` 与 `refs/novel/pre-ai/<chapterId>/<timestamp>` —— 指向真实 Git commit / tree 对象，**不污染 `git branch` 列表，也不打乱作者的主提交历史**。
2. **零数据丢失切换分支流程**：
   - 切换平行剧情线前，自动检测工作区是否有未提交改动；若有，自动将当前工作区打包为当前分支的自动暂存提交（或安全 stash 引用），再切换目标分支；切回时自动恢复，确保绝不因“dirty working tree”报错劝退作者。
3. **跨世界线句级对比**：
   - 使用 `git show <branch>:<relative-chapter-path>` 直接在内存中读取另一条平行剧情线的章节原文，送入三段式中文 Diff 引擎，无需切换分支即可对比并逐句 cherry-pick！

---

## 6. Antigravity Plugin & MCP Server 契约（`packages/antigravity-plugin/`）

### 6.1 MCP 工具清单（命名空间 `novelcraft`）

| 工具名 | 作用 | 返回核心内容 |
| :--- | :--- | :--- |
| `novel_init_project` | 初始化标准小说工程（含示范章节、人物卡、伏笔与 Git 初始化） | 创建路径清单与初始配置 |
| `novel_get_writing_context` | 按 Token 预算组装防吃书写作上下文包（6 大模块） | Markdown 上下文包 + 各块 Token 明细 |
| `novel_query_entity` | 查询人物/势力/地点/道具设定卡与全书出场位置 | 设定卡详情 + 最近出场摘录 |
| `novel_lint_chapter` | 执行精准字数统计、违禁词扫描、AI 味套话扫描与重复词检查 | 统计数据 + 问题行/句定位列表 |
| `novel_save_snapshot` | 保存手动时光机快照或 AI 改前隐形快照 | 快照 ID、时间与摘要 |
| `novel_list_branches` | 列出主线与全部平行剧情线及当前活跃分支 | 分支列表（含中文显示名与简介） |
| `novel_create_branch` | 从当前状态分叉一条新平行剧情线 | 新分支元信息 |
| `novel_switch_branch` | 安全切换到目标平行剧情线（自动保护未保存改动） | 切换结果与恢复状态 |
| `novel_chinese_diff` | 对比当前章与指定快照/分支的中文句级差异 | 结构化 `ProseDiffResult` |
| `novel_update_entity_state` | 原子更新人物/物品卡的 `currentState` 并追加 `history` 履历 | 更新前后对照摘要 |

### 6.2 Antigravity Plugin 组件清单
- **`plugin.json`**：声明 `name: "novelcraft"`、`displayName: "墨枢小说写作套件"` 及 3 条快捷提示词。
- **`rules/AGENTS.md`**（严格控制在 500 字以内常驻规则）：
  - 凡编辑 `chapters/**/*.md` 必须先通过 `novel_get_writing_context` 了解防吃书设定；
  - 遵守 `book/style_guide.md` 与去 AI 味原则；
  - 改稿不得无故破坏 YAML Frontmatter 结构；
  - 若是定向改稿，将每处主要修改意图写入 `.novel/proposals/<chapterId>.meta.json` 供审稿台展示。
- **`skills/`（按需渐进加载）**：
  1. `chapter-drafting/SKILL.md`：按大纲 + 防吃书上下文包写章节初稿的标准流程。
  2. `prose-polish-diff/SKILL.md`：执行 `.novel/tasks/active-task.md` 或定向去 AI 味润色，并在改稿时写明修改理由供句级 Diff 审稿。
  3. `consistency-audit/SKILL.md`：全章防吃书审计（境界、伤势、时间线、道具、人物性格 OOC、伏笔遗漏）。
  4. `worldbook-sync/SKILL.md`：章后抽取人物状态变更、新人物/道具、伏笔埋设或回收，列清单请作者确认后调用 `novel_update_entity_state` 落盘。
- **`agents/`**：
  1. `chief-editor.md`：毒舌网文主编（专攻黄金三章节奏、钩子、爽点密度与去水诊断）。
  2. `lore-keeper.md`：设定考据员（专攻时间线、战力体系与伏笔严密性检查）。
- **`hooks.json`**：
  - `PreToolUse`（匹配 `edit_file|write_file`）：检查目标路径若在 `chapters/` 下，立刻跑本地脚本打一次 `pre-ai` 基线快照并缓存 `.novel/cache/last-baseline/<chapterId>.md`（快速放行，`< 150ms`）。
  - `PostToolUse`（匹配 `edit_file|write_file`）：若编辑了章节文件，运行本地 `lint` 脚本，检测到违禁词或高频 AI 味套话时立即注入精简提示。
- **`themes/ink-paper.json`**：面向 Antigravity 界面的宣纸护眼主题（兼容深浅双模式）。
