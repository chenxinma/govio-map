# X45 CHANGES

| 文件 | 变更摘要 |
|---|---|
| `src/utils/table-relations.ts` | 新增 `findSourceTableNodeIds`（qualifiedName 全等 → tableName+schema 全等 → 非 strict 变体兜底；qualifiedName 末段/次末段解析兜底缺标注旧节点）与 `planTableSemanticEdgeSync`（对 touched 节点以 `tableSemanticEdgeCandidates` 算期望边，对比既有 sourceTable↔sourceTable 语义边产出 upsert（带 `existingEdgeId` 同向复用）/ removeEdgeIds（关系删除或方向翻转）） |
| `src/store/canvas-store.ts` | 引入上述纯函数；新增 `applyTableRelationKeys`（先清后设关系三键）与 `applyTableSemanticEdgeSync`（按计划新建/更新/删除语义边，样式/id/label 沿用 X10/X13 口径）；`createGovioNode` 顶部拦截 `sourceTableRelations`（刷新既有节点，未匹配不建节点只 warn）与 `sourceTable` 重复创建 upsert（严格匹配，id/position/lineage 不动，fields 非空覆盖，标注标量按事件提供覆盖，关系三键重设，语义边重算）。新建节点路径逐字未改 |
| `src/services/canvas-service.ts` | `CanvasEvent.nodeType` 联合类型加 `"sourceTableRelations"` |
| `server/govio-node-queue.ts` | `GovioNodeType` 联合类型加 `"sourceTableRelations"` |
| `server/extensions/govio-canvas.ts` | 新增工具 `govio_refresh_source_table_relations`（`tables: Array<{qualifiedName?, tableName?, schema?}>` minItems 1；逐表 `resolveTableRelations` 后推 `sourceTableRelations` 事件；回执逐表 relations N (graph) / none (degraded: ...) / none） |
| `tests/integration/table-relation-refresh.test.ts` | 新增 9 例：degraded 4 节点→刷新补 3 边；upsert id/fields/关系刷新与边幂等；关系删除收敛；未匹配不建节点；`findSourceTableNodeIds` strict/非 strict 匹配；边同步计划复用 existingEdgeId；刷新工具事件/回执/降级/跳过；「建节点→刷新事件经 WS JSON 往返→3 边」端到端 |
| `docs/specs/02-nodes.md` | SourceTable 创建来源补 upsert 与刷新工具 |
| `docs/specs/05-store.md` | `createGovioNode` 流程补步骤 0（X45 两个增量入口与边同步取舍）；`hydrateSession` 段落更新「历史节点无表间边」的补齐方式与收敛口径 |
| `docs/specs/06-backend.md` | GovioNodeType 列表、事件字段表（sourceTableRelations）、新增工具 `govio_refresh_source_table_relations` 章节 |
| `docs/specs/09-frontend-services.md` | CanvasEvent.nodeType 联合类型同步 |
| `.pi/APPEND_SYSTEM.md` | 「画布展示」补 sourceTable 表关系刷新纪律（relations none/degraded 后导入关系 → 用刷新工具，不重复建节点） |
| `docs/task-plan.json` | X45 置 in_progress + history（立项/开启）；同步 verificationBaseline（integration 41·593→42·602，updatedAt 刷新） |
| `docs/tasks/X45-source-table-relation-refresh/{design.md,CHANGES.md,verification.md}` | 三件套落盘 |

## 评审处置（PR #80 review）

| 项 | 文件 | 变更摘要 |
|---|---|---|
| M1 | `src/utils/table-relations.ts` | `planTableSemanticEdgeSync` 的 `existingByPair` 只收「至少一端在 touched 里」的边（不再误删无关表间边，多表逐事件刷新不再只剩最后一张表的边） |
| L1 | `src/utils/table-relations.ts` | strict 匹配 byName 命中 >1 且节点间 schema 不一致（含一方缺失）→ 返回 `[]` 放弃匹配走新建 |
| I1 | `src/store/canvas-store.ts` | `applyTableRelationKeys`：degraded 且无关系时，若旧节点有 graph 来源非空关系则保留旧关系 + 仅叠加 error；ok 空结果才清空 |
| 测试 | `tests/integration/table-relation-refresh.test.ts` | +4 例：M1 子集刷新保边 / M1 多表连续刷新 3 边稳定 / L1 strict 跨 schema 多命中走新建 / I1 degraded 保留 + ok 清空 |
| 文档 | `docs/tasks/.../design.md`、`docs/specs/05-store.md` | 补评审处置记录与 store 流程口径；verificationBaseline integration 42·602 → 42·606 |
