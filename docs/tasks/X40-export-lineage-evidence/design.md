# X40 — 导出报告渲染血缘证据：evidence（键+via）+ inferred/declared 区分 + 未解析上游

## 背景与动机

来源：X38 遗留 §14-10。X38 已把 `edge.data.lineage = {flow, evidence:[{key,via}]}` 落进边，
但交付报告（单文件 HTML）只画线、不解释「凭什么连」。治理/审计场景下无法自证的血缘线等于没有。
本任务纯展示层，不动推理、不改样式。

## 实证事实（改前取证）

1. `layoutLineage` 产出的 `LineageEdgeView` 只带 `lineageKind`/`relations`/`path`，**不带 flow/evidence**。
2. `lineageSvg` 的悬停 `<title>` 只有 `source → target · 表间关系摘要`，无建边依据。
3. `reportBody` 用 `chips(refs)` 平铺 sourceRefs，**不标注 unresolved**（画布 ReportNode 已有「·未在画布」）。
4. **主夹具无 lineage**：`verify-export-report.ts` 的 NODES/EDGES 所有边都没有 `data.lineage`，
   REPORT_DIFF 无 `lineage.unresolved`。这是零回归的关键抓手——新增渲染全部**条件化**，
   无 lineage 时产物逐字节不变，既有 148 项断言天然不受影响。
5. via 枚举 `LineageVia = sql | sourceDfs | sourceDf | sourceRefs | sqlEqual`（lineage-keys.ts:120），
   此前无任何展示文案映射。

## 方案与取舍

改动收敛在 `src/utils/export-report.ts`（+ 验证脚本新增断言）：

### 1. 证据数据进视图（`LineageEdgeView` + `layoutLineage`）
`LineageEdgeView` 增可选 `flow?: 'inferred'|'declared'` 与 `evidence?: LineageRef[]`；
`layoutLineage` 从 `edge.data.lineage` 读取，**仅有 flow 时建键**（历史/手搓边省略，悬停文案保持原样）。

### 2. via / flow 文案映射（新增常量）
`LINEAGE_VIA_LABELS`：sql→SQL 引用、sourceDfs→内存加载上游、sourceDf→图表上游、sourceRefs→报告引用、sqlEqual→SQL 等价。
`LINEAGE_FLOW_LABELS`：inferred→推断、declared→引用声明。

### 3. 悬停 title 增证据（`edgeEvidenceLabel` + `lineageSvg`）
有 flow 的绿边 title 追加 `· 推断 · df:df_a（报告引用）` / `· 引用声明`；无 flow 的边 title 逐字不变。

### 4. report 卡片标注未解析上游（`reportBody`）
`lineageOf(...).unresolved` 里的 ref chip 追加「·未在画布」+ title 说明（与画布 ReportNode 对齐）。
无 unresolved 时 chip 输出与 `chips()` 逐字一致。

### 5. 附录 C · 血缘证据与未解析上游（`collectLineageEvidence` + `renderAppendixC`）
表格列出每条 flow 边（边 / 建边方式 / 证据键+via）+ 未解析上游清单。
**条件渲染**：无 flow 边且无 unresolved 时返回空串，TOC 锚点 likewise 条件化 → 历史画布 HTML 不变。

### 样式纪律
不改 `lineage.ts` APPEARANCE 的任何色值/线型/动画；绿/紫边渲染路径一字未动，只加文字标注。
导出仍纯函数（同输入同输出，既有确定性断言通过）。

### 被否决方案
- **给主夹具边补 lineage 来测**：会改变既有 `<title>src-1 → gov-1</title>` 等断言 → 破坏 148 零回归。
  改用独立子夹具（[3d]），主夹具不动。
- **无条件渲染附录 C**：会给历史画布 HTML 增加内容，虽不破坏断言但违背「历史产物不变」的保守口径。否决，改条件化。
- **把证据表塞进血缘图章节而非附录**：scope 明确「附录列出 evidence / 未解析上游在附录可见」，从之。

## 验证

`verify:export` 新增 10 例（[3d] 子夹具：inferred/declared 边 + unresolved report）：
flow/evidence 进视图、悬停 title 带键+via+推断、declared 标「引用声明」非「推断」、附录 C 列证据、
未解析上游可见（chip+附录）、TOC 锚点、样式零回归、自包含、历史画布零回归。

门槛：build / lint / verify 全绿；`verify:export` 148 → **158**（+10）；脚本合计 887 → **897**；
integration 41·576、UI 14·118 不变（本任务不加 vitest 用例）。

## 遗留问题

- via 文案为首次定义（此前无映射），若后续画布侧也要展示 via，应复用同一映射避免分叉（本期导出侧独有）。
- 附录 C 只在有 flow 边/unresolved 时出现；纯历史画布（无 lineage）导出仍无证据说明——需先经 X39 reconcile 补齐证据边。