# X46 变更清单

## 生产实现

| 文件 | 变更摘要 |
| --- | --- |
| `server/extensions/govio-canvas.ts` | 删除注释版 release 函数、无效 sourceName 注释与 `extractAssistantText` 单行透传；`message_end` 直接调用既有文本提取；保留 `release` 由 CLI 执行且不建画布节点的语义；第二轮新增 `textToolResult`，六种工具文本回执形状不变 |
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

### 第二轮深化

| 文件 | 变更摘要 |
| --- | --- |
| `server/security.ts` | 新增有界 `readJsonBody` 与 `sendJson`；保留错误原文、流式限长、destroy 与响应附加头顺序 |
| `server/bundle-api.ts` | 删除本地 body 读取，调用共享读取器并显式保留 8KB、空体 `{}`、小写超限错误；JSON 响应写出走 `sendJson` |
| `server/parquet-api.ts` | 删除本地 body 读取，显式保留 2MB、空体非法 JSON、大写超限错误；请求级 `send` 收敛 15 处 JSON 响应写出，preview 成功路径保持 Content-Length/responded 防线 |
| `server/share-api.ts` | 删除本地 body 读取，显式保留 1MB、空体 `{}`、大写超限错误；普通与 ETag JSON 响应共用 `sendJson` |
| `server/backend.ts` | 404 JSON 响应改用 `sendJson`，状态、body 与 Content-Type 不变 |
| `src/store/canvas-store.ts` | sourceRefs 匹配/去重收敛为 `sourceRefEdgeAdditions`，新建与 dup 路径共用；反向补齐与删节点的 unresolved 更新收敛为 `withCurrentUnresolved`；表间语义边构造收敛为 `newTableSemanticEdge`，id/data/label 不变 |

## 测试与记账

| 文件 | 变更摘要 |
| --- | --- |
| `tests/integration/node-appearance.test.ts`（新增） | 2 个 characterization 用例：锁定五类节点颜色、Chat 引用图标/class、未知/缺失类型回退；未改既有测试期望 |
| `tests/integration/request-body.test.ts`（新增） | 15 个 characterization/回归：三路由真实 HTTP 状态与错误、空 body、长度上限、handler destroy 与真实 socket reset、UTF-8 跨 chunk、请求 error 原样传播、`sendJson` 头顺序 |
| `tests/integration/lineage-store.test.ts` | 新增 sourceRefs 重复 label/既有 pair 在新建与 dup 路径均不重复建边的回归，既有期望未改 |
| `docs/task-plan.json` | 新增本任务 X46；两轮完成时置 `done` 并追加 history/updatedAt；按实际新增用例同步 `verificationBaseline.vitest.verify:integration` 为最终 44 文件/624 例；未改 T3.3、T3.4、X24 或归档 |
| `docs/tasks/X46-code-slimming/design.md`（新增） | 架构/入口、真实功能/兼容面/基础设施定量分布、热点与预计削减、两轮实施范围、安全边界与「遗留问题」 |
| `docs/tasks/X46-code-slimming/CHANGES.md`（新增） | 本文件 |
| `docs/tasks/X46-code-slimming/verification.md` | 环境限制、基线、最终回归、UI/API 冒烟与同口径代码量前后对比 |

## 范围外与未改动

- 未改 `package.json`、`package-lock.json`、CI/发布配置、既有测试、任务归档或搁置任务状态。
- 未实施多用户会话隔离/SSO、Docker 服务化、Windows nightly；未 push、开 PR、合并或发布。
- HTTP body 与 JSON 响应重复已在第二轮收敛；真实超限仍保持既有提前断开，未将网络行为修复混入本次精简。
