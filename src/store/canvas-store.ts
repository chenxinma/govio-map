import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Node, Edge, Connection, OnNodesChange, OnEdgesChange } from '@xyflow/react';
import { addEdge, Position } from '@xyflow/react';
import type { CanvasNodeData, DataFrameNodeData, ReferencedNode, RerunRecord, SemanticRef } from '../types';
import { lineageEdge, withSemanticHandles, lineageKindOf } from '../utils/lineage';
import {
  lineageOf,
  pairKey,
  planFlowEdges,
  providersOf,
  rebuildLineageIndex,
  registerLineageEdge,
  unresolvedRefs,
  upsertLineageNode,
  type FlowEdgeCandidate,
  type LineageRef,
} from '../utils/lineage-index';
import { apiBaseFrom } from '../utils/share-link';
import {
  findSourceTableNodeIds,
  planTableSemanticEdgeSync,
  tableSemanticEdgeCandidates,
} from '../utils/table-relations';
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

/** X38 推断边的标记：`flow:'inferred'` 让 UI/导出/闸门与声明边区分；evidence 是建边依据 */
export function inferredFlowEdge(candidate: FlowEdgeCandidate): Edge {
  const edge = lineageEdge('data', {
    id: `e-${candidate.sourceId}-${candidate.targetId}`,
    source: candidate.sourceId,
    target: candidate.targetId,
  });
  return { ...edge, data: { ...edge.data, lineage: { flow: 'inferred', evidence: candidate.evidence } } };
}

/** X38 声明边（用户/模型引用）：形状与推断边相同，只换 flow；它不吃 `assertDirectEvidence` 闸门 */
export function declaredFlowEdge(sourceId: string, targetId: string): Edge {
  const edge = lineageEdge('data', { id: `e-${sourceId}-${targetId}`, source: sourceId, target: targetId });
  return { ...edge, data: { ...edge.data, lineage: { flow: 'declared', evidence: [] as LineageRef[] } } };
}

/**
 * X38：重算某节点的血缘键并同步绿边（`updateNodeData` 与「同 dfName 重跑」共用）。
 *
 * - 失效重算走 `ensureLineage`（`basis` 一致则原样复用，含 `unresolved` / `dismissed` / `sqlRefs`）；
 * - 只删「失去证据」的推断**入**边；
 * - 补建新出现的证据边（F4 乱序、反向补齐）；
 * - 回写最新的 `unresolved`。紫虚线（`lineageKind:'semantic'`）不参与。
 */
function refreshLineageState(nodes: Node[], edges: Edge[], nodeId: string): { nodes: Node[]; edges: Edge[] } {
  if (!nodes.some((n) => n.id === nodeId)) return { nodes, edges };
  const index = rebuildLineageIndex(nodes, edges);
  const lineage = index.byNode.get(nodeId);
  if (!lineage) return { nodes, edges };
  const unresolved = unresolvedRefs(index, nodeId);
  const nextNodes = nodes.map((n) =>
    n.id === nodeId
      ? { ...n, data: { ...n.data, lineage: { ...lineage, ...(unresolved.length > 0 ? { unresolved } : {}) } } }
      : n
  );
  const kept = edges.filter((edge) => {
    const flow = (edge.data as Record<string, unknown> | undefined)?.lineage;
    if (!flow || typeof flow !== 'object' || (flow as Record<string, unknown>).flow !== 'inferred') return true;
    if (edge.target !== nodeId) return true;
    return lineage.refs.some((ref) => {
      const providers = providersOf(index, ref.key);
      return providers.length === 1 && providers[0] === edge.source;
    });
  });
  const planned = planFlowEdges(index, nextNodes, kept, nodeId, { dismissed: lineage.dismissed ?? [] });
  const covered = new Set(kept.map((edge) => pairKey(edge.source, edge.target)));
  const additions = planned
    .filter((candidate) => !covered.has(pairKey(candidate.sourceId, candidate.targetId)))
    .map((candidate) => inferredFlowEdge(candidate));
  return { nodes: nextNodes, edges: additions.length > 0 ? [...kept, ...additions] : kept };
}

/**
 * X45：sourceTable 关系三键重建（先清后按事件写；无关系/无降级时不残留旧键）。
 *
 * 评审 I1（瞬时降级保守保留）：事件带 `tableRelationsError` 但无任何关系（刷新工具不传 fields，图谱瞬时失败），
 * 且旧节点有 `tableRelationsSource === 'graph'` 的非空关系时，保留旧关系与来源、仅叠加 error 留痕
 * （不因一次降级把既有 graph 关系/语义边清掉）；图谱恢复正常 `ok` 且无关系时仍然清空（关系确实被删除）。
 */
function applyTableRelationKeys(
  base: Record<string, unknown>,
  event: Pick<CanvasEvent, "tableRelations" | "tableRelationsSource" | "tableRelationsError">,
): Record<string, unknown> {
  const prevRelations = base.tableRelations;
  const prevSource = base.tableRelationsSource;
  const next: Record<string, unknown> = { ...base };
  delete next.tableRelations;
  delete next.tableRelationsSource;
  delete next.tableRelationsError;
  const eventRelations = event.tableRelations && event.tableRelations.length > 0 ? event.tableRelations : undefined;
  const degradedNoRelations = eventRelations === undefined && typeof event.tableRelationsError === 'string' && event.tableRelationsError.length > 0;
  if (eventRelations) {
    next.tableRelations = eventRelations;
    if (event.tableRelationsSource) next.tableRelationsSource = event.tableRelationsSource;
  } else if (
    degradedNoRelations &&
    Array.isArray(prevRelations) &&
    prevRelations.length > 0 &&
    prevSource === 'graph'
  ) {
    next.tableRelations = prevRelations;
    next.tableRelationsSource = prevSource;
  }
  if (event.tableRelationsError) next.tableRelationsError = event.tableRelationsError;
  return next;
}

/**
 * X45：按 `planTableSemanticEdgeSync` 应用表间语义边的新建/更新/删除。
 * 样式、id 规则、label 来源与 X10/X13 建边口径完全一致（lineageEdge 工厂 + relationEdgeLabel）。
 */
function applyTableSemanticEdgeSync(
  nodes: Node[],
  edges: Edge[],
  touchedNodeIds: string[],
): { nodes: Node[]; edges: Edge[] } {
  const plan = planTableSemanticEdgeSync(nodes, edges, touchedNodeIds);
  if (plan.upsert.length === 0 && plan.removeEdgeIds.length === 0) return { nodes, edges };
  const removeIds = new Set(plan.removeEdgeIds);
  let nextEdges = removeIds.size > 0 ? edges.filter((edge) => !removeIds.has(edge.id)) : edges;
  for (const candidate of plan.upsert) {
    const relations = candidate.relations;
    const label = relations && relations.length > 0 ? relationEdgeLabel(relations) : '';
    if (candidate.existingEdgeId) {
      nextEdges = nextEdges.map((edge) => {
        if (edge.id !== candidate.existingEdgeId) return edge;
        const prevData = (edge.data ?? {}) as Record<string, unknown>;
        const nextData: Record<string, unknown> = { ...prevData, lineageKind: 'semantic' };
        if (relations && relations.length > 0) nextData.tableRelations = relations;
        else delete nextData.tableRelations;
        const nextEdge: Edge = { ...edge, data: nextData };
        delete (nextEdge as { label?: string }).label;
        if (label) nextEdge.label = label;
        return nextEdge;
      });
      continue;
    }
    const edge = lineageEdge('semantic', {
      id: `e-${candidate.sourceId}-${candidate.targetId}-sem`,
      source: candidate.sourceId,
      target: candidate.targetId,
    });
    nextEdges = [
      ...nextEdges,
      relations && relations.length > 0
        ? { ...edge, data: { ...edge.data, tableRelations: relations }, ...(label ? { label } : {}) }
        : edge,
    ];
  }
  return { nodes, edges: nextEdges };
}

/**
 * X38：用户删掉一条**推断**边时，把节点对记进消费方节点的 `lineage.dismissed`，
 * 重建 / 重跑标定都不再复活它（协议无需扩展：随 canvas sidecar 走）。
 */
function withDismissedEdges(nodes: Node[], removedEdges: Edge[]): Node[] {
  const dismissals = new Map<string, string[]>();
  for (const edge of removedEdges) {
    const flow = (edge.data as Record<string, unknown> | undefined)?.lineage;
    if (!flow || typeof flow !== 'object' || (flow as Record<string, unknown>).flow !== 'inferred') continue;
    const pair = pairKey(edge.source, edge.target);
    dismissals.set(edge.target, [...(dismissals.get(edge.target) ?? []), pair]);
  }
  if (dismissals.size === 0) return nodes;
  return nodes.map((node) => {
    const pairs = dismissals.get(node.id);
    if (!pairs) return node;
    const lineage = lineageOf(node) ?? { v: 1 as const, provides: [], refs: [] };
    const dismissed = [...new Set([...(lineage.dismissed ?? []), ...pairs])];
    return { ...node, data: { ...node.data, lineage: { ...lineage, dismissed } } };
  });
}

/**
 * X39：一次性全画布血缘补齐（`/reconcile` 入口，默认不自动跑，避免旧画布突然长边）。
 *
 * - 重建索引，对每个节点跑 `planFlowEdges` 补建缺失的证据边（F1-F4，唯一命中/禁环/尊重 dismissed）；
 * - 升级无 flow 标记的历史手搓绿边：有直接证据 → 重建为 `inferredFlowEdge` 形状（样式/Handle/动画
 *   与既有绿边一致）；无证据可依 → 保持不动（不删用户既有图）；
 * - 已有 inferred/declared 标记的边不改写；紫虚线（`lineageKind:'semantic'`）完全不碰。
 *
 * 幂等：同一画布跑两次边集完全一致（升级后的边带 flow 标记不再被升级，补建的边已成 pair 不再被补）。
 * 纯函数便于单测；store action 包装后 set edges。
 */
export function reconcileLineageEdges(
  nodes: Node[],
  edges: Edge[],
): { edges: Edge[]; added: number; upgraded: number } {
  const index = rebuildLineageIndex(nodes, edges);
  let upgraded = 0;
  // 1) 升级历史手搓绿边（无 flow 标记）：有直接证据才升级，否则原样保留
  const upgradedEdges = edges.map((edge) => {
    if (lineageKindOf(edge) === 'semantic') return edge;
    const lin = (edge.data as Record<string, unknown> | undefined)?.lineage as Record<string, unknown> | undefined;
    if (lin && (lin.flow === 'inferred' || lin.flow === 'declared')) return edge; // 已有标记不改写
    const targetLineage = index.byNode.get(edge.target);
    const evidence = (targetLineage?.refs ?? []).filter((ref) => {
      const providers = providersOf(index, ref.key);
      return providers.length === 1 && providers[0] === edge.source;
    });
    if (evidence.length === 0) return edge; // 无证据可依的历史边保持不动
    upgraded++;
    // X39 评审 L1：保留原手搓边 id——onConnect 不做 pair 去重，同 pair 可能已有推断边 e-a-b，
    // 升级若重写成 e-a-b 会撞 id（React Flow key 冲突 / deleteEdges 误删两条）；保留原 id 亦减小 sidecar diff。
    // 评审 I2：用 || 而非 ??——手改 sidecar 把 id 置空串时也回退生成 id（与 layoutLineage 的 e.id || fallback 口径一致）。
    const upgradedEdge = inferredFlowEdge({ sourceId: edge.source, targetId: edge.target, evidence });
    return { ...upgradedEdge, id: edge.id || upgradedEdge.id };
  });
  // 2) 补建缺失证据边：逐节点跑 planFlowEdges，登记新边让后续禁环/去重判断最新
  const seen = new Set<string>();
  const additions: Edge[] = [];
  for (const node of nodes) {
    const lineage = index.byNode.get(node.id);
    const planned = planFlowEdges(index, nodes, upgradedEdges, node.id, { dismissed: lineage?.dismissed ?? [] });
    for (const candidate of planned) {
      const pair = pairKey(candidate.sourceId, candidate.targetId);
      if (seen.has(pair)) continue;
      seen.add(pair);
      additions.push(inferredFlowEdge(candidate));
      registerLineageEdge(index, candidate.sourceId, candidate.targetId);
    }
  }
  return { edges: [...upgradedEdges, ...additions], added: additions.length, upgraded };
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
  /** X39：一次性全画布血缘补齐（/reconcile）：补建缺失证据边 + 升级历史手搓绿边，幂等、尊重 dismissed、不碰紫虚线 */
  reconcileFlowEdges: () => { added: number; upgraded: number };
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
    // xyflow v13：onNodesChange 收到 NodeChangeset，用 applyTo 应用（applyNodeChanges 已不再导出）
    set({ nodes: changes.applyTo(get().nodes) });
  },

  onEdgesChange: (changes) => {
    const { nodes, edges } = get();
    const nextEdges = changes.applyTo(edges);
    const removedIds = new Set<string>();
    for (const change of changes) {
      if (change.type === 'remove' && 'id' in change && change.id) removedIds.add(change.id);
    }
    const removed = edges.filter((edge) => edge.id && removedIds.has(edge.id));
    set({
      edges: nextEdges,
      ...(removed.length > 0 ? { nodes: withDismissedEdges(nodes, removed) } : {}),
    });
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

  reconcileFlowEdges: () => {
    const { nodes, edges } = get();
    const { edges: nextEdges, added, upgraded } = reconcileLineageEdges(nodes, edges);
    if (added > 0 || upgraded > 0) set({ edges: nextEdges });
    return { added, upgraded };
  },

  createGovioNode: (event) => {
    const { nodes, edges } = get();
    // X45：关系刷新事件只更新既有 sourceTable 节点（不建节点、不定位、不改 id）
    if (event.nodeType === "sourceTableRelations") {
      const targetIds = findSourceTableNodeIds(nodes, {
        qualifiedName: event.qualifiedName,
        tableName: event.tableName,
        schema: event.schema,
      });
      if (targetIds.length === 0) {
        console.warn(
          `[canvas] sourceTableRelations 未匹配到既有 sourceTable 节点: ${event.qualifiedName ?? event.tableName ?? event.title}`,
        );
        return;
      }
      const targetSet = new Set(targetIds);
      const updatedNodes = nodes.map((n) =>
        targetSet.has(n.id)
          ? {
              ...n,
              data: applyTableRelationKeys(n.data as unknown as Record<string, unknown>, event) as unknown as Node["data"],
            }
          : n,
      );
      const synced = applyTableSemanticEdgeSync(updatedNodes, edges, targetIds);
      set({ nodes: synced.nodes, edges: synced.edges });
      return;
    }
    // X45：sourceTable 重复创建按 qualifiedName/tableName 严格 upsert（同表不重复建节点；
    // 关系由 degraded/none 刷新为最新图谱结果，并重算表间语义边）
    if (event.nodeType === "sourceTable") {
      const existingIds = findSourceTableNodeIds(
        nodes,
        { qualifiedName: event.qualifiedName, tableName: event.tableName, schema: event.schema },
        { strict: true },
      );
      if (existingIds.length > 0) {
        const existingSet = new Set(existingIds);
        const updatedNodes = nodes.map((n) => {
          if (!existingSet.has(n.id)) return n;
          const prev = n.data as unknown as Record<string, unknown>;
          const merged: Record<string, unknown> = { ...prev };
          if (Array.isArray(event.fields) && event.fields.length > 0) merged.fields = event.fields;
          if (typeof event.title === "string" && event.title.trim()) merged.title = event.title;
          for (const key of ["database", "datasource", "datasourceType", "schema", "qualifiedName", "tableName"] as const) {
            const value = (event as unknown as Record<string, unknown>)[key];
            if (typeof value === "string" && value.trim()) merged[key] = value;
          }
          return {
            ...n,
            data: applyTableRelationKeys(merged, event) as unknown as Node["data"],
          };
        });
        const synced = applyTableSemanticEdgeSync(updatedNodes, edges, existingIds);
        set({ nodes: synced.nodes, edges: synced.edges });
        return;
      }
    }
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
          // 已有 Manifest 不覆盖（同一 dfName 重跑的差异属 T1.2 漂移对比职责）；缺失才回填。
          const dupData = dupDf.data as unknown as DataFrameNodeData;
          const seeded =
            event.manifest && !dupData.manifest
              ? get().nodes.map((n) =>
                  n.id === dupDf.id ? { ...n, data: { ...n.data, manifest: event.manifest } } : n
                )
              : get().nodes;
          // X38：dup 路径也必须接进血缘索引（restore / show-dataframe 先建节点、后重跑是常见路径）：
          // 重算血缘键 → 只删失去证据的推断边 → 补建新出现的证据边（F1 的 SQL 兜底、F4 反向补齐）。
          const refreshed = refreshLineageState(seeded, get().edges, dupDf.id);
          const refreshedDup = lineageOf(refreshed.nodes.find((n) => n.id === dupDf.id) ?? null);
          const dismissed = new Set(refreshedDup?.dismissed ?? []);
          let nextEdges = refreshed.edges;
          // 存量 sourceRefs label 匹配（非 df 目标 = sourceTable 的既有通路，范围外保持不动）
          if (event.sourceRefs && event.sourceRefs.length > 0) {
            const addEdges: Edge[] = [];
            for (const ref of event.sourceRefs) {
              const sourceNode = refreshed.nodes.find((n) => {
                const d = n.data as unknown as CanvasNodeData;
                return (
                  d.title === ref.label ||
                  ("tableName" in d && d.tableName === ref.label) ||
                  ("dfName" in d && d.dfName === ref.label)
                );
              });
              if (!sourceNode) continue;
              const pair = pairKey(sourceNode.id, dupDf.id);
              if (dismissed.has(pair)) continue;
              if (nextEdges.some((e) => pairKey(e.source, e.target) === pair)) continue;
              if (addEdges.some((e) => pairKey(e.source, e.target) === pair)) continue;
              addEdges.push(lineageEdge("data", {
                id: `e-${sourceNode.id}-${dupDf.id}`,
                source: sourceNode.id,
                target: dupDf.id,
              }));
            }
            if (addEdges.length > 0) nextEdges = [...nextEdges, ...addEdges];
          }
          set({ nodes: refreshed.nodes, edges: nextEdges });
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

    // ── 血缘建边（X38，见 docs/tasks/X38-lineage-index/design.md）─────────────────
    // 先跑**证据边**（F1 df→df / F2 df→chart / F3 df→report / F4 sqlQuery→df，索引唯一命中）；
    // 再跑**声明边**（referencedNodes），但只在本节点拿不到任何证据入边时才建 —— 这就是
    // R1「证据优先」与 R2「只连链根」的可判定形式（无证据入边 ⇔ 回合证据链的根）。
    // 紫虚线（semanticRefs / tableRelations）两个块原样保留在下面，本期零改动。
    const newEdges: Edge[] = [];
    const candidateNode = { id: nodeId, data: newNode.data };
    const index = rebuildLineageIndex(nodes, edges);
    const eventSqlRefs = event.lineage?.sqlRefs;
    const lineage = upsertLineageNode(
      index,
      candidateNode,
      eventSqlRefs && eventSqlRefs.length > 0 ? { sqlRefs: eventSqlRefs } : {},
    );
    const flowCandidates = planFlowEdges(index, [...nodes, candidateNode], edges, nodeId, {
      dismissed: lineage.dismissed ?? [],
    });
    for (const candidate of flowCandidates) newEdges.push(inferredFlowEdge(candidate));

    // 声明边：本节点已有证据入边（含反向补齐后的任何绿边）时不建，避免「引用 R 后一回合
    // 每个节点都连 R」的扇出；无证据时按引用建边（只连根，不传递）。
    const hasEvidenceIntoNew = flowCandidates.some((candidate) => candidate.targetId === nodeId);
    if (!hasEvidenceIntoNew && event.referencedNodes) {
      for (const ref of event.referencedNodes) {
        if (ref.nodeId === nodeId) continue;
        if (!nodes.some((n) => n.id === ref.nodeId)) continue;
        newEdges.push(declaredFlowEdge(ref.nodeId, nodeId));
      }
    }

    // sourceRefs label 匹配（存量通路）：df 目标已由证据边接管，这里改成「同一节点对已覆盖
    // 就跳过」，因此实际只对 sourceTable 目标生效（范围外的既有行为，原样保留）。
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
        if (!matched) continue;
        const pair = pairKey(matched.id, nodeId);
        if (newEdges.some((e) => pairKey(e.source, e.target) === pair)) continue;
        newEdges.push(lineageEdge("data", {
          id: `e-${matched.id}-${nodeId}`,
          source: matched.id,
          target: nodeId,
        }));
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
    // X38：血缘键写进节点自述（`data.lineage`，随 sidecar / 导出 / bundle 持久化），
    // 未命中的 df 引用记进 `unresolved` 供 UI/导出说明「引用了未上画布的对象」。
    const unresolved = unresolvedRefs(index, nodeId);
    const nodeData = { ...newNode.data, lineage: { ...lineage, ...(unresolved.length > 0 ? { unresolved } : {}) } };
    const positionedNode = { ...newNode, data: nodeData, position: pos, sourcePosition: Position.Right, targetPosition: Position.Left };
    // X38：反向补齐后要清掉消费方陈旧的 `unresolved` —— 否则会出现「有了连线却仍显示
    // “未在画布”」（评审 #1：ReportNode 读的是这个持久化字段）。只动本次新接上边的消费方。
    const reverseTargets = new Set(
      flowCandidates.filter((candidate) => candidate.targetId !== nodeId).map((candidate) => candidate.targetId),
    );
    const refreshedNodes =
      reverseTargets.size > 0
        ? nodes.map((n) => {
            if (!reverseTargets.has(n.id)) return n;
            const consumerLineage = index.byNode.get(n.id);
            if (!consumerLineage) return n;
            const remaining = unresolvedRefs(index, n.id);
            const nextLineage = { ...consumerLineage };
            if (remaining.length > 0) nextLineage.unresolved = remaining;
            else delete (nextLineage as { unresolved?: string[] }).unresolved;
            return { ...n, data: { ...n.data, lineage: nextLineage } };
          })
        : nodes;
    set({ nodes: [...refreshedNodes, positionedNode], edges: allEdges });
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
    set((state) => {
      const patched = state.nodes.map((n) =>
        n.id === nodeId ? { ...n, data: { ...n.data, ...data } } : n
      );
      const patch = data as Record<string, unknown>;
      // X38：SQL / Manifest / df / 引用变化 → 血缘键失效重算，并只删掉**失去证据**的推断边
      const affectsLineage =
        'sql' in patch || 'manifest' in patch || 'sourceDf' in patch || 'sourceRefs' in patch || 'dfName' in patch;
      if (!affectsLineage || !patched.some((n) => n.id === nodeId)) return { nodes: patched };
      return refreshLineageState(patched, state.edges, nodeId);
    });
  },

  deleteNodes: (nodeIds) => {
    const idSet = new Set(nodeIds);
    const { nodes, edges } = get();
    const remainingNodes = nodes.filter((n) => !idSet.has(n.id));
    const remainingEdges = edges.filter((e) => !idSet.has(e.source) && !idSet.has(e.target));
    // X38：删掉上游 df 后，本来已接上线的消费方要重新出现「未在画布」提示（与反向补齐对称）。
    const removedKeys = new Set(
      nodes.filter((n) => idSet.has(n.id)).flatMap((n) => lineageOf(n)?.provides ?? []),
    );
    let finalNodes = remainingNodes;
    if (removedKeys.size > 0) {
      const touched = remainingNodes.filter((n) =>
        (lineageOf(n)?.refs ?? []).some((ref) => removedKeys.has(ref.key)),
      );
      if (touched.length > 0) {
        const index = rebuildLineageIndex(remainingNodes, remainingEdges);
        const touchedIds = new Set(touched.map((n) => n.id));
        finalNodes = remainingNodes.map((n) => {
          if (!touchedIds.has(n.id)) return n;
          const lineage = index.byNode.get(n.id);
          if (!lineage) return n;
          const unresolved = unresolvedRefs(index, n.id);
          const nextLineage = { ...lineage };
          if (unresolved.length > 0) nextLineage.unresolved = unresolved;
          else delete (nextLineage as { unresolved?: string[] }).unresolved;
          return { ...n, data: { ...n.data, lineage: nextLineage } };
        });
      }
    }
    set({
      nodes: finalNodes,
      edges: remainingEdges,
      previewPanels: get().previewPanels.filter((p) => !idSet.has(p.nodeId)),
      referencedNodes: get().referencedNodes.filter((r) => !idSet.has(r.nodeId)),
    });
  },

  deleteEdges: (edgeIds) => {
    const { nodes, edges } = get();
    const idSet = new Set(edgeIds);
    const removed = edges.filter((edge) => edge.id && idSet.has(edge.id));
    set({
      edges: edges.filter((e) => !idSet.has(e.id)),
      ...(removed.length > 0 ? { nodes: withDismissedEdges(nodes, removed) } : {}),
    });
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
