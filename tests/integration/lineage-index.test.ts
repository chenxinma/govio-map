/**
 * X38：dataFrame 血缘索引表与有向加工流向标定。
 *
 * 覆盖（设计 `docs/tasks/X38-lineage-index/design.md`）：
 *  1. 键归一化（`df:` 单命名空间 / SQL 身份键 / FNV 哈希稳定）
 *  2. 节点自述 `computeLineage`：四条家族（F1 df→df、F2 df→chart、F3 df→report、F4 sqlQuery→df）
 *  3. 唯一命中（0 / ≥2 不建边）、dismissed、幂等、CTE shadow、禁环
 *  4. **不传递**：`df_a→df_b`、`df_b→df_c` 断言不出现 `df_a→df_c`；`assertDirectEvidence` 闸门
 *  5. 反向补齐：chart/report 先于 df 落地时，df 创建后自动补边
 *  6. 与紫虚线（`lineageKind:'semantic'`）互不干扰
 */
import { describe, it, expect } from "vitest";
import {
  createLineageIndex,
  computeLineage,
  ensureLineage,
  lineageOf,
  planFlowEdges,
  rebuildLineageIndex,
  registerLineageEdge,
  resolveProvider,
  unresolvedRefs,
  upsertLineageNode,
  unregisterLineageNode,
  assertDirectEvidence,
  pairKey,
} from "../../src/utils/lineage-index.js";
import { dfKey, normalizeDfName, normalizeSql, sqlKey, extractRefNamesByRegex } from "../../src/utils/lineage-keys.js";
import { extractSqlRefs } from "../../src/utils/sql-refs.js";

type Data = Record<string, unknown>;

const dfNode = (id: string, dfName: string, extra: Data = {}) => ({ id, data: { type: "dataFrame", dfName, ...extra } });
const dfFrom = (id: string, dfName: string, sql: string, sourceDataFrames?: string[]) =>
  dfNode(id, dfName, { manifest: { origin: "observe-load", sql, datasource: "memory", ...(sourceDataFrames ? { sourceDataFrames } : {}) } });
const chartNode = (id: string, sourceDf: string) => ({ id, data: { type: "chart", title: "c", sourceDf } });
const reportNode = (id: string, labels: string[]) => ({ id, data: { type: "report", title: "r", sourceRefs: labels.map((label) => ({ label })) } });
const sqlNode = (id: string, sql: string) => ({ id, data: { type: "sqlQuery", title: "q", sql } });

/** 构建索引并把既有节点都登记进去（模拟"新节点落地前"的画布） */
function indexOf(nodes: Array<{ id: string; data?: unknown }>) {
  return rebuildLineageIndex(nodes, []);
}

describe("X38 键归一化", () => {
  it("df 名归一化：引号 / DF: 前缀 / 大小写 / 空白", () => {
    expect(normalizeDfName("  DF: Df_Sales_TOP ")).toBe("df_sales_top");
    expect(normalizeDfName('"df_x"')).toBe("df_x");
    expect(dfKey("")).toBeNull();
    expect(dfKey("Df_A")).toBe("df:df_a");
  });

  it("SQL 归一化只做空白/大小写/注释/尾分号，不做语义改写", () => {
    expect(normalizeSql("  SELECT  * -- note\n FROM df_a ; ")).toBe("select * from df_a");
    expect(normalizeSql("select * from df_a")).toBe(normalizeSql("SELECT * FROM DF_A"));
    expect(sqlKey("")).toBeNull();
    expect(sqlKey("select 1")).toBe(sqlKey("  SELECT 1;\n"));
    expect(sqlKey("select 1")).not.toBe(sqlKey("select 2"));
  });

  it("正则兜底抽取：FROM/JOIN/引号/点号/CTE shadow/函数调用", () => {
    expect(extractRefNamesByRegex("select * from df_a a join \"df_b\" b on 1=1")).toEqual(["df_a", "df_b"]);
    expect(extractRefNamesByRegex("with df_x as (select 1) select * from df_x")).toEqual([]);
    expect(extractRefNamesByRegex("select * from cat.sch.df_c")).toEqual(["cat.sch.df_c", "df_c"]);
    // 函数调用不是表引用（冒烟发现的误报：`read_csv(...)` 曾被当成 df 名）
    expect(extractRefNamesByRegex("select * from read_csv('D:/tmp/a.csv')")).toEqual([]);
    expect(extractRefNamesByRegex("select * from df_a join unnest(x) on 1=1")).toEqual(["df_a"]);
  });
});

describe("X38 parser 主解析（sql-refs）", () => {
  it("tableList 抽名 + CTE shadow + 多语句", () => {
    expect(extractSqlRefs("WITH df_x AS (SELECT * FROM t) SELECT * FROM df_x JOIN df_y y ON 1=1")).toEqual({
      names: ["t", "df_y"],
      parsed: true,
    });
    const multi = extractSqlRefs("select 1; select * from df_z");
    expect(multi.parsed).toBe(true);
    expect(multi.names).toEqual(["df_z"]);
  });

  it("无表引用是权威结果（不回落地正则）", () => {
    expect(extractSqlRefs("SELECT 1 AS x")).toEqual({ names: [], parsed: true });
  });

  it("parser 不可解析的方言语法回落正则", () => {
    const result = extractSqlRefs("SELECT * FROM df_k QUALIFY row_number() over () = 1");
    if (!result.parsed) expect(result.names).toContain("df_k");
  });
});

describe("X38 computeLineage（节点自述）", () => {
  it("dataFrame：provides = df 键，refs = sourceDataFrames / SQL 标识符 / SQL 身份键", () => {
    const lineage = computeLineage(dfFrom("d2", "df_clean", "select * from df_raw", ["df_raw"]));
    expect(lineage.provides).toEqual(["df:df_clean"]);
    const keys = lineage.refs.map((r) => r.key);
    expect(keys).toContain("df:df_raw");
    expect(keys.filter((k) => k === "df:df_raw")).toHaveLength(1); // 两通道命中同一键只留一条
    expect(keys.some((k) => k.startsWith("sql:"))).toBe(true);
    expect(lineage.refs.find((r) => r.key === "df:df_raw")?.via).toBe("sourceDfs");
  });

  it("sqlQuery：provides = SQL 身份键（F4 上游侧）", () => {
    const lineage = computeLineage(sqlNode("q1", "SELECT * FROM df_raw"));
    expect(lineage.provides).toHaveLength(1);
    expect(lineage.provides[0].startsWith("sql:")).toBe(true);
  });

  it("chart / report：refs 取 sourceDf / sourceRefs", () => {
    expect(computeLineage(chartNode("c1", "DF: df_x")).refs).toEqual([{ key: "df:df_x", via: "sourceDf" }]);
    expect(computeLineage(reportNode("r1", ["df_a", "DF: df_b"])).refs.map((r) => r.key)).toEqual(["df:df_a", "df:df_b"]);
  });

  it("sourceTable 不产键（本期范围外）", () => {
    const lineage = computeLineage({ id: "s1", data: { type: "sourceTable", tableName: "orders" } });
    expect(lineage.provides).toEqual([]);
    expect(lineage.refs).toEqual([]);
  });

  it("ensureLineage：basis 一致复用（保留 dismissed），SQL 变更则重算", () => {
    const node = dfFrom("d1", "df_a", "select * from df_b");
    const first = computeLineage(node);
    const withDismissed = { ...node, data: { ...node.data, lineage: { ...first, dismissed: [pairKey("x", "d1")] } } };
    const reused = ensureLineage(withDismissed);
    expect(reused.basis).toBe(first.basis);
    expect(reused.dismissed).toEqual([pairKey("x", "d1")]);
    expect(lineageOf(withDismissed)?.dismissed).toEqual([pairKey("x", "d1")]);

    const edited = { ...withDismissed, data: { ...withDismissed.data, manifest: { sql: "select * from df_c" } } };
    const recomputed = ensureLineage(edited);
    expect(recomputed.basis).not.toBe(first.basis);
    expect(recomputed.refs.map((r) => r.key)).toContain("df:df_c");
    expect(recomputed.dismissed).toEqual([pairKey("x", "d1")]); // 旁路字段继承
  });
});

describe("X38 索引与标定（F1-F4）", () => {
  it("F1 前向：df_b 的 SQL 引用 df_a → df_a→df_b", () => {
    const a = dfNode("a", "df_a");
    const index = indexOf([a]);
    const b = dfFrom("b", "df_b", "select * from df_a");
    upsertLineageNode(index, b);
    const candidates = planFlowEdges(index, [a, b], [], "b");
    expect(candidates.map((c) => [c.sourceId, c.targetId])).toEqual([["a", "b"]]);
    expect(candidates[0].evidence[0].via).toBe("sql");
  });

  it("F1 反向：新 df 落地时补齐既有引用它的消费方", () => {
    const b = dfFrom("b", "df_b", "select * from df_a");
    const index = indexOf([b]);
    expect(unresolvedRefs(index, "b")).toEqual(["df:df_a"]);
    const a = dfNode("a", "df_a");
    upsertLineageNode(index, a);
    const candidates = planFlowEdges(index, [a, b], [], "a");
    expect(candidates.map((c) => [c.sourceId, c.targetId])).toEqual([["a", "b"]]);
    expect(unresolvedRefs(index, "b")).toEqual([]); // 重新解析后不再是 unresolved
  });

  it("F2：chart.sourceDf → df→chart（现状零连线，属新增覆盖）", () => {
    const a = dfNode("a", "df_a");
    const index = indexOf([a]);
    const chart = chartNode("c", "df_a");
    upsertLineageNode(index, chart);
    expect(planFlowEdges(index, [a, chart], [], "c")).toEqual([
      { sourceId: "a", targetId: "c", evidence: [{ key: "df:df_a", via: "sourceDf" }] },
    ]);
  });

  it("F3：report.sourceRefs → df→report（前缀/大小写差异仍命中）", () => {
    const a = dfNode("a", "df_a");
    const index = indexOf([a]);
    const report = reportNode("r", ["DF: DF_A"]);
    upsertLineageNode(index, report);
    expect(planFlowEdges(index, [a, report], [], "r").map((c) => [c.sourceId, c.targetId])).toEqual([["a", "r"]]);
  });

  it("F4：sqlQuery → dataFrame（归一化 SQL 相等）", () => {
    const query = sqlNode("q", "SELECT * FROM df_raw");
    const index = indexOf([query]);
    const df = dfNode("d", "df_out", { manifest: { origin: "observe-load", sql: "  select  *\nfrom df_raw;", datasource: "memory" } });
    upsertLineageNode(index, df);
    const candidates = planFlowEdges(index, [query, df], [], "d");
    expect(candidates.map((c) => [c.sourceId, c.targetId])).toEqual([["q", "d"]]);
    expect(candidates[0].evidence.some((e) => e.via === "sqlEqual")).toBe(true);
  });

  it("F4 反向：sqlQuery 后于 df 落地也补边", () => {
    const df = dfNode("d", "df_out", { manifest: { origin: "observe-load", sql: "select * from df_raw", datasource: "memory" } });
    const index = indexOf([df]);
    const query = sqlNode("q", "select * from df_raw");
    upsertLineageNode(index, query);
    expect(planFlowEdges(index, [df, query], [], "q").map((c) => [c.sourceId, c.targetId])).toEqual([["q", "d"]]);
  });

  it("唯一命中：0 命中不建边；≥2 命中（同 dfName 两个节点）也不建边", () => {
    const b = dfFrom("b", "df_b", "select * from df_missing");
    const index = indexOf([b]);
    upsertLineageNode(index, b);
    expect(planFlowEdges(index, [b], [], "b")).toEqual([]);

    const a1 = dfNode("a1", "df_dup");
    const a2 = dfNode("a2", "df_dup");
    const index2 = indexOf([a1, a2]);
    const c = dfFrom("c", "df_c", "select * from df_dup");
    upsertLineageNode(index2, c);
    expect(planFlowEdges(index2, [a1, a2, c], [], "c")).toEqual([]);
    expect(resolveProvider(index2, "df:df_dup")).toBeNull();
  });

  it("dismissed：用户删过的节点对不再重建", () => {
    const a = dfNode("a", "df_a");
    const index = indexOf([a]);
    const b = { ...dfFrom("b", "df_b", "select * from df_a"), data: { ...dfFrom("b", "df_b", "select * from df_a").data, lineage: { v: 1, provides: ["df:df_b"], refs: [{ key: "df:df_a", via: "sql" }], dismissed: [pairKey("a", "b")] } } };
    upsertLineageNode(index, b);
    expect(planFlowEdges(index, [a, b], [], "b")).toEqual([]);
  });

  it("幂等：重复 upsert 不放大 providers/refOwners", () => {
    const index = createLineageIndex();
    const a = dfNode("a", "df_a");
    upsertLineageNode(index, a);
    upsertLineageNode(index, a);
    expect(index.providers.get("df:df_a")?.size).toBe(1);
    unregisterLineageNode(index, "a");
    expect(index.providers.size).toBe(0);
    expect(index.byNode.size).toBe(0);
  });

  it("CTE shadow：WITH df_x 不会连到真 df_x", () => {
    const real = dfNode("real", "df_x");
    const index = indexOf([real]);
    const shadowing = dfFrom("s", "df_out", "with df_x as (select 1) select * from df_x");
    upsertLineageNode(index, shadowing);
    expect(planFlowEdges(index, [real, shadowing], [], "s")).toEqual([]);
  });

  it("禁环：两个 df 互相引用只留一条边", () => {
    const a = dfFrom("a", "df_a", "select * from df_b");
    const index = indexOf([a]);
    const b = dfFrom("b", "df_b", "select * from df_a");
    upsertLineageNode(index, b);
    const candidates = planFlowEdges(index, [a, b], [], "b");
    expect(candidates).toHaveLength(1);
  });
});

describe("X38 不传递（I4）", () => {
  const chain = () => {
    const a = dfNode("a", "df_a");
    const b = dfFrom("b", "df_b", "select * from df_a");
    const c = dfFrom("c", "df_c", "select * from df_b"); // 只引用 b，不引用 a
    return { a, b, c };
  };

  const greenEdge = (source: string, target: string, flow: "inferred" | undefined) => ({
    id: `e-${source}-${target}`,
    source,
    target,
    data: flow ? { lineage: { flow } } : { lineageKind: "data" },
  });

  it("df_a→df_b、df_b→df_c 不产生 df_a→df_c", () => {
    const { a, b, c } = chain();
    const index = indexOf([a, b]);
    upsertLineageNode(index, c);
    const candidates = planFlowEdges(index, [a, b, c], [greenEdge("a", "b", "inferred")], "c");
    expect(candidates.map((x) => [x.sourceId, x.targetId])).toEqual([["b", "c"]]);
  });

  it("assertDirectEvidence：证据边通过，注入的传递边必须报违规", () => {
    const { a, b, c } = chain();
    const ok = [greenEdge("a", "b", "inferred"), greenEdge("b", "c", "inferred")];
    expect(assertDirectEvidence([a, b, c], ok)).toEqual([]);

    const transitive = [...ok, greenEdge("a", "c", "inferred")];
    const violations = assertDirectEvidence([a, b, c], transitive);
    expect(violations).toHaveLength(1);
    expect(violations[0]).toContain("a->c");
  });

  it("声明边（无 flow 标记 / flow:declared）不受闸门约束", () => {
    const { a, c } = chain();
    expect(assertDirectEvidence([a, c], [greenEdge("a", "c", undefined)])).toEqual([]);
  });
});

describe("X38 紫虚线互不干扰", () => {
  it("语义边不进绿边台账/闸门，绿边也不进紫边判定", () => {
    const a = dfNode("a", "df_a");
    const b = dfNode("b", "df_b");
    const semantic = { id: "e-a-b-sem", source: "a", target: "b", data: { lineageKind: "semantic" } };
    const index = rebuildLineageIndex([a, b], [semantic]);
    expect(index.pairs.size).toBe(0); // 紫边不占绿边 pair
    expect(assertDirectEvidence([a, b], [semantic])).toEqual([]);
    registerLineageEdge(index, "a", "b");
    expect(index.pairs.has(pairKey("a", "b"))).toBe(true);
  });
});

describe("X38 评审修正（PR #70 review）", () => {
  it("L1：parser 的写入侧 action 不算上游（INSERT INTO / UPDATE / CREATE 目标）", () => {
    expect(extractSqlRefs("insert into df_new select * from df_a").names).toEqual(["df_a"]);
    expect(extractSqlRefs("create table df_new as select * from df_a").names).toEqual(["df_a"]);
    expect(extractSqlRefs("update df_new set x = 1").names).toEqual([]);
  });

  it("L1：正则兜底同样剔除写入目标", () => {
    expect(extractRefNamesByRegex("insert into df_x select * from df_a")).toEqual(["df_a"]);
    expect(extractRefNamesByRegex("update df_x set a = (select max(a) from df_y)")).toEqual(["df_y"]);
  });

  it("ensureLineage：basis 一致时原样复用（含 sqlRefs / unresolved），不用正则重算覆盖", () => {
    const node = dfNode("d", "df_out", { manifest: { sql: "select 1 as x" } });
    const withLineage = {
      ...node,
      data: {
        ...node.data,
        lineage: {
          v: 1,
          provides: ["df:df_out"],
          refs: [{ key: "df:df_a", via: "sql" }],
          basis: computeLineage(node).basis,
          sqlRefs: ["df_a"],
          unresolved: ["df:df_a"],
        },
      },
    };
    const reused = ensureLineage(withLineage);
    expect(reused.refs).toEqual([{ key: "df:df_a", via: "sql" }]);
    expect(reused.sqlRefs).toEqual(["df_a"]);
    expect(reused.unresolved).toEqual(["df:df_a"]);
    // 内容变了（SQL 改了）→ 用新内容重算；旧 sqlRefs 属于旧 SQL，必须丢弃（不造假证据）
    const edited = { ...withLineage, data: { ...withLineage.data, manifest: { sql: "select * from df_b" } } };
    const recomputed = ensureLineage(edited);
    expect(recomputed.sqlRefs).toBeUndefined();
    expect(recomputed.refs.map((r) => r.key)).toContain("df:df_b");
    expect(recomputed.refs.map((r) => r.key)).not.toContain("df:df_a");
    // 服务端下发新 sqlRefs 时以服务端为准
    const withFresh = ensureLineage(edited, { sqlRefs: ["df_c"] });
    expect(withFresh.sqlRefs).toEqual(["df_c"]);
    expect(withFresh.refs.map((r) => r.key)).toContain("df:df_c");
  });
});
