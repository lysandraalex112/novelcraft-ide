# 墨枢 · T2 离线方案包

先读 [第 31 号统一实施方案](docs/31-executable-master-plan.md)，第 06 至 08 节给出施工顺序、文件与发布关卡。[第 30 号](docs/30-intent-and-methodology.md) 只说明证据与试验口径。当前实现进度见第 31 号第 10 节。

## Agent 入口

1. 读取包根 `plan.json`，或用 `node scripts/t2/plan.mts` 从第 31 号重新生成标准输出。首批是 M1a。清单只表示计划，不能代表工程状态。
2. 运行 `node scripts/t2/check.mts --json`。检查退出码并读取 `offline.partialR2` 和 `offline.pendingR2`。离线通过也会返回 `productionVerified: false`。退出码 1 表示检查失败，2 表示可选试验命中停止条件。
3. 到实际仓库施工前先读当前 `AGENTS.md`。这个包没有插件源码，不需要执行历史材料里的命令。

## 用两分钟试一次

1. 可选打开 `docs/31-executable-master-plan.html`。点“核对她何时认出私印”，第 3 章点“保留原句”，手改第 7 章候选，按 Esc 回正文再打开，选择仍在。
2. 选择“只改第 12 章”。前两章变成只读依据。核对之后再确认，只有第 12 章在本页中改变。
3. 重置示例，核对第 3 章。确认之前，模拟第 12 章又被改动。旧确认消失，必须先复核新依据。重复改变依据会再次失效。
4. 重置并点“保留悬念”，不写正文和人物卡。这里没有自动识别、持久化、网络或真实文件写入。刷新清空示例。

## 在完整仓库复验产品

先运行 `bun run build`。`bun scripts/t2/verify-browser.mts` 使用浏览器样书，覆盖对读、公式排版与原码往返、按选段保留试词、冻结工单、撤回与输入法组合事件。追加 `--history-only` 仅运行模拟宿主的撤销路由、回执换版与手改保留检查。`bun scripts/t2/bench-long-book.mts` 使用合成长书。宿主、订阅助手和系统对话框验收另见 `docs/32-t2-handoff.md`。这些脚本不在离线方案包内。

### 预览 27 的双宿主验证

在完整仓库用 `bun run package:preview` 构建扩展预览 27 与配套助手预览 20。准备 Node 24、PowerShell 7.4 以上、已安装的 Chrome 和可由 Node 加载的 Playwright。如依赖装在仓库外，可把 `NC_PLAYWRIGHT` 指向其模块目录。下面的实机命令会建立临时目录、扩展安装位置与合成书柜，校验安装内容，使用本机回环端口 9441、9442。关闭窗口前会检查测试进程的路径、临时配置和未保存标签。截图、摘要与验证记录在 `output/playwright/onboarding-v5/`。测试失败时仅检查这次启动的隔离窗口。

```powershell
node scripts/t2/verify-author-setup.cjs
bun scripts/t2/verify-browser.mts
$ag = 'D:/Antigravity/Antigravity IDE.exe'
./scripts/t2/verify-desktop.ps1 -Antigravity $ag -Compatibility
./scripts/t2/verify-desktop.ps1 -Antigravity $ag
```

可按安装位置指定 `-Code` 和 `-Antigravity`，或用 `-Target vs`、`-Target ag` 单独运行。`-Compatibility` 检查旧档案、设置覆盖和保存撤销。常规模式检查首装、缩放、建书、校对、导入和密码框，默认不调用线上模型。

要控制回执延迟，在另一终端运行 `node scripts/t2/serve-model-fixture.cjs`，需要 OpenSSL，可用 `NC_TEST_OPENSSL` 指定路径。将其打印的临时目录名作为 `-Fixture` 的值追加到常规命令。证书只交给本次启动的测试进程。服务仅接受测试模型及合成请求，按回车停止，20 分钟后自动关闭。用它验证取消测试不外发、连接探测的固定语句、重启、首单授权、后单免弹、在途撤销和回执时的选区。

把同一夹具的临时目录名传给 `./scripts/t2/verify-desktop.ps1 -Antigravity $ag -Migration -Fixture <临时目录名>`，可独立验证原生选择、取消、书稿迁移、编辑采纳与只读核对。VS Code 走仅正文，Antigravity IDE 走正文、设定、大纲和酒馆卡。两端用宿主的简易文件选择器实现 `showOpenDialog`。脚本核对回执时的光标、文件字节、正式卡片和私注排除。目录名由服务随机生成，请勿替换为其他服务。

只有已获授权、具备本机登录的订阅并愿意消耗额度时才追加 `-WithSubscription`。该选项在每个选中的宿主各提交一次合成选段，脚本逐行核对预览内容后发送。另可显式执行 `bun scripts/t2/verify-import-subscription.mts --send-example`，经真实客户端提交一次固定的合成短章，检查返回的建卡草稿与正文隔离。该命令独立于两端窗口。客户端自身仍可能加载全局规则与插件。不要用私人章节或真实接口密钥替换测试数据。

## 复验已安装的配套插件

在已安装配套助手的本机仓库中，构建后执行 `bun scripts/t2/verify-installed.mts`。它先把 `~/.gemini/config/plugins/novelcraft/dist/` 中两个入口与本次构建逐字节比对，发现不同即退出。核对通过才在系统临时目录建合成书，直接用 Node 检查工具清单、8 条 MCP 返回和改前、改后钩子。命令不替换安装文件，不读现有书稿，不需要模型或密钥。输出只含入口摘要、计数与断言结果。

## 复验

在解压后的包根目录，用 Node 24 执行 `node scripts/t2/check.mts`，或用 Bun 1.3 执行 `bun scripts/t2/check.mts`。不安装依赖。记录只含合成素材与明确的行为断言。命令不访问作者目录和模型。

- `review.mts` 与网页共用单章内存模型，`r2-cases.json` 保存 R2 的二十条情境。二十条均有离线断言。没有真实保存、撤销、输入法与崩溃恢复结论。
- `pause-cases.json` 从 T1 的十三个时点提取事件类别与停顿，改用 T2 资格标签。`intent.mts` 不向网络发送任何记录。
- `score.mts` 支持可选的匿名配对表，格式与退出码见第 30 号。未提供数据时只测评分器。离线包不会运行真实模型试验。完整仓库的单独实测记录见施工交接。
- 这是便于评审的只读交付包。完整仓库中的 `bun run plan:pack` 才负责严格类型检查、重建网页和打包。包内无需扩展工程即可运行离线断言。
