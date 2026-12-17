import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Node, Edge, Connection, OnNodesChange, OnEdgesChange } from '@xyflow/react';
import { addEdge, applyNodeChanges, applyEdgeChanges, Position } from '@xyflow/react';
import type { CanvasNodeData, DataFrameNodeData, ReferencedNode, RerunRecord, SemanticRef } from '../types';
import { lineageEdge, withSemanticHandles } from '../utils/lineage';
import { apiBaseFrom } from '../utils/share-link';
import { tableSemanticEdgeCandidates } from '../utils/table-relations';
import { relationEdgeLabel } from '../utils/table-relations-ui';
import { MOCK_TABLES } from '../data/mock-tables';
import { nextId, syncCountersFromNodes } from '../services/mock-ai';
import { getLayoutedElements, positionNewNode } from '../utils/layout';
import { withRerunRecord } from '../utils/rerun';
import { getCanvasService, type CanvasEvent } from '../services/canvas-service';

export interface PreviewPanel {
  id: string;
  nodeId: string;
  data: DataFrameNodeData;
  x: number;
  y: number;
  /**
   * 预览数据拿不到时的**用户可见**原因（T3.7 降级语义）。
   *
   * 此前取数失败只 `console.error`，面板依旧渲染成「0 rows」的空表 —— 对导入会话
   * （parquet 不随包，T3.6 裁决 ③）那就是静默失败。现在失败会把原因挂在面板上。
   */
  previewError?: string;
}

/** 返回去掉指定 key 的新对象（复跑进行中/错误态都是临时态，用完即清） */
function withoutKey<T>(map: Record<string, T>, key: string): Record<string, T> {
  const next = { ...map };
  delete next[key];
  return next;
}

interface CanvasStore {
  nodes: Node[];
  edges: Edge[];
  previewPanels: PreviewPanel[];
  /** 正在复跑的节点 ID（临时态，不进 persist 的 partialize，刷新后不会残留「复跑中」） */
  rerunningNodeIds: string[];
  /** 复跑请求本身失败的原因（临时态）；执行成功但结论为漂移/失败的记录走 node.data.rerunHistory */
  rerunErrors: Record<string, string>;

  onNodesChange: OnNodesChange;
  onEdgesChange: OnEdgesChange;
  onConnect: (connection: Connection) => void;

  addSourceTableToCanvas: (tableName: string) => void;
  autoLayout: () => void;
  createGovioNode: (event: CanvasEvent) => void;
  subscribeToCanvas: () => () => void;
  /** 一键复跑：后端按节点固化的 Manifest 重跑 SQL 并对比，返回记录追加到 node.data.rerunHistory */
  rerunDataFrame: (nodeId: string) => Promise<void>;

  openPreviewPanel: (nodeId: string) => void;
  closePreviewPanel: (panelId: string) => void;
  movePreviewPanel: (panelId: string, x: number, y: number) => void;
  updatePreviewPanelData: (panelId: string, previewData: Record<string, unknown>[]) => void;
  /** 预览取数失败：把原因挂到面板上（T3.7 降级语义，不再静默失败）。 */
  setPreviewPanelError: (panelId: string, message: string) => void;

  referencedNodes: ReferencedNode[];
  addReference: (nodeId: string) => void;
  removeReference: (nodeId: string) => void;
  clearReferences: () => void;

  updateNodeData: (nodeId: string, data: Partial<CanvasNodeData>) => void;
  deleteNodes: (nodeIds: string[]) => void;
  deleteEdges: (edgeIds: string[]) => void;
  clearCanvas: () => void;
  hydrateSession: (nodes: Node[], edges: Edge[]) => void;
  createManualSQLNode: () => void;
  restoreCanvas: (dataframes: Array<{ name: string; rows?: number; columns?: number; column_info?: Array<{ name: string; nonNull?: number; dtype: string }> }>) => void;
}

export const useCanvasStore = create<CanvasStore>()(
  persist(
    (set, get) => ({
  nodes: [],
  edges: [],
  previewPanels: [],
  referencedNodes: [],
  rerunningNodeIds: [],
  rerunErrors: {},

  onNodesChange: (changes) => {
    set({ nodes: applyNodeChanges(changes, get().nodes) });
  },

  onEdgesChange: (changes) => {
    set({ edges: applyEdgeChanges(changes, get().edges) });
  },

  onConnect: (connection) => {
    // 手动连线按数据血缘处理（T2.2）：显式标 lineageKind，形状/样式维持现状
    set({ edges: addEdge({ ...connection, data: { lineageKind: 'data' } }, get().edges) });
  },

  addSourceTableToCanvas: (tableName) => {
    const { nodes } = get();
    const tableDef = MOCK_TABLES.find((t) => t.tableName === tableName);
    if (!tableDef) return;
    if (nodes.some((n) => {
      const d = n.data as unknown as CanvasNodeData;
      return d.type === 'sourceTable' && d.tableName === tableName;
    })) return;

    const tableId = nextId('src');
    const newNode: Node = {
      id: tableId,
      type: 'sourceTable',
      position: { x: 0, y: 0 },
      data: {
        type: 'sourceTable',
        title: tableDef.tableName,
        tableName: tableDef.tableName,
        database: tableDef.database,
        fields: tableDef.fields,
        rowCount: tableDef.rowCount,
        createdAt: new Date().toISOString(),
      },
    };

    const pos = positionNewNode(nodes, newNode, []);
    set({ nodes: [...nodes, { ...newNode, position: pos, sourcePosition: Position.Right, targetPosition: Position.Left }] });
  },

  autoLayout: () => {
    const { nodes, edges } = get();
    const { nodes: layoutedNodes } = getLayoutedElements(nodes, edges);
    set({ nodes: layoutedNodes });
  },

  createGovioNode: (event) => {
    const { nodes, edges } = get();
    const nodeId = nextId("gov");
    const now = new Date().toISOString();
    let newNode: Node;

    switch (event.nodeType) {
      case "sqlQuery":
        newNode = {
          id: nodeId,
          type: "sqlQuery",
          position: { x: 0, y: 0 },
          data: {
            type: "sqlQuery",
            title: event.title || "SQL Query",
            createdAt: now,
            sql: event.sql || "",
            outputColumns: event.outputColumns || [],
            ...(event.manifest ? { manifest: event.manifest } : {}),
            // 语义引用（T2.2 口径溯源）：缺失不写键，旧节点形状不变
            ...(event.semanticRefs && event.semanticRefs.length > 0 ? { semanticRefs: event.semanticRefs } : {}),
            // 口径冲突检测结果（T2.3）：缺失不写键，旧节点形状不变
            ...(event.caliberCheck ? { caliberCheck: event.caliberCheck } : {}),
          },
        };
        break;
      case "dataFrame": {
        // `observe load` auto-creates a node and `govio_show_dataframe` may be
        // called for the same df - dedupe by dfName so we never render two
        // nodes for one DataFrame.
        const dupDf = nodes.find(
          (n) =>
            (n.data as unknown as CanvasNodeData).type === "dataFrame" &&
            (n.data as unknown as DataFrameNodeData).dfName === (event.dfName || ""),
        );
        if (dupDf) {
          // 已有节点还没有 Manifest（先由 restoreCanvas / show-dataframe 建节点，
          // 或本功能上线前的历史 sidecar）时回填，保证去重不丢留痕。
          // 已有 Manifest 则不覆盖：同一 dfName 重跑的差异属于 T1.2 漂移对比职责。
          const dupData = dupDf.data as unknown as DataFrameNodeData;
          if (event.manifest && !dupData.manifest) {
            const manifest = event.manifest;
            set((state) => ({
              nodes: state.nodes.map((n) =>
                n.id === dupDf.id ? { ...n, data: { ...n.data, manifest } } : n
              ),
            }));
          }
          // Duplicate dfName — still create edges from sourceRefs so lineage is
          // preserved (e.g. after restoreCanvas or govio_show_dataframe created
          // the node without sourceRefs).
          if (event.sourceRefs && event.sourceRefs.length > 0) {
            set((state) => {
              const addEdges: Edge[] = [];
              for (const ref of event.sourceRefs!) {
                const sourceNode = state.nodes.find((n) => {
                  const d = n.data as unknown as CanvasNodeData;
                  return (
                    d.title === ref.label ||
                    ("tableName" in d && d.tableName === ref.label) ||
                    ("dfName" in d && d.dfName === ref.label)
                  );
                });
                if (sourceNode && !state.edges.some((e) => e.id === `e-${sourceNode.id}-${dupDf.id}`)) {
                  addEdges.push(lineageEdge("data", {
                    id: `e-${sourceNode.id}-${dupDf.id}`,
                    source: sourceNode.id,
                    target: dupDf.id,
                  }));
                }
              }
              return addEdges.length > 0 ? { edges: [...state.edges, ...addEdges] } : {};
            });
          }
          return;
        }
        newNode = {
          id: nodeId,
          type: "dataFrame",
          position: { x: 0, y: 0 },
          data: {
            type: "dataFrame",
            title: event.title || `DF: ${event.dfName}`,
            createdAt: now,
            dfName: event.dfName || "",
            sourceName: event.sourceName || "",
            totalRows: event.totalRows || 0,
            totalColumns: event.totalColumns || 0,
            memoryUsage: event.memoryUsage || "0 B",
            columns: event.columns || [],
            previewData: [],
            ...(event.manifest ? { manifest: event.manifest } : {}),
          },
        };
        break;
      }
      case "report":
        newNode = {
          id: nodeId,
          type: "report",
          position: { x: 0, y: 0 },
          data: {
            type: "report",
            title: event.title || "Report",
            createdAt: now,
            reportType: event.reportType || "diff",
            content: event.content || "",
            sourceRefs: event.sourceRefs || [],
          },
        };
        break;
      case "sourceTable":
        newNode = {
          id: nodeId,
          type: "sourceTable",
          position: { x: 0, y: 0 },
          data: {
            type: "sourceTable",
            title: event.title || event.tableName || "Table",
            createdAt: now,
            tableName: event.tableName || "",
            database: event.database || "",
            fields: event.fields || [],
            // 数据源标注字段按需透传（T2.0）：缺失时不写键，旧节点形状与 UI 回退不变
            ...(event.datasource ? { datasource: event.datasource } : {}),
            ...(event.datasourceType ? { datasourceType: event.datasourceType } : {}),
            ...(event.schema ? { schema: event.schema } : {}),
            ...(event.qualifiedName ? { qualifiedName: event.qualifiedName } : {}),
            // 表间语义关系（X10）：服务端从图谱 RELATES_TO 解析（降级路径为字段级
            // references），拿不到就不建键——不建边、不猜测，旧节点形状与 UI 回退不变
            ...(event.tableRelations && event.tableRelations.length > 0 ? { tableRelations: event.tableRelations } : {}),
            ...(event.tableRelationsSource ? { tableRelationsSource: event.tableRelationsSource } : {}),
            ...(event.tableRelationsError ? { tableRelationsError: event.tableRelationsError } : {}),
          },
        };
        break;
      case "chart":
        newNode = {
          id: nodeId,
          type: "chart",
          position: { x: 0, y: 0 },
          data: {
            type: "chart",
            title: event.title || "Chart",
            createdAt: now,
            sourceDf: event.sourceDf || "",
            config: event.config || { type: "bar", data: [] },
          },
        };
        break;
      default:
        return;
    }

    // Auto-create edges from referenced nodes
    const newEdges: Edge[] = [];
    if (event.referencedNodes) {
      for (const ref of event.referencedNodes) {
        if (nodes.some((n) => n.id === ref.nodeId)) {
          newEdges.push(lineageEdge("data", {
            id: `e-${ref.nodeId}-${nodeId}`,
            source: ref.nodeId,
            target: nodeId,
          }));
        }
      }
    }
    // Match sourceRefs labels to canvas nodes for any node type that carries them
    if (event.sourceRefs) {
      for (const ref of event.sourceRefs) {
        const matched = nodes.find((n) => {
          const d = n.data as unknown as CanvasNodeData;
          return (
            d.title === ref.label ||
            ("tableName" in d && d.tableName === ref.label) ||
            ("dfName" in d && d.dfName === ref.label)
          );
        });
        if (matched && !newEdges.some((e) => e.source === matched.id)) {
          newEdges.push(lineageEdge("data", {
            id: `e-${matched.id}-${nodeId}`,
            source: matched.id,
            target: nodeId,
          }));
        }
      }
    }

    // 语义血缘边（T2.2 口径沿袭）：新 sqlQuery 的 semanticRefs 与既有 sqlQuery 节点
    // 有交集（按 entityType+id 判等）时，从旧节点连一条 lineageKind:"semantic" 边；
    // 同一对节点已有数据血缘边时两线并存（edge id 加 -sem 后缀防冲突）。
    if (event.nodeType === "sqlQuery" && event.semanticRefs && event.semanticRefs.length > 0) {
      const refKeys = new Set(event.semanticRefs.map((r: SemanticRef) => `${r.entityType}:${r.id}`));
      for (const old of nodes) {
        const d = old.data as unknown as CanvasNodeData;
        if (d.type !== "sqlQuery" || !d.semanticRefs || d.semanticRefs.length === 0) continue;
        if (!d.semanticRefs.some((r) => refKeys.has(`${r.entityType}:${r.id}`))) continue;
        newEdges.push(lineageEdge("semantic", {
          id: `e-${old.id}-${nodeId}-sem`,
          source: old.id,
          target: nodeId,
        }));
      }
    }

    // 表间语义血缘边（X10）：新 sourceTable 节点的 tableRelations 与既有 sourceTable 节点
    // 双向匹配（新→既有、既有→新，星型模型里 dim 表可能后上画布）；匹配键容忍
    // 三段式/两段式/裸表名差异（src/utils/table-relations.ts 的后缀变体集合）。
    // 边形状经 lineageEdge('semantic') 工厂派生（与 sqlQuery 语义边同源，样式唯一来源
    // lineage.ts APPEARANCE），id 加 -sem 后缀，同一对节点只保留一条（与数据血缘边可并存）。
    if (event.nodeType === "sourceTable") {
      const candidates = tableSemanticEdgeCandidates(nodes, { id: nodeId, data: newNode.data }, edges);
      for (const { sourceId, targetId, relations } of candidates) {
        const edge = lineageEdge("semantic", {
          id: `e-${sourceId}-${targetId}-sem`,
          source: sourceId,
          target: targetId,
        });
        // X13 关系详情上边：匹配到的关系挂进 edge.data（data.lineageKind 仍由工厂给出、
        // 不被覆盖），label 取同一份关系的**列映射**摘要（X15 起不含关系类型）。
        // 形状/样式/Handle 全部来自 lineageEdge 工厂；没匹配到关系（含 sqlQuery 口径沿袭边、
        // 历史边）时不加 label；关系全部缺列信息时 label 为空串 → 不建 label 键。
        const label = relations && relations.length > 0 ? relationEdgeLabel(relations) : '';
        newEdges.push(
          relations && relations.length > 0
            ? { ...edge, data: { ...edge.data, tableRelations: relations }, ...(label ? { label } : {}) }
            : edge,
        );
      }
    }

    const allEdges = [...edges, ...newEdges];
    const pos = positionNewNode(nodes, newNode, newEdges);
    const positionedNode = { ...newNode, position: pos, sourcePosition: Position.Right, targetPosition: Position.Left };
    set({ nodes: [...nodes, positionedNode], edges: allEdges });
  },

  subscribeToCanvas: () => {
    const canvasService = getCanvasService();
    const unsubscribe = canvasService.subscribe((event) => {
      if (event.type === "govio_node_create") {
        try {
          get().createGovioNode(event);
        } catch (err) {
          console.error("[canvas] createGovioNode error:", err);
        }
      }
    });
    return unsubscribe;
  },

  rerunDataFrame: async (nodeId) => {
    // 同一节点的复跑不并发：按钮在执行期间禁用，这里再兜一层
    if (get().rerunningNodeIds.includes(nodeId)) return;
    set({
      rerunningNodeIds: [...get().rerunningNodeIds, nodeId],
      rerunErrors: withoutKey(get().rerunErrors, nodeId),
    });
    try {
      // 只传 nodeId：复跑用的 SQL/数据源由后端从 canvas sidecar 里固化的 Manifest 读取，
      // 不接受前端传入的 SQL，避免「复跑」变成「重跑当前输入」。
      // X37 收口（原 X25 遗留 2）：API 基址走 apiBaseFrom，不再手写「页面端口 +1」
      //（origin 无端口 → 同源相对路径；hostname 也跟页面真实值而非写死 localhost）。
      const apiBase = apiBaseFrom(window.location.origin) ?? '';
      const res = await fetch(`${apiBase}/api/rerun-dataframe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nodeId }),
      });
      const payload = (await res.json().catch(() => ({}))) as { record?: RerunRecord; error?: string };
      if (!res.ok || !payload.record) throw new Error(payload.error || `HTTP ${res.status}`);
      const record = payload.record;
      // 写入 node.data 后会触发 useChat 的 canvas_save 防抖快照，记录随之落 canvas sidecar
      set((state) => ({
        nodes: state.nodes.map((n) =>
          n.id === nodeId
            ? { ...n, data: withRerunRecord(n.data as unknown as DataFrameNodeData, record) }
            : n
        ),
      }));
    } catch (err) {
      // 请求本身失败（后端未启动 / sidecar 里找不到该节点）：只在节点上临时提示，
      // 不写进留痕——留痕里的记录必须对应一次真实执行过的复跑。
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[rerun] 复跑请求失败 (${nodeId}):`, message);
      set({ rerunErrors: { ...get().rerunErrors, [nodeId]: message } });
    } finally {
      set({ rerunningNodeIds: get().rerunningNodeIds.filter((id) => id !== nodeId) });
    }
  },

  openPreviewPanel: (nodeId) => {
    const { previewPanels, nodes } = get();
    if (previewPanels.some((p) => p.nodeId === nodeId)) return;
    const node = nodes.find((n) => n.id === nodeId);
    if (!node) return;
    const data = node.data as unknown as DataFrameNodeData;
    const panelId = `preview-${nodeId}`;
    const panelCount = previewPanels.length;
    set({
      previewPanels: [
        ...previewPanels,
        {
          id: panelId,
          nodeId,
          data,
          x: 340 + panelCount * 30,
          y: 80 + panelCount * 30,
        },
      ],
    });

    // Fetch preview data from backend
    // X37 收口（原注释「X25 遗留 2，刻意不动」作废）：API 基址走 apiBaseFrom。
    const apiBase = apiBaseFrom(window.location.origin) ?? '';
    fetch(`${apiBase}/api/preview?df=${encodeURIComponent(data.dfName)}&rows=50`)
      .then(async (res) => {
        if (!res.ok) {
          const detail = ((await res.json().catch(() => null)) as { error?: string } | null)?.error;
          // 404 = parquet 不在本机。导入的会话包**按设计不含数据文件**（T3.6 裁决 ③），
          // 所以这里给的是「怎么办」而不只是「失败了」。
          throw new Error(
            res.status === 404
              ? `数据不在本机：DataFrame「${data.dfName}」的 parquet 不存在。导入的会话包不含数据文件，需重新加载该 DataFrame 后才能预览。${detail ? `（后端：${detail}）` : ""}`
              : `预览失败：HTTP ${res.status}${detail ? `（${detail}）` : ""}`,
          );
        }
        return res.json();
      })
      .then((rows: Record<string, unknown>[]) => {
        get().updatePreviewPanelData(panelId, rows);
      })
      .catch((err) => {
        console.error(`[preview] Failed to fetch data for ${data.dfName}:`, err);
        get().setPreviewPanelError(panelId, err instanceof Error ? err.message : String(err));
      });
  },

  closePreviewPanel: (panelId) => {
    set({ previewPanels: get().previewPanels.filter((p) => p.id !== panelId) });
  },

  movePreviewPanel: (panelId, x, y) => {
    set({
      previewPanels: get().previewPanels.map((p) =>
        p.id === panelId ? { ...p, x, y } : p
      ),
    });
  },

  updatePreviewPanelData: (panelId, previewData) => {
    set({
      previewPanels: get().previewPanels.map((p) =>
        p.id === panelId
          ? { ...p, previewError: undefined, data: { ...p.data, previewData } }
          : p
      ),
    });
  },

  setPreviewPanelError: (panelId, message) => {
    set({
      previewPanels: get().previewPanels.map((p) =>
        p.id === panelId ? { ...p, previewError: message } : p
      ),
    });
  },

  addReference: (nodeId) => {
    const { nodes, referencedNodes } = get();
    if (referencedNodes.some((r) => r.nodeId === nodeId)) return;
    const node = nodes.find((n) => n.id === nodeId);
    if (!node) return;
    const data = node.data as unknown as CanvasNodeData;
    let ref: string | null = null;
    switch(data.type) {
      case "sqlQuery":
        ref = data.sql;
        break;
      case "dataFrame":
        ref = data.dfName;
        break;
      case "sourceTable":
        ref = JSON.stringify({full_table_name: data.tableName, fields: data.fields});
        break;
    }
    set({
      referencedNodes: [
        ...referencedNodes,
        { nodeId, label: data.title, type: data.type, data: ref },
      ],
    });
  },

  removeReference: (nodeId) => {
    set({ referencedNodes: get().referencedNodes.filter((r) => r.nodeId !== nodeId) });
  },

  clearReferences: () => {
    set({ referencedNodes: [] });
  },

  updateNodeData: (nodeId, data) => {
    set({
      nodes: get().nodes.map((n) =>
        n.id === nodeId ? { ...n, data: { ...n.data, ...data } } : n
      ),
    });
  },

  deleteNodes: (nodeIds) => {
    const idSet = new Set(nodeIds);
    set({
      nodes: get().nodes.filter((n) => !idSet.has(n.id)),
      edges: get().edges.filter((e) => !idSet.has(e.source) && !idSet.has(e.target)),
      previewPanels: get().previewPanels.filter((p) => !idSet.has(p.nodeId)),
      referencedNodes: get().referencedNodes.filter((r) => !idSet.has(r.nodeId)),
    });
  },

  deleteEdges: (edgeIds) => {
    const idSet = new Set(edgeIds);
    set({ edges: get().edges.filter((e) => !idSet.has(e.id)) });
  },

  clearCanvas: () => {
    set({
      nodes: [],
      edges: [],
      previewPanels: [],
      referencedNodes: [],
      rerunningNodeIds: [],
      rerunErrors: {},
    });
  },

  hydrateSession: (nodes, edges) => {
    syncCountersFromNodes(nodes);
    // 旧持久化语义边升级到当前 Handle/形状（withSemanticHandles 幂等，见 lineage.ts）
    const restoredEdges = withSemanticHandles(edges);
    // 切会话/重开会话时清掉上一个会话的复跑临时态（留痕态随 node.data.rerunHistory 恢复）
    set({ nodes, edges: restoredEdges, previewPanels: [], referencedNodes: [], rerunningNodeIds: [], rerunErrors: {} });
  },

  createManualSQLNode: () => {
    const { nodes } = get();
    const nodeId = nextId('sql');
    const newNode: Node = {
      id: nodeId,
      type: 'sqlQuery',
      position: { x: 0, y: 0 },
      data: {
        type: 'sqlQuery',
        title: 'New Query',
        createdAt: new Date().toISOString(),
        sql: '',
        outputColumns: [],
      },
    };
    const pos = positionNewNode(nodes, newNode, []);
    set({ nodes: [...nodes, { ...newNode, position: pos, sourcePosition: Position.Right, targetPosition: Position.Left }] });
  },

  restoreCanvas: (dataframes) => {
    const { nodes } = get();
    const existingDfNames = new Set(
      nodes
        .filter((n) => (n.data as unknown as CanvasNodeData).type === 'dataFrame')
        .map((n) => (n.data as unknown as { dfName: string }).dfName)
    );

    const missing = dataframes.filter((df) => df.name && !existingDfNames.has(df.name));
    if (missing.length === 0) return;

    for (const df of missing) {
      const cols = (df.column_info ?? []) as Array<{ name: string; nonNull?: number; dtype: string }>;
      get().createGovioNode({
        type: 'govio_node_create',
        nodeType: 'dataFrame',
        title: `DF: ${df.name}`,
        dfName: df.name,
        sourceName: '',
        totalRows: (df.rows as number) ?? 0,
        totalColumns: (df.columns as number) ?? cols.length,
        memoryUsage: '0 B',
        columns: cols.map((c) => ({ name: c.name, nonNull: c.nonNull ?? 0, dtype: c.dtype })),
      });
    }
  },
}),
{
  name: 'govio-canvas-state',
  partialize: (state) => ({
    nodes: state.nodes,
    edges: state.edges,
    referencedNodes: state.referencedNodes,
  }),
  onRehydrateStorage: () => (state) => {
    if (state?.nodes) {
      syncCountersFromNodes(state.nodes);
    }
  },
}
)
);
