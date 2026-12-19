# X38 设计：dataFrame 血缘索引表 + 有向加工流向标定（禁止传递关联）

> 本任务只产出设计，尚未实现。验收契约见 `docs/task-plan.json → crossCutting[] | select(.id=="X38")`。
> 上游：X10/X17（键归一化与唯一命中范式）、X21（`node-sql-parser` 主解析 + 正则兜底管道）、
> T2.2（`lineageKind` 与 `lineageEdge` 唯一工厂）、X13（边侧 UI 的克制结论）。

## 1. 范围（本期做四条家族）

| 家族 | 上游 → 下游 | 状态 |
|---|---|---|
| **F1** | `dataFrame → dataFrame` | 本期做 |
| **F2** | `dataFrame → chart` | 本期做（现存通路缺失，见 §2.2） |
| **F3** | `dataFrame → report` | 本期做 |
| **F4** | `sqlQuery → dataFrame`（归一化 SQL 相等 + `sql:` 身份键） | 本期做（用户 2026-12-18 二次确认纳入） |

**范围外（明确不做，且不做任何改动）**

| 项 | 理由 / 归属 |
|---|---|
| `sourceTable → dataFrame` | 现有声明通路已覆盖（`referencedNodes` + `sourceRefs` label 匹配含 `tableName`），**不重复实现证据推断** |
| 紫虚线 `lineageKind:'semantic'`（`semanticRefs` 口径沿袭 / `tableRelations` 表间语义） | **本期零改动**：建边逻辑、样式、Handle、`-sem` id、去重规则一字不改，也不新增紫色边 |
| 相似度 / 列指纹 / 标题模糊 / 时间邻近 / 传递闭包 | 与「只标加工流向、不过度关联」冲突（§13） |

> 术语对齐：本文档中「绿色边」= `lineageKind:'data'`（`src/utils/lineage.ts:20`，绿色 smoothstep 动画实线）；
> 「紫虚线」= `lineageKind:'semantic'`（`lineage.ts:24`）。本期改动面**只限绿色边**。

**本期唯一的"越界"澄清**：声明引用边（`event.referencedNodes`）的**扇出收窄**（§9）对所有上游节点类型生效，
因为它修的是「引用一个节点 → 本回合每个新节点都连它」这个共同病灶，与「是否新增某类证据边」是两件事。
除此之外，`sourceTable` 作为上游的建边行为**完全不动**；`sqlQuery→dataFrame`（F4）本期**新增证据边**。

> 与草案的差异（实现阶段定稿）：原计划给事件加 `turnId` 做回合分组，**最终未采用** ——
> 「链根」可以等价定义为「本节点拿不到任何证据入边」，因此 R1/R2 退化为一条可判定规则，
> 无需新协议字段（详见 §9.3）。

## 2. 现状缺口（实证）

### 2.1 `dataFrame → dataFrame`（F1）

通路：`observe load --memory` 的 stdout `source_tables` → `manifest.sourceDataFrames` →
`sourceRefs[].label` → `createGovioNode` 里 label 全等匹配（`src/store/canvas-store.ts:262`）。
链路全在「CLI 输出是否完整 + label 是否逐字相等」上，断点：

- `source_tables` 是 **`--memory` 注入的全部 df**，服务端再用 `\b<name>\b` 正则按 SQL 文本过滤
  （`server/extensions/govio-canvas.ts:565`）→ 别名/引号/带点号名会漏（`\b` 对 `"df_x"`、`df_x.y` 边界错乱）
- stdout 被 `jq` / `head` 摘要管道改写时 `source_tables` 整体丢失（BUGFIX-load-parse 同源问题），
  `--memory` 血缘边随之消失
- 匹配键只有 `title` / `dfName` 全等（`:262-270`），大小写/空白/`DF: ` 前缀差异即漏

### 2.2 `dataFrame → chart`（F2）——**完全缺失**

`govio_create_chart` 的 push 只带 `sourceDf`，**根本没有 `sourceRefs`**
（`server/extensions/govio-canvas.ts:783-787`）；`createGovioNode` 的 chart 分支只把 `sourceDf` 写进节点
（`src/store/canvas-store.ts:282`），从不读它建边。结论：**chart 节点除 `referencedNodes` 扇出外不受任何血缘边**。

### 2.3 `dataFrame → report`（F3）

`compare` 用 `--source/--target`、`explore` 用 `--dataframes` 构造 `sourceRefs`
（`govio-canvas.ts:605/632`），走同一个 label 全等匹配。断点：`explore` 降级路径用
`extractExploreSources()` 从**结果里的** `table1/table2` 抽标签（`:497-517`），那是 CLI 侧的
表/df 名，未必与画布上的 `dfName` 逐字相等。

三条家族的正确性依赖都是「字符串恰好相等」，而索引表要做的正是**把这种巧合换成可校验的键匹配**。

## 3. 总览：索引表驱动、两阶段标定

```
节点产生（server 事件流 / 前端手动建 / sidecar 水合 / bundle 导入）
  │
  ├─① ensureLineage(node)            本节点自述：provides[] + refs[]（落 node.data.lineage）
  │
  ├─② LineageIndex.upsert(node)      内存投影：providers / refOwners / pairs（不持久化）
  │
  ├─③ inferFlowEdges(node, index)    两阶段查表（只产出 df→{df,chart,report} 绿边）
  │    ① 前向：node.refs[k] → providers[k]（唯一命中）→ 边 provider → node
  │    ② 反向：node.provides[k] → refOwners[k] → 边 node → consumer
  │
  ├─④ 回合裁决：声明引用边按 R1/R2 收窄（§9），落点由证据链的根决定
  │
  └─⑤ 边台账登记：pair 去重 / 禁自环 / 禁环 / edge.data.lineage.evidence
        ↓ debounce canvas_save（src/hooks/useChat.ts:214）
     canvas sidecar（`<session-file>.canvas.json`）→ canvas_restore 原样恢复，不重算
```

关键点：**③ 里没有任何"打分"步骤**。`providers` 是字典，命中数不是 1 就是不建边；方向由
「谁在查表」决定 —— 查表方永远是消费方。因此「数据加工流向」是查表的副产品，而不是需要推断的量。

## 4. 七条核心不变式（I1-I7）

| 编号 | 不变式 | 落地手段 |
|---|---|---|
| **I1** | 证据只出自**消费方自己的加工描述**（它的 SQL / `manifest` / `sourceDf` / CLI 参数） | `refs` 只由本节点字段派生；不借别的节点的 refs |
| **I2** | 解析必须**唯一命中** | `providers[key].size === 1` 才建边；0 或 ≥2 一律放弃并记诊断 |
| **I3** | 查表**深度恒为 1** | `resolveProvider(key)` 只做 `Map.get`；API 形状不接受 nodeId 入参 |
| **I4** | **不传递** | §7；断言闸门 `assertDirectEvidence` |
| **I5** | 方向恒为 `provider → consumer`，且只允许 F1/F2/F3 三种形状 | 边只由这三条查表路径产生；其它上游类型一律不产边 |
| **I6** | 幂等 | 边 id 确定性（`e-<src>-<tgt>`），同一 pair 只一条；重复 upsert 结果不变 |
| **I7** | 声明不得扇出（**仅约束绿色边**） | 声明边只落在回合证据链的**根**上（§9）；不新增 `semantic` 边；每条 `data` 边都必须过 `assertDirectEvidence` |

## 5. 索引表设计

### 5.1 节点自述 `data.lineage`（持久化，随 sidecar/导出/bundle 走）

```ts
export type LineageVia = 'sql' | 'sourceDfs' | 'sourceDf' | 'sourceRefs';

export interface LineageRef {
  /** 归一化后的引用键（单一命名空间，见 5.3） */
  key: string;
  /** 该引用从哪个字段抽出来的（UI/导出可见，误连排查一眼定位） */
  via: LineageVia;
}

export interface NodeLineage {
  v: 1;
  provides: string[];
  refs: LineageRef[];
  /** 派生依据指纹：SQL 归一化 hash + sourceDf/dfName；与当前内容不一致即失效重算 */
  basis: string;
  /** 有 ref 但 0 命中的键（诊断：引用了未上画布/已删除的 df），缺失不写键 */
  unresolved?: string[];
  /** 用户手工删掉过的推断边（pairKey），重建/复用一律跳过（§8.4） */
  dismissed?: string[];
}
```

- 存放：`node.data.lineage`。五个 NodeData 都有 `[key: string]: unknown`（`src/types/index.ts`），
  **不新增必填字段**，旧节点形状不变；读取走 `lineageOf(node)`（照 `lineageKindOf` 的容错形状）。
- 放节点里而非只放内存：侧车恢复、session bundle 跨实例导入（`server/session-import.ts:405`）时
  索引**零重解析**重建；同时「凭什么连到我」在人看的导出报告里可见。

### 5.2 内存投影 `LineageIndex`（派生，不持久化）

```ts
export interface LineageIndex {
  providers: Map<string, Set<string>>;   // df 键 → 提供该 df 的 dataFrame 节点（唯一命中判定）
  refOwners: Map<string, Set<string>>;   // df 键 → 在自身 refs 里引用它的消费方（反向补齐）
  parents: Map<string, Set<string>>;     // 直接边台账：只用于去重/禁环/诊断，**不用于查找上游**
  children: Map<string, Set<string>>;
  pairs: Set<string>;                    // 无向 pairKey
  byNode: Map<string, NodeLineage>;
}
```

**真源是节点数据**：索引是 `nodes` 的纯投影，`rebuildIndex(nodes)` 在水合 / bundle 导入时重建；
`upsert / unregister` 增量维护（创建、删除、编辑）。索引不落盘 → 不存在「索引与节点漂移」这类 bug。

### 5.3 键空间：两套命名空间（`df:` + `sql:`）

| 键 | 提供方 | 说明 |
|---|---|---|
| `df:<dfName 归一化>` | dataFrame | `dfName` 小写 + trim + 去 `DF: ` 前缀后的对照（历史节点 `title` 与 `dfName` 不一致时以 `dfName` 为准） |
| `sql:<FNV(normalizeSql(sql))>` | sqlQuery | F4 身份键：`sqlQuery.data.sql` 归一化（剥注释/折叠空白/小写/去尾分号）后的哈希；dataFrame 用 `manifest.sql` 算同一哈希作为引用 |
| — | chart / report | **不提供任何键**（终态节点，永不作为上游） |

因为上游只认 dataFrame / sqlQuery，**不再需要** `tab:` 命名空间，也随之省掉：

- ~~datasource 收窄~~（表与 df 不再混在同一键空间里竞争）
- ~~表名点号后缀变体~~（df 名不含点号；`sql:` 也不做 datasource 拼接，否则 `--memory` 的 `datasource:"memory"` 与 assistant-sql 节点的空串会永远对不上）

保留的唯一归一化：去标识符引号（`"x"` / `` `x` `` / `[x]` / `'x'`）+ 小写 + trim。
**CTE shadowing 保留**：`WITH df_x AS (...)` 定义的 `df_x` 不当外部引用（否则会把同名的真 df 连错），
由 `node-sql-parser` AST 区分（§5.4 A 通道），正则兜底通道用「WITH 子句里 `name AS (` 的名字集合」屏蔽。

### 5.4 `refs` 抽取的两条通道（优先级即顺序）

| 通道 | 输入 | 手段 | 覆盖场景 |
|---|---|---|---|
| **A. `sql`** | `node.data.manifest.sql` | `node-sql-parser` AST 的 `tableList` 取标识符 → 归一化 → **只保留能在 `providers` 里命中的**（表名天然落空即丢弃） | 常规 `--memory` 加载（含 stdout 被摘要管道改写、`source_tables` 丢失时） |
| **B. 字段直读** | `manifest.sourceDataFrames[]`（df）、`chart.sourceDf`（chart）、`report.sourceRefs[].label`（report） | 纯字符串归一化，零解析 | CLI 已把参数告诉我们的场景；也是 A 通道全灭时的兜底 |

- **不需要"区分表名与 df 名"的语义判断**：A 通道解析出的一切标识符都直接去 `df:` 字典查，
  查不到就不产键 → 表引用天然不产生任何边，F1-F3 之外的形状**结构上无法出现**。
  （`tab:` 命名空间本期不实现，所以 `sourceTable` 不可能成为本模块的上游。）
- **实现分层**（避免把 `node-sql-parser` 拉进主 chunk）：
  - `src/utils/lineage-keys.ts` —— 零依赖：df/SQL 键归一化 + FNV 哈希 + **正则兜底**抽名；`canvas-store` 静态导入它。
  - `src/utils/sql-refs.ts` —— 静态导入 `node-sql-parser`，`tableList` 主解析 + CTE shadow；**只由服务端与测试导入**。
  - 服务端 `handleLoadResult` 把 `extractSqlRefs(sql)` 的结果随事件下发（`event.lineage.sqlRefs`），
    前端只在事件没带时用正则兜底 → 常规路径全程同步，无异步窗口。
- **解析器复用**：`node-sql-parser` 已是依赖（`package.json:71`），`src/utils/sql-columns.ts` 是
  「parser 主解析 + 正则兜底」的既有范式；本任务按同一范式抽 `src/utils/sql-refs.ts`，**不引入新依赖**。
  `node-sql-parser` 的 d.ts（`src/types/node-sql-parser.d.ts`）补了 `parse()`（返回 `tableList`）——
  原声明只有 `astify()`，无法拿到库自己算好的表引用列表。
- **服务端已在解析**：`server/extensions/govio-canvas.ts` 建节点时手里就有 SQL，A 通道结果随事件下发
  （`event.lineage`，缺失不写键），前端只在事件没带时自己算 → 常规路径全程同步，无异步窗口。

## 6. 边成立条件表

| 消费方 | 证据字段 | ref 键 | provider | 结果边 |
|---|---|---|---|---|
| dataFrame | `manifest.sql` 里命中某 df 的标识符 | `df:*` | dataFrame | dataFrame → dataFrame |
| dataFrame | `manifest.sourceDataFrames[]` | `df:*` | dataFrame | dataFrame → dataFrame |
| **dataFrame** | **`manifest.sql` 归一化哈希 == 某 sqlQuery 的 `sql` 哈希** | **`sql:*`** | **sqlQuery** | **sqlQuery → dataFrame（F4）** |
| chart | `sourceDf` | `df:*` | dataFrame | dataFrame → chart |
| report | `sourceRefs[].label` | `df:*` | dataFrame | dataFrame → report |
| sourceTable | — | — | — | **不产边**（范围外，§1；`tab:` 命名空间不实现） |

同一条 SQL 引用了 3 个 df → 3 条边。入度不靠人为截断，而是靠「证据只有 N 条」；**不允许**为美观砍掉真实引用。

## 7. 不传递：结构上做不了，不是靠自觉

### 7.1 反例（必须不出现的边）

```
画布：df_a ──→ df_b ──→ df_c
```

`df_c` 的 `manifest.sql` 只写 `FROM df_b`，**没有写 df_a**。因此：

- `df_c` 的 `refs = [df:df_b]`，查表唯一命中 `df_b` → 只建 `df_b → df_c`
- **不得**因为「`df_b` 的上游是 `df_a`」就补 `df_a → df_c`：该边要求 `df_c` 自己的 SQL 里出现 `df_a`
- 反向补齐同理：`df_a` 新落地时，`refOwners['df:df_a']` 只含**直接引用它的** `df_b`，不含 `df_c`

链路 `df_a→df_b→df_c` 本身**不是**推理出来的，而是 `df_b`、`df_c` 各自出了一次证据。
"传递"在这里是**自然汇聚**的结果，推理器全程没有传递推导这一步 —— 这是避免过度关联的根本原因。

### 7.2 落地手段（四层）

1. **API 形状**：`resolveProvider(key)` / `consumersOf(key)` 只接受**键**，不接受 nodeId。
   想传递就得先写「从节点找祖先」的函数 —— 而这个函数不存在。
2. **数据结构**：`inferFlowEdges` 的实现里**不出现 `parents`**（parents 只用于去重/禁环/诊断）。
3. **机器闸门**：`assertDirectEvidence(nodes, edges)`（dev + 单测 + `npm run verify`）：对每条推断绿边
   `(s,t)`，要求 `lineageOf(t).refs` 里存在键 `k` 使 `providers[k] === {s}`。`df_a→df_c` 这类必然红。
4. **诊断可见**：`lineage.unresolved` 记「有 ref 但 0 命中」的键（UI/导出显示为「引用了未上画布的对象」），
   使"漏连"可解释，而不需要用模糊匹配去填。

## 8. 边台账与生命周期

### 8.1 边形状

```ts
// lineageEdge('data', {id: `e-${src}-${tgt}`, source, target})   ← 既有唯一工厂 src/utils/lineage.ts:55
edge.data.lineage = {
  flow: 'inferred',                        // 与声明边区分（后者 flow:'declared'）
  evidence: [{ key: 'df:df_sales_clean', via: 'sourceDfs' }],
};
```

样式一律走 `lineageEdge('data')`（绿实线动画），**不新增边类型 / 自定义 edgeTypes**（X13 §3 结论）。

### 8.2 去重与守卫

| 守卫 | 规则 |
|---|---|
| 无向去重 | `pairKey(a,b)`；同一 pair 只一条推断边 |
| 自环 | 丢弃 |
| 禁环 | 加边前对 `(src→tgt)` 做一次可达性 DFS（画布边数 <200，开销可忽略）；成环丢弃并记诊断 |
| 形状守卫 | 只允许 F1/F2/F3；chart/report 永不作为 source；非 dataFrame 上游一律不产边 |
| 声明优先 | 同一 pair 已有 `flow:'declared'` 边时不再加推断边（不重复画两条） |

### 8.3 生命周期

| 时机 | 动作 |
|---|---|
| `createGovioNode`（`src/store/canvas-store.ts:136`） | `ensureLineage` → `index.upsert` → `inferFlowEdges`（前向+反向）→ 声明边裁决（§9）→ `positionNewNode`（`:353`，形状不变） |
| `addSourceTableToCanvas`（`:101`） | **不接入**（sourceTable 非本期上游类型，行为保持现状） |
| `updateNodeData`（`:536`）/ SQL 就地编辑 | `basis` 失效 → 重算本节点 refs → **只删掉失去证据的边，不重建别人的边** |
| `deleteNodes`（`:544`） | `index.unregister`（provides/refOwners/pairs）→ 关联边随既有逻辑删除 |
| sidecar 水合 / bundle 导入 | `rebuildIndex(nodes)`；**不默认跑 reconcile**（避免历史画布突然长边）；一次性 `reconcileFlowEdges` 由显式入口触发 |
| 用户手工删掉推断边 | 把 `pairKey` 写进**消费方节点的** `lineage.dismissed`，重建/复用一律跳过（不加协议字段：`canvas_save` 只带 nodes/edges，见 `src/hooks/useChat.ts:214`） |

### 8.4 与既有 4 条信号的关系

| 类别 | 信号 | 本期处理 |
|---|---|---|
| 产**绿色**边（本期面） | `sourceRefs` / `sourceDataFrames` / `sourceDf`（F1-F3 的现有通路） | 由索引接管为**唯一命中**判定，原 label 全等匹配退役（但对非 df 目标保留，见下） |
| 产**绿色**边（**范围外**） | `referencedNodes` 指向 sourceTable / sqlQuery 的边 | 现有行为不动；仅"扇出收窄"（§9）对所有声明边生效 |
| 产**紫色**边 | `semanticRefs`（口径沿袭）、`tableRelations`（表间语义） | **零改动**：`src/store/canvas-store.ts:296/318` 建边段原文保留 |
| 兼容残留 | `sourceRefs` label 匹配中**指向 sourceTable 的分支**（`"tableName" in d && ...`） | **保留不动**（那是 `sourceTable→dataFrame` 的既有通路，属范围外） |

纪律（防跨类污染）：不得因为「紫色边能表达语义」就把无证据的关联塞进 `semantic`；
不得把紫边触发字段（`semanticRefs` / `tableRelations`）当绿边证据用。

## 9. 回合作用域：声明引用边不得扇出

### 9.1 现行行为与两个病症

`setCurrentReferencedNodes(msg.referencedNodes)`（`server/ws-handler.ts:239`）在 prompt 派发时设值，
`pushGovioNode` 每次入队都把它盖进事件（`server/govio-node-queue.ts:75-80`），前端按
`referencedNodes` 为**每个**新节点建绿边（`src/store/canvas-store.ts:249`）。

| 病症 | 表现 |
|---|---|
| **扇出** | 引用 R 后一回合产出 `df1 → df2 → chart`，除真边外还会多出 `R→df1`、`R→df2`、`R→chart` 三条**假上游**；多轮加载 + 图表时 R 连到十几个节点 |
| **悬空** | 未引用任何节点时，同回合节点之间仅靠 `sourceRefs` 串联，chart 必悬空（§2.2），`--memory` 血缘一旦丢 stdout 就整批散开 |

两者同根：**关联来源只有「事件声明的上下文」，没有「节点自身的加工证据」**。索引补后者，§9 收回前者。

### 9.2 回合作用域的解析：**不需要 `turnId`**（实现阶段定稿简化）

原计划在事件上加 `turnId` + 前端 `turnNodes` 临时态。实现时发现可以**完全省掉**：

> **链根 ⇔ 本节点拿不到任何证据入边。**
> 证明：回合内一切入边都是证据边（声明边只落在链根，不向下传递），因此「无证据入边」与
> 「回合证据链的根」是同一集合。判定只需当前节点的 `refs` 命中情况，不需要跨事件的回合分组。

因此 R1/R2 退化为**一条规则**（§9.3），不新增协议字段、不改 `server/govio-node-queue.ts` 的
`referencedNodes` 生命周期，扇出消除与 A2/B 场景的收益一项不少。

> 实测说明：`clearCurrentReferencedNodes` 位于 prompt 派发的 `.finally()`，其窗口是否覆盖整个回合
> 不影响本判定（只看事件**带没带**引用）。如需在真机上复核引用覆盖范围，属观察项，不阻塞实现。

### 9.3 两条规则（R1/R2）的落地形态

| 规则 | 内容 | 实现 |
|---|---|---|
| **R1 证据优先** | 本节点有证据入边 → **只**产生证据边，不产生任何 `R→node` 声明边 | `hasEvidenceIntoNew = flowCandidates.some(c => c.targetId === nodeId)`，为真则跳过声明块 |
| **R2 只连链根** | 无证据入边 → 按 `referencedNodes` 建**声明边**（`flow:'declared'`） | 同上，为假时才建 |

| 情形 | 结果 |
|---|---|
| `refs` 有唯一命中 | 证据边（绿，`flow:'inferred'`） |
| `refs` 全未命中（且无任何证据入边） | 保留**声明边** `R→node`（保住「引用后能连上」的直觉） |
| 有 refs 但全部未命中且无引用 | 无绿边（上游对象未上画布，记 `unresolved` 留痕） |
| 回合未带引用 | 无声明边，全靠证据（F1-F4 主路） |

**任何时候都不转而新建紫虚线**（紫虚线本期零改动）。

### 9.4 三个实测场景的判定结果

**场景 A1：引用 R + 一回合多个节点**

```
R(df_sales) 被引用；回合产出 df1、df2、chart
证据：df_sales→df1（df1 的 SQL 引用 df_sales）、df1→df2（--memory 引用 df1）、df2→chart（sourceDf）
链根 = df1，但 df1 有 provider 命中 → 不产生声明边
结果：df_sales → df1 → df2 → chart（3 条，全部有直接证据）；R 出度 0，不再扇出
```

若 R 只是"取值范围"而没被任何 df 的 SQL 引用 → 链根（df1）保留 1 条声明边 `R→df1`，不再扇出到 df2/chart。

**场景 A2：无引用 + 多个节点**：全靠 F1/F2/F3 证据 → `df_a→df_b→df_c→chart→report` 完整链。

**场景 B：引用了节点但中途中断，重新提问且未点选引用**

| 后续问法 | 结果 | 判定 |
|---|---|---|
| agent 继续用 `--memory` 引用中断前的 df | 旧 df 是该新 df 的 provider → 证据边自动接上 | 解决（不再依赖点选） |
| agent 从数据源重新取数（不碰旧 df） | 本期不产表→df 证据边；若事件带了 `sourceRefs` 指向表则走既有通路 | 范围外，保持现状（§1） |
| agent 只产出一个无引用的 report | R 不在事件里 → 无声明边 → 悬空 | 符合 I1（无证据不猜），见 §14 遗留 4 |

### 9.5 为什么这是「修」而不是「换口味」

`R→每个新节点` 把**会话上下文**当成**数据血缘**，与「只标加工流向」直接冲突，也与 `data` 边现有语义
（绿实线动画、进导出报告血缘图、复跑溯源）不符。用户框选的意图不丢：以链根那一条绿声明边 + 徽标保留。

## 10. 性能

- `rebuildIndex` O(N·k)，k≈1-2 键/节点（单命名空间，比三命名空间方案更轻）；200 节点 <1ms 量级。
- 新节点标定：前向 `O(|refs|)` + 反向 `O(|provides|)` 次字典查找 → 与画布规模无关。
- 无 O(N·M) 相似度矩阵（相对"打分型"方案最大的工程优势）。
- 禁止在每次 `set` 重建索引：只在 create/delete/edit/hydrate 四个入口增量维护。

## 11. 接线点（已按此实现，行号为实施时位置）

| 文件:行 | 改动 |
|---|---|
| `src/utils/lineage-keys.ts`（新增） | 零依赖：`df:` / `sql:` 键归一化、FNV 哈希、正则兜底抽名、`stripSqlCommentsLite` / `normalizeSql` |
| `src/utils/lineage-index.ts`（新增） | `LineageIndex`（providers / refOwners / parents / pairs）/ `ensureLineage` / `resolveProvider`（唯一命中）/ `planFlowEdges`（前向+反向+守卫）/ `rebuildLineageIndex` / `assertDirectEvidence`；纯函数、零 ReactFlow 依赖 |
| `src/utils/sql-refs.ts`（新增） | A 通道：`node-sql-parser` 的 `tableList` 主解析 + CTE shadow + 正则兜底（**只服务端/测试导入**，避免拉进主 chunk） |
| `src/types/node-sql-parser.d.ts` | 补 `parse()`（返回 `tableList` / `ast`）；原声明只有 `astify()` |
| `src/store/canvas-store.ts`（`createGovioNode`） | 证据边（F1-F4）→ 声明边（R1/R2）→ 既有 `sourceRefs`/紫虚线块的顺序；chart 分支现经 `computeLineage` 读到 `sourceDf`；节点写回 `data.lineage` + `unresolved` |
| `src/store/canvas-store.ts`（`updateNodeData` / `deleteEdges` / `onEdgesChange`） | SQL·Manifest 变更→失效重算并**只删失去证据的推断边**；删推断边→写进消费方 `lineage.dismissed` |
| `src/store/canvas-store.ts`（同 dfName 去重分支） | 补边时跳过 `dismissed` 与已覆盖 pair（防复活 / 重复） |
| `server/extensions/govio-canvas.ts`（`handleLoadResult`） | 事件带 `lineage.sqlRefs = extractSqlRefs(sql).names` |
| `server/govio-node-queue.ts` | `GovioNodeCreateEvent` 追加可选 `lineage` |
| `src/services/canvas-service.ts` | 前端 `CanvasEvent` 同步可选 `lineage` |
| `scripts/verify-manifest-roundtrip.ts` | 原断言「store 只有 2 节点 0 边」改为「2 节点 + 1 条 F4 边」，兼作 F4 链路回归 |

实现取舍（与草案的偏差，已回填本节）：

- **索引不在 store 常驻，改为“每次建节点前重建”**（`rebuildLineageIndex(nodes, edges)`，O(N·k)）：
  正确性优先于微优化 —— 水合 / bundle 导入 / 手工增删都不可能留下陈旧索引，也不会出现
  “索引与节点漂移”这一类 bug。200 节点量级耗时可忽略（单节点建边仍与画布规模无关）。
- **未做 `turnId`**（见 §9.2）：链根判定可等价化为“无证据入边”，省一套协议与临时态。
- **`reconcileFlowEdges` 未单独暴露**：本期入口只有节点创建（含同 dfName 去重分支），
  历史画布的批量补齐属遗留（§14 遗留 2）。

### 不动清单（本期零改动）

| 位置 | 为何不能碰 |
|---|---|
| `canvas-store.ts:296`（`semanticRefs` 口径沿袭边） | 紫虚线建边逻辑 |
| `canvas-store.ts:318`（`tableRelations` 表间语义边） | 紫虚线建边逻辑 |
| `src/utils/table-relations.ts` / `table-relations-ui.ts` / `lineage.ts` 的 semantic 分支 | X10/X13/X17 既有行为与样式唯一来源 |
| 紫虚线样式 / `SEMANTIC_*_HANDLE` / `-sem` id / `alignSemanticPeers` 排版 | 改即回归风险 |
| `canvas-store.ts:101`（`addSourceTableToCanvas`）与 `sourceRefs` 的 `tableName` 分支 | `sourceTable→dataFrame` 既有通路，属范围外 |

## 12. 验证结果（实现后回填；详细命令与输出见同目录 `verification.md`）

- 单测：`tests/integration/lineage-index.test.ts` **26 例**（引擎：键归一化/parser/四条家族与守则/不传递/紫虚线隔离）
  + `tests/integration/lineage-store.test.ts` **13 例**（store 接线：F1-F4 / 扇出禁止 / A2 不悬空 / dismissed /
  updateNodeData 补建证据边 / 零回归）+ `tests/ui/report-node-lineage.test.tsx` **2 例**（上游未在画布提示）
- 闸门：`assertDirectEvidence` 在引擎单测中覆盖「A→B、B→C 不得出现 A→C」与「声明边不受约束」
- 全量：`npm run build` / `npm run lint` / `npm run verify` 全绿；vitest 38·528 → **41·569**（+3 文件 +41 例），
  UI 13·116 → **14·118**，脚本断言 887 不变（`verify-manifest` 的 1 项断言**语义更新**：0 边 → 1 条 F4 边）
- 紫虚线零回归：`verify:semantic-lineage` 54 项逐项绿；新增用例断言绿边不新增 `lineageKind:'semantic'` 边

### 12.1 冒烟后续修（同一 PR 追加）

真机冒烟发现两处需补，均已在同分支修完并加断言：

1. **SQL 编辑器执行路径的 F4 边不可靠**：`/api/execute-sql` 建 df 时 SQL 还没写回节点，旧实现靠
   `SQLQueryNode` 手搓 `edge-<sql>-<df>`（无样式/无 `lineageKind`、绕过去重禁环）。现改为：
   - `SQLModal.onExecuteSuccess(dfName, sql)` 带上执行的 SQL，宿主节点 `commitSQL(sql)` 写回；
   - `updateNodeData` 重算后不仅删失去证据的边，还**补建新出现的证据边**（`planFlowEdges`）；
   - 手搓边彻底移除（如何序反了也不会再出现两条）。
2. **report 双上游标签只连一条的解释**：实测 `comp_no_party_dedup` 从未加载成画布节点（全仓
   `.govio/sessions/*.canvas.json` 零命中），因此单边是**正确行为**；歧义在于界面上看不出来。
   `ReportNode` 现对 `lineage.unresolved` 的标签标注「·未在画布」+ tooltip。
3. 顺带修真：正则兜底把 `read_csv(...)` 等**函数调用**当表名 → 加 `(?![\w$.-])(?!\s*\()` 堵回溯；
   `/api/execute-sql` 也改由服务端 parser 下发 `lineage.sqlRefs`。

## 13. 被否决的方案

| 方案 | 否决理由 |
|---|---|
| `sourceTable→dataFrame` 证据推断（SQL 表标识符 → sourceTable 节点） | 用户明确：该语义关联已有通路，本期不重复实现；且它会把键空间从 1 套扩大到 3 套（`tab:/schema/datasource` 收窄） |
| `sqlQuery→dataFrame`（SQL 归一化相等） | 不在本期三条家族内；登记遗留（§14 遗留 1），避免把"一个更小、可先验证的改动"扩成半个血缘系统 |
| 列指纹 / IDF 余弦 + 阈值 | 相似≠有加工关系（同一份数据的两个副本、巧合同名列都会误连）；绿边会进导出报告血缘图与复跑溯源，误连代价高 |
| 标题/命名/时间邻近弱信号 | 只能排序不能定位上游；`df_sales` 与 `df_sales_top` 前缀相同却可能毫无引用关系 |
| 传递闭包 / 图可达性补边 | 会凭空制造 `df_a→df_c`，直接违反本次要求 |
| 把未验证引用降级为 `semantic`（紫虚线） | 本期明确不动紫虚线：新增紫色边本身就是改它；且「会话上下文」与 `semantic` 现语义不同层 |
| 让 LLM 在 tool call 里声明引用 | 本需求前提就是「不依赖 LLM 声明」；模型漏声明/改名/幻觉已在 label 全等匹配的脆弱性上暴露 |
| 索引持久化成独立文件 | 与节点数据双写必然漂移；索引作为 `nodes` 的纯投影重建更省心 |

## 14. 遗留问题

1. ~~`sqlQuery → dataFrame` 是否另立任务~~ → **本期已纳入（F4）**。待观察项：
   归一化只做剥注释/空白/大小写/尾分号，语义等价但写法不同（别名重命名、列重排）不会命中 —— 宁漏不误。
2. **旧画布（本任务上线前的 sidecar）**（→ 已立项 **X39**）：无 `data.lineage`，需一次性重建（服务端“重新索引”或前端懒加载
   parser + `reconcileFlowEdges`）。本期未暴露入口（避免历史画布突然长边）—— 待产品决定交互位置。
3. **手工编辑 SQL 的节点**：`updateNodeData` 会立即失效重算（零依赖正则通道），但正则抽名比 parser 保守；
   下次节点创建时若带上 `event.lineage.sqlRefs` 才会升到 parser 精度。不影响正确性（只影响边境覆盖面）。
4. **完全无证据的 report/结论节点**：无 refs 且回合无引用时仍会悬空（符合 I1）。要兜住只能做
   「回合分组 / 虚拟节点」，属产品级决策，不在本期。
5. **`explore` 降级路径的标签质量**（→ 已立项 **X41**）：`extractExploreSources()` 从 CLI **结果**里抽 `table1/table2`，
   与画布 `dfName` 未必一致 → 那些 report 可能拿不到边。修法在服务端（把 `--dataframes` 参数透传成
   `sourceRefs`，`govio-canvas.ts` 已有参数分支），可作为小修补，不在本期。
6. ~~**归一化管道同源**~~（已确认只有一份实现，伪遗留，关闭）：服务端与前端共用 `src/utils/sql-refs.ts` / `lineage-keys.ts`（前者只服务端导入）；
   实现时确认只有一份实现（无本地分叉）。
7. **同一 dfName 在画布上出现两个节点**（历史遗留/bundle 合并）：该 df 的所有引用变成歧义 → 不建边。
   宁可漏连；是否需要 UI 提示「df 键冲突」待定。
8. ~~`turnId` 协议~~ → **未采用**（§9.2）：链根 ⇔ 无证据入边，无需回合分组。
9. **扇出修正的视觉变化**：`R→df2`/`R→chart` 会消失（信息以链根那一条绿声明边 + 徽标保留）。
   本期按默认口径上线，未留过渡开关。
10. **导出报告尚未展示 `evidence`**（→ 已立项 **X40**）：边已带 `edge.data.lineage.evidence`（key + via），但导出 HTML 的
    血缘图与附录 A 还没渲染“凭什么连这条”；属展示层小修补，不在本期。
11. **`assertDirectEvidence` 只进单测，未进 `npm run verify` 脚本链**（→ 已立项 **X39**）：本期用 vitest 断言扣住；
    若要变成 CI 脚本门禁，需新增 `verify:lineage` 并同步 `verificationBaseline`（本期未动脚本数）。

## 15. 实施拆分（实际交付：单 PR）

| 步骤 | 内容 | 状态 |
|---|---|---|
| S1 | `src/utils/lineage-keys.ts`（零依赖归一化/哈希/正则）+ `src/utils/sql-refs.ts`（parser 主解析）+ 单测 | ✅ 已完成 |
| S2 | `src/utils/lineage-index.ts`（索引 + planFlowEdges + assertDirectEvidence）+ 引擎单测 26 例 | ✅ 已完成 |
| S3 | 接线 `canvas-store`：F1-F4 四处消费方 + 反向补齐 + 禁环 + dismissed + updateNodeData 失效 | ✅ 已完成（store 单测 11 例） |
| S3b | 回合作用域：**简化为无证据入边判定**（未引入 `turnId`），扇出禁止实测 | ✅ 已完成 |
| S4 | 服务端 `event.lineage.sqlRefs` 下发（`handleLoadResult`）+ d.ts 补 `parse()` | ✅ 已完成 |
| S5 | `assertDirectEvidence` 进 verify 脚本链 / 导出报告展示 evidence | ⏭ 遗留（§14 遗留 10/11） |

## 16. PR #70 评审修正（逐条处置）

评审（`chenxinma` 2026-12-19T01:58Z，COMMENTED）提出 3 条「需要修」+ 2 条行为确认 + 3 条低风险。处置如下。

### 16.1 已修

| # | 评审项 | 根因 | 修法 |
|---|---|---|---|
| 1 | `unresolved` 只在自身创建/更新时写，**反向补边后不清** → report 有连线却仍显示「·未在画布」 | 只写当前节点，`planFlowEdges` 的**反向**候选（新节点作为 provider）不回写消费方 | `createGovioNode` 末尾对 `flowCandidates` 里 `targetId !== newNodeId` 的消费方重算 `unresolved`（为空则删键）；`deleteNodes` 对称处理（删上游 df 后提示重新出现） |
| 2 | 同 dfName 重跑（**dup 路径**）没接进索引 → 「restore 后重跑」F1/F4 不生效 | dup 分支只回填 manifest + 旧 label 匹配 | 抽出 `refreshLineageState(nodes, edges, nodeId)`（重算 + 只删失去证据的入边 + 补建新证据边 + 回写 unresolved），dup 路径改为：回填 manifest → `refreshLineageState` → 存量 sourceRefs 匹配（pair/dismissed 去重）；`updateNodeData` 复用同一函数 |
| 3 | `updateNodeData` 重算丢服务端 `sqlRefs` → parser 才认得的写法在重跑后**静默丢边** | 失效重算一律走正则；且旧实现会删掉 `data.lineage` 整个对象 | ① `NodeLineage` 新增可选 `sqlRefs`（持久化服务端名单）；② `ensureLineage` **basis 一致时原样复用**（含 refs / sqlRefs / unresolved），不再用正则覆盖；③ basis 变了则用新内容重算并**丢弃旧 sqlRefs**（旧名单属于旧 SQL，跨内容继承会造假证据），服务端下发新 `sqlRefs` 时以服务端为准 |
| L1 | 正则把 `INTO`/`UPDATE` 当引用 → 写入目标被当上游 | 关键字集合过宽 | 正则只保留读侧 `from / join / using`；parser 侧按 `tableList` 的 action 过滤（`insert/update/create/replace` 丢弃） |
| L2 | CTE 收集深度上限 12，极深嵌套漏屏蔽 | 上限过紧 | 提到 40（仅防异常 AST 递归） |

### 16.2 行为确认项（不在本期改，已在 PR 描述明示）

1. **`referencedNodes` 声明边只在无证据入边时落** —— 就是本任务的扇出收窄（§9），用户视角确实是「引用了 R 却没连」，已在 PR 描述与本文档 §9 写明。
2. **SQL 编辑器手搓边删除后依赖 manifest.sql 与 node.sql 归一化相等** —— 两侧当前都是 `value.trim()` 原样；若未来 execute-sql 服务端改写 SQL（加 LIMIT / 包 CTE），F4 会静默消失。登记为遗留（§16.3-1）。

### 16.3 遗留新增

1. **F4 对服务端 SQL 改写的鲁棒性**：目前靠「两侧原文一致」。若 `execute-sql` 将来改写 SQL，应先让服务端把**实际执行**的 SQL 回写进 manifest，再由 F4 比对（或直接由服务端下发 `sql:` 身份键）。
2. **`dismissed` 会累积无效 pair**（删节点连带删边时也会写一笔）：无害，未做清理；若将来做画布压缩可顺手回收。
