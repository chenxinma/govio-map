# X38 CHANGES

分支 `feat/x38-lineage-index`，单 PR 交付。方案与取舍见同目录 `design.md`。

## 新增文件

| 文件 | 内容 |
|---|---|
| `src/utils/lineage-keys.ts`（~190 行） | 零依赖血缘键工具：`df:` / `sql:` 键归一化（引号 / `DF: ` 前缀 / 大小写 / trim）、`normalizeSql`（剥注释 + 折叠空白 + 小写 + 去尾分号）、FNV-1a 哈希、正则兜底引用抽名（含 CTE shadow）。**不导入 `node-sql-parser`**，可被 `canvas-store` 静态引入而不进主 chunk。 |
| `src/utils/sql-refs.ts`（~150 行） | A 通道：`node-sql-parser` 方言依次 `postgresql` → `mysql`，取 `tableList` 抽引用名、递归收集 `with` 数组剔除 CTE 名；方言不支持时回落正则。**只由服务端与测试导入**（构建产物验证：`node-sql-parser` 只出现在既有懒加载 chunk `sql-columns-*.js`）。 |
| `src/utils/lineage-index.ts`（~430 行） | 索引与标定：`NodeLineage` / `LineageRef`、`computeLineage` / `ensureLineage`（basis 指纹失效检测）、`LineageIndex`（providers / refOwners / parents / children / pairs）、`upsertLineageNode` / `unregisterLineageNode` / `rebuildLineageIndex`、`resolveProvider`（唯一命中）/ `consumersOf`（反向补齐）、`planFlowEdges`（前向 + 反向 + 自环/去重/禁环/dismissed 守卫）、`unresolvedRefs`、`assertDirectEvidence`（不传递闸门）。纯函数、零 ReactFlow 依赖。 |
| `tests/integration/lineage-index.test.ts`（26 例） | 引擎：键归一化、parser 主解析/CTE/多语句、四条家族自述、唯一命中、dismissed、幂等、CTE shadow、禁环、**不传递三连 + 闸门**、紫虚线隔离。 |
| `tests/integration/lineage-store.test.ts`（11 例） | store 接线：F1（`sourceDataFrames` 与 SQL 兜底）、F2、F3、F4（含反向）、扇出禁止（场景 A1）、A2 不悬空、dismissed 不复活、紫虚线零回归、`sourceTable→df` 既有通路不变。 |

## 修改文件

| 文件 | 改动摘要 |
|---|---|
| `src/store/canvas-store.ts` | ① 新增 `inferredFlowEdge` / `declaredFlowEdge` / `withDismissedEdges` 三个模块级助手；② `createGovioNode` 的建边段重排为「证据边（F1-F4，索引唯一命中）→ 声明边（仅在无证据入边时）→ `sourceRefs` 存量通路（按 pair 去重）→ 紫虚线两块原样」；③ 节点写回 `data.lineage`（含 `unresolved`）；④ `updateNodeData` 对 `sql/manifest/sourceDf/sourceRefs/dfName` 变更做失效重算，并**只删失去证据的推断边**；⑤ `deleteEdges` / `onEdgesChange` 把被删**推断**边记进消费方 `lineage.dismissed`；⑥ 同 dfName 去重分支补边时跳过 `dismissed` 与已覆盖 pair。 |
| `src/services/canvas-service.ts` | `CanvasEvent` 追加可选 `lineage?: { sqlRefs?: string[] }`（服务端 parser 结果下发）。 |
| `server/govio-node-queue.ts` | `GovioNodeCreateEvent` 同步追加可选 `lineage`（缺失不写键，旧节点形状不变）。 |
| `server/extensions/govio-canvas.ts` | `handleLoadResult` 计算 `sqlRefs = extractSqlRefs(sqlText).names` 并随事件下发（`--memory` 的 stdout `source_tables` 丢失时血缘仍成立）。 |
| `src/types/node-sql-parser.d.ts` | 补 `parse()` 声明（返回 `tableList` / `columnList` / `ast`）；原声明只有 `astify()`。 |
| `scripts/verify-manifest-roundtrip.ts` | 1 项断言**语义更新**：「store 只有 2 节点 0 边」→「2 节点 + 1 条 F4 边（sqlQuery→dataFrame）」，兼作 F4 链路回归；断言总数不变（92）。 |

## 行为变更（有意为之，见 design §9）

1. **扇出消除**：`referencedNodes` 不再给本回合每个新节点建边；仅当新节点**拿不到任何证据入边**时才建声明边（`edge.data.lineage.flow = 'declared'`）。
2. **新增 F4 边**：同源 SQL 的 sqlQuery 与 dataFrame 之间自动出现绿边（`flow:'inferred'`，`evidence[].via = 'sqlEqual'`）。
3. **chart / report 首次获得血缘边**（此前除扇出外零连线）。
4. **节点多一个可选键 `data.lineage`**，随 canvas sidecar / 导出 / bundle 持久化；旧节点与旧 sidecar 完全兼容（读取走 `lineageOf()` 容错，缺失即 null）。

## 明确未改（紫虚线零改动）

`semanticRefs` 口径沿袭边（`canvas-store` 原 `:296` 段）与 `tableRelations` 表间语义边（原 `:318` 段）、
`src/utils/table-relations*.ts`、`lineage.ts` 的 semantic 分支与样式/Handle/`-sem` id、`layout.ts` 的
`alignSemanticPeers` 一字未动；`sourceTable → dataFrame` 的既有声明通路（`referencedNodes` + `sourceRefs`
的 `tableName` 分支）保持原状，不新增证据边。

## 冒烟后续修（同一 PR 追加，commit 见分支 head）

用户真机冒烟（session `2026-12-18T23-02-05-193Z…`）反馈：「比较的 report 有两个上游 label，界面只连了一条」。
排查结论：第二个上游 `comp_no_party_dedup` **从未加载成画布节点**（全仓 `.govio/sessions/*.canvas.json` 零命中），
单边是正确行为；真正需要修的是「界面上看不出来」以及顺带暴露的两处实现瑕疵。

| 文件 | 改动 |
|---|---|
| `src/store/canvas-store.ts`（`updateNodeData`） | 重算后**补建新出现的证据边**（`planFlowEdges`），并在失效重算时**继承 `dismissed`**（此前会因删掉 `data.lineage` 而复活被删的边） |
| `src/components/Nodes/SQLModal.tsx` | `onExecuteSuccess(dfName, sql)` 带上执行的 SQL |
| `src/components/Nodes/SQLQueryNode.tsx` | 移除手搓的 `edge-<sql>-<df>`（无样式/无 `lineageKind`/绕过去重禁环），改为 `commitSQL(executedSql)`，F4 边由 store 建出 |
| `src/components/Nodes/ReportNode.tsx` | 对 `lineage.unresolved` 的上游标签标「·未在画布」+ tooltip（就是冒烟里那条"缺线"的解释） |
| `src/utils/lineage-keys.ts` | 正则兜底不再把函数调用当表名（`read_csv(...)` 误报），加 `(?![\w$.-])(?!\s*\()` 堵正则回溯 |
| `server/parquet-api.ts` | `/api/execute-sql` 同样由服务端 parser 下发 `lineage.sqlRefs`（SQL 编辑器执行的 df 也精确标定） |
| `tests/integration/lineage-store.test.ts` | +2 例：SQL 编辑器乱序（df 先到 / SQL 后写回）仍能连上；`updateNodeData` 不复活 dismissed 边 |
| `tests/ui/report-node-lineage.test.tsx`（新增） | 2 例：未解析上游标「未在画布」；旧节点（无 lineage 键）不加标记 |

门槛复跑：`build` / `lint` / `verify` 全绿；vitest **41·569**、UI **14·118**、脚本断言 **887** 不变。

## PR #70 评审修正（commit 见分支 head）

| 文件 | 改动 |
|---|---|
| `src/utils/lineage-index.ts` | `NodeLineage.sqlRefs?`（持久化服务端 parser 名单）；`ensureLineage` basis 一致时**原样复用**（不再用正则覆盖 refs），basis 变更才重算并丢弃旧 `sqlRefs` |
| `src/utils/lineage-keys.ts` | 正则只保留读侧关键字（`from/join/using`），`INTO/UPDATE` 写入目标不再当上游 |
| `src/utils/sql-refs.ts` | parser 侧按 `tableList` 的 action 过滤写入侧（`insert/update/create/replace`）；CTE 收集深度 12 → 40 |
| `src/store/canvas-store.ts` | 新增 `refreshLineageState()`（updateNodeData 与 dup 路径共用：重算 + 删失去证据的边 + 补建新证据边 + 回写 unresolved）；dup 路径接入索引；反向补边后清消费方 `unresolved`；`deleteNodes` 对称恢复未解析提示 |
| `tests/integration/lineage-store.test.ts` | +4 例：反向补齐清 unresolved / 删上游提示回归 / dup 路径接索引 / sqlRefs 不丢 / 写入目标不产边 |
| `tests/integration/lineage-index.test.ts` | +3 例：parser 与正则的写入侧过滤、`ensureLineage` 复用与丢弃语义 |

门槛复跑：`build` / `lint` / `verify` 全绿；vitest **41·576**、UI **14·118**、脚本断言 **887** 不变。
