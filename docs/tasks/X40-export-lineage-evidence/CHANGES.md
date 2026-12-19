# X40 — CHANGES

## 文件清单

| 文件 | 改动 | 摘要 |
|---|---|---|
| `src/utils/export-report.ts` | 修改（+107/-5） | ① import `lineageOf`/`LineageRef`/`dfKey`/`LineageVia`。② 新增 `LINEAGE_VIA_LABELS`/`LINEAGE_FLOW_LABELS` 文案映射。③ `LineageEdgeView` 增可选 `flow`/`evidence`；`layoutLineage` 从 `edge.data.lineage` 读取（仅有 flow 时建键）。④ 新增 `edgeEvidenceLabel`；`lineageSvg` 悬停 title 对有 flow 的绿边追加「推断/引用声明 · 键（via）」。⑤ `reportBody` 对 `lineage.unresolved` 的 ref chip 标「·未在画布」+title（无 unresolved 时与 chips() 逐字一致）。⑥ 新增 `collectLineageEvidence`/`renderAppendixC`（附录 C，条件渲染）；`renderHeader` 增 `withAppendixC` 参数条件化 TOC 锚点；装配处接入。 |
| `scripts/verify-export-report.ts` | 修改（+54） | import `dfKey`；新增 [3d] 子夹具（inferred/declared 边 + unresolved report）10 项断言。主夹具 NODES/EDGES 未动。 |
| `docs/tasks/X40-export-lineage-evidence/design.md` | 新增 | 方案与取舍 + 遗留问题。 |
| `docs/tasks/X40-export-lineage-evidence/CHANGES.md` | 新增 | 本文件。 |
| `docs/tasks/X40-export-lineage-evidence/verification.md` | 新增 | 验证命令与关键输出。 |

## 未改动（明确不碰）

- `src/utils/lineage.ts` APPEARANCE：色值/线型/动画/边形状唯一来源，一字未动。
- `lineageSvg` 的 `<path>` 渲染（stroke/dasharray/marker）：只改 `<title>` 文案。
- 主夹具 NODES/EDGES / REPORT_DIFF：无 lineage，产物逐字节不变（148 零回归抓手）。
- 推理/索引（lineage-index / canvas-store）：纯展示层，不碰。
- 其余 verify 脚本：脚本断言除 export 外逐项不变。
- `AGENTS.md`：工作区既有未提交改动，非本任务，不纳入 commit。