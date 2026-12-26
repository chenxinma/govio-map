# X45 画布表关系刷新通道：sourceTable upsert + 关系重算补边

## 背景与问题

会话取证（`docs/task-plan.json` X45 note / .govio 会话 01a2b23c）：agent 先用
`govio_create_source_table` 建了 4 个 chocolate `sourceTable` 节点（当时图谱还没有
`RELATES_TO`，节点 `tableRelations` 为空并带 `tableRelationsError` degraded 留痕），
之后才 `govio-cli meta rel` + `meta graph` 导入关系。结果：

1. `resolveTableRelations` 只在节点**创建那一刻**执行，既有节点不会自动补关系；
2. `canvas-store.createGovioNode` 对 `sourceTable` 无去重（只有 `dataFrame` 按 dfName 去重），
   重调 `govio_create_source_table` 会产生重复节点；
3. 表间语义边只在「新 sourceTable 入画布」时由 `tableSemanticEdgeCandidates` 算一次，
   没有 reconcile / 刷新入口。

agent 因此翻了 7 次源码确认「没有刷新路径」，最后只能让用户删节点重建。本轮补齐通道。

## 方案

### 1. 纯函数层（`src/utils/table-relations.ts`，无 ReactFlow 依赖、node 环境可单测）

- `findSourceTableNodeIds(nodes, ref, { strict })`：按表标识定位已有 sourceTable 节点。
  - 有 `qualifiedName` → 归一全等优先；
  - 否则按 `tableName` 归一全等 + schema 兼容（双方都有 schema 时必须相等）；
  - `strict: true`（upsert 用）：有 qualifiedName 时只额外兜底「缺 qualifiedName 的旧节点」按 tableName 全等；
    `strict: false`（refresh 事件用）：全等未命中退回 `sourceTableMatchKeys` 变体交集（与建边同一匹配口径）。
- `planTableSemanticEdgeSync(nodes, edges, touchedNodeIds)`：对每个 touched 节点，以
  `tableSemanticEdgeCandidates(otherNodes, node, [])`（blocked 置空）算出**期望**的节点对与关系；
  与现有「两端口均为 sourceTable 的 `lineageKind:'semantic'` 边」对比：
  - 期望对 + 同方向既有边 → `upsert` 带 `existingEdgeId`（更新而非新建，边 id 不变）；
  - 期望对 + 方向相反/无既有边 → 旧边进 `removeEdgeIds`，新候选无 `existingEdgeId`（新建）；
  - 既有边对应的节点对不再被期望 → 进 `removeEdgeIds`（关系删除后边收敛）。

### 2. store 层（`src/store/canvas-store.ts`）

- `createGovioNode` 顶部拦截两个新入口（不进入「分配 nodeId → 建节点 → 定位」主路径，新建节点路径逐字不改）：
  - `nodeType === "sourceTableRelations"`：按 `findSourceTableNodeIds` 找到既有节点 → 替换关系三键
    （`tableRelations` / `tableRelationsSource` / `tableRelationsError`，先删后按事件重设）→
    `planTableSemanticEdgeSync` 应用边变更（新增/更新/删除）。找不到任何匹配节点时 `console.warn` 并忽略（不建节点）。
  - `nodeType === "sourceTable"` 且命中已有节点 → **upsert**：节点 id / position / lineage 不动，
    `fields` 非空时覆盖，标注标量（title/tableName/database/datasource/datasourceType/schema/qualifiedName）
    仅在事件提供时覆盖（旧事件缺键不删既有值），关系三键按事件重设（`tableRelationsError` 在关系恢复后自动清除）；
    随后同一条 `planTableSemanticEdgeSync` 重算该节点的表间语义边。
- 关系键更新语义：事件 `tableRelations` 非空才写键，`tableRelationsSource` 非空才写键，
  `tableRelationsError` 存在才写键；三者先整体清除 → 图谱恢复 ok 后旧错误留痕不会残留。
- `hydrateSession` 保持「不重算边」取舍（X10 明确）：刷新是显式动作（工具/重复创建），恢复不改历史边。

### 3. 服务端工具（`server/extensions/govio-canvas.ts` + `server/govio-node-queue.ts` + `src/services/canvas-service.ts`）

- 新增 `govio_refresh_source_table_relations` 工具：入参 `tables: Array<{qualifiedName?, tableName?, schema?}>`
  （至少给一个标识，不猜测）；逐表调 `resolveTableRelations({qualifiedName, tableName, schema, runQuery})`
  （不传 fields → 图谱拿不到就如实 none/degraded，不走字段级降级），推
  `{ nodeType: "sourceTableRelations", title, qualifiedName?, tableName?, schema?, tableRelations?, tableRelationsSource?, tableRelationsError? }`；
  回执逐表 `refreshed <label>: relations N (graph|fields)` / `none (degraded: ...)` / `none`。
- `GovioNodeType` / `CanvasEvent.nodeType` 联合类型加 `"sourceTableRelations"`；WS 广播沿用
  `{type:"govio_node_create", ...event}` 不变。

### 4. 取舍与遗留

- **不新增 WS 消息类型**：刷新复用 `govio_node_create` 通道 + 新 nodeType，ws-handler / canvas-service 零改动。
- **关系重算只作用于 touched 节点**：不做全画布重算（避免复活用户手动删掉的边——与新节点创建路径的
  「删边不复活」取舍一致；`hydrateSession` 仍不重算）。
- **关系删除收敛**：仅删除「两端口均为 sourceTable 且 `lineageKind:'semantic'`」且节点对不再被期望的边。
  sQLQuery↔sqlQuery 语义边、数据血缘边、非 sourceTable 端点的边一律不动。
- 节点匹配歧义：refresh 事件按 `qualifiedName` 全等优先，未命中才退回变体；同名跨数据源且变体相交时
  会同时刷新多个节点（与建边变体匹配同源的已知局限，记入遗留）。
- 遗留：多段（>3 段）qualifiedName / 大小写敏感数据源的变体匹配风险；节点历史 `lineage.unresolved`
  不因表间关系刷新重算（表间边不参与 lineage-index）。

## 评审处置（PR #80，2026-12-26）

评审 1 中（M1）+ 1 低（L1）+ 2 信息，全部采纳：

- **M1（部分刷新误删无关边，已修）**：`planTableSemanticEdgeSync` 的 `existingByPair` 只收「至少一端在
  touched 里」的边（`if (!touchedSet.has(e.source) && !touchedSet.has(e.target)) continue;`）。修复前：
  刷新单一表会删除全画布其它表间语义边，工具一次刷 4 表逐事件处理时会只剩最后一张表的边（已实测复现）。
  修复后增补 2 例：刷新子集不动无关边、多表逐事件连续刷新 3 边稳定。
- **L1（strict upsert 模糊多命中，已修）**：`findSourceTableNodeIds` strict 模式下 byName 命中 >1 且
  节点间 schema 不一致（含一方缺失）时返回 `[]`（放弃匹配走新建，不误合并同名跨库）；schema 全一致（历史重复）
  才全量命中做纠正。增补 1 例：只给 tableName + 同名跨 schema → 不覆写既有节点。
- **I1（degraded 瞬时失败丢好关系，已改保守保留）**：`applyTableRelationKeys` 中，事件带
  `tableRelationsError` 且无任何关系（刷新工具不传 fields）时，若旧节点有 `tableRelationsSource === 'graph'`
  的非空关系，则保留旧关系与来源、仅叠加 error 留痕（语义边因此保留）；图谱恢复正常 `ok` 且无关系时才清空。
  增补 1 例：degraded 保留 + 随后 ok 空结果清空。
- **I2（事件粒度/幂等）**：M1 修复后逐事件全量重算计划幂等且无瞬时删边抖动，无需改。
