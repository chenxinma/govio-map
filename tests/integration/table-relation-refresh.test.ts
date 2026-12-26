/**
 * X45 集成测试：画布表关系刷新通道（sourceTable upsert + sourceTableRelations 事件 + 表间语义边重算）。
 *
 * 覆盖：
 *  - 既有 sourceTable（degraded/无关系）收到 sourceTableRelations 事件后补齐语义边（节点不重复）
 *  - 同 qualifiedName 重复 createGovioNode(sourceTable) 走 upsert：id 不变、fields/relations 刷新、
 *    tableRelationsError 清除、语义边幂等
 *  - 关系被删除后刷新 → 陈旧语义边收敛移除；未匹配节点的刷新事件不建节点
 *  - govio_refresh_source_table_relations 工具：okRunner → 事件与回执；failRunner → degraded 留痕；
 *    WS 广播形状 JSON 往返后 store 正常消费
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("../../server/agent.js", () => ({
  runGovioCli: vi.fn(async () => {
    throw new Error("govio-cli not available in tests (mock)");
  }),
}));

vi.stubGlobal("localStorage", {
  store: new Map<string, string>(),
  getItem(k: string) { return this.store.get(k) ?? null; },
  setItem(k: string, v: string) { this.store.set(k, v); },
  removeItem(k: string) { this.store.delete(k); },
});

import govioCanvasExtension from "../../server/extensions/govio-canvas.js";
import { flushGovioNodes, type GovioNodeCreateEvent } from "../../server/govio-node-queue.js";
import type { GraphRow } from "../../server/graph-query.js";
import { useCanvasStore } from "../../src/store/canvas-store.js";
import { findSourceTableNodeIds, planTableSemanticEdgeSync } from "../../src/utils/table-relations.js";
import type { CanvasEvent } from "../../src/services/canvas-service.js";
import type { TableRelation } from "../../src/types/index.js";

const FACT = "chocolate.chocolate.fact_sales";
const DIM_PRODUCT = "chocolate.chocolate.dim_product";
const DIM_COUNTRY = "chocolate.chocolate.dim_country";
const DIM_CHANNEL = "chocolate.chocolate.dim_channel";

const STAR_ROWS: GraphRow[] = [
  { src: FACT, relationship_type: "many_to_one", description: "事实表产品外键", source_columns: "product_id", target: DIM_PRODUCT, target_columns: "product_id" },
  { src: FACT, relationship_type: "many_to_one", description: "事实表国家外键", source_columns: "country_id", target: DIM_COUNTRY, target_columns: "country_id" },
  { src: FACT, relationship_type: "many_to_one", source_columns: "channel_id", target: DIM_CHANNEL, target_columns: "channel_id" },
];

function okRunner(rows: GraphRow[]) {
  return vi.fn(async (): Promise<GraphRow[]> => rows);
}
function failRunner(message: string) {
  return vi.fn((): Promise<GraphRow[]> => Promise.reject(new Error(message)));
}

interface StubTool {
  name: string;
  description?: string;
  parameters: { required?: string[]; properties?: Record<string, unknown> };
  execute: (toolCallId: string, params: never) => Promise<{ content: Array<{ type: string; text?: string }> }>;
}

function makePiStub(deps: { runGraphQuery?: (cypher: string) => Promise<GraphRow[]> } = {}) {
  const tools = new Map<string, StubTool>();
  const piStub = {
    registerTool: (tool: StubTool) => { tools.set(tool.name, tool); },
    on: () => () => {},
  };
  govioCanvasExtension(piStub as unknown as Parameters<typeof govioCanvasExtension>[0], deps);
  return tools;
}

const sourceTableEvent = (over: Partial<CanvasEvent> = {}): CanvasEvent => ({
  type: "govio_node_create",
  nodeType: "sourceTable",
  title: "fact_sales",
  tableName: "fact_sales",
  database: "chocolate",
  datasource: "chocolate",
  datasourceType: "duckdb",
  schema: "chocolate",
  qualifiedName: FACT,
  fields: [{ name: "order_id", type: "BIGINT", nullable: false }],
  ...over,
});

const relationsFromStar = (): TableRelation[] => [
  { targetTable: DIM_PRODUCT, relationshipType: "many_to_one", description: "事实表产品外键", sourceColumns: ["product_id"], targetColumns: ["product_id"], targetQualifiedName: DIM_PRODUCT },
  { targetTable: DIM_COUNTRY, relationshipType: "many_to_one", description: "事实表国家外键", sourceColumns: ["country_id"], targetColumns: ["country_id"], targetQualifiedName: DIM_COUNTRY },
  { targetTable: DIM_CHANNEL, relationshipType: "many_to_one", sourceColumns: ["channel_id"], targetColumns: ["channel_id"], targetQualifiedName: DIM_CHANNEL },
];

const relationKeys = (data: unknown): string[] => {
  const d = data as Record<string, unknown>;
  return ["tableRelations", "tableRelationsSource", "tableRelationsError"].filter((k) => k in d);
};

describe("X45：sourceTable 关系刷新与 upsert", () => {
  beforeEach(() => {
    flushGovioNodes();
    useCanvasStore.getState().clearCanvas();
  });

  it("既有 4 节点 degraded → sourceTableRelations 事件后补齐 3 条语义边，节点总数不变", () => {
    const store = useCanvasStore.getState();
    for (const [qualified, table] of [
      [FACT, "fact_sales"],
      [DIM_PRODUCT, "dim_product"],
      [DIM_COUNTRY, "dim_country"],
      [DIM_CHANNEL, "dim_channel"],
    ] as const) {
      store.createGovioNode(sourceTableEvent({
        title: table,
        tableName: table,
        qualifiedName: qualified,
        tableRelationsError: "spawn govio-cli ENOENT",
      }));
    }
    expect(useCanvasStore.getState().nodes).toHaveLength(4);
    expect(useCanvasStore.getState().edges).toHaveLength(0);
    const factBefore = useCanvasStore.getState().nodes.find(
      (n) => (n.data as Record<string, unknown>).qualifiedName === FACT,
    )!;
    expect(relationKeys(factBefore.data)).toContain("tableRelationsError");

    useCanvasStore.getState().createGovioNode({
      type: "govio_node_create",
      nodeType: "sourceTableRelations",
      title: FACT,
      qualifiedName: FACT,
      tableRelations: relationsFromStar(),
      tableRelationsSource: "graph",
    });

    const { nodes, edges } = useCanvasStore.getState();
    expect(nodes).toHaveLength(4);
    const factAfter = nodes.find((n) => (n.data as Record<string, unknown>).qualifiedName === FACT)!;
    expect(factAfter.id).toBe(factBefore.id);
    expect((factAfter.data as Record<string, unknown>).tableRelations).toHaveLength(3);
    expect((factAfter.data as Record<string, unknown>).tableRelationsSource).toBe("graph");
    expect(relationKeys(factAfter.data)).not.toContain("tableRelationsError");

    expect(edges).toHaveLength(3);
    expect(edges.every((e) => (e.data as Record<string, unknown>).lineageKind === "semantic")).toBe(true);
    expect(edges.every((e) => Array.isArray((e.data as Record<string, unknown>).tableRelations))).toBe(true);
    expect(edges.every((e) => typeof e.label === "string" && e.label.length > 0)).toBe(true);
    expect(edges.every((e) => e.source === factAfter.id)).toBe(true);
  });

  it("同 qualifiedName 重复 createGovioNode(sourceTable) 为 upsert：id 不变、fields 刷新、错误清除、边幂等", () => {
    const store = useCanvasStore.getState();
    store.createGovioNode(sourceTableEvent({ tableRelationsError: "degraded" }));
    const firstId = useCanvasStore.getState().nodes[0].id;
    expect(useCanvasStore.getState().nodes).toHaveLength(1);

    // 第二次：同 qualifiedName，带新字段 + 关系（目标节点不存在 → 无候选边，但节点数据刷新）
    store.createGovioNode(sourceTableEvent({
      fields: [{ name: "amount", type: "DOUBLE", nullable: true }],
      tableRelations: relationsFromStar(),
      tableRelationsSource: "graph",
    }));
    let state = useCanvasStore.getState();
    expect(state.nodes).toHaveLength(1);
    expect(state.nodes[0].id).toBe(firstId);
    const data = state.nodes[0].data as Record<string, unknown>;
    expect((data.fields as Array<{ name: string }>)[0].name).toBe("amount");
    expect(data.tableRelations).toHaveLength(3);
    expect(relationKeys(data)).not.toContain("tableRelationsError");

    // 建好目标节点后再次 upsert → 3 条语义边（重复调用不产生重复边）
    for (const [qualified, table] of [
      [DIM_PRODUCT, "dim_product"],
      [DIM_COUNTRY, "dim_country"],
      [DIM_CHANNEL, "dim_channel"],
    ] as const) {
      store.createGovioNode(sourceTableEvent({ title: table, tableName: table, qualifiedName: qualified }));
    }
    store.createGovioNode(sourceTableEvent({ tableRelations: relationsFromStar(), tableRelationsSource: "graph" }));
    store.createGovioNode(sourceTableEvent({ tableRelations: relationsFromStar(), tableRelationsSource: "graph" }));
    state = useCanvasStore.getState();
    expect(state.nodes).toHaveLength(4);
    expect(state.nodes.filter((n) => (n.data as Record<string, unknown>).qualifiedName === FACT)).toHaveLength(1);
    expect(state.edges).toHaveLength(3);
    const edgeIds = state.edges.map((e) => e.id);
    expect(new Set(edgeIds).size).toBe(3);
  });

  it("关系删除后刷新 → 陈旧语义边收敛移除", () => {
    const store = useCanvasStore.getState();
    store.createGovioNode(sourceTableEvent({ tableRelations: relationsFromStar(), tableRelationsSource: "graph" }));
    for (const [qualified, table] of [
      [DIM_PRODUCT, "dim_product"],
      [DIM_COUNTRY, "dim_country"],
      [DIM_CHANNEL, "dim_channel"],
    ] as const) {
      store.createGovioNode(sourceTableEvent({ title: table, tableName: table, qualifiedName: qualified }));
    }
    expect(useCanvasStore.getState().edges).toHaveLength(3);

    // 只剩 product 一条关系
    store.createGovioNode({
      type: "govio_node_create",
      nodeType: "sourceTableRelations",
      title: FACT,
      qualifiedName: FACT,
      tableRelations: [relationsFromStar()[0]],
      tableRelationsSource: "graph",
    });
    const { nodes, edges } = useCanvasStore.getState();
    expect(nodes).toHaveLength(4);
    expect(edges).toHaveLength(1);
    const dimProduct = nodes.find((n) => (n.data as Record<string, unknown>).qualifiedName === DIM_PRODUCT)!;
    expect(edges[0].target).toBe(dimProduct.id);
  });

  it("刷新事件未匹配到既有节点：不建节点、不改画布（console.warn 留痕）", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    useCanvasStore.getState().createGovioNode({
      type: "govio_node_create",
      nodeType: "sourceTableRelations",
      title: "chocolate.chocolate.no_such_table",
      qualifiedName: "chocolate.chocolate.no_such_table",
      tableRelations: relationsFromStar(),
    });
    const { nodes, edges } = useCanvasStore.getState();
    expect(nodes).toHaveLength(0);
    expect(edges).toHaveLength(0);
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("纯函数匹配：strict 只认全等（不因变体误合并同名跨库），非 strict 退回变体兜底", () => {
    const nodes = [
      { id: "a", data: { type: "sourceTable", tableName: "fact_sales", qualifiedName: "s1.s.fact_sales", schema: "s" } },
      { id: "b", data: { type: "sourceTable", tableName: "fact_sales", qualifiedName: "s2.s.fact_sales", schema: "s" } },
      { id: "legacy", data: { type: "sourceTable", tableName: "dim_product" } },
    ];
    expect(findSourceTableNodeIds(nodes, { qualifiedName: "s1.s.fact_sales" }, { strict: true })).toEqual(["a"]);
    // 变体兜底只用于刷新（非 strict）
    expect(findSourceTableNodeIds(nodes, { tableName: "fact_sales" }, { strict: true })).toEqual(["a", "b"]);
    expect(findSourceTableNodeIds(nodes, { qualifiedName: "x.s.dim_product" }, { strict: true })).toEqual(["legacy"]);
    expect(findSourceTableNodeIds(nodes, { qualifiedName: "x.s.dim_product" })).toEqual(["legacy"]);
  });

  it("纯函数边同步计划：已存在的同向语义边复用 id（更新），不重复新建", () => {
    const nodes = [
      { id: "f", data: { type: "sourceTable", tableName: "fact_sales", qualifiedName: FACT, tableRelations: relationsFromStar() } },
      { id: "p", data: { type: "sourceTable", tableName: "dim_product", qualifiedName: DIM_PRODUCT } },
      { id: "c", data: { type: "sourceTable", tableName: "dim_country", qualifiedName: DIM_COUNTRY } },
      { id: "ch", data: { type: "sourceTable", tableName: "dim_channel", qualifiedName: DIM_CHANNEL } },
    ];
    const existingEdges = [
      { id: "e-f-p-sem", source: "f", target: "p", data: { lineageKind: "semantic" } },
    ];
    const plan = planTableSemanticEdgeSync(nodes, existingEdges, ["f"]);
    const productEntry = plan.upsert.find((u) => u.targetId === "p")!;
    expect(productEntry.existingEdgeId).toBe("e-f-p-sem");
    expect(plan.upsert.find((u) => u.targetId === "c")?.existingEdgeId).toBeUndefined();
    expect(plan.removeEdgeIds).toEqual([]);
  });
});

describe("X45：govio_refresh_source_table_relations 工具", () => {
  beforeEach(() => {
    flushGovioNodes();
    useCanvasStore.getState().clearCanvas();
  });

  const refreshToolParams = (tables: unknown[]) => ({ tables }) as never;

  it("图谱命中 → 推 sourceTableRelations 事件（不含 fields、不建 sourceTable 节点），回执报关系条数", async () => {
    const tools = makePiStub({ runGraphQuery: okRunner(STAR_ROWS) });
    const tool = tools.get("govio_refresh_source_table_relations");
    expect(tool).toBeDefined();
    const res = await tool!.execute("call-1", refreshToolParams([{ qualifiedName: FACT }]));
    const events = flushGovioNodes();
    expect(events).toHaveLength(1);
    const ev = events[0] as GovioNodeCreateEvent;
    expect(ev.nodeType).toBe("sourceTableRelations");
    expect(ev.qualifiedName).toBe(FACT);
    expect(ev.tableRelations).toHaveLength(3);
    expect(ev.tableRelationsSource).toBe("graph");
    expect(ev.tableRelationsError).toBeUndefined();
    expect("fields" in ev).toBe(false);
    expect(res.content[0].text).toContain("relations 3 (graph)");
  });

  it("图谱失败 → 事件带 tableRelationsError（degraded 留痕）；缺标识项跳过不猜", async () => {
    const tools = makePiStub({ runGraphQuery: failRunner("spawn govio-cli ENOENT") });
    const tool = tools.get("govio_refresh_source_table_relations")!;
    const res = await tool.execute("call-2", refreshToolParams([{ qualifiedName: FACT }, {}]));
    const events = flushGovioNodes();
    expect(events).toHaveLength(1);
    expect(events[0].tableRelationsError).toContain("ENOENT");
    expect(events[0].tableRelations).toBeUndefined();
    expect(res.content[0].text).toContain("degraded");
    expect(res.content[0].text).toContain("missing qualifiedName/tableName");
  });

  it("端到端：先 degraded 建节点 → 刷新工具事件经 WS 广播 JSON 往返 → 画布补 3 条边", async () => {
    // 1) 图谱不可用时创建 4 个 sourceTable 节点（degraded）
    const degraded = makePiStub({ runGraphQuery: failRunner("ENOENT") });
    const createTool = degraded.get("govio_create_source_table")!;
    for (const [qualified, table] of [
      [FACT, "fact_sales"],
      [DIM_PRODUCT, "dim_product"],
      [DIM_COUNTRY, "dim_country"],
      [DIM_CHANNEL, "dim_channel"],
    ] as const) {
      await createTool.execute(`create-${table}`, {
        tableName: table,
        database: "chocolate",
        schema: "chocolate",
        qualifiedName: qualified,
        fields: [{ name: "id", type: "BIGINT" }],
      } as never);
      for (const ev of flushGovioNodes()) {
        useCanvasStore.getState().createGovioNode(JSON.parse(JSON.stringify({ type: "govio_node_create", ...ev })) as CanvasEvent);
      }
    }
    expect(useCanvasStore.getState().nodes).toHaveLength(4);
    expect(useCanvasStore.getState().edges).toHaveLength(0);

    // 2) 关系导入图谱后刷新（模拟 ws-handler 广播形状 JSON 往返）
    const healthy = makePiStub({ runGraphQuery: okRunner(STAR_ROWS) });
    const refreshTool = healthy.get("govio_refresh_source_table_relations")!;
    await refreshTool.execute("refresh-fact", refreshToolParams([{ qualifiedName: FACT, tableName: "fact_sales", schema: "chocolate" }]));
    for (const ev of flushGovioNodes()) {
      useCanvasStore.getState().createGovioNode(JSON.parse(JSON.stringify({ type: "govio_node_create", ...ev })) as CanvasEvent);
    }
    const { nodes, edges } = useCanvasStore.getState();
    expect(nodes).toHaveLength(4);
    expect(edges).toHaveLength(3);
    const fact = nodes.find((n) => (n.data as Record<string, unknown>).qualifiedName === FACT)!;
    expect((fact.data as Record<string, unknown>).tableRelations).toHaveLength(3);
    expect(edges.every((e) => e.source === fact.id && e.target !== fact.id)).toBe(true);
    expect(edges.every((e) => (e.data as Record<string, unknown>).lineageKind === "semantic")).toBe(true);
  });
});

describe("X45 评审处置：M1 部分刷新保边 / L1 strict 模糊命中 / I1 降级保留", () => {
  beforeEach(() => {
    flushGovioNodes();
    useCanvasStore.getState().clearCanvas();
  });

  const createTable = (qualified: string, table: string, over: Partial<CanvasEvent> = {}) => {
    useCanvasStore.getState().createGovioNode(sourceTableEvent({
      title: table,
      tableName: table,
      qualifiedName: qualified,
      ...over,
    }));
  };

  it("M1：刷新子集不动「两端都未 touched」的既有语义边", () => {
    // dim_product → dim_country 已有语义边（与 fact 无关）
    const productRel: TableRelation[] = [{
      targetTable: DIM_COUNTRY,
      relationshipType: "many_to_one",
      sourceColumns: ["country_id"],
      targetColumns: ["country_id"],
      targetQualifiedName: DIM_COUNTRY,
    }];
    createTable(DIM_PRODUCT, "dim_product", { tableRelations: productRel, tableRelationsSource: "graph" });
    createTable(DIM_COUNTRY, "dim_country");
    expect(useCanvasStore.getState().edges).toHaveLength(1);
    const unrelatedEdgeId = useCanvasStore.getState().edges[0].id;

    // 只刷新 fact（关系指向 dim_product）：不得删掉 dim_product → dim_country 边
    createTable(FACT, "fact_sales");
    useCanvasStore.getState().createGovioNode({
      type: "govio_node_create",
      nodeType: "sourceTableRelations",
      title: FACT,
      qualifiedName: FACT,
      tableRelations: [relationsFromStar()[0]],
      tableRelationsSource: "graph",
    });
    let state = useCanvasStore.getState();
    expect(state.nodes).toHaveLength(3);
    expect(state.edges).toHaveLength(2);
    expect(state.edges.some((e) => e.id === unrelatedEdgeId)).toBe(true);

    // 刷新 fact 为「ok 且无关系」：只清 fact 自己的边，无关边仍保留
    useCanvasStore.getState().createGovioNode({
      type: "govio_node_create",
      nodeType: "sourceTableRelations",
      title: FACT,
      qualifiedName: FACT,
    });
    state = useCanvasStore.getState();
    expect(state.edges).toHaveLength(1);
    expect(state.edges[0].id).toBe(unrelatedEdgeId);
  });

  it("M1：多表逐事件连续刷新后 3 条语义边稳定（不再只剩最后一张表的边）", () => {
    for (const [qualified, table] of [
      [FACT, "fact_sales"],
      [DIM_PRODUCT, "dim_product"],
      [DIM_COUNTRY, "dim_country"],
      [DIM_CHANNEL, "dim_channel"],
    ] as const) {
      createTable(qualified, table, { tableRelationsError: "degraded" });
    }
    const emit = (qualified: string, relations?: TableRelation[]) => {
      useCanvasStore.getState().createGovioNode({
        type: "govio_node_create",
        nodeType: "sourceTableRelations",
        title: qualified,
        qualifiedName: qualified,
        ...(relations ? { tableRelations: relations, tableRelationsSource: "graph" as const } : {}),
      });
      return useCanvasStore.getState().edges;
    };
    expect(emit(FACT, relationsFromStar())).toHaveLength(3);
    expect(emit(DIM_PRODUCT)).toHaveLength(3);
    expect(emit(DIM_COUNTRY)).toHaveLength(3);
    const finalEdges = emit(DIM_CHANNEL);
    expect(finalEdges).toHaveLength(3);
    expect(useCanvasStore.getState().nodes).toHaveLength(4);
    const factId = useCanvasStore.getState().nodes.find(
      (n) => (n.data as Record<string, unknown>).qualifiedName === FACT,
    )!.id;
    expect(finalEdges.every((e) => e.source === factId)).toBe(true);
    expect(new Set(finalEdges.map((e) => e.id)).size).toBe(3);
  });

  it("L1：strict upsert 只给 tableName 且同名跨 schema 多节点 → 放弃匹配走新建，不覆写既有节点", () => {
    expect(findSourceTableNodeIds(
      [
        { id: "x1", data: { type: "sourceTable", tableName: "orders", qualifiedName: "ds1.s.orders", schema: "s" } },
        { id: "x2", data: { type: "sourceTable", tableName: "orders", qualifiedName: "ds2.s.orders", schema: "s2" } },
      ],
      { tableName: "orders" },
      { strict: true },
    )).toEqual([]);

    createTable("ds1.s.orders", "orders", { title: "orders", schema: "s" });
    createTable("ds2.s.orders", "orders", { title: "orders", schema: "s2" });
    const before = useCanvasStore.getState().nodes.map((n) => (n.data as Record<string, unknown>).qualifiedName);
    useCanvasStore.getState().createGovioNode(sourceTableEvent({
      title: "orders",
      tableName: "orders",
      qualifiedName: undefined,
      schema: undefined,
      fields: [{ name: "new_col", type: "TEXT", nullable: true }],
    }));
    const nodes = useCanvasStore.getState().nodes;
    expect(nodes).toHaveLength(3);
    // 既有两个节点字段未被覆写
    for (const n of nodes.slice(0, 2)) {
      const fields = (n.data as Record<string, unknown>).fields as Array<{ name: string }>;
      expect(fields[0].name).toBe("order_id");
    }
    expect(nodes.map((n) => (n.data as Record<string, unknown>).qualifiedName).slice(0, 2)).toEqual(before);
  });

  it("I1：degraded 刷新保留既有 graph 关系与语义边，仅叠加 error 留痕；随后 ok 空结果才清空", () => {
    createTable(FACT, "fact_sales", { tableRelations: relationsFromStar(), tableRelationsSource: "graph" });
    for (const [qualified, table] of [
      [DIM_PRODUCT, "dim_product"],
      [DIM_COUNTRY, "dim_country"],
      [DIM_CHANNEL, "dim_channel"],
    ] as const) {
      createTable(qualified, table);
    }
    expect(useCanvasStore.getState().edges).toHaveLength(3);

    // 图谱瞬时失败（degraded，无 relations）：保留旧 graph 关系，仅记 error
    useCanvasStore.getState().createGovioNode({
      type: "govio_node_create",
      nodeType: "sourceTableRelations",
      title: FACT,
      qualifiedName: FACT,
      tableRelationsError: "ETIMEDOUT",
    });
    let state = useCanvasStore.getState();
    const fact = state.nodes.find((n) => (n.data as Record<string, unknown>).qualifiedName === FACT)!;
    const factData = fact.data as Record<string, unknown>;
    expect(factData.tableRelations).toHaveLength(3);
    expect(factData.tableRelationsSource).toBe("graph");
    expect(factData.tableRelationsError).toBe("ETIMEDOUT");
    expect(state.edges).toHaveLength(3);

    // 图谱恢复正常且确实无关系（ok）：清空关系与边，error 清除
    useCanvasStore.getState().createGovioNode({
      type: "govio_node_create",
      nodeType: "sourceTableRelations",
      title: FACT,
      qualifiedName: FACT,
    });
    state = useCanvasStore.getState();
    const factAfter = state.nodes.find((n) => (n.data as Record<string, unknown>).qualifiedName === FACT)!;
    expect(relationKeys(factAfter.data)).toEqual([]);
    expect(state.edges).toHaveLength(0);
  });
});
