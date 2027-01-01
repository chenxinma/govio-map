/**
 * X38：canvas-store 接线（血缘索引 → 绿边）集成测试。
 *
 * 驱动方式与 `canvas-store.test.ts` 相同：直接 `useCanvasStore.getState().createGovioNode(event)`。
 * 覆盖（设计 §9 / §12）：
 *  - F1 df→df（sourceDataFrames 通道 / stdout 丢失时 SQL 标识符兜底）
 *  - F2 df→chart（现状零连线，属新增覆盖）、F3 df→report、F4 sqlQuery→df
 *  - 扇出禁止（场景 A1）：引用 R 后同回合证据链只产出证据边，R 出度 0
 *  - 无证据时声明边仍落链根（场景 R1/R2 兜底）
 *  - dismissed：用户删掉推断边后，上游重建也不复活
 *  - 紫虚线零回归：本任务不新增 `lineageKind:'semantic'` 边
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.stubGlobal("localStorage", {
  store: new Map<string, string>(),
  getItem(k: string) { return this.store.get(k) ?? null; },
  setItem(k: string, v: string) { this.store.set(k, v); },
  removeItem(k: string) { this.store.delete(k); },
});

import { useCanvasStore } from "../../src/store/canvas-store.js";
import { lineageOf } from "../../src/utils/lineage-index.js";
import { lineageEdgeAppearance } from "../../src/utils/lineage.js";
import type { CanvasEvent } from "../../src/services/canvas-service.js";
import type { Edge, Node } from "@xyflow/react";

const baseEvent = (over: Partial<CanvasEvent> & { nodeType: CanvasEvent["nodeType"] }): CanvasEvent => ({
  type: "govio_node_create",
  title: "T",
  ...over,
});

const dfEvent = (dfName: string, extra: Partial<CanvasEvent> = {}): CanvasEvent =>
  baseEvent({
    nodeType: "dataFrame",
    title: `DF: ${dfName}`,
    dfName,
    sourceName: "memory",
    totalRows: 10,
    totalColumns: 2,
    columns: [{ name: "a", nonNull: 10, dtype: "BIGINT" }],
    ...extra,
  });

const memoryLoad = (dfName: string, sql: string, sourceDataFrames?: string[], extra: Partial<CanvasEvent> = {}): CanvasEvent =>
  dfEvent(dfName, {
    manifest: {
      schemaVersion: 1,
      origin: "observe-load",
      sql,
      datasource: "memory",
      dfName,
      executedAt: "2026-12-18T00:00:00.000Z",
      sessionId: "sess-x38",
      ...(sourceDataFrames ? { sourceDataFrames } : {}),
    } as never,
    ...extra,
  });

const greenPairs = (edges: Edge[]): string[] =>
  edges
    .filter((e) => {
      const data = e.data as Record<string, unknown> | undefined;
      return !data || data.lineageKind !== "semantic";
    })
    .map((e) => `${e.source}->${e.target}`)
    .sort();

const flowOf = (edges: Edge[]): string[] =>
  edges
    .map((e) => (e.data as Record<string, unknown> | undefined)?.lineage)
    .filter((l): l is Record<string, unknown> => Boolean(l) && typeof l === "object")
    .map((l) => `${l.flow}:${JSON.stringify(l.evidence)}`);

describe("X38 canvas-store：四条家族建边", () => {
  beforeEach(() => {
    useCanvasStore.getState().clearCanvas();
  });

  it("F1：--memory 的 sourceDataFrames → df→df（不重复画边）", () => {
    const st = useCanvasStore.getState();
    st.createGovioNode(dfEvent("df_raw"));
    const rawId = useCanvasStore.getState().nodes[0].id;

    st.createGovioNode(
      memoryLoad("df_clean", "select * from df_raw", ["df_raw"], {
        sourceRefs: [{ label: "df_raw" }],
        // 服务端 parser 结果随事件下发
        lineage: { sqlRefs: ["df_raw"] },
      }),
    );

    const { nodes, edges } = useCanvasStore.getState();
    const cleanId = nodes[1].id;
    expect(greenPairs(edges)).toEqual([`${rawId}->${cleanId}`]);
    expect(flowOf(edges)[0]).toContain("inferred");
    // 节点自述写进 data.lineage，且在画布上被持久化
    const lineage = lineageOf(nodes[1]);
    expect(lineage?.provides).toEqual(["df:df_clean"]);
    expect(lineage?.refs.map((r) => r.key)).toContain("df:df_raw");
  });

  it("F1 兜底：stdout 丢了 source_tables，SQL 标识符仍能补回边", () => {
    const st = useCanvasStore.getState();
    st.createGovioNode(dfEvent("df_raw"));
    st.createGovioNode(memoryLoad("df_clean", 'select * from "DF_RAW"'));
    expect(greenPairs(useCanvasStore.getState().edges)).toHaveLength(1);
  });

  it("F2：chart.sourceDf → df→chart（新增覆盖）", () => {
    const st = useCanvasStore.getState();
    st.createGovioNode(dfEvent("df_a"));
    const dfId = useCanvasStore.getState().nodes[0].id;
    st.createGovioNode(baseEvent({
      nodeType: "chart",
      title: "月度销售额",
      sourceDf: "DF: df_a",
      config: { type: "bar", data: [] },
    }));
    const chartId = useCanvasStore.getState().nodes[1].id;
    expect(greenPairs(useCanvasStore.getState().edges)).toEqual([`${dfId}->${chartId}`]);
  });

  it("F3：report.sourceRefs → df→report", () => {
    const st = useCanvasStore.getState();
    st.createGovioNode(dfEvent("df_a"));
    const dfId = useCanvasStore.getState().nodes[0].id;
    st.createGovioNode(baseEvent({
      nodeType: "report",
      title: "Diff: df_a vs df_a",
      reportType: "diff",
      content: "",
      sourceRefs: [{ label: "df_a" }],
    }));
    const reportId = useCanvasStore.getState().nodes[1].id;
    expect(greenPairs(useCanvasStore.getState().edges)).toEqual([`${dfId}->${reportId}`]);
  });

  it("F4：sqlQuery → dataFrame（归一化 SQL 相等）", () => {
    const st = useCanvasStore.getState();
    st.createGovioNode(baseEvent({ nodeType: "sqlQuery", title: "Q", sql: "SELECT * FROM df_raw", outputColumns: [] }));
    const queryId = useCanvasStore.getState().nodes[0].id;
    st.createGovioNode(memoryLoad("df_out", "  select  *\nfrom df_raw;"));
    const dfId = useCanvasStore.getState().nodes[1].id;
    expect(greenPairs(useCanvasStore.getState().edges)).toEqual([`${queryId}->${dfId}`]);
  });
});

describe("X38 canvas-store：回合作用域（扇出禁止）", () => {
  beforeEach(() => {
    useCanvasStore.getState().clearCanvas();
  });

  it("场景 A1：引用 R 后同回合的证据链只产出证据边，R 出度 0", () => {
    const st = useCanvasStore.getState();
    st.createGovioNode(dfEvent("df_ref"));
    st.createGovioNode(dfEvent("df_src"));
    const { nodes } = useCanvasStore.getState();
    const refId = nodes[0].id;
    const srcId = nodes[1].id;
    const referencedNodes = [{ nodeId: refId, label: "DF: df_ref" }];

    // 同回合：df1（引用 df_src）→ df2（引用 df1）→ chart（sourceDf=df2），每个事件都带同一份引用
    st.createGovioNode(memoryLoad("df_1", "select * from df_src", ["df_src"], { referencedNodes }));
    const df1Id = useCanvasStore.getState().nodes[2].id;
    st.createGovioNode(memoryLoad("df_2", "select * from df_1", ["df_1"], { referencedNodes }));
    const df2Id = useCanvasStore.getState().nodes[3].id;
    st.createGovioNode(baseEvent({
      nodeType: "chart",
      title: "c",
      sourceDf: "df_2",
      config: { type: "bar", data: [] },
      referencedNodes,
    }));
    const chartId = useCanvasStore.getState().nodes[4].id;

    const { edges } = useCanvasStore.getState();
    expect(greenPairs(edges)).toEqual([
      `${srcId}->${df1Id}`,
      `${df1Id}->${df2Id}`,
      `${df2Id}->${chartId}`,
    ].sort());
    expect(edges.filter((e) => e.source === refId)).toHaveLength(0); // R 不再扇出
  });

  it("无证据时才落声明边：R→仅链根（不往下扇）", () => {
    const st = useCanvasStore.getState();
    st.createGovioNode(dfEvent("df_ref"));
    const refId = useCanvasStore.getState().nodes[0].id;
    const referencedNodes = [{ nodeId: refId, label: "DF: df_ref" }];

    // df_1 的 SQL 引用画布上不存在的对象 → 无证据 → 链根 → 声明边
    st.createGovioNode(memoryLoad("df_1", "select * from df_ghost", undefined, { referencedNodes }));
    const df1Id = useCanvasStore.getState().nodes[1].id;
    // df_2 引用 df_1 → 有证据 → 不再接受声明边
    st.createGovioNode(memoryLoad("df_2", "select * from df_1", ["df_1"], { referencedNodes }));
    const df2Id = useCanvasStore.getState().nodes[2].id;

    const { edges } = useCanvasStore.getState();
    expect(greenPairs(edges)).toEqual([`${refId}->${df1Id}`, `${df1Id}->${df2Id}`].sort());
    const declared = edges.find((e) => e.target === df1Id)?.data as Record<string, unknown>;
    expect((declared.lineage as Record<string, unknown>).flow).toBe("declared");
  });

  it("场景 A2：完全无引用时整条链仍自动接通（不再悬空）", () => {
    const st = useCanvasStore.getState();
    st.createGovioNode(dfEvent("df_a"));
    const aId = useCanvasStore.getState().nodes[0].id;
    st.createGovioNode(memoryLoad("df_b", "select * from df_a", ["df_a"]));
    const bId = useCanvasStore.getState().nodes[1].id;
    st.createGovioNode(baseEvent({ nodeType: "chart", title: "c", sourceDf: "df_b", config: { type: "bar", data: [] } }));
    const chartId = useCanvasStore.getState().nodes[2].id;
    expect(greenPairs(useCanvasStore.getState().edges)).toEqual([`${aId}->${bId}`, `${bId}->${chartId}`].sort());
  });
});

describe("X38 canvas-store：守卫与零回归", () => {
  beforeEach(() => {
    useCanvasStore.getState().clearCanvas();
  });

  it("dismissed：用户删掉推断边后，同 dfName 重跑（dup 路径）不复活", () => {
    const st = useCanvasStore.getState();
    st.createGovioNode(dfEvent("df_a"));
    st.createGovioNode(memoryLoad("df_b", "select * from df_a", ["df_a"]));
    const bId = useCanvasStore.getState().nodes[1].id;
    const edgeId = useCanvasStore.getState().edges[0].id as string;

    st.deleteEdges([edgeId]);
    expect(useCanvasStore.getState().edges).toHaveLength(0);
    expect(lineageOf(useCanvasStore.getState().nodes[1])?.dismissed?.length).toBe(1);

    // 同一 df_b 再收到一次加载事件（去重走 dup 分支）→ 不得重建被删的边
    st.createGovioNode(memoryLoad("df_b", "select * from df_a", ["df_a"], { sourceRefs: [{ label: "df_a" }] }));
    expect(useCanvasStore.getState().edges).toHaveLength(0);
    expect(useCanvasStore.getState().nodes.some((n) => n.id === bId)).toBe(true);
  });

  it("updateNodeData 补建证据边：SQL 编辑器「先建 df、后写回 SQL」顺序也能连上（F4）", () => {
    const st = useCanvasStore.getState();
    // 1) 空的 SQL 节点（新 Query）
    st.createManualSQLNode();
    const sqlNodeId = useCanvasStore.getState().nodes[0].id;
    // 2) SQL 编辑器执行 → df 节点先到（此时候 SQL 节点还空，F4 不命中）
    const sql = "select * from read_csv('D:/tmp/sfsc.csv')";
    st.createGovioNode(
      dfEvent("df_v0e44e", {
        manifest: {
          schemaVersion: 1,
          origin: "sql-editor",
          sql,
          datasource: "memory",
          dfName: "df_v0e44e",
          executedAt: "2026-12-18T00:00:00.000Z",
          sessionId: "s",
        } as never,
      }),
    );
    const dfNodeId = useCanvasStore.getState().nodes[1].id;
    expect(useCanvasStore.getState().edges).toHaveLength(0);
    // df 的 SQL 身份引用已记下（唯一命中 0 个 provider：SQL 节点此时还空 → 暂无边）
    expect(lineageOf(useCanvasStore.getState().nodes[1])?.refs.some((r) => r.key.startsWith("sql:"))).toBe(true);

    // 3) 执行成功回写 SQL（commitSQL → updateNodeData）→ F4 证据边自动补出
    st.updateNodeData(sqlNodeId, { sql });
    expect(greenPairs(useCanvasStore.getState().edges)).toEqual([`${sqlNodeId}->${dfNodeId}`]);
    const flow = (useCanvasStore.getState().edges[0].data as Record<string, unknown>).lineage as Record<string, unknown>;
    expect(flow.flow).toBe("inferred");
  });

  it("updateNodeData 不重建被 dismissed 的边", () => {
    const st = useCanvasStore.getState();
    st.createGovioNode(dfEvent("df_a"));
    st.createGovioNode(memoryLoad("df_b", "select * from df_a", ["df_a"]));
    const bId = useCanvasStore.getState().nodes[1].id;
    st.deleteEdges([useCanvasStore.getState().edges[0].id as string]);

    st.updateNodeData(bId, { manifest: { ...(useCanvasStore.getState().nodes[1].data as Record<string, unknown>).manifest } as never });
    expect(useCanvasStore.getState().edges).toHaveLength(0);
  });

  it("紫虚线零回归：语义边形状/Handle 不变，且本任务不新增 semantic 边", () => {
    const st = useCanvasStore.getState();
    const semanticRef = { entityType: "Metric" as const, id: "M1", code: "m1", name: "销售额" };
    st.createGovioNode(baseEvent({ nodeType: "sqlQuery", title: "Q1", sql: "select 1", outputColumns: [], semanticRefs: [semanticRef] }));
    st.createGovioNode(baseEvent({ nodeType: "sqlQuery", title: "Q2", sql: "select 2", outputColumns: [], semanticRefs: [semanticRef] }));
    const { edges } = useCanvasStore.getState();
    expect(edges).toHaveLength(1);
    const sem = edges[0];
    expect((sem.data as Record<string, unknown>).lineageKind).toBe("semantic");
    expect(sem.type).toBe(lineageEdgeAppearance("semantic").edgeType);
    expect(sem.sourceHandle).toBe("semantic-source");
    expect(sem.targetHandle).toBe("semantic-target");
    expect(flowOf(edges)).toEqual([]); // 紫边不带 X38 的 lineage.flow 标记
  });

  it("sourceRefs 重复 label 与既有 pair 在新建/dup 两条路径都不重复建边", () => {
    const st = useCanvasStore.getState();
    st.createGovioNode(baseEvent({ nodeType: "sourceTable", title: "orders", tableName: "orders" }));
    const tableId = useCanvasStore.getState().nodes[0].id;
    const event = memoryLoad("df_orders", "select * from orders", undefined, {
      sourceRefs: [{ label: "orders" }, { label: "orders" }],
    });
    st.createGovioNode(event);
    const dfId = useCanvasStore.getState().nodes[1].id;
    expect(greenPairs(useCanvasStore.getState().edges)).toEqual([`${tableId}->${dfId}`]);
    expect(useCanvasStore.getState().edges[0].id).toBe(`e-${tableId}-${dfId}`);

    st.createGovioNode(event);
    expect(greenPairs(useCanvasStore.getState().edges)).toEqual([`${tableId}->${dfId}`]);
  });

  it("sourceTable→dataFrame 既有声明通路保持原状（范围外，不新增证据边）", () => {
    const st = useCanvasStore.getState();
    st.createGovioNode(baseEvent({ nodeType: "sourceTable", title: "orders", tableName: "orders" }));
    const tableId = useCanvasStore.getState().nodes[0].id;
    // 表名出现在 df 的 SQL 里：本期只认 df 键空间 → 不产边
    st.createGovioNode(memoryLoad("df_orders", "select * from orders"));
    expect(useCanvasStore.getState().edges).toHaveLength(0);
    // 但既有 sourceRefs(label=tableName) 声明通路仍然建边
    st.createGovioNode(
      memoryLoad("df_orders2", "select * from orders", undefined, { sourceRefs: [{ label: "orders" }] }),
    );
    expect(greenPairs(useCanvasStore.getState().edges)).toEqual([
      `${tableId}->${useCanvasStore.getState().nodes[2].id}`,
    ]);
  });
});

describe("X38 评审修正（PR #70 review）", () => {
  beforeEach(() => {
    useCanvasStore.getState().clearCanvas();
  });

  it("#1 反向补齐后清掉消费方陈旧的 unresolved（有连线就不该再显示「未在画布」）", () => {
    const st = useCanvasStore.getState();
    // report 先落地：引用 df_x，但 df_x 还不在画布
    st.createGovioNode(baseEvent({
      nodeType: "report",
      title: "Diff: df_x vs df_y",
      reportType: "diff",
      content: "",
      sourceRefs: [{ label: "df_x" }, { label: "df_y" }],
    }));
    const reportId = useCanvasStore.getState().nodes[0].id;
    expect(lineageOf(useCanvasStore.getState().nodes[0])?.unresolved).toContain("df:df_x");

    // df_x 落地 → 反向补边，并且 report 的 unresolved 必须清掉 df_x
    st.createGovioNode(dfEvent("df_x"));
    const dfxId = useCanvasStore.getState().nodes[1].id;
    expect(greenPairs(useCanvasStore.getState().edges)).toEqual([`${dfxId}->${reportId}`]);
    expect(lineageOf(useCanvasStore.getState().nodes[0])?.unresolved).toEqual(["df:df_y"]);

    // 删掉 df_x → 提示重新出现（与补齐对称）
    st.deleteNodes([dfxId]);
    expect(useCanvasStore.getState().edges).toHaveLength(0);
    expect(lineageOf(useCanvasStore.getState().nodes[0])?.unresolved).toContain("df:df_x");
  });

  it("#2 同 dfName 重跑（dup 路径）也接进索引：manifest 回填后补出 F1 边", () => {
    const st = useCanvasStore.getState();
    st.createGovioNode(dfEvent("df_a"));
    // 先由 restore / show-dataframe 建出的节点：没有 manifest、没有 lineage 边
    st.createGovioNode(dfEvent("df_b"));
    expect(useCanvasStore.getState().edges).toHaveLength(0);

    // 同一 df_b 再收到一次加载事件（带 manifest）→ 走 dup 分支
    st.createGovioNode(memoryLoad("df_b", "select * from df_a", ["df_a"]));
    const { nodes, edges } = useCanvasStore.getState();
    const aId = nodes[0].id;
    const bId = nodes[1].id;
    expect(greenPairs(edges)).toEqual([`${aId}->${bId}`]);
    expect(lineageOf(nodes[1])?.refs.map((r) => r.key)).toContain("df:df_a");
  });

  it("#3 updateNodeData 不丢服务端 parser 的 sqlRefs（正则复现不了的写法也不掉线）", () => {
    const st = useCanvasStore.getState();
    st.createGovioNode(dfEvent("df_a"));
    const aId = useCanvasStore.getState().nodes[0].id;
    // manifest.sql 里没有 FROM（正则抽不到），但服务端 parser 给出了 sqlRefs
    st.createGovioNode(memoryLoad("df_b", "select 1 as x", undefined, { lineage: { sqlRefs: ["df_a"] } }));
    const bId = useCanvasStore.getState().nodes[1].id;
    expect(greenPairs(useCanvasStore.getState().edges)).toEqual([`${aId}->${bId}`]);
    expect(lineageOf(useCanvasStore.getState().nodes[1])?.sqlRefs).toEqual(["df_a"]);

    // 一次无关的 Manifest 补写（会触发失效重算）→ refs 仍保留 df_a，边不丢
    st.updateNodeData(bId, { manifest: (useCanvasStore.getState().nodes[1].data as Record<string, unknown>).manifest as never });
    expect(greenPairs(useCanvasStore.getState().edges)).toEqual([`${aId}->${bId}`]);
  });

  it("#L1 正则/parser 都不把写入目标当上游（INTO / UPDATE / INSERT 目标）", () => {
    const st = useCanvasStore.getState();
    st.createGovioNode(dfEvent("df_new"));
    st.createGovioNode(memoryLoad("df_out", "insert into df_new select * from df_missing"));
    expect(useCanvasStore.getState().edges).toHaveLength(0);
  });
});

// ── X39：reconcileFlowEdges 一次性全画布血缘补齐 ────────────────────────────────
describe("X39 reconcileFlowEdges：一次性补齐 + 旧边升级（幂等/尊重 dismissed/禁环/不碰紫虚线）", () => {
  beforeEach(() => {
    useCanvasStore.getState().clearCanvas();
  });

  const seedDf = (id: string, dfName: string, sql?: string) => ({
    id, type: "dataFrame", position: { x: 0, y: 0 },
    data: { type: "dataFrame", dfName, title: `DF: ${dfName}`, ...(sql ? { manifest: { origin: "observe-load", sql, datasource: "memory" } } : {}) },
  });
  const seed = (nodes: unknown[], edges: unknown[]) =>
    useCanvasStore.setState({ nodes: nodes as unknown as Node[], edges: edges as unknown as Edge[] });

  it("补建缺失证据边 + 幂等（同一画布跑两次边集完全一致）", () => {
    seed([seedDf("a", "df_a"), seedDf("b", "df_b", "select * from df_a")], []);
    const r1 = useCanvasStore.getState().reconcileFlowEdges();
    expect(r1.added).toBe(1);
    const edges1 = useCanvasStore.getState().edges;
    expect(greenPairs(edges1)).toEqual(["a->b"]);
    expect(flowOf(edges1)[0]).toContain("inferred");
    const r2 = useCanvasStore.getState().reconcileFlowEdges();
    expect(r2.added).toBe(0);
    expect(r2.upgraded).toBe(0);
    expect(useCanvasStore.getState().edges).toEqual(edges1);
  });

  it("旧手搓绿边（edge-a-b，无 flow）有证据 → 升级为 lineageEdge 形状（样式/Handle/动画一致）", () => {
    seed([seedDf("a", "df_a"), seedDf("b", "df_b", "select * from df_a")], [{ id: "edge-a-b", source: "a", target: "b" }]);
    const r = useCanvasStore.getState().reconcileFlowEdges();
    expect(r.upgraded).toBe(1);
    expect(r.added).toBe(0);
    const e = useCanvasStore.getState().edges[0];
    const app = lineageEdgeAppearance("data");
    const lin = (e.data as Record<string, unknown>).lineage as Record<string, unknown>;
    expect(lin.flow).toBe("inferred");
    expect((lin.evidence as Array<{ key: string }>)[0].key).toBe("df:df_a");
    expect(e.style?.stroke).toBe(app.stroke);
    expect(e.animated).toBe(app.animated);
    expect(e.type).toBe(app.edgeType);
  });

  it("无证据可依的历史手搓边保持不动（不删用户既有图）", () => {
    seed([seedDf("a", "df_a"), seedDf("b", "df_b")], [{ id: "edge-a-b", source: "a", target: "b" }]);
    const r = useCanvasStore.getState().reconcileFlowEdges();
    expect(r.upgraded).toBe(0);
    expect(r.added).toBe(0);
    expect(useCanvasStore.getState().edges[0].id).toBe("edge-a-b");
  });

  it("dismissed 的 pair 不复活", () => {
    const st = useCanvasStore.getState();
    st.createGovioNode(dfEvent("df_a"));
    st.createGovioNode(memoryLoad("df_b", "select * from df_a", ["df_a"]));
    const edgeId = useCanvasStore.getState().edges[0].id;
    st.deleteEdges([edgeId]);
    const r = useCanvasStore.getState().reconcileFlowEdges();
    expect(r.added).toBe(0);
    expect(greenPairs(useCanvasStore.getState().edges)).toEqual([]);
  });

  it("成环被丢弃（a→b→c 既有，c→a 会成环 → 不补）", () => {
    seed(
      [seedDf("a", "df_a", "select * from df_c"), seedDf("b", "df_b", "select * from df_a"), seedDf("c", "df_c", "select * from df_b")],
      [
        { id: "e-a-b", source: "a", target: "b", data: { lineageKind: "data", lineage: { flow: "inferred", evidence: [{ key: "df:df_a", via: "sql" }] } } },
        { id: "e-b-c", source: "b", target: "c", data: { lineageKind: "data", lineage: { flow: "inferred", evidence: [{ key: "df:df_b", via: "sql" }] } } },
      ],
    );
    const r = useCanvasStore.getState().reconcileFlowEdges();
    expect(r.added).toBe(0);
    expect(greenPairs(useCanvasStore.getState().edges)).toEqual(["a->b", "b->c"]);
  });

  it("Chart/Report 的 inferred/declared 标记不被改写", () => {
    seed(
      [
        seedDf("a", "df_a"),
        { id: "ch", type: "chart", position: { x: 0, y: 0 }, data: { type: "chart", title: "c", sourceDf: "df_a" } },
        { id: "r", type: "report", position: { x: 0, y: 0 }, data: { type: "report", title: "r", sourceRefs: [{ label: "df_a" }] } },
      ],
      [
        { id: "e-a-ch", source: "a", target: "ch", data: { lineageKind: "data", lineage: { flow: "inferred", evidence: [{ key: "df:df_a", via: "sourceDf" }] } } },
        { id: "e-a-r", source: "a", target: "r", data: { lineageKind: "data", lineage: { flow: "declared", evidence: [] } } },
      ],
    );
    const before = useCanvasStore.getState().edges;
    const r = useCanvasStore.getState().reconcileFlowEdges();
    expect(r.upgraded).toBe(0);
    expect(useCanvasStore.getState().edges).toEqual(before);
  });

  it("紫虚线零回归：semantic 边不被升级/补建/改写", () => {
    const sem = { id: "e-s1-s2-sem", source: "s1", target: "s2", data: { lineageKind: "semantic" }, type: "bezier", animated: false };
    seed(
      [
        { id: "s1", type: "sourceTable", position: { x: 0, y: 0 }, data: { type: "sourceTable", title: "t1", tableName: "t1" } },
        { id: "s2", type: "sourceTable", position: { x: 0, y: 0 }, data: { type: "sourceTable", title: "t2", tableName: "t2" } },
      ],
      [sem],
    );
    const r = useCanvasStore.getState().reconcileFlowEdges();
    expect(r.added).toBe(0);
    expect(r.upgraded).toBe(0);
    expect(useCanvasStore.getState().edges).toEqual([sem]);
  });

  it("评审 L1：同 pair 已有推断边 + 手搓边 → 升级保留原 id 不撞（React Flow key 唯一）", () => {
    seed(
      [seedDf("a", "df_a"), seedDf("b", "df_b", "select * from df_a")],
      [
        { id: "e-a-b", source: "a", target: "b", data: { lineageKind: "data", lineage: { flow: "inferred", evidence: [{ key: "df:df_a", via: "sql" }] } } },
        { id: "xy-edge__manual", source: "a", target: "b" },
      ],
    );
    const r = useCanvasStore.getState().reconcileFlowEdges();
    expect(r.upgraded).toBe(1);
    const ids = useCanvasStore.getState().edges.map((e) => e.id);
    expect(ids).toContain("e-a-b");
    expect(ids).toContain("xy-edge__manual");
    expect(new Set(ids).size).toBe(ids.length);
  });
});
