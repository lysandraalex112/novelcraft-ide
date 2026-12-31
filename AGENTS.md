# AGENTS.md — 墨枢（NovelCraft IDE）工程开发规范

本仓库是面向 **VS Code 与 Antigravity IDE** 的中文长篇小说与考据写作插件套件（TypeScript 全栈 Monorepo）。

## 架构红线（所有修改必须严格遵守）
1. **双通道模型接入与密钥隔离**：既支持免配置复用宿主订阅 Agent（MCP / Skills / Hooks / 原生面板），也支持在标准 VS Code 或独立环境中接入用户自配的兼容模型 API 或受控轻量会话层（如 OpenAI 兼容接口、DeepSeek、Gemini、Claude 等，可利用前缀缓存做低成本后台预测）。所有 API 密钥仅允许存入宿主本地安全存储（`SecretStorage`）或系统环境变量，严禁写入书稿目录、日志或 Git 仓库。
2. **纯文本 1:1 无损同步**：所有小说内容以 Markdown + YAML Frontmatter 落盘；编辑保存不得重排未改动的 Frontmatter，不得产生多余反斜杠转义，保证 Git Diff 极度干净。
3. **中文优先**：所有 UI 文案、Diff 分句/分词（使用内置 `Intl.Segmenter('zh-CN', { granularity: 'word' })`）、字数统计、标点辅助、默认示例书均针对中文长篇创作深度打磨，绝不出现裸露 Git 报错或生硬英文代码术语。
4. **Windows 路径兼容**：所有路径操作必须使用 `node:path` 规范处理，兼容 Windows 反斜杠与 POSIX Git 相对路径（传给 `git show <ref>:<relPath>` 时一律转为 `/`）。

## 工具链与命令
- 包管理器与运行时：`bun`（Node v24 同样可用）。
- 类型检查：`bun run typecheck`
- 单元测试：`bun test`
- 完整构建：`bun run build`

## 代码质量规范
- 全仓库启用 TypeScript `strict: true`，保持极简运行时依赖；禁止随意使用 `any`，跨进程与消息边界使用仓库现有的显式类型守卫（如 `isRecord`、`isViewEvent`）。
- `@novelcraft/core` 必须保持纯 Node.js（零 `vscode` 或浏览器 DOM 依赖），以便同时被 VS Code Extension、MCP Server、Hook 脚本与单元测试复用。
- `@novelcraft/ui` 必须仅通过 `HostBridge` 与宿主通信，严禁直接引用 `node:fs` 或 `vscode` 模块；必须提供完整的浏览器 Mock Bridge 以便独立预览和验证。
- 所有 Git 命令必须以参数数组形式调用（`execFileSync` / `execFile`），严禁拼接 Shell 字符串以防中文路径、空格或注入问题。
