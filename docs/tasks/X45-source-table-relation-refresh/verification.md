# X45 验证记录

分支：`feat/x45-source-table-relation-refresh`（工作树 D:/Work/gov-io/govio-map）

## 1. 定向单测

```
npx vitest run tests/integration/table-relation-refresh.test.ts
Test Files  1 passed (1)
     Tests  9 passed (9)
```

既有相关回归：

```
npx vitest run tests/integration/table-relation-refresh.test.ts tests/integration/table-relations.test.ts tests/integration/canvas-store.test.ts
Test Files  3 passed (3)
     Tests  58 passed (58)
```

## 2. 门槛三连（Windows，全量）

```
npm run build   → exit 0（tsc -b + vite build + compile:server，dist-server/cli.mjs 270.0kb）
npm run lint    → exit 0（eslint . 0 problem）
npm run verify  → exit 0
```

verify 摘要：

| 项 | 结果 |
|---|---|
| 脚本断言 | 907（verify:manifest 92 / rerun 71 / audit 119 / export 160 / source-table 39 / semantic-lineage 54 / caliber-conflict 77 / cwd 13 / prompt-injection 58 / secrets-isolation 148 / onboarding 67 / lineage 9），逐项与基线一致 |
| vitest integration | 42 文件 / 602 例（原 41·593，本任务 +1 文件/+9 例） |
| vitest UI | 14 文件 / 118 例（不变） |

## 3. 验收对照

- 「先建 4 节点（degraded）→ 导入关系 → 刷新一次补齐 3 条边，节点数仍 4」：`table-relation-refresh.test.ts` X45 第 1 例 + 端到端第 3 例（经 WS 广播 JSON 往返）。
- 「同 qualifiedName 重复调用 govio_create_source_table 走 upsert：id 不变、fields/relations 刷新、tableRelationsError 不再残留」：第 2 例。
- 「语义边 id 幂等；重复刷新不产生重复边」：第 2 例（重复两次 upsert 边仍 3 条）+ 纯函数计划例复用 `existingEdgeId`。
- 「刷新/upsert 不清空既有数据血缘边与其他节点」：边同步计划只处理两端均为 sourceTable 的 `lineageKind:"semantic"` 边；既有 canvas-store / table-relations 测试 58 例零回归。
- 「断言数变化同步 verificationBaseline」：已同步 integration 42·602（docs/task-plan.json）。

## 4. 备注

- 合并后主会话仍按验收协议在合并态 main 独立复跑 `build/lint/verify` 再置 `accepted`。
- 遗留（见 design.md）：同名跨数据源变体兜底的已知误配面；表间边不参与 lineage-index，刷新不重算 `lineage.unresolved`。
