# X38 verification

环境：Windows / Git Bash，分支 `feat/x38-lineage-index`（基于 main `3d0bb60`）。
全部门槛在本地独立复跑，命令与关键输出如下。

## 1. 类型检查 + 构建

```bash
npm run build
```

```
tsc -b            → 无输出（0 error）
vite build        → ✓ built in 1.68s
compile:server    → dist-server/cli.mjs  268.1kb
EXIT=0
```

bundle 纪律核验（`node-sql-parser` 不得进主 chunk）：

```bash
ls -la dist/assets/*.js | awk '{print $5, $9}' | sort -rn | head -6
rg -l "node-sql-parser|tableList" dist/assets/*.js
```

```
4646126 dist/assets/plotly.min-CsG-Eb5q.js
2436983 dist/assets/sql-columns-DLordKAx.js      ← 既有懒加载 chunk（X21 起就在这）
1562091 dist/assets/index-CIlMrE2p.js            ← 主 chunk，未命中
dist/assets/sql-columns-DLordKAx.js              ← 唯一命中项
```

## 2. Lint

```bash
npm run lint
```

```
✖ 1 problem (0 errors, 1 warning)
```

唯一 warning 是既有的 `FloatingPreviewPanel.tsx` 「TanStack Table 无法 memoize」提示（与本次改动无关）。

## 3. 新增单测（本次核心断言）

```bash
npx vitest run tests/integration/lineage-index.test.ts tests/integration/lineage-store.test.ts
```

```
Test Files  2 passed (2)
     Tests  37 passed (37)
```

覆盖要点：

| 断言 | 文件 |
|---|---|
| `df:` 归一化 / `sql:` FNV 身份键 / 正则抽名（含 CTE shadow） | lineage-index.test.ts |
| parser 主解析（`tableList`）、多语句、无表引用为权威结果、方言回落 | lineage-index.test.ts |
| F1-F4 自述与建边、反向补齐、唯一命中（0/≥2 不建边）、dismissed、幂等、禁环、CTE shadow | lineage-index.test.ts |
| **不传递**：`df_a→df_b`、`df_b→df_c` 断言不出现 `df_a→df_c`；`assertDirectEvidence` 对注入的传递边报违规 | lineage-index.test.ts |
| 紫虚线互不干扰（语义边不进绿边台账/闸门） | lineage-index.test.ts |
| store 接线：F1（`sourceDataFrames` + stdout 丢失时 SQL 兜底）、F2、F3、F4（含反向） | lineage-store.test.ts |
| **扇出禁止（场景 A1）**：引用 R 后同回合 df1→df2→chart 只产 3 条证据边，R 出度 0 | lineage-store.test.ts |
| 无证据时才落声明边（`flow:'declared'`），且只落链根 | lineage-store.test.ts |
| 场景 A2：完全无引用时整条链自动接通（不再悬空） | lineage-store.test.ts |
| dismissed 不因同 dfName 重跑（dup 分支）复活 | lineage-store.test.ts |
| 紫虚线零回归（样式/Handle/`-sem` 不变，无新增 semantic 边） | lineage-store.test.ts |
| `sourceTable→dataFrame` 既有声明通路保持原状（SQL 表名不产证据边） | lineage-store.test.ts |

## 4. 全量门槛

```bash
npm run verify        # 11 个脚本 + vitest(integration+ui)
```

```
共 92 项断言，失败 0 项     PASS: Manifest 往返无丢失
共 71 项断言，失败 0 项     PASS: 复跑链路…
共 119 项断言，失败 0 项    PASS: 权限确认全程留痕…
共 148 项断言，失败 0 项    PASS: 交付报告自包含…
共 39 项断言，失败 0 项     PASS: sourceTable 数据源标注…
共 54 项断言，失败 0 项     PASS: 口径溯源 semanticRefs 归因链路（紫虚线零回归）
共 77/13/58/149/67 项断言全绿（caliber-conflict / cwd / prompt-injection / secrets-isolation / onboarding）
Test Files  40 passed (40)      ← 含 tests/ui
     Tests  565 passed (565)
Test Files  13 passed (13)      ← verify:ui
     Tests  116 passed (116)
EXIT=0
```

脚本断言合计 **887 项逐项不变**（`rg -c "✓" /tmp/verify.log` = 887）；
`verify:manifest` 的那 1 项断言只做了**语义更新**（0 边 → 1 条 F4 边），总数不变。

## 5. 基线变动（`docs/task-plan.json → verificationBaseline`）

| 项 | 之前 | 之后 |
|---|---|---|
| `vitest.verify:integration` | 38 文件 / 528 例 | **40 文件 / 565 例**（+2 文件 +37 例，全部来自 X38） |
| `vitest.verify:ui` | 13 文件 / 116 例 | 13 / 116（不变） |
| `scripts` 合计 | 887 | 887（不变） |

## 6. 未覆盖项（如实记录）

1. **真机冒烟未跑**：`npm run dev` 需要在用户机器上占用 5173/5174，本期未启动；扇出/悬空场景已在
   store 单测中以同样的 `createGovioNode` 驱动方式覆盖（场景 A1/A2/B 的边集逐条断言）。
2. **`referencedNodes` 实际覆盖窗口未实测**（`clearCurrentReferencedNodes` 在 prompt 派发 `.finally()` 里）：
   本设计不再依赖该窗口（链根 ⇔ 无证据入边），故列为观察项而非门槛。
3. **导出报告未渲染 `edge.data.lineage.evidence`**：属展示层，登记为遗留（design §14 遗留 10）。
4. **`assertDirectEvidence` 未进 verify 脚本链**：本期由单测扣住（design §14 遗留 11）。

## 7. 冒烟后续修（同分支追加，独立复跑）

触发：用户真机冒烟（session `2026-12-18T23-02-05-193Z_01a28b64…`）反馈 report 双上游 label 只连一条。

取证（本地读 sidecar，不读数据内容）：

```bash
F=.govio/sessions/2026-12-18T23-02-05-193Z_01a28b64-2289-70b9-a825-90aefb7dabec.jsonl.canvas.json
jq -r '.nodes[] | select(.data.type=="report") | {title: .data.title, sourceRefs: .data.sourceRefs, lineage: .data.lineage}' $F
```

```
title: "Diff: diff_org1_dedup vs comp_no_party_dedup"
sourceRefs: [diff_org1_dedup, comp_no_party_dedup]
lineage.unresolved: ["df:comp_no_party_dedup"]
```

```bash
for f in .govio/sessions/*.canvas.json; do jq -r '[.nodes[]|select(.data.dfName=="comp_no_party_dedup")]|length' "$f"; done
# 全为 0 —— 该 df 从未是画布节点（只在 ObserveStore 里被 compare 当 target 用过）
```

结论：**边数 1 是正确的**；缺的是"为什么"。后续修与复跑结果：

```bash
npx vitest run            # 41 files / 569 tests  （新增 lineage-store 2 例 + report-node-lineage 2 例）
npm run verify            # EXIT=0；脚本断言 887 逐项不变；verify:ui 14 files / 118 tests
```

另修真：正则兜底误把 `read_csv(...)` 当表名（冒烟 sidecar 里 `df_v0e44e` 的 `unresolved` 曾出现 `df:read_csv`），
已加 `(?![\w$.-])(?!\s*\()` 并补断言；`/api/execute-sql` 改为服务端 parser 下发 `lineage.sqlRefs`。

## 8. PR #70 评审修正（独立复跑）

评审三条「需要修」的修正验证（对应用例）：

| 评审项 | 断言 |
|---|---|
| #1 `unresolved` 陈旧 | `lineage-store.test.ts`：report 先落地（unresolved 含 df_x）→ df_x 落地后**边出现且 unresolved 清掉 df_x**；再删 df_x → 提示回归 |
| #2 dup 路径未接索引 | 先建无 manifest 的 df_b（无边）→ 同一 dfName 再收到带 manifest 的事件 → `df_a→df_b` 边与 `df:df_a` ref 都出现 |
| #3 `sqlRefs` 丢失 | manifest.sql 无 `FROM`（正则抽不到）但服务端给 `sqlRefs=['df_a']` → 边成立；一次无关 Manifest 补写后边仍在 |
| L1 写入目标当上游 | parser：`insert into df_new select * from df_a` → `['df_a']`；正则：`insert into df_x ...` → 只 `df_a`，`update df_x ...` → 不产边 |
| L2 CTE 深度 | 上限 12 → 40（无单独用例，属防御性调整） |

复跑：

```bash
npx vitest run     # 41 files / 576 tests
npm run verify     # EXIT=0；脚本断言 887；verify:ui 14 files / 118 tests
npm run build && npm run lint   # 全绿（lint 仅既有 TanStack warning）
```
