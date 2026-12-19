# X39 — verification

分支 `feat/x39-lineage-gate`（基线 main `5ebed2c`；X40/X41 PR 未合并，故 export 仍 148、integration 基线 576）。Windows Git Bash 全量复跑。

## CI 闸门（verify:lineage，9 断言）

```
$ npm run verify:lineage
[1] F1 df→df 链（不传递）：闸门通过
  ✓ F1 链（a→b→c）每条推断边有直接证据 → 零违规
  ✓ 索引唯一命中：planFlowEdges 不产出传递边 a→c
[2] F2 df→chart / F3 df→report / F4 sqlQuery→df：闸门通过（3 项）
[3] 混合画布（五类节点）：闸门通过
[4] 负例自测（闸门不会静默失效）
  ✓ 注入 df_a→df_c 传递边 → 闸门报违规（非空）
  ✓ 违规描述点名传递边 a->c
  负例违规边（闸门打印）：
    - edge a->c: 无直接证据（疑为传递边）
[5] declared 引用声明边不吃闸门
共 9 项断言，失败 0 项
PASS: 血缘闸门 assertDirectEvidence 进 CI，负例（传递边）必被报违规
```

### 负例必红（验收「故意构造 df_a→df_c 时退出码非 0 并打印违规边」）

```
$ npx tsx scripts/verify-lineage.ts --demo-violation
[demo-violation] 故意构造 df_a→df_c 传递边，闸门违规：
  edge a->c: 无直接证据（疑为传递边）
DEMO_EXIT=1
```

## reconcile vitest（新增 7 例）

```
$ npx vitest run tests/integration/lineage-store.test.ts
 Test Files  1 passed (1)   Tests  24 passed (24)   # 原 17 + 新增 7
```

## 门槛

```
$ npm run build        # BUILD=0
$ npm run lint         # LINT=0（0 errors，仅既有 FloatingPreviewPanel TanStack warning）
$ npm run verify       # EXIT=0
```

### verify 脚本断言（除新增 verify:lineage 外逐项不变）

```
manifest 92 / rerun 71 / audit 119 / export 148 / source-table 39 / semantic-lineage 54
lineage 9（新增）/ caliber-conflict 77 / cwd 13 / prompt-injection 58 / secrets-isolation 149 / onboarding 67
合计 896（887 → 896，+9 全部来自 verify:lineage）
```

### vitest

```
verify:integration  Test Files  41 passed (41)   Tests  583 passed (583)   # 576 → 583（+7 reconcile，文件数不变）
verify:ui           Test Files  14 passed (14)   Tests  118 passed (118)   # 不变
```

`git status --porcelain` verify 全跑后仅本任务文件 + 既有 AGENTS.md（受跟踪样例未被改写）。

## 断言数变化（供 verificationBaseline 同步）

- 新增 `verify:lineage`：**9**
- `scriptTotalWindows`：887 → **896**
- integration：41·576 → **41·583**（+7）
- UI：14·118 不变

## 验收对照

- ✅ verify:lineage 可用且负例必红：`--demo-violation` 构造 df_a→df_c → 退出码 1 + 打印违规边。
- ✅ reconcile 幂等（跑两次边集一致）；dismissed 不复活；成环丢弃；Chart/Report inferred/declared 标记不改写。
- ✅ 旧画布：可解析上游补绿边；旧 edge-a-b 有证据升级为 lineageEdge 形状（stroke/animated/type 与 APPEARANCE 一致）；无证据保持原样。
- ✅ 紫虚线零回归（semantic 边不被升级/补建/改写；verify:semantic-lineage 54 逐字不变）；build/lint/verify 全绿。