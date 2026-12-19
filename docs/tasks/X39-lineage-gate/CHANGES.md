# X39 — CHANGES

## 文件清单

| 文件 | 改动 | 摘要 |
|---|---|---|
| `scripts/verify-lineage.ts` | 新增（147 行） | CI 闸门：对 F1 链/F2/F3/F4/混合画布跑 `assertDirectEvidence`（零违规）；内置负例自测（注入 df_a→df_c 必报违规并打印）；declared 边不吃闸门断言；`--demo-violation` 演示模式（构造传递边 → 打印违规 + 退出码 1）。9 断言。 |
| `src/store/canvas-store.ts` | 修改（+58/-2） | ① import `lineageKindOf`/`registerLineageEdge`。② 新增导出纯函数 `reconcileLineageEdges`（升级无 flow 历史手搓绿边 + 逐节点 planFlowEdges 补缺失证据边，幂等/尊重 dismissed/禁环/不碰紫虚线）。③ CanvasStore 接口 + action `reconcileFlowEdges`（返回 {added,upgraded}，无变化不 set）。 |
| `src/commands/built-in.ts` | 修改（+18） | import useCanvasStore；新增 `handleReconcile`（调 reconcileFlowEdges + addSystemMessage 反馈）；注册 `/reconcile` builtin 命令。 |
| `package.json` | 修改（+2/-1） | 新增 `verify:lineage` 脚本；接入 verify 链（verify:semantic-lineage 之后）。 |
| `tests/integration/lineage-store.test.ts` | 修改（+108/-1） | import Node 类型；新增 describe「X39 reconcileFlowEdges」7 例：补建+幂等、旧边升级形状、无证据保留、dismissed 不复活、成环丢弃、Chart/Report 标记不改写、紫虚线零回归。 |
| `docs/tasks/X39-lineage-gate/design.md` | 新增 | 方案与取舍 + 遗留问题。 |
| `docs/tasks/X39-lineage-gate/CHANGES.md` | 新增 | 本文件。 |
| `docs/tasks/X39-lineage-gate/verification.md` | 新增 | 验证命令与关键输出。 |

## 未改动（明确不碰）

- `src/utils/lineage-index.ts` / `lineage-keys.ts` / `lineage.ts`：闸门与索引引擎复用 X38 既有实现，一字未动。
- 紫虚线通路（semanticRefs / tableRelations）：reconcile 跳过 semantic 边；verify:semantic-lineage 54 逐字不变。
- `createGovioNode` / `refreshLineageState` 既有建边逻辑：不改（reconcile 是独立一次性入口）。
- 其余 verify 脚本：除新增 verify:lineage 外逐项不变。
- `AGENTS.md`：工作区既有未提交改动，非本任务，不纳入 commit。