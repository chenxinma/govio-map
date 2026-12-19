# X39/X40 评审 L1 修正（PR #72/#73 合并后 follow-up）

来源：PR #72（X40）与 PR #73（X39）评审结论均为「可合」，各带 1 条低风险（L1）项。
两项均为真实健壮性缺陷、评审给出廉价修法，合并后以本 follow-up 一并修复（代码改动走 PR）。

## L1-A（X40 / PR #72）：evidence 脏元素让整份导出崩掉

**问题**：`layoutLineage` 只验 `evidence` 外层是数组，元素直接 `as LineageRef[]` 放行。
`edgeEvidenceLabel` 与附录 C 的 `evidence.map((r) => r.key)` 在 `r` 为 `null`/字符串时 TypeError，
一条脏边让整份 `buildDeliveryReportHtml` 崩掉。`edge.data.lineage` 的持久化载体是 canvas sidecar JSON
（会被导入 bundle/手改），节点侧 `lineageOf` 对 refs 元素逐个校验，边侧应同款。

**修复**（`src/utils/export-report.ts`）：evidence 元素逐个 filter（对象 + key 为 string）+ map 归一化
via（非 string 回落 `'sql'`，与节点侧纪律一致）。脏元素丢弃、合法证据保留；全脏 → 退化为仅 flow 标注。

**测试**（`scripts/verify-export-report.ts` [3d] +2）：
- evidence 含 null/字符串脏元素 → 导出不崩，脏元素丢弃、合法证据保留（悬停 title + 附录 C 仍在）。
- evidence 全脏元素 → 退化为仅 flow 标注（推断），导出不崩。

## L1-B（X39 / PR #73）：升级重写 edge id，重复 pair 撞 id

**问题**：`reconcileLineageEdges` 升级手搓边时返回 `inferredFlowEdge(...)`，id 固定 `e-<src>-<tgt>`，
原手搓 id 被丢弃。`onConnect` 走 React Flow `addEdge` 不做 pair 去重——用户可在既有推断边 `e-a-b`
之上再手搓一条 a→b；/reconcile 升级手搓那条后出现两条 id 同为 `e-a-b` 的边（React Flow key 冲突、
`deleteEdges` 按 id 同时删两条）。

**修复**（`src/store/canvas-store.ts`）：升级保留原 id（`{ ...upgradedEdge, id: edge.id || upgradedEdge.id }`），
顺带减小 sidecar diff。幂等不受影响（升级后带 flow 标记不再升级，id 稳定）。
评审 I2 顺手采纳：用 `||` 而非 `??`，手改 sidecar 把 id 置空串时也回退生成 id（与 layoutLineage `e.id || fallback` 口径一致）。

**测试**（`tests/integration/lineage-store.test.ts` +1）：
- 同 pair 已有推断边 `e-a-b` + 手搓边 `xy-edge__manual` → 升级保留原 id，两条边 id 唯一不撞。

## 评审信息项处置（不改代码）

- **X41 I2**：无参降级标签仍可能孤立（结果 table 名 ≠ 画布 dfName）——X38 §14-5 本源，X41 scope 只保证
  「参数优先」，孤立率未改善也未恶化。已在 X41 acceptance 备注写明。
- **X39 I1**：闸门只查 `flow:'inferred'` 边，运行期无标记手搓传递边不进闸门、reconcile 按「不删用户既有图」
  保留——文档化取舍（只有推断边自称权威）。已在 X39 acceptance 备注写明边界。
- **X39 I2**：reconcile 循环逐节点传 `{dismissed}` 与 planFlowEdges 内部全节点合并重复——无害冗余，
  与既有 refreshLineageState 调用姿势一致，本期不动。
- **X41 I1**：`a,b>rel.json` 无空格形态整名单丢弃走降级——相比改前仍是改善，agent 命令实际带空格，接受。

## 验证

- `verify:export` 158 → **160**（+2）；lineage-store 24 → **25**（+1）。
- 脚本合计 906 → **908**；integration 41·592 → **41·593**；UI 14·118 不变。
- build / lint / verify 全绿；紫虚线零回归。