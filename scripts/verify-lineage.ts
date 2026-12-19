/**
 * X39 验证脚本：血缘闸门（assertDirectEvidence）进 CI。
 *
 * 复跑：`npm run verify:lineage`（等价于 `npx tsx scripts/verify-lineage.ts`）
 *
 * 背景（X38 遗留 §14-11）：闸门此前只在单测，绕过索引手搓边时 CI 不红。本脚本把
 * 「不传递 / 唯一命中 / 形状守卫」提升为 CI 闸门：对真实画布夹具跑 assertDirectEvidence，
 * 并内置**负例自测**——注入 df_a→df_c 传递边必须被报违规，保证闸门本身不会静默失效。
 *
 * 覆盖：
 *  1. F1 df→df 链（a→b→c）：每条推断边都有直接证据 → 闸门通过
 *  2. F2 df→chart / F3 df→report / F4 sqlQuery→df：各家族推断边闸门通过
 *  3. 混合画布（sourceTable/sqlQuery/dataFrame/chart/report，export-report 型夹具）→ 通过
 *  4. 负例自测：注入 df_a→df_c 传递边 → 闸门必报违规（打印违规边）
 *  5. declared 边不吃闸门（引用声明边无推断证据也不被误报）
 *
 * 演示负例退出码：`npx tsx scripts/verify-lineage.ts --demo-violation`
 *   → 故意构造 df_a→df_c，打印违规边并以非 0 退出码结束（验收「负例必红」）。
 *
 * 不调 govio-cli、不调模型、不碰 `.govio/`。任一断言失败退出码为 1。
 */
import { assertDirectEvidence, rebuildLineageIndex, planFlowEdges } from "../src/utils/lineage-index.js";
import { dfKey, sqlKey } from "../src/utils/lineage-keys.js";
import type { Edge, Node } from "@xyflow/react";

const failures: string[] = [];
let checks = 0;

function check(label: string, cond: boolean, detail?: string): void {
  checks++;
  if (cond) {
    console.log(`  ✓ ${label}`);
  } else {
    failures.push(label);
    console.log(`  ✗ ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

// ── 夹具（与 tests/integration/lineage-index.test.ts 同款节点形状）──────────────
type Data = Record<string, unknown>;
const dfNode = (id: string, dfName: string, extra: Data = {}): Node =>
  ({ id, type: "dataFrame", position: { x: 0, y: 0 }, data: { type: "dataFrame", dfName, ...extra } } as Node);
const dfFrom = (id: string, dfName: string, sql: string): Node =>
  dfNode(id, dfName, { manifest: { origin: "observe-load", sql, datasource: "memory" } });
const chartNode = (id: string, sourceDf: string): Node =>
  ({ id, type: "chart", position: { x: 0, y: 0 }, data: { type: "chart", title: "c", sourceDf } } as Node);
const reportNode = (id: string, labels: string[]): Node =>
  ({ id, type: "report", position: { x: 0, y: 0 }, data: { type: "report", title: "r", sourceRefs: labels.map((label) => ({ label })) } } as Node);
const sqlNode = (id: string, sql: string): Node =>
  ({ id, type: "sqlQuery", position: { x: 0, y: 0 }, data: { type: "sqlQuery", title: "q", sql } } as Node);
const srcNode = (id: string, tableName: string): Node =>
  ({ id, type: "sourceTable", position: { x: 0, y: 0 }, data: { type: "sourceTable", title: tableName, tableName } } as Node);

/** 推断绿边（带 flow + evidence，吃闸门） */
const inferredEdge = (source: string, target: string, evidence: Array<{ key: string; via: string }>): Edge =>
  ({ id: `e-${source}-${target}`, source, target, data: { lineageKind: "data", lineage: { flow: "inferred", evidence } } } as Edge);
/** 声明绿边（引用声明，不吃闸门） */
const declaredEdge = (source: string, target: string): Edge =>
  ({ id: `e-${source}-${target}`, source, target, data: { lineageKind: "data", lineage: { flow: "declared", evidence: [] } } } as Edge);

// ── [1] F1 df→df 链：a→b→c，每条推断边都有直接证据 ──────────────────────────────
console.log("\n[1] F1 df→df 链（不传递）：闸门通过");
const A = dfNode("a", "df_a");
const B = dfFrom("b", "df_b", "select * from df_a");
const C = dfFrom("c", "df_c", "select * from df_b");
const chainNodes = [A, B, C];
const chainEdges = [
  inferredEdge("a", "b", [{ key: dfKey("df_a")!, via: "sql" }]),
  inferredEdge("b", "c", [{ key: dfKey("df_b")!, via: "sql" }]),
];
check("F1 链（a→b→c）每条推断边有直接证据 → 零违规",
  assertDirectEvidence(chainNodes, chainEdges).length === 0,
  JSON.stringify(assertDirectEvidence(chainNodes, chainEdges)));
check("索引唯一命中：planFlowEdges 不产出传递边 a→c",
  !planFlowEdges(rebuildLineageIndex(chainNodes, chainEdges), chainNodes, chainEdges, "c")
    .some((cand) => cand.sourceId === "a" && cand.targetId === "c"));

// ── [2] F2 / F3 / F4 各家族推断边闸门通过 ──────────────────────────────────────
console.log("\n[2] F2 df→chart / F3 df→report / F4 sqlQuery→df：闸门通过");
{
  const chart = chartNode("ch", "df_a");
  check("F2 df→chart 推断边有直接证据 → 零违规",
    assertDirectEvidence([A, chart], [inferredEdge("a", "ch", [{ key: dfKey("df_a")!, via: "sourceDf" }])]).length === 0);

  const B2 = dfNode("b", "df_b");
  const report = reportNode("r", ["df_a", "df_b"]);
  check("F3 df→report 双上游推断边均有直接证据 → 零违规",
    assertDirectEvidence([A, B2, report], [
      inferredEdge("a", "r", [{ key: dfKey("df_a")!, via: "sourceRefs" }]),
      inferredEdge("b", "r", [{ key: dfKey("df_b")!, via: "sourceRefs" }]),
    ]).length === 0);

  const F4_SQL = "SELECT * FROM df_src";
  const q = sqlNode("q", F4_SQL);
  const d = dfFrom("d", "df_out", F4_SQL);
  check("F4 sqlQuery→df（SQL 身份键唯一命中）推断边 → 零违规",
    assertDirectEvidence([q, d], [inferredEdge("q", "d", [{ key: sqlKey(F4_SQL)!, via: "sqlEqual" }])]).length === 0);
}

// ── [3] 混合画布（export-report 型夹具）：闸门通过 ──────────────────────────────
console.log("\n[3] 混合画布（五类节点）：闸门通过");
{
  const mixedNodes = [
    srcNode("src", "orders"),
    sqlNode("q", "SELECT * FROM orders"),
    dfFrom("df1", "df_monthly", "SELECT * FROM orders"),
    dfFrom("df2", "df_region", "select * from df_monthly"),
    chartNode("chart", "df_monthly"),
    reportNode("report", ["df_monthly", "df_region"]),
  ];
  const mixedEdges = [
    inferredEdge("df1", "df2", [{ key: dfKey("df_monthly")!, via: "sql" }]),
    inferredEdge("df1", "chart", [{ key: dfKey("df_monthly")!, via: "sourceDf" }]),
    inferredEdge("df1", "report", [{ key: dfKey("df_monthly")!, via: "sourceRefs" }]),
    inferredEdge("df2", "report", [{ key: dfKey("df_region")!, via: "sourceRefs" }]),
  ];
  check("混合画布推断边全部有直接证据 → 零违规",
    assertDirectEvidence(mixedNodes, mixedEdges).length === 0,
    JSON.stringify(assertDirectEvidence(mixedNodes, mixedEdges)));
}

// ── [4] 负例自测：注入 df_a→df_c 传递边 → 闸门必报违规 ──────────────────────────
console.log("\n[4] 负例自测（闸门不会静默失效）");
const transitiveEdge = inferredEdge("a", "c", [{ key: dfKey("df_a")!, via: "sql" }]);
const transitiveViolations = assertDirectEvidence(chainNodes, [...chainEdges, transitiveEdge]);
check("注入 df_a→df_c 传递边 → 闸门报违规（非空）", transitiveViolations.length > 0);
check("违规描述点名传递边 a->c", transitiveViolations.some((v) => v.includes("a->c")));
console.log("  负例违规边（闸门打印）：\n" + transitiveViolations.map((v) => `    - ${v}`).join("\n"));

// ── [5] declared 边不吃闸门 ────────────────────────────────────────────────────
console.log("\n[5] declared 引用声明边不吃闸门");
check("declared 传递边（无推断证据）不被闸门误报",
  assertDirectEvidence(chainNodes, [...chainEdges, declaredEdge("a", "c")]).length === 0);

// ── 演示模式：--demo-violation → 构造 df_a→df_c，打印违规边并非 0 退出 ──────────
if (process.argv.includes("--demo-violation")) {
  const violations = assertDirectEvidence(chainNodes, [...chainEdges, transitiveEdge]);
  console.log("\n[demo-violation] 故意构造 df_a→df_c 传递边，闸门违规：");
  violations.forEach((v) => console.log(`  ${v}`));
  process.exit(violations.length > 0 ? 1 : 0);
}

console.log(`\n共 ${checks} 项断言，失败 ${failures.length} 项`);
if (failures.length > 0) {
  console.log("失败项：\n" + failures.map((f) => `  - ${f}`).join("\n"));
  process.exit(1);
}
console.log("PASS: 血缘闸门 assertDirectEvidence 进 CI，负例（传递边）必被报违规");