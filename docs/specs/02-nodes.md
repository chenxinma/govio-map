# Nodes 节点模块

## 概述

节点是画布上的核心可视化单元。共 5 种类型，遵循从左到右的数据血缘方向：`SourceTable -> SQL -> DataFrame -> Report/Chart`。

## 文件结构

| 文件 | 职责 |
|------|------|
| `src/components/Nodes/index.ts` | 节点类型注册表 |
| `src/components/Nodes/SourceTableNode.tsx` | 源表节点 |
| `src/components/Nodes/SQLQueryNode.tsx` | SQL 查询节点 |
| `src/components/Nodes/DataFrameNode.tsx` | DataFrame 节点 |
| `src/components/Nodes/ReportNode.tsx` | 报告节点 |
| `src/components/Nodes/ChartNode.tsx` | Plotly 图表节点 |
| `src/components/Nodes/ChartModal.tsx` | 图表放大弹窗 |
| `src/components/Nodes/ChartErrorBoundary.tsx` | 图表错误边界 |
| `src/components/Nodes/ManifestDetails.tsx` | 分析留痕（Manifest）只读详情面板（Phase 1 KR1） |
| `src/components/Nodes/RerunStatus.tsx` | DataFrame 复跑状态条与复跑记录（Phase 1 KR2） |
| `src/types/index.ts` | 所有节点数据类型定义 |
| `src/types/manifest.ts` | Analysis Manifest 类型（前后端共享） |
| `src/types/rerun.ts` | 复跑记录类型（前后端共享） |
| `src/utils/rerun.ts` | 复跑记录的前端写入规则（追加/封顶/漂移判定，纯函数）+ 结论措辞 `RERUN_OUTCOME_LABELS` |
| `src/utils/manifest-labels.ts` | Manifest 展示措辞（origin / 生成模型），节点详情面板与交付报告共用 |
| `src/hooks/useReadOnlyCanvas.ts` | 只读画布上下文（T3.5）：节点组件据此隐藏一切会产生副作用的操作入口，默认 `false` |

## 节点类型注册

```typescript
const nodeTypes: NodeTypes = {
  sourceTable: SourceTableNode,
  sqlQuery: SQLQueryNode,
  dataFrame: DataFrameNode,
  report: ReportNode,
  chart: ChartNode,
};
```

所有节点使用 `memo()` 包裹，避免不必要的重渲染。

## 节点数据类型

### SourceTableNodeData

| 字段 | 类型 | 说明 |
|------|------|------|
| type | 'sourceTable' | 判别标识 |
| title | string | 显示标题 |
| description? | string | 描述 |
| createdAt | string | 创建时间 ISO |
| tableName | string | 表名 |
| database | string | 数据库名 |
| fields | TableField[] | 字段列表 |
| rowCount? | number | 行数 |
| datasource? | string | 数据源名（observe config.yaml datasources 键，即 `observe load --datasource` 取值），T2.0 |
| datasourceType? | DatasourceType | 数据源类型（duckdb/postgres/mysql/oracle/hive/trino/sqlalchemy-generic/unknown），决定 SQL 表引用段式，T2.0 |
| schema? | string | 所属 schema（取图谱 PhysicalTable.schema），T2.0 |
| qualifiedName? | string | SQL 中应使用的全限定表名（duckdb 三段式 catalog.schema.table 等），T2.0 |
| tableRelations? | TableRelation[] | 表间语义关系（X10）：本表的出向关系，元素为 `{targetTable, relationshipType, description?, sourceColumns?, targetColumns?, targetQualifiedName?}`；`relationshipType` 取图谱原值（如 `many_to_one`），字段降级路径为 `foreign_key`；`targetQualifiedName`（X17 档 A，可选）为图谱 `b.full_table_name` 原值——仅图谱路径给出 target 列的关系携带，字段级降级/缺列行**不建键、禁止猜测**。**X15 起该类型只落盘留痕（sidecar 可追溯），画布与导出报告均不展示** |
| tableRelationsSource? | 'graph' \| 'fields' | 关系来源留痕（X10）：图谱 `RELATES_TO` / 字段级 `references` 降级；仅在 tableRelations 非空时写键 |
| tableRelationsError? | string | 图谱查询降级原因（X10）：仅图谱失败/超时/无可用表键时写键（即使降级路径拿到了关系） |

四个 T2.0 字段全部可选：取值来源分层（图谱 → 数据源声明/config.yaml → 省略，禁止猜测）与各类型 SQL
引用规则见 `docs/specs/11-datasource-schema-conventions.md`；旧节点无这些字段，UI 回退旧显示。

三个 X10 字段同样全部可选，由服务端 `server/table-relations.ts` 在 `govio_create_source_table`
执行时解析（agent 不传、也不得口头复述外键）：图谱不可用时降级到字段级 `references`，两者都
拿不到就**不建键、不建边**。前端据 `tableRelations` 在 sourceTable 之间连紫虚线语义血缘边
（`Edge.data.lineageKind = "semantic"`，样式唯一来源 `src/utils/lineage.ts`）。匹配走 **X17 档 A 三级**
（两个方向同规则，实现 `src/utils/table-relations.ts`）：① 关系带 `targetQualifiedName` 且与既有节点
`qualifiedName` **全等**（两侧 `normalizeTableKey` 去空白+小写归一）→ **命中即止**，该关系不再进变体求交
（同名表跨 catalog/schema 时边只连全限定名一致的那个节点，消 X10 遗留①误配）；② 第①级未命中（关系无
该键、节点无 `qualifiedName`、或全限定名对不上但段数不同本就配不上）→ 退回点号后缀变体集合求交
（容忍三段式/两段式/裸表名差异，既有行为一字不改）；③ 都不中不建边。既有去重（无向 pairKey、
① 优先于 ②、自环丢弃、既有语义边不重建）语义不变。建边规则见 `docs/specs/05-store.md`。

**X13 关系详情出口**：同一份关系数据在 UI 有三处可见——① sourceTable 节点内「表间关系」小节（目标表裸名 +
列映射，缺失的键不渲染，默认 3 条后折叠；**X15.1 起图谱 `description` 不再单独占行，改为随整行 hover 的
`title` 按需查看**，hover 全文 = 目标表全限定名 / 字段关联 / 说明）；② 语义边 `label`
（`源列 → 目标列`，同节点对多条时末尾 `+N`）与 `edge.data.tableRelations`；③ 导出 HTML 报告
（节点卡片关系小节「目标表 / 列映射 / 说明」三列 + 「关系来源」行 + 血缘 SVG 边悬停 `<title>`）。
**X15（用户指令 2026-11-13）：三处出口一律不显示关系类型**——`many_to_one` / `one_to_many` /
`foreign_key` 对看画布的人是噪声，只留**字段关联**（列映射）；类型原值仍随 `node.data.tableRelations` /
`edge.data.tableRelations` 落 canvas sidecar，将来要恢复展示只改展示层，不动数据层与取数层。展示口径唯一来源
`src/utils/table-relations-ui.ts`（纯函数，可在 node 环境单测）：`tableRelationsHint()` 只在
`tableRelationsSource === 'fields'` 或存在 `tableRelationsError` 时给轻提示（沿袭 `caliber.ts` 的「不打扰」纪律，
图谱正常态与无关系态静默），`relationTargetLabel` / `relationColumnView` / `relationRowTitle`（行 hover 全文）/ `relationEdgeLabel` /
`TABLE_RELATIONS_SOURCE_LABELS` 供画布与导出共用，色值不在组件里写死。导出 HTML 是静态交付物（无 hover），
故说明仍作为「说明」列直接呈现。

### SQLQueryNodeData

| 字段 | 类型 | 说明 |
|------|------|------|
| type | 'sqlQuery' | 判别标识 |
| title | string | 显示标题 |
| createdAt | string | 创建时间 |
| sql | string | SQL 语句 |
| outputColumns | string[] | 输出列名 |
| manifest? | AnalysisManifest | 分析留痕：SQL 全文 + 来源（origin/模型/会话/时间），见 `src/types/manifest.ts` |
| semanticRefs? | SemanticRef[] | 语义引用（T2.2 口径溯源）：生成本 SQL 时注入的图谱实体（Metric / Dimension / Col），渲染为「口径」徽标区（见下）；无注入时缺失不写键，见 `src/types/semantic.ts` |

**口径徽标区（X18，PD-1 方案 1）**：`semanticRefs` 里 `code ?? name` 有值的引用，在卡片上渲染成
「口径」小节的徽标——Metric 优先，其后 Dimension、Col，同类型保持注入原序；同一 `entityType:id`
只留一条（与语义血缘边的去重口径一致）。默认前 `MAX_VISIBLE_SEMANTIC_REFS = 3` 条，超出用
「+N more refs」/「Collapse」展开收起（与字段区、表间关系小节同一交互范式）。`code` 与 `name` 都缺的
引用（图谱 `Col` 注入行的常态）**整条跳过**；`semanticRefs` 缺失或全部无短名时**整节不渲染**
（旧节点 / 手动建的 SQL 节点 / 图谱降级都不留空壳行、不出现 `undefined`）。完整信息（类型 / 编码 /
名称 / 图谱 ID）按 X15.1 取舍放 hover `title`，画布上只留短名。展示模型唯一来源
`src/utils/semantic-refs-ui.ts`（纯函数，画布与导出共用），配色走 green-deck token class
（紫 = 语义层，与语义血缘边同色系），组件内不写死色值。与 T2.3 口径冲突警示的分工：警示永远在标题行、
黄色只由 `caliberNodeAppearance`（`src/utils/caliber.ts`）给出，徽标区独立成行、不借警示色，
冲突态下两者互不遮挡。导出 HTML 同步渲染为 sqlQuery 卡片的「口径引用」表（类型 / 编码 / 名称 /
图谱 ID）——静态交付物没有 hover，故直接成列呈现，与表间关系「说明」列同一处理方式。

### DataFrameNodeData

| 字段 | 类型 | 说明 |
|------|------|------|
| type | 'dataFrame' | 判别标识 |
| title | string | 显示标题 |
| createdAt | string | 创建时间 |
| dfName | string | DataFrame 名称 |
| sourceName | string | 数据源名称 |
| totalRows | number | 总行数 |
| totalColumns | number | 总列数 |
| memoryUsage | string | 内存占用（如 "1.2 MB"） |
| columns | DataFrameColumn[] | 列信息（name, nonNull, dtype） |
| previewData | Record<string, unknown>[] | 预览数据行 |
| manifest? | AnalysisManifest | 分析留痕：SQL 全文、数据源、执行时间、行列数与校验和、模型/会话 ID，见 `src/types/manifest.ts` |
| rerunHistory? | RerunRecord[] | 复跑记录：每次一键复跑追加一条（最新在前，上限 20），漂移时保留原 Manifest，见 `src/types/rerun.ts` |

### ReportNodeData

| 字段 | 类型 | 说明 |
|------|------|------|
| type | 'report' | 判别标识 |
| title | string | 显示标题 |
| createdAt | string | 创建时间 |
| reportType | 'diff' / 'correlation' | 报告类型 |
| sourceRefs | { label: string }[] | 数据源引用标签 |
| content | string | Markdown 格式报告内容 |

### 公共辅助类型

```typescript
type TableField = {
  name: string;
  type: string;
  nullable: boolean;
  description?: string;
  isPrimaryKey?: boolean;
  isForeignKey?: boolean;
  references?: { table: string; field: string };
}

type DataFrameColumn = {
  name: string;
  nonNull: number;
  dtype: string;
}

type CanvasNodeData = SourceTableNodeData | SQLQueryNodeData | DataFrameNodeData | ReportNodeData | ChartNodeData;
```

## 节点视觉规范

所有节点共享以下视觉模式：

- 圆角卡片 (`rounded-lg`)，边框 `border-border-default`
- 背景 `bg-bg-card`
- 左侧 3px 彩色边框标识类型
- 底部操作栏：引用按钮 + 删除按钮
- 左侧 Handle (target, Position.Left) + 右侧 Handle (source, Position.Right)
- Handle 颜色：品牌绿 `#3ecf8e`

### 颜色标识

| 类型 | 左边框颜色 | 图标 | MiniMap 颜色 |
|------|-----------|------|-------------|
| SourceTable | node-source (hsl 270, 紫色) | Database | hsl(270, 60%, 60%) |
| SQLQuery | node-sql (hsl 152, 绿色) | - | hsl(152, 58%, 52%) |
| DataFrame | node-df (hsl 25, 橙色) | Table2 | hsl(25, 75%, 55%) |
| Report (diff) | amber-400 (琥珀色) | GitCompare | hsl(270, 60%, 70%) |
| Report (correlation) | violet-400 (紫色) | TrendingUp | hsl(270, 60%, 70%) |
| Chart | node-chart (hsl 200, 蓝色) | BarChart3 | hsl(200, 70%, 55%) |

## SourceTableNode 详情

### 布局

1. **头部**：紫色左边框，Database 图标 + 表名，右侧 datasourceType 徽标（node-source/10 紫底，等宽大写，字段缺失时不渲染），数据库 + 行数（等宽大写 + 1.2px 字距）
2. **全限定名行**（有 qualifiedName 时渲染）：等宽字体展示 SQL 应使用的全限定表名 + 一键复制按钮（复制后短暂显示对勾）；字段缺失时整行不渲染（回退旧显示）
3. **字段列表**：默认显示前 6 个字段，PK/FK 标签，字段名 + 类型；超出可展开/折叠
4. **表间关系小节**（X13，`tableRelations` 非空才渲染，旧节点形状不变不出现空壳）：标题行（Link2 图标 +
   「表间关系」+ 条数）；逐条渲染目标表裸名（`title` 挂全限定名）+ 列映射（`sourceColumns → targetColumns`，
   任一侧缺失只渲染存在的一侧，两侧都缺省略该行）；**X15.1 起 `description` 不再渲染成独立说明行**，
   改为挂到整行的 `title`（`relationRowTitle()`：目标表全限定名 / 字段关联 / 说明，缺项自动省略）；
   **X15 起不再渲染 `relationshipType` 徽标**（只留字段关联，类型原值仍在 `node.data` 里）；默认前 3 条
   （`MAX_VISIBLE_TABLE_RELATIONS`），超出「+N more relations」展开 /「Collapse」收起，与字段区同一交互范式
5. **关系来源轻提示**（X13）：判定与配色唯一来源 `tableRelationsHint()`——字段级降级或图谱查询失败时一行
   警示（warning 黄 + 徽标「字段级关系」/「图谱降级」+ 原因，超 60 字截断、全文放 `title`）；图谱正常态
   与无关系态不渲染（不打扰）
6. **操作栏**：引用按钮 + 删除按钮

### 字段标签

- PK: 绿色背景 (brand/10) + 绿色文字
- FK: 紫色背景 (node-source/10) + 紫色文字

## SQLQueryNode 详情

### 布局

1. **头部**：绿色左边框，标题
2. **SQL 内容区**：
   - **显示模式**：等宽字体，最多 8 行，超出显示 `...`，双击进入编辑
   - **编辑模式**：textarea，自动调整高度（最大 200px），Ctrl+Enter 保存，Escape 取消
   - 空 SQL 显示斜体提示 "双击编辑 SQL"
3. **输出列**：绿色小标签展示 `outputColumns`
4. **操作栏**：引用按钮 + 删除按钮

### 编辑逻辑

- `isEditing` 初始值为 `sql === ''`（空 SQL 自动进入编辑）
- 保存时调用 `canvas-store.updateNodeData(id, { sql: trimmed })`
- `onBlur` 自动保存

## DataFrameNode 详情

### 布局

1. **头部**：橙色左边框，Table2 图标 + dfName（漂移时右侧带「漂移」警告标签，卡片边框转 warning 色），sourceName
2. **df.info() 区域**：行数、列数、内存占用（等宽字体，淡色文字）
3. **列信息表格**：序号、列名、Non-Null 计数、Dtype（dtype 列橙色高亮）
4. **复跑状态条**（`RerunStatus.tsx`）：仅在复跑中/请求失败/已有复跑记录时渲染
5. **详情面板**（`ManifestDetails.tsx`）：点击「详情」展开的只读 Manifest
6. **操作栏**：引用按钮 + 预览按钮 + 详情按钮（有 Manifest 时）+ 复跑按钮（Manifest 固化了 SQL 时）+ 删除按钮

### 预览功能

点击预览按钮调用 `canvas-store.openPreviewPanel(id)`，在画布上弹出 FloatingPreviewPanel 浮窗显示数据。

### 一键复跑与漂移提示（Phase 1 KR2）

点击「复跑」调用 `canvas-store.rerunDataFrame(id)`：后端按节点固化的 Manifest 重跑 SQL 并对比，前端把返回的记录追加到 `node.data.rerunHistory`。

三态展示（`RerunStatus.tsx`，状态条 + 可展开的复跑记录列表）：

| 状态 | 触发条件 | 视觉 |
|------|----------|------|
| 进行中 | `rerunningNodeIds` 含该节点（临时态，不落盘） | Loader2 旋转 + 按钮禁用并显示「复跑中」 |
| 成功（复现一致） | 最近一条记录 `outcome === 'identical'` | 品牌绿 CheckCircle2 + 「复现一致 · 时间 · N 行 × M 列」 |
| 漂移 | 最近一条记录 `outcome === 'drift'` | warning 色 AlertTriangle + 差异摘要，头部「漂移」标签，卡片边框 warning 色 |
| 失败 | 记录 `outcome === 'error'`，或请求本身失败（`rerunErrors[nodeId]`，临时态） | error 色 XCircle + 失败原因 |

规则：
- 一致 → 刷新 `manifest.executedAt`（原始执行时间保留在 `record.before.executedAt`）
- 漂移 → 原 Manifest 与节点展示的行列数**都不改**，只追加记录 + 告警；再次复跑一致后告警自动消除
- 记录随 `node.data` 走 `canvas_save` → canvas sidecar，会话重开后完整恢复

## ReportNode 详情

### 布局

1. **头部**：琥珀色(diff)/紫色(correlation) 左边框，对应图标 + 标题，sourceRef 标签
2. **内容区**：Markdown 解析渲染，最大高度 400px 可滚动
3. **操作栏**：引用按钮 + 删除按钮

### 内置 Markdown 解析器

ReportNode 实现了轻量级 Markdown 解析（`parseMarkdown`），支持：

- `##` / `###` 标题
- `- **bold**: text` 列表项
- `- text` 普通列表项
- `1. text` 有序列表
- `| col | col |` 表格（含分隔行）
- 空行 → 间距

不使用 react-markdown，而是自定义解析以保持卡片内紧凑渲染。

## ChartNode 详情

### 布局

1. **头部**：蓝色左边框，BarChart3 图标 + 标题，sourceDf 标签 + 图表类型标签
2. **图表区域**：260px 高度 Plotly 渲染，点击放大弹出 ChartModal 全屏查看
3. **操作栏**：引用按钮 + 放大按钮 + 删除按钮

### 图表类型

通过 `govio_show_chart` 工具创建，支持以下 Plotly trace 类型：

| Agent 传入类型 | 实际 Plotly 类型 | 说明 |
|---------------|-----------------|------|
| bar | bar | 柱状图 |
| line | scatter (mode=lines+markers) | 折线图 |
| scatter | scatter (mode=markers) | 散点图 |
| pie | pie | 饼图 |
| doughnut | pie (hole=0.6) | 环形图 |
| treemap | treemap | 树状图（服务端从 ObserveStore 解析数据） |

### Treemap 数据解析

treemap trace 使用 `treeDf` 引用 ObserveStore 中的 DataFrame，服务端自动：
1. 通过 `govio-cli observe info --name <treeDf> --rows 2000` 获取数据
2. 调用 `buildTreemapHierarchy()` 按 `groups` 路径聚合 `key` 权重
3. 生成 Plotly 所需的 `ids/labels/parents/values` 层级结构
4. 替换 trace 中的 `treeDf/key/groups` 为内联数据

### 图表布局优化

服务端 `resolveChartConfig` 自动设置紧凑 margin（l:45, r:15, t:25, b:35），适配 420px 宽节点。

### 错误处理

ChartNode 使用 ChartErrorBoundary 包裹，渲染失败时显示 "图表配置错误" 提示。ChartModal 同样有错误边界保护。

## 节点创建来源

| 节点类型 | 创建方式 |
|---------|----------|
| SourceTable | 1. 从 Sidebar 拖拽 2. AI 调用 `govio_create_source_table` 工具（同 `qualifiedName` 重调为 upsert 刷新） 3. AI 调用 `govio_refresh_source_table_relations` 仅刷新既有节点关系（X45） |
| SQLQuery | 1. AI 回复中提取 SQL 代码块 2. 工具栏手动创建 |
| DataFrame | 1. AI 执行 `govio-cli observe load` 后自动创建 2. AI 调用 `govio_show_dataframe` 工具 |
| Report | AI 执行 `govio-cli observe compare/explore` 后自动创建 |
| Chart | AI 调用 `govio_show_chart` 工具 |

## 只读画布：分享活视图的渲染口径（T3.5）

`/share/<token>` 只读页**不另写一套简化卡片**，直接复用本模块的五类节点组件与同一套边渲染
（语义边样式、X13/X15 关系详情、X18 口径徐标、Plotly 懒加载 chunk）——`ShareView` 的
`nodeTypes` 就是 `src/components/Nodes/index.ts` 导出的**同一对象**，所以主画布长什么样，
只读页就长什么样（图表也是真 Plotly，不是文字占位）。

### 只读上下文

五类节点不只是展示，卡片内的按钮会调 store action 或打 HTTP 接口（`/api/preview`、
`/api/rerun-dataframe`、`/api/execute-sql`），而这些接口作用于**服务端当前会话单例**（即分享链接的源实例）。
只读页用 `ReadOnlyCanvasContext`（`src/hooks/useReadOnlyCanvas.ts`）把这些入口关掉：

```tsx
// ShareView：包住 ReactFlow
<ReadOnlyCanvasContext.Provider value={true}> … </ReadOnlyCanvasContext.Provider>
// 节点组件：默认 false ⇒ 主画布零行为变化
const readOnly = useReadOnlyCanvas();
```

| 节点 | 只读态**隐藏**（会产生副作用） | 只读态**保留**（纯本地展示） |
|------|------|------|
| SourceTableNode | 引用、删除（整条操作栏不渲染） | 字段表与展开/收起、全限定名复制、表间关系（X13/X15） |
| SQLQueryNode | 引用、**编辑**（SQLModal 会执行 SQL）、删除、双击就地编辑 | SQL 高亮全文、输出列、口径徐标（X18）与冲突详情（T2.3）、Manifest「详情」 |
| DataFrameNode | 引用、**预览**（`POST /api/preview`）、**复跑**（`POST /api/rerun-dataframe`）、删除 | 列结构表与展开、漂移/复跑历史（RerunStatus）、Manifest「详情」 |
| ReportNode | 引用、删除（整条操作栏不渲染） | Markdown 正文、源引用标签 |
| ChartNode | 引用、删除 | **Plotly 图本体**、放大（ChartModal）、来源 df / 图表类型 |

只读态下操作栏只剩「详情」时仍渲染（Manifest 是交付证据）；一个按钮也不剩时整条栏不渲染，不留空壳。

### 存储隔离（必读）

只读页把远端画布灌进**同一个** `useCanvasStore` 单例，而它与主界面同源共享
`localStorage['govio-canvas-state']`。因此灌数据前**必须**先中和 persist
（`src/components/Share/canvas-persistence.ts`，在任何 `set()` 之前调用），否则远端画布会被写进本机
 localStorage，用户下次打开主界面 rehydrate 成「别人的画布」。同理，远端数据到达前只渲染 loading 态，
绝不渲染 store 在模块导入时从 localStorage rehydrate 出来的本机节点（反向隐私泄露）。
UI 测试（`tests/ui/share-view.test.tsx`）对这两条都有断言。
