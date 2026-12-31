# 墨枢 A1 的单次审阅与授权验证

本目录在 Lean 4.24.0 下独立构建，只用随工具链提供的 Init。模型的单位是同一本书、同一条剧情线上的一次操作和一个明确选段。插件运行时无需 Lean。

## 本地重跑

在仓库根目录运行。预先备好本机 Lean 4.24.0 后，下面的命令可离线执行。单独验算证明只需要 Lake。

```powershell
Push-Location -LiteralPath formal
try { lake build } finally { Pop-Location }
```

有本仓库的 Bun 和 TypeScript 依赖时，可在根目录继续复核公开定理依赖，并将合成动作分别交给 Lean 与现有对读核心。

```powershell
bun formal/check.mts
node packages/vscode-ext/node_modules/typescript/bin/tsc -p formal/tsconfig.json
```

若使用本次工作区的临时免安装版，首条命令改为以下一条即可。脚本包含 Lake 构建，接受含空格和中文的完整或相对可执行文件路径。临时工具不入库，脚本不会下载工具或读取作者书稿。

```powershell
bun formal/check.mts './tmp/a1-lean/lean-4.24.0-windows/bin/lake.exe'
```

本次实跑通过 **27 项公开定理、9 个具体例证、13 条实现对照** 及校验脚本的严格类型检查。公开定理的 `#print axioms` 结果合计只含 Lean 标准的 `propext` 和 `Quot.sound`。无自定义公理、占位证明或原生求值代证。案例输出由运行时求值供 TypeScript 比对，单列为测试。

## 证明了什么

[Model.lean](NovelCraft/Model.lean) 中的 `step` 是唯一事件入口。由宿主标记回执归属与版本，建议只提供内容和引用。到达、预览、采纳、发出编辑分别建模。发出请求记录在 `effects`，与书稿有没有实际变化分开观察。读到成功结果和写前、写后失联也分别建模。

| R2 关注点 | 主要定理 | 所得结论 |
|---|---|---|
| P01、P09 | [read_only_trace、review_only_trace](NovelCraft/Safety.lean)，[quiet_interleaving](NovelCraft/Trace.lean) | 只读审查或预测任务，即使误收采纳与提交事件，也不产生编辑。混入任意数量的回执后，作品、焦点与组词状态同只执行相同作者输入时一致。 |
| P02、P11 | [requires_decision_history](NovelCraft/Trace.lean)，[effect_boundary、exact_edit](NovelCraft/Safety.lean) | 从空白审阅开始发出的每次请求都能追溯到同一回执按序到达、预览、明确采纳。实际变化只替换当前获准区间，前后码元、其他章节、档案和台账保持原值。 |
| P03–P05 | [foreign_receipt、snapshot_drift、unauthorized_citation、new_evidence、evidence_updated、replacement、expired](NovelCraft/Recheck.lean) | 异书、异线、异操作、异通道、选段或材料改变、正文或版本改变、越权引用、相关证据新增或换版、到期均受阻。替换待审回执会清除旧采纳，保留屏幕上原来的候选。 |
| P06、P07 的单次操作 | [withdrawal_is_final、at_most_once、lost_is_not_success](NovelCraft/Safety.lean)，[no_replay_after_typing](NovelCraft/Trace.lean) | 已撤回、已发送或结果未知的操作不再发出第二个编辑。结果未知时不能声称成功。后续手写仍然保留。 |
| P08 的局部撤销、P10、P13 | [close_keeps_choice、keep_later_input](NovelCraft/Recheck.lean)，[reachable_decision、reachable_edit、undo_preserves_input](NovelCraft/Reachability.lean) | 普通返回保留决定。仍有效且有实际改动的建议可达并能应用。重新核对位置后，用新操作还原已改片段会留下作者后来续写的内容。 |

[NovelCraft.lean](NovelCraft.lean) 提供正反例。[check.mts](check.mts) 将生产代码 [beginReading 和 planSafeReadingUndo](../packages/core/src/reading.ts) 的编辑请求与模型逐条比对。样本把“灯灭了。灯灭了。”中的第二句改为“灯又亮了。”，比对是否生成编辑、起止位置及编辑后整段 UTF-16 码元。覆盖合法应用、切线、选段移位、材料撤回、文档版本变化、回执换版、候选被替换、工单撤回、续写后阻断、重新审阅、重复应用、保留新段落的撤销和撤销冲突。测试只构造内存数据，不提交宿主编辑。

## 与产品的对应及边界

- [工单存储](../packages/core/src/taskStore.ts) 管理工单、回执替换、去重和撤回。[对读核心](../packages/core/src/reading.ts) 的 `signedScope`、`unchanged` 和 `prepare` 对应已存范围、当前复核与单次编辑。模型的采纳是作者最终确认的完整候选。允许作者手改时，应绑定手改后的文本。
- [只读核查](../packages/core/src/evidenceAudit.ts) 的 `verifyEvidenceReply` 限制引文与返回格式，[依据回看](../packages/core/src/evidenceReview.ts) 的 `recalledClaims` 重查证据路径及附近材料。模型要求宿主提供完整、已授权且可信的相关证据投影。新增证据定理仅覆盖已进入该投影的材料，不保证检索能发现所有新线索，也不证明引文的语义、时间或因果判断正确。
- 书籍归属、操作标识、单调时间、有效期、唯一定位与真实读数均由宿主负责。模型以值相等代表快照相同，假设每轮操作身份独立。实际使用摘要、版本、路径映射、私注过滤和权限撤回时，需另测宿主是否如实提供这些值。已发送或撤回的状态需跨重启保留。
- [宿主写入](../packages/vscode-ext/src/extension.ts) 从最后核验到 `workspace.applyEdit` 的过程在模型中按一个原子动作处理。多进程竞态、崩溃对账、跨文件部分成功、外部工具直接写入、持久化和真实输入法由实机测试负责。模型证明限定于以上转换规则，有限轨迹对照不能推导全部 TypeScript 路径与之等价。
