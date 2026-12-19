# X41 — verification

分支 `feat/x41-explore-refs`（基线 main `5ebed2c`）。Windows Git Bash 全量复跑。

## 定向测试（新增 9 例）

```
$ npx vitest run tests/integration/govio-canvas-extension.test.ts
 Test Files  1 passed (1)
      Tests  20 passed (20)      # 原 11 + 新增 9
```

## 门槛

```
$ npm run build        # exit 0（tsc -b && vite build && compile:server；仅既有 chunk-size 提示）
$ npm run lint         # 0 errors, 1 warning（既有 FloatingPreviewPanel TanStack，非本任务）
$ npm run verify       # EXIT=0
```

### verify 脚本断言（887 逐项不变，未触碰任何 verify 脚本）

```
PASS: Manifest 往返无丢失
PASS: 复跑链路按固化 SQL 执行…
PASS: 权限确认全程留痕…
PASS: 交付报告自包含…
PASS: sourceTable 数据源标注全链路贯通…
PASS: 口径溯源 semanticRefs 归因链路贯通…
PASS: cwd 规范大小写后 Windows 会话恢复命中…
verify-prompt-injection: 58/58 通过
verify-secrets-isolation: 149/149 通过
verify-onboarding: 67/67 通过
```

### vitest

```
verify:integration  Test Files  41 passed (41)   Tests  585 passed (585)   # 576 → 585（+9，文件数不变）
verify:ui           Test Files  14 passed (14)   Tests  118 passed (118)   # 不变
```

## 断言数变化（供 verificationBaseline 同步）

- 脚本断言：887 → 887（不变）
- integration：41·576 → **41·585**（+9 例，全部为 X41 explore sourceRefs；文件数不变）
- UI：14·118 → 14·118（不变）

## 验收对照

- ✅ 带 `--dataframes a,b`：sourceRefs 恰为 a、b（顺序保持）；逗号/空白/等号三形态均覆盖。
- ✅ 不带参数：sourceRefs 由 `extractExploreSources` 产出（去重 [orders, customers]），函数本体未动。
- ✅ build/lint/verify 全绿；既有断言零回归。
- ⚠️ 行为变化（移除 guard → 无参 explore 开始产节点）已在 design.md「取舍说明」明示，待评审确认。