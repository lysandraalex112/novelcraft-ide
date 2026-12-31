---
name: "墨枢 NovelCraft IDE"
description: "Antigravity IDE 内的中文写作工作区。插件控件采用 Material 3，宿主负责窗口、侧栏、标签页与状态栏。"
---

# 墨枢 0.5.1 界面规范

在 Antigravity IDE 中，作者应能把编辑区放入任意分栏，继续用原有的标签页、文件导航、保存和撤销。浏览器预览的目录与切章控件仅用于模拟宿主。见 [深色实测](../design/screenshots/v0.5.1/ide-writing.png) 和 [浅色实测](../design/screenshots/v0.5.1/light-writing.png)。

## 工作区布局

- 宿主保留活动栏、卷章树、设定与伏笔、面包屑和状态栏。插件仅在章节内部提供工具栏、正文、审稿旁注和按需展开的考据台。默认焦点在写作任务上。
- 章节工具栏高 46 px。左侧组合开关管理行内标识与段落编号，右侧按当前文稿状态展示审稿、对照、源码和排版。次要操作收进更多菜单。
- 审稿前后保持正文左边界和行宽。在宽分栏中为有待审项的章节预留旁注位置，窄分栏改用浮层。考据在底部展开，保留当前段落的阅读上下文。

## Material 3 控件

- 从当前纸面和 IDE 主题生成表面、容器、前景、强调色、轮廓与错误色。颜色角色、悬停和按下状态统一在 [material.css](../packages/ui/src/material.css) 定义。新增控件沿用既有角色，先检查浅色与深色主题。
- 主操作用填充按钮，次操作用文字或图标按钮。开关保留按下态与可读名称，键盘焦点使用 2 px 轮廓。考据标签支持左右方向键及 Home、End。
- 弹窗集中处理需要输入的任务。改稿工单展示原文、意图、上下文数量和可选的复制口令。加载上下文期间禁用提交，收到宿主回执后才提示写入成功。

## 中文正文与标识

人物、门规和伏笔用不同下划线与标号提示，段号位于版心外。删除位置有独立标记及「恢复原文」按钮。标识、旁注、公式显示层均不得改变原始 Markdown。检查步骤见[验收记录](05-0.5.1-acceptance.md)。

---

## 历史探索稿

下文保留早期原型的设计思路。当前开发与验收以上述宿主规则为准。

## Overview

墨枢（NovelCraft IDE）直接对标 **JetBrains IntelliJ IDEA New UI（Islands 岛屿主题）× Linear 级微光硬件质感 × 精品典籍排印美学**，运行于 Google Antigravity IDE 内部：

- **真正的 Islands 岛屿空间架构**：不再是平贴满屏的死板灰砖。深色以极沉静的黑曜石外框（`#111215`）承托彼此留有 `6px–8px` 呼吸间隙的 `10px` 圆角浮岛（左侧卷章岛 `#17181C` + 主编辑岛 `#1C1E22`）；浅色以温润建筑石外框（`#ECECE9`）承托丝绸浅灰侧栏岛（`#F6F6F4`）与纯白棉纸主编辑岛（`#FFFFFF`），每座岛屿自带极克制的 `1px` 顶部微光内描边，瞬间拉出高级桌面原生软件的材质纵深。
- **高级灰温润色温（彻底消除廉价蓝灰与荧光彩虹）**：
  - 暗色模式摒弃冰冷发青的 `#101419` 程序员灰，改用温润平衡的黑曜石炭灰配**象牙暖银正文（`#E6E4DF`）**；
  - 浅色模式摒弃刺眼医院蓝白 `#F8F9FF`，改用**博物馆棉纸白与暖石外框**配**徽墨深炭正文（`#1A1B1E`）**；
  - 全局仅保留**单一克制主色（JetBrains 沉静钴蓝 `#548AF7` / `#2E66D4`）**，所有校勘冲突、AI 味、Diff 增删、伏笔引注均降饱和为**矿物典籍墨色**（赭红、古铜、青瓷、青黛），绝不出现廉价高饱和亮紫/亮青/霓虹红绿。
- **触感微工艺（Tactile Micro-Craft）**：
  - `Alt+Enter` 创作意图浮窗、`Ctrl+K` 微指令条、`Quick Definition` 原典速览卡均采用**磨砂半透黑曜石/云母玻璃（`backdrop-filter: blur(16px)`）+ `1px` 顶缘高光描边 + 多层深邃环境影**；
  - 快捷键徽标（`Alt+Enter`、`Ctrl+K`、`Tab`、`Esc`）采用硬件键帽质感（微弱顶高光 + `1px` 底斜边）；
  - 所有行内学术上标（如 `[↗ 承 ch-001¶1]`、`[§律2.3]`、`[⊢ 伏01]`）严格 **`white-space: nowrap`**，永不跨行折断。
- **无界单画布 × 学术页边校勘**：零硬模式 Tab、居中 `620px` 典籍正文 + `1px` 极淡垂直细线分隔的 `250px` 宽页边校勘栏 + 最右 `10px` 全章校对标尺。

## Colors

严格对齐 JetBrains Islands 与 Linear 的高质感中性灰阶与矿物低饱和语义体系，杜绝高饱和荧光色干扰阅读：

```yaml
colors:
  light:
    # Single Noble Cobalt Accent
    primary: "#2E66D4"
    on-primary: "#FFFFFF"
    primary-container: "#EBF1FC"
    on-primary-container: "#1E4699"
    # Mineral Desaturated Semantics (Archival Ink Feel — NO neon purple/cyan)
    secondary: "#4D5E78"
    on-secondary: "#FFFFFF"
    secondary-container: "#EFF2F7"
    on-secondary-container: "#2C3B52"
    tertiary: "#52638F"
    on-tertiary: "#FFFFFF"
    tertiary-container: "#F0F2F8"
    on-tertiary-container: "#33426B"
    error: "#B53A3A"
    on-error: "#FFFFFF"
    error-container: "#FBF0F0"
    on-error-container: "#8C2626"
    success: "#237048"
    on-success: "#FFFFFF"
    success-container: "#EDF6F1"
    on-success-container: "#175234"
    warning: "#9C6B1F"
    on-warning: "#FFFFFF"
    warning-container: "#FBF5E9"
    on-warning-container: "#754E12"
    # Archival Prose Diff Tokens
    diff-add-bg: "#E9F5EE"
    on-diff-add-bg: "#175234"
    diff-del-bg: "#FAEDED"
    on-diff-del-bg: "#8F2929"
    # Architectural Stone Shell + Crisp Cotton Paper Islands
    background: "#ECECE9"
    on-background: "#1A1B1E"
    surface: "#ECECE9"
    surface-dim: "#E2E2DE"
    surface-bright: "#FFFFFF"
    surface-container-lowest: "#FFFFFF"
    surface-container-low: "#F6F6F4"
    surface-container: "#EFEFED"
    surface-container-high: "#E7E7E3"
    surface-container-highest: "#DFDFDA"
    on-surface: "#1A1B1E"
    surface-variant: "#E6E5E0"
    on-surface-variant: "#63656B"
    outline: "#8C8E94"
    outline-variant: "#E2E1DC"
    inverse-surface: "#1C1E22"
    inverse-on-surface: "#E6E4DF"
    inverse-primary: "#548AF7"
  dark:
    # Single Noble JetBrains Cobalt Accent
    primary: "#548AF7"
    on-primary: "#272727"
    primary-container: "#243452"
    on-primary-container: "#BCD4FF"
    # Mineral Desaturated Semantics (Obsidian Ink — NO rainbow glare)
    secondary: "#94A3BC"
    on-secondary: "#131720"
    secondary-container: "#232833"
    on-secondary-container: "#C2CEE0"
    tertiary: "#8296C9"
    on-tertiary: "#171D2E"
    tertiary-container: "#232736"
    on-tertiary-container: "#BFCBED"
    error: "#D46A6A"
    on-error: "#2E0F0F"
    error-container: "#2E1E20"
    on-error-container: "#E8A5A5"
    success: "#5EA97F"
    on-success: "#0D2417"
    success-container: "#1A2C22"
    on-success-container: "#9FD1B4"
    warning: "#C99D55"
    on-warning: "#2B1F09"
    warning-container: "#2C2519"
    on-warning-container: "#DFC18A"
    # Velvety Low-Glare Prose Diff Tokens
    diff-add-bg: "#1A2E23"
    on-diff-add-bg: "#A3D4B7"
    diff-del-bg: "#311E20"
    on-diff-del-bg: "#E4A3A8"
    # Obsidian Outer Frame (#111215) + Graphite Sidebar Island (#17181C) + Warm Charcoal Editor Island (#1C1E22)
    background: "#111215"
    on-background: "#E6E4DF"
    surface: "#111215"
    surface-dim: "#0E0F12"
    surface-bright: "#2C2F36"
    surface-container-lowest: "#1C1E22"
    surface-container-low: "#17181C"
    surface-container: "#222429"
    surface-container-high: "#282B31"
    surface-container-highest: "#31343C"
    on-surface: "#E6E4DF"
    surface-variant: "#26282E"
    on-surface-variant: "#8D919A"
    outline: "#5D616B"
    outline-variant: "#292C33"
    inverse-surface: "#E6E4DF"
    inverse-on-surface: "#17181C"
    inverse-primary: "#2E66D4"
```

## Typography

三字体典籍与精密工程协同体系：
- **Inter + Noto Sans SC**：UI 控件、侧栏树、页边校勘注，略微收紧字距（`-0.01em`）增强精密感；
- **Noto Serif SC**：章节主标题与中文长篇正文，`16px / 31px`（1.94 倍呼吸行高），`0.025em` 微舒展字距，呈现高级出版物印本感；
- **JetBrains Mono / Source Code Pro**：字数统计、Token 预算、引注编号（`§律2.3`、`ch-001¶1`、`⊢ 伏01`）与硬件键帽快捷键，全部开启 `font-variant-numeric: tabular-nums`。

```yaml
typography:
  headline-lg:
    fontFamily: "Noto Serif SC"
    fontSize: 27px
    fontWeight: 600
    lineHeight: 38px
    letterSpacing: 0.4px
  headline-md:
    fontFamily: "Noto Sans SC"
    fontSize: 16px
    fontWeight: 600
    lineHeight: 24px
    letterSpacing: -0.1px
  title-sm:
    fontFamily: "Noto Sans SC"
    fontSize: 13px
    fontWeight: 500
    lineHeight: 20px
    letterSpacing: -0.1px
  prose-lg:
    fontFamily: "Noto Serif SC"
    fontSize: 16px
    fontWeight: 400
    lineHeight: 31px
    letterSpacing: 0.4px
  body-md:
    fontFamily: "Noto Sans SC"
    fontSize: 13px
    fontWeight: 400
    lineHeight: 20px
    letterSpacing: 0px
  body-sm:
    fontFamily: "Noto Sans SC"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 18px
    letterSpacing: 0px
  label-md:
    fontFamily: "Noto Sans SC"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0px
  label-sm:
    fontFamily: "Noto Sans SC"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 15px
    letterSpacing: 0.1px
  mono-sm:
    fontFamily: "JetBrains Mono"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0px
```

## Layout & Spacing

严格执行 **IntelliJ Islands 外框 + 浮岛架构（1440×900 桌面端）**：
- **最外层画布底框**：暗色 `#111215` / 浅色 `#ECECE9`，工作区四周与各岛屿间保留 **`6px`–`8px` 精致暗渠间隙**。
- **最左 Activity Rail（`44px`）**：静默融于外框，无多余边框，仅激活图标带柔和微光底托。
- **左侧 Sidebar Island（`224px`）**：`10px` 圆角独立岛屿，自带 `1px` 极细高光描边；顶部极简 `卷章 | 设定` 分段切换。
- **中间主 Editor Island（自适应宽）**：`10px` 圆角独立主岛屿，自带 `1px` 细描边与顶部微光内高光；顶部为融入岛屿顶缘的 `36px` 轻胶囊 Tab 条 + `32px` 极静工具栏，主体是居中 `620px` 典籍正文 + 极淡 `1px` 垂直细线 + `250px` 宽页边校勘栏 + 最右 `10px` 校对标尺。
- **底部原生 StatusBar（`26px`）**：静默融于外框底沿，信息极简克制。

```yaml
spacing:
  island-gap: 7px
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 12px
  gutter-lg: 16px
  gutter-xl: 24px
  section: 32px
  prose-gap: 22px
```

## Elevation & Depth

**Islands Specular Rim + Frosted Glass Overlays（岛屿微光描边 + 磨砂玻璃浮层）**：
- 岛屿面板（Sidebar Island、Editor Island）：
  - 暗色：`border: 1px solid rgba(255, 255, 255, 0.065)` + `box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.045), 0 1px 2px rgba(0, 0, 0, 0.25)`；
  - 浅色：`border: 1px solid rgba(26, 27, 30, 0.075)` + `box-shadow: 0 1px 3px rgba(0, 0, 0, 0.035), 0 6px 18px rgba(0, 0, 0, 0.02)`。
- 悬浮交互层（`Alt+Enter` 意图菜单、`Ctrl+K` 行内微指令、`Quick Definition` 原典速览卡）：
  - 暗色：`background: rgba(34, 36, 42, 0.90)` + `backdrop-filter: blur(16px)` + `border: 1px solid rgba(255, 255, 255, 0.11)` + `box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 18px 42px rgba(0, 0, 0, 0.55)`；
  - 浅色：`background: rgba(255, 255, 255, 0.94)` + `backdrop-filter: blur(16px)` + `border: 1px solid rgba(26, 27, 30, 0.10)` + `box-shadow: 0 14px 36px rgba(15, 23, 42, 0.10), 0 2px 6px rgba(15, 23, 42, 0.05)`。
- 键盘键帽（`kbd`）：暗色 `rgba(255,255,255,0.06)` + `border: 1px solid rgba(255,255,255,0.10)` + `box-shadow: inset 0 -1px 0 rgba(0,0,0,0.45)`；浅色 `#F4F4F2` + `border: 1px solid rgba(0,0,0,0.11)` + `box-shadow: inset 0 -1px 0 rgba(0,0,0,0.08)`。
- 主要动作按钮：带 `inset 0 1px 0 rgba(255,255,255,0.18)` 细微顶部光泽，沉静高贵，绝非扁平大色块。

## Shapes

```yaml
rounded:
  xs: 4px
  sm: 6px
  DEFAULT: 8px
  island: 10px
  popover: 12px
  full: 9999px
```

## Motion & Micro-interaction

```yaml
motion:
  state-change:
    duration: 110ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
  popover-enter:
    duration: 160ms
    delay: 0ms
    timingFunction: cubic-bezier(0.16, 1, 0.3, 1)
```

## Voice & Content Strategy

- 全站地道简体中文、学术与工程兼备的克制措辞、零 Emoji、全等宽数字统计（`tabular-nums`）。
- 所有学术交叉引用上标（如 `[↗ 承 ch-001¶1]`、`[§律2.3]`、`[⊢ 伏01]`）必须 `white-space: nowrap` 且字体略轻，保持行流浑然一体。
