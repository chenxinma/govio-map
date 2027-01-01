# X46 变更清单

## 生产实现

| 文件 | 变更摘要 |
| --- | --- |
| `server/extensions/govio-canvas.ts` | 删除注释版 release 函数、无效 sourceName 注释与 `extractAssistantText` 单行透传；`message_end` 直接调用既有文本提取；保留 `release` 由 CLI 执行且不建画布节点的语义 |
| `server/ws-handler.ts` | 将 prompt/steer/followUp 三处完全等价的秘密检测→哈希审计→`secret_redirect` 收敛为 `redirectSecretMessage`；保持调用顺序、kind、提前退出与公开消息不变 |
| `src/utils/layout.ts` | 私有 `findNonOverlappingPosition` 删除未被使用的 `right` 方向分支及参数，保留既有下移避让、50 次尝试与所有调用结果 |
| `server/dataframe-rerun.ts` | `describeDrift` 接收 `compareRerunResult` 已算出的行/列 delta 与 schemaChanged，删除等价重算；漂移三态、中文摘要与基线不完整语义不变 |
| `src/utils/lineage-index.ts` | `upsertLineageNode` 与 `rebuildLineageIndex` 共用私有 `registerNodeLineage`，集中维护 byNode/providers/refOwners 三处投影；unregister、计算方式与幂等不变 |
| `server/storage/canvas-storage.ts` | 删除无调用、非公开源码入口的 `effectiveBackend`；删除远端删除成功路径的 `.then(() => undefined)` 空包装，保留 catch 与日志 |
| `server/storage/local-backend.ts` | 删除无调用、无测试/文档/公开包入口的 `localCanvasFileName` 及其多余 `join` import |
| `server/permission-audit.ts` | 删除无引用的 `PermissionAuditEventType` 类型别名；实际审计联合类型与线格式不变 |
| `src/types/index.ts` | 删除无引用的 `MockResponse`、`MockDataFrameResponse`、`MockReportResponse`；保留仍在使用的 `MockTable` 及全部节点/兼容类型 |
| `src/utils/node-colors.ts`（新增） | 集中五类节点既有 HSL 颜色与 MiniMap 未知类型 `#a7a7a7` 回退 |
| `src/utils/export-report.ts` | 改用共享 `NODE_COLORS`，继续从原路径导出同名符号；HTML 内容与确定性输出不变 |
| `src/components/Canvas/Canvas.tsx` | MiniMap 的五类颜色 switch 改为调用 `nodeColorFor`，已知值与未知类型回退不变 |
| `src/components/Share/ShareView.tsx` | 分享页 MiniMap 同样调用 `nodeColorFor`，只读行为与交互不变 |
| `src/components/Chat/node-appearance.ts`（新增） | 集中 ChatInput/ChatMessage 共用的五类引用图标、文字 class 及未知类型回退 |
| `src/components/Chat/ChatInput.tsx` | 删除本地重复图标/class 映射，改用共享外观函数；按钮、引用、命令与 DOM 结构不变 |
| `src/components/Chat/ChatMessage.tsx` | 同上，保留 SecretRedirectCard 的 Database 图标和全部渲染行为 |

## 测试与记账

| 文件 | 变更摘要 |
| --- | --- |
| `tests/integration/node-appearance.test.ts`（新增） | 2 个 characterization 用例：锁定五类节点颜色、Chat 引用图标/class、未知/缺失类型回退；未改既有测试期望 |
| `docs/task-plan.json` | 新增本任务 X46；完成时置 `done` 并追加 history/updatedAt；按实际新增用例同步 `verificationBaseline.vitest.verify:integration` 为 43 文件/608 例；未改 T3.3、T3.4、X24 或归档 |
| `docs/tasks/X46-code-slimming/design.md`（新增） | 架构/入口、代码量分类、三类候选证据、实施范围、未实施候选与「遗留问题」 |
| `docs/tasks/X46-code-slimming/CHANGES.md`（新增） | 本文件 |
| `docs/tasks/X46-code-slimming/verification.md` | 环境限制、基线、最终回归、UI/API 冒烟与同口径代码量前后对比 |

## 范围外与未改动

- 未改 `package.json`、`package-lock.json`、CI/发布配置、既有测试、任务归档或搁置任务状态。
- 未实施多用户会话隔离/SSO、Docker 服务化、Windows nightly；未 push、开 PR、合并或发布。
- 三份 HTTP body 读取因空 body 与错误文案差异及安全敏感性保留原实现，建议与证据见 `design.md`。
