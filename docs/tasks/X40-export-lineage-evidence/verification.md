# X40 — verification

分支 `feat/x40-export-lineage-evidence`（基线 main `5ebed2c`；X41 PR #71 尚未合并，故 integration 仍为 main 基线 576）。Windows Git Bash 全量复跑。

## 定向（verify:export 新增 10 例）

```
$ npm run verify:export
[3d] 血缘证据（X40）：inferred/declared 标注 + evidence 键/via + 未解析上游
  ✓ LineageEdgeView 带出 flow/evidence（inferred 边）
  ✓ declared 边 flow=declared、evidence 为空数组
  ✓ inferred 边悬停 title 带证据键 + via 文案 + 推断
  ✓ declared 边悬停 title 标注「引用声明」而非「推断」
  ✓ 附录 C 列出证据（键 + via）并区分推断/引用声明
  ✓ 未解析上游在导出可见（report chip 「未在画布」 + 附录 C）
  ✓ 目录含附录 C 锚点（仅有证据时）
  ✓ 样式零回归：数据绿边颜色/箭头不变（只加标注文字）
  ✓ X40 新增内容不破坏自包含（无 script、无外部引用）
  ✓ 历史画布（无 lineage）不产附录 C、悬停文案不变（零回归）
共 158 项断言，失败 0 项      # 148 → 158（+10）
```

## 门槛

```
$ npm run build        # BUILD=0
$ npm run lint         # LINT=0（0 errors，仅既有 FloatingPreviewPanel TanStack warning）
$ npm run verify       # EXIT=0
```

### verify 脚本断言（除 export 外逐项不变）

```
manifest 92 / rerun 71 / audit 119 / export 158 / source-table 39 / semantic-lineage 54
caliber-conflict 77 / cwd 13 / prompt-injection 58 / secrets-isolation 149 / onboarding 67
合计 897（887 → 897，+10 全部来自 verify:export）
```

### vitest（本任务不加 vitest 用例）

```
verify:integration  Test Files  41 passed (41)   Tests  576 passed (576)   # main 基线，不变
verify:ui           Test Files  14 passed (14)   Tests  118 passed (118)   # 不变
```

`git status --porcelain` verify 全跑后仅本任务两文件 + 既有 AGENTS.md（受跟踪样例未被改写）。

## 断言数变化（供 verificationBaseline 同步）

- `verify:export`：148 → **158**（+10）
- `scriptTotalWindows`：887 → **897**
- integration / UI：不变

## 验收对照

- ✅ 每条 inferred 边可读到 evidence 键与 via 文案（悬停 title + 附录 C）；declared 标「引用声明」非「推断」。
- ✅ report 未解析上游在导出可见（chip「·未在画布」+ 附录 C），与画布一致。
- ✅ 样式零回归：APPEARANCE 未动，绿/紫边色值/线型/箭头不变，只加文字。
- ✅ verify:export 新断言 + 既有 148 全绿；build/lint/verify 全绿。