# Store 状态管理

## 概述

使用 Zustand 5 管理 Canvas 画布状态，通过 `persist` 中间件持久化到 localStorage。

## 文件

| 文件 | 职责 |
|------|------|
| `src/store/canvas-store.ts` | Canvas 状态 Store |
| `src/services/mock-ai.ts` | 节点 ID 生成器 |

## CanvasStore 状态

| 字段 | 类型 | 说明 |
|------|------|------|
| nodes | Node[] | ReactFlow 节点列表 |
| edges | Edge[] | ReactFlow 边列表 |
| previewPanels | PreviewPanel[] | 打开的预览浮窗 |
| referencedNodes | ReferencedNode[] | 当前引用的节点列表 |
| rerunningNodeIds | string[] | 正在复跑的节点 ID（临时态，不持久化） |
| rerunErrors | Record<string, string> | 复跑请求本身失败的原因（临时态，不持久化） |

## ReactFlow 集成

| 方法 | 说明 |
|------|------|
| onNodesChange | 应用节点变更（拖拽、选择等） |
| onEdgesChange | 应用边变更 |
| onConnect | 新建连线（addEdge） |

## 节点操作

### addSourceTableToCanvas(tableName)

从 `MOCK_TABLES` 查找表定义，创建 sourceTable 节点。重复添加同一表会被忽略。

流程：
1. 检查画布是否已有同 tableName 的 sourceTable 节点
2. 生成 ID: `nextId('src')` (如 src-1, src-2)
3. 调用 `positionNewNode()` 计算位置
4. 设置 `sourcePosition: Right, targetPosition: Left`

### createGovioNode(event: CanvasEvent)

核心节点创建方法，处理所有 5 种节点类型（含 chart）。

流程：
0. X45 增量入口（在分配 nodeId 之前拦下，不新建节点、不定位）：
   - `nodeType === "sourceTableRelations"`：按 `qualifiedName` 归一全等优先 / `tableName`（+schema）定位既有
     sourceTable 节点（未命中才退回变体兜底，见 `src/utils/table-relations.ts` 的 `findSourceTableNodeIds`），
     重建关系三键（`tableRelations` / `tableRelationsSource` / `tableRelationsError`，先清后按事件重设；
     **X45 评审 I1 保守保留**：事件带 `tableRelationsError` 且无任何关系时，若旧节点仅 `graph` 来源的非空关系
     则保留旧关系与来源、仅叠加 error 留痕，避免瞬时降级清掉好关系），
     再用 `planTableSemanticEdgeSync` 重算 touched 节点的表间语义边（新增/更新/移除；
     **只动「至少一端为 touched」的边**，不删与本次刷新无关的表间边）；
     找不到任何匹配节点时 `console.warn` 后忽略（**不建节点**）
   - `nodeType === "sourceTable"` 且严格匹配到既有节点（`qualifiedName` 归一全等优先；仅兜底缺 qualifiedName
     的旧节点 tableName 全等；**不做变体兜底**避免同名跨库误合并；同名多命中且节点间 schema 不一致时返回空
     放弃匹配走新建）：**upsert**——节点 id / position / lineage
     不动，`fields` 非空才覆盖，标注标量仅事件提供时覆盖，关系三键按事件重设（`tableRelationsError` 随之自动
     清除或更新），并重算该节点的表间语义边（不重复建边）
1. 生成 ID: `nextId('gov')` (如 gov-1, gov-2)
2. 根据 `event.nodeType` 创建对应 Node 对象
3. DataFrame 去重：按 dfName 检查画布是否已有同名节点，已有时仅补建连线
4. 自动创建连线：
   - 从 `event.referencedNodes` 中的 nodeId 查找画布节点，创建 source->target 边
   - 所有节点类型均匹配 `sourceRefs.label` 到画布节点（按 title/tableName/dfName 匹配）
   - 语义血缘边（T2.2 口径沿袭）：新 sqlQuery 的 `semanticRefs` 与既有 sqlQuery 节点的
     `semanticRefs` 有交集（按 `entityType:id` 判等）时，旧→新连一条 `lineageKind:"semantic"` 边
   - 表间语义血缘边（X10）：新 sourceTable 节点的 `tableRelations` 与既有 sourceTable 节点
     **双向匹配**（①新节点关系指向既有节点 → 边 新→既有；②既有节点关系指向新节点 →
     边 既有→新，星型模型里 dim 表可能后上画布）；匹配键由 `src/utils/table-relations.ts`
     的 `tableSemanticEdgeCandidates()` 给出，容忍三段式/两段式/裸表名差异（点号后缀变体
     集合，大小写归一）；同一对节点只保留一条（无向去重，①优先于②），自环与非法关系
     元素丢弃，关系目标不在画布上则不建边也不报错。
     候选自 X13 起携带命中的关系原文（`TableSemanticEdgeCandidate.relations?: TableRelation[]`，
     加法可选键，同节点对同方向的多条关系并入同一条边）：建边时写入 `edge.data.tableRelations`
     并设 `edge.label = relationEdgeLabel(relations)`（唯一取值来源 `src/utils/table-relations-ui.ts`）；
     `data.lineageKind`、`type`/`style`/`animated`/语义 Handle 仍全部由 `lineageEdge` 工厂派生，
     关系缺失（历史边、sqlQuery 口径沿袭边）时不写这两个键
5. 边样式：数据血缘 `smoothstep`, `animated: true`, `stroke: #1db954`, `strokeWidth: 2`；
   语义血缘（含表间边）样式全量取 `lineageEdgeAppearance('semantic')`（紫虚线、不流动），
   edge id 加 `-sem` 后缀防与数据血缘边冲突（两类边可并存）
6. 调用 `positionNewNode()` 计算位置（只吃本次新建的边）

### createManualSQLNode()

创建空白 SQL 节点（sql='', outputColumns=[]），ID 前缀 'sql'。

### deleteNodes(nodeIds)

删除节点及其关联资源：
- 过滤掉指定节点
- 过滤掉连接到这些节点的边
- 关闭关联的预览面板
- 移除关联的引用

### updateNodeData(nodeId, data)

部分更新节点 data 字段（浅合并）。

### clearCanvas()

重置 nodes, edges, previewPanels, referencedNodes, rerunningNodeIds, rerunErrors 为空。

## 预览面板操作

| 方法 | 说明 |
|------|------|
| openPreviewPanel(nodeId) | 创建浮窗，从后端获取 parquet 数据 |
| closePreviewPanel(panelId) | 关闭浮窗 |
| movePreviewPanel(panelId, x, y) | 移动浮窗位置 |
| updatePreviewPanelData(panelId, previewData) | 更新预览数据（fetch 完成后调用） |

### openPreviewPanel 流程

1. 检查是否已有该节点的浮窗
2. 创建 PreviewPanel 对象，位置按已有浮窗数量偏移
3. 发起 `GET /api/preview?df={dfName}&rows=50`
4. 请求成功后调用 `updatePreviewPanelData()`

## 复跑操作（Phase 1 KR2）

### rerunDataFrame(nodeId): Promise<void>

一键复跑：后端按该节点固化的 Manifest 重跑 SQL，对比行数/校验和后返回复跑记录。

流程：
1. 同一节点已在 `rerunningNodeIds` 中则直接返回（按钮禁用 + 这里再兜一层，不并发）
2. `POST http://localhost:{port+1}/api/rerun-dataframe`，请求体**只有 `{ nodeId }`**——复跑用的 SQL/数据源由服务端从 canvas sidecar 里固化的 Manifest 读取，前端不上传任何当前输入
3. 成功：用 `withRerunRecord()`（`src/utils/rerun.ts`）把记录写回 `node.data.rerunHistory`；一致时同时刷新 `manifest.executedAt`，漂移时原 Manifest 原样保留
4. 失败（后端未启动 / sidecar 里找不到节点）：只写临时态 `rerunErrors[nodeId]`，不污染留痕
5. finally 从 `rerunningNodeIds` 移除该节点

写入 `node.data` 后会触发 `useChat` 的 canvas 快照防抖（1s），复跑记录随之落入 canvas sidecar。

## 引用管理

| 方法 | 说明 |
|------|------|
| addReference(nodeId) | 添加引用，不同类型提取不同 data（SQL/sql, DataFrame/dfName, SourceTable/JSON） |
| removeReference(nodeId) | 移除引用 |
| clearReferences() | 清空所有引用（发送消息后调用） |

addReference 提取的 data：
- sqlQuery: `data.sql`
- dataFrame: `data.dfName`
- sourceTable: `JSON.stringify({full_table_name, fields})`

## 画布订阅

### subscribeToCanvas()

订阅 CanvasService WebSocket，接收 `govio_node_create` 事件，调用 `createGovioNode()`。

### restoreCanvas(dataframes)

从后端 DataFrame 列表恢复节点。对比已有 DataFrame 节点的 dfName，仅创建缺失的。

## 持久化

- 存储键: `govio-canvas-state`
- 持久化字段: nodes, edges, referencedNodes
- 不持久化: previewPanels（每次重新打开）、rerunningNodeIds / rerunErrors（复跑临时态，刷新后不会残留「复跑中」）
- 节点级留痕（`node.data.manifest`、`node.data.rerunHistory`）随 nodes 一起持久化，并由 `canvas_save` 写入服务端 canvas sidecar
- 恢复时调用 `syncCountersFromNodes(nodes)` 同步 ID 计数器

## 会话画布恢复

### hydrateSession(nodes, edges)

服务端推送 `canvas_restore` 时调用。用 sidecar 快照替换当前画布状态，清空 previewPanels 和 referencedNodes，同步 ID 计数器。

**不重算边**（X10 明确取舍）：表间语义边在节点落地时一次性建出并随快照持久化，恢复时原样
使用——既避免重复建边，也尊重用户手动删边的结果（删掉的表间边不会在恢复时复活）。代价：
本功能上线前的历史会话（节点无 `tableRelations`）恢复后仍无表间边；但 X45 起可用
`govio_refresh_source_table_relations` 工具（或对同 `qualifiedName` 重调 `govio_create_source_table`
走 upsert）在运行时显式刷新补齐，不需重新拖入表节点。

**X45 边同步补充**：刷新/upsert 的边重算只作用于 touched 节点（不扫全画布，避免复活用户删掉的边）；
关系被删除后对应表间语义边会被移除（仅限两端口均为 sourceTable 且 `lineageKind:'semantic'` 的边，
数据血缘边 / sqlQuery 语义边 / 其它节点对不动）。

## ID 生成 (mock-ai.ts)

```typescript
nextId(prefix: string): string  // "src-1", "gov-3", "sql-2"
syncCountersFromNodes(nodes): void  // 扫描已有节点 ID，重置计数器最大值
```

模块级计数器 `nodeIdCounter`，确保 ID 唯一递增。
