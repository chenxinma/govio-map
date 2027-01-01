/**
 * X38：dataFrame 血缘索引表与有向加工流向标定。
 *
 * 设计：`docs/tasks/X38-lineage-index/design.md`。要点（纯函数、零 ReactFlow 依赖）：
 *
 * 1. **节点自述**：`computeLineage(node)` 从节点自己的加工描述（`manifest.sql` /
 *    `manifest.sourceDataFrames` / `sourceDf` / `sourceRefs` / `sql`）算出
 *    「它提供哪些键（provides）/ 它引用了哪些键（refs）」，写回 `node.data.lineage`。
 * 2. **索引是投影**：`rebuildIndex(nodes)` 把节点折叠成 `providers` / `refOwners` 两张扁平字典，
 *    查表深度恒为 1 —— 结构上无法沿边找祖先，因此**不存在传递关联**。
 * 3. **唯一命中才建边**：`resolveProvider(key)` 命中 0 或 ≥2 个节点一律不产候选。
 * 4. **只标四条家族**（F1 df→df、F2 df→chart、F3 df→report、F4 sqlQuery→df），
 *    其它形状结构上不可能出现：上游只认 dataFrame / sqlQuery 提供的 `df:` / `sql:` 键。
 */
import {
  dfKey,
  extractRefNamesByRegex,
  fnv1a,
  sqlKey,
  type LineageVia,
} from "./lineage-keys.js";

export type { LineageVia };

/** 单条引用证据：键 + 它来自消费方的哪个字段 */
export interface LineageRef {
  key: string;
  via: LineageVia;
}

/** 节点自述的血缘键（`node.data.lineage`，随 canvas sidecar / 导出 / bundle 持久化） */
export interface NodeLineage {
  v: 1;
  provides: string[];
  refs: LineageRef[];
  /** 派生依据指纹：与本节点当前内容不一致时视为失效重算（SQL 就地编辑等） */
  basis?: string;
  /** 有 ref 但 0 命中的键（诊断用：引用了未上画布/已删除的 df），无则不写 */
  unresolved?: string[];
  /**
   * 服务端 parser 给出的 SQL 引用名（原值，`lineage-keys` 归一化前的名字）。
   * 持久化的原因：失效重算（SQL 编辑 / Manifest 补写）时没有服务端在线，正则兜底会丢掉
   * parser 才能解析的写法（点号/引号组合、方言专有语法），导致边静默消失。
   */
  sqlRefs?: string[];
  /** 用户手工删掉过的推断边 pairKey，重建时跳过 */
  dismissed?: string[];
}

/** 参与匹配的最小节点形状（不绑定 ReactFlow 类型，测试可直接传字面量） */
export interface LineageNodeLike {
  id: string;
  data?: unknown;
}

/** 参与去重/禁环的最小边形状 */
export interface LineageEdgeLike {
  id?: string;
  source: string;
  target: string;
  data?: unknown;
}

export interface LineageIndex {
  /** 键 → 提供该键的节点；`size === 1` 才算唯一命中（I2） */
  providers: Map<string, Set<string>>;
  /** 键 → 在自身 refs 里引用它的消费方（反向补齐用） */
  refOwners: Map<string, Set<string>>;
  /** 直接边台账：只用于去重/禁环/诊断，**不参与任何查找上游的路径**（I3/I4） */
  parents: Map<string, Set<string>>;
  children: Map<string, Set<string>>;
  pairs: Set<string>;
  byNode: Map<string, NodeLineage>;
}

export interface FlowEdgeCandidate {
  sourceId: string;
  targetId: string;
  evidence: LineageRef[];
}

function dataOf(node: LineageNodeLike): Record<string, unknown> | null {
  const data = node?.data;
  return data !== null && typeof data === "object" ? (data as Record<string, unknown>) : null;
}

function str(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value : undefined;
}

function strArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
}

/** 读节点的血缘键（容错形状：缺失/非法一律 null，旧节点形状不变） */
export function lineageOf(node: LineageNodeLike | null | undefined): NodeLineage | null {
  const d = node ? dataOf(node) : null;
  const raw = d?.lineage;
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const provides = strArray(record.provides);
  const refs: LineageRef[] = [];
  if (Array.isArray(record.refs)) {
    for (const item of record.refs) {
      if (!item || typeof item !== "object") continue;
      const ref = item as Record<string, unknown>;
      const key = str(ref.key);
      if (!key) continue;
      refs.push({ key, via: (str(ref.via) ?? "sql") as LineageVia });
    }
  }
  const lineage: NodeLineage = { v: 1, provides, refs };
  if (str(record.basis)) lineage.basis = str(record.basis)!;
  if (Array.isArray(record.unresolved)) {
    const unresolved = strArray(record.unresolved);
    if (unresolved.length > 0) lineage.unresolved = unresolved;
  }
  if (Array.isArray(record.dismissed)) {
    const dismissed = strArray(record.dismissed);
    if (dismissed.length > 0) lineage.dismissed = dismissed;
  }
  if (Array.isArray(record.sqlRefs)) {
    const sqlRefs = strArray(record.sqlRefs);
    if (sqlRefs.length > 0) lineage.sqlRefs = sqlRefs;
  }
  return lineage;
}

/**
 * 派生依据指纹：参与 `refs` 计算的原始字段。
 *
 * 用原始 SQL（不是归一化）做指纹 —— 只改注释也算"内容变了"，宁可多算一次也不留陈旧键。
 */
function basisOf(node: LineageNodeLike): string {
  const d = dataOf(node);
  if (!d) return fnv1a("");
  const manifest = d.manifest && typeof d.manifest === "object" ? (d.manifest as Record<string, unknown>) : {};
  const labels = Array.isArray(d.sourceRefs)
    ? d.sourceRefs.map((r) => (r && typeof r === "object" ? str((r as Record<string, unknown>).label) ?? "" : "")).join(",")
    : "";
  return fnv1a(
    JSON.stringify([
      str(d.type) ?? "",
      str(d.sql) ?? "",
      str(manifest.sql) ?? "",
      strArray(manifest.sourceDataFrames).join(","),
      str(d.sourceDf) ?? "",
      labels,
      str(d.dfName) ?? "",
    ]),
  );
}

export interface ComputeLineageOptions {
  /**
   * 服务端（带 `node-sql-parser`）已经解析好的 SQL 引用名。
   * 缺失时前端用 `extractRefNamesByRegex` 兜底 —— 宁可少抽（漏连）不可多抽（误连）。
   */
  sqlRefs?: string[];
}

/**
 * 从节点自身内容算出血缘键。
 *
 * 家族映射（设计 §6）：
 * - dataFrame：provides = `df:<dfName>`；refs = `manifest.sourceDataFrames` / SQL 标识符（df 键）
 *   + `manifest.sql` 身份键（`sql:` → F4）
 * - sqlQuery：provides = `sql:<hash(sql)>`（F4 的上游侧）
 * - chart：refs = `sourceDf`（F2）
 * - report：refs = `sourceRefs[].label`（F3）
 * - sourceTable：无键（不属于本期四条家族的上游/下游）
 */
export function computeLineage(node: LineageNodeLike, options: ComputeLineageOptions = {}): NodeLineage {
  const d = dataOf(node) ?? {};
  const type = str(d.type) ?? "";
  const provides: string[] = [];
  const refs: LineageRef[] = [];
  const pushRef = (key: string | null, via: LineageVia): void => {
    if (!key) return;
    if (refs.some((r) => r.key === key)) return;
    refs.push({ key, via });
  };

  if (type === "dataFrame") {
    const provider = dfKey(d.dfName);
    if (provider) provides.push(provider);
    const manifest = d.manifest && typeof d.manifest === "object" ? (d.manifest as Record<string, unknown>) : {};
    for (const name of strArray(manifest.sourceDataFrames)) pushRef(dfKey(name), "sourceDfs");
    const sql = str(manifest.sql);
    if (sql) {
      const names = options.sqlRefs ?? extractRefNamesByRegex(sql);
      for (const name of names) pushRef(dfKey(name), "sql");
      pushRef(sqlKey(sql), "sqlEqual");
    }
  } else if (type === "sqlQuery") {
    const provider = sqlKey(d.sql);
    if (provider) provides.push(provider);
  } else if (type === "chart") {
    pushRef(dfKey(d.sourceDf), "sourceDf");
  } else if (type === "report") {
    if (Array.isArray(d.sourceRefs)) {
      for (const item of d.sourceRefs) {
        if (!item || typeof item !== "object") continue;
        pushRef(dfKey((item as Record<string, unknown>).label), "sourceRefs");
      }
    }
  }

  return { v: 1, provides, refs, basis: basisOf(node), ...(options.sqlRefs && options.sqlRefs.length > 0 ? { sqlRefs: options.sqlRefs } : {}) };
}

/**
 * 取节点血缘键（带失效检测）。
 *
 * **basis 一致 → 原样复用已有 key**（含 `unresolved` / `dismissed` / `sqlRefs`）：
 * 不能在这里用正则重算 refs，否则服务端 parser 抽到的引用会在一次无关重算后丢掉。
 *
 * basis 不一致（SQL/Manifest/dfName 真的变了）→ 用**新内容**重算，并**丢弃旧 `sqlRefs`**：
 * 那份名单属于旧 SQL，跨内容继承只会产生假证据（旧 SQL 的引用被当新 SQL 的）。
 * 新内容若是服务端下发的，会带新的 `options.sqlRefs`；否则规矩回落到正则（精度降级，不造假）。
 */
export function ensureLineage(node: LineageNodeLike, options: ComputeLineageOptions = {}): NodeLineage {
  const existing = lineageOf(node);
  if (existing && existing.basis && existing.basis === basisOf(node)) return existing;
  const fresh = computeLineage(node, options.sqlRefs && options.sqlRefs.length > 0 ? { sqlRefs: options.sqlRefs } : {});
  return { ...fresh, ...(existing?.dismissed ? { dismissed: existing.dismissed } : {}) };
}

export function createLineageIndex(): LineageIndex {
  return {
    providers: new Map(),
    refOwners: new Map(),
    parents: new Map(),
    children: new Map(),
    pairs: new Set(),
    byNode: new Map(),
  };
}

function addToMapSet(map: Map<string, Set<string>>, key: string, id: string): void {
  const set = map.get(key) ?? new Set<string>();
  set.add(id);
  map.set(key, set);
}

function removeFromMapSet(map: Map<string, Set<string>>, key: string, id: string): void {
  const set = map.get(key);
  if (!set) return;
  set.delete(id);
  if (set.size === 0) map.delete(key);
}

/** 把节点自述写入索引的三处投影（upsert 与重建共用）。 */
function registerNodeLineage(index: LineageIndex, nodeId: string, lineage: NodeLineage): void {
  index.byNode.set(nodeId, lineage);
  for (const key of lineage.provides) addToMapSet(index.providers, key, nodeId);
  for (const ref of lineage.refs) {
    // `sql:` 身份键也会进 refOwners：F4 的反向补齐（sqlQuery 后于 df 落地）靠它
    addToMapSet(index.refOwners, ref.key, nodeId);
  }
}

/** 无向节点对键：同一对节点无论方向只算一条 */
export function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

/** 原子增/替换一个节点的键（重复 upsert 幂等） */
export function upsertLineageNode(
  index: LineageIndex,
  node: LineageNodeLike,
  options: ComputeLineageOptions = {},
): NodeLineage {
  unregisterLineageNode(index, node.id);
  const lineage = options.sqlRefs ? computeLineage(node, options) : ensureLineage(node);
  registerNodeLineage(index, node.id, lineage);
  return lineage;
}

export function unregisterLineageNode(index: LineageIndex, nodeId: string): void {
  const lineage = index.byNode.get(nodeId);
  if (!lineage) return;
  for (const key of lineage.provides) removeFromMapSet(index.providers, key, nodeId);
  for (const ref of lineage.refs) removeFromMapSet(index.refOwners, ref.key, nodeId);
  index.byNode.delete(nodeId);
}

/** 边是否为绿色（数据血缘）边：只有绿边参与去重/禁环；紫色边可与绿边并存 */
export function isGreenEdgeData(data: unknown): boolean {
  if (!data || typeof data !== "object") return true;
  return (data as Record<string, unknown>).lineageKind !== "semantic";
}

/**
 * 索引重建（水合 / bundle 导入）：纯投影，幂等。
 *
 * `edges` 参与 `parents/children/pairs` 台账的构建（只用绿边：紫虚线有独立的纵向排版语义）。
 */
export function rebuildLineageIndex(nodes: LineageNodeLike[], edges: LineageEdgeLike[] = []): LineageIndex {
  const index = createLineageIndex();
  for (const node of nodes) {
    if (!node?.id) continue;
    const lineage = ensureLineage(node);
    registerNodeLineage(index, node.id, lineage);
  }
  for (const edge of edges) {
    if (!edge || !isGreenEdgeData(edge.data)) continue;
    if (!edge.source || !edge.target) continue;
    addToMapSet(index.children, edge.source, edge.target);
    addToMapSet(index.parents, edge.target, edge.source);
    index.pairs.add(pairKey(edge.source, edge.target));
  }
  return index;
}

/** 记一条已存在的绿边进台账（建边后调用，保持 `planFlowEdges` 的禁环/去重判断最新） */
export function registerLineageEdge(index: LineageIndex, sourceId: string, targetId: string): void {
  if (!sourceId || !targetId || sourceId === targetId) return;
  addToMapSet(index.children, sourceId, targetId);
  addToMapSet(index.parents, targetId, sourceId);
  index.pairs.add(pairKey(sourceId, targetId));
}

/** 键的全部提供方（暴露 Set 的是内部实现；对外只给只读判断用） */
export function providersOf(index: LineageIndex, key: string): string[] {
  return [...(index.providers.get(key) ?? [])];
}

/**
 * 唯一命中解析（I2/I3）：命中恰好 1 个节点才返回该 id，0 或 ≥2 一律 null。
 * 只接受**键**，不接受节点 id —— 想沿边上溯必须另写函数，而那个函数不存在。
 */
export function resolveProvider(index: LineageIndex, key: string, consumerId?: string): string | null {
  const providers = providersOf(index, key).filter((id) => id !== consumerId);
  return providers.length === 1 ? providers[0] : null;
}

/** 引用某键的消费方（反向补齐：新 df 落地时找到已引用它的 chart/report/df） */
export function consumersOf(index: LineageIndex, key: string, providerId?: string): string[] {
  return [...(index.refOwners.get(key) ?? [])].filter((id) => id !== providerId);
}

/** 从 target 出发能否走到 source（用于加边前的成环判定） */
function reachable(index: LineageIndex, from: string, to: string): boolean {
  if (from === to) return true;
  const seen = new Set<string>();
  const stack = [from];
  while (stack.length > 0) {
    const current = stack.pop()!;
    if (current === to) return true;
    if (seen.has(current)) continue;
    seen.add(current);
    for (const next of index.children.get(current) ?? []) stack.push(next);
  }
  return false;
}

export interface PlanFlowEdgesOptions {
  /** 额外需要跳过的节点对（节点上记录的 `dismissed`） */
  dismissed?: Iterable<string>;
}

/**
 * 计算新节点应产生的绿边候选（F1-F4，前向 + 反向）。
 *
 * 守卫在此统一执行：自环丢弃、同一 pair 只一条（含已存在的绿边）、用户 dismiss 过的跳过、
 * 成环丢弃。返回顺序：先证据多的、同名键合并成一条边。
 */
export function planFlowEdges(
  index: LineageIndex,
  nodes: LineageNodeLike[],
  edges: LineageEdgeLike[],
  newNodeId: string,
  options: PlanFlowEdgesOptions = {},
): FlowEdgeCandidate[] {
  const lineage = index.byNode.get(newNodeId);
  if (!lineage) return [];
  const existingPairs = new Set(index.pairs);
  for (const edge of edges) {
    if (!edge || !isGreenEdgeData(edge.data)) continue;
    if (!edge.source || !edge.target) continue;
    existingPairs.add(pairKey(edge.source, edge.target));
  }
  const dismissed = new Set<string>(options.dismissed ?? []);
  for (const node of nodes) {
    const record = lineageOf(node);
    if (!record?.dismissed) continue;
    for (const pair of record.dismissed) dismissed.add(pair);
  }

  const byPair = new Map<string, FlowEdgeCandidate>();
  const ordered: FlowEdgeCandidate[] = [];
  const knownIds = new Set(nodes.map((n) => n.id));

  const push = (sourceId: string, targetId: string, evidence: LineageRef): void => {
    if (!sourceId || !targetId || sourceId === targetId) return;
    if (!knownIds.has(sourceId) || !knownIds.has(targetId)) return;
    const key = pairKey(sourceId, targetId);
    if (existingPairs.has(key) || dismissed.has(key)) return;
    const existing = byPair.get(key);
    if (existing) {
      if (existing.sourceId === sourceId && !existing.evidence.some((e) => e.key === evidence.key)) {
        existing.evidence.push(evidence);
      }
      return;
    }
    // 成环守卫：加 source→target 后若能从 target 走回 source，则丢弃（宁可留缺口，不猜谁更真）
    if (reachable(index, targetId, sourceId)) return;
    const candidate: FlowEdgeCandidate = { sourceId, targetId, evidence: [evidence] };
    byPair.set(key, candidate);
    ordered.push(candidate);
  };

  // ① 前向：本节点作为消费方，refs → providers（唯一命中）
  for (const ref of lineage.refs) {
    const provider = resolveProvider(index, ref.key, newNodeId);
    if (!provider) continue;
    push(provider, newNodeId, ref);
  }

  // ② 反向：本节点作为提供方，provides → 已引用该键的消费方
  for (const key of lineage.provides) {
    for (const consumer of consumersOf(index, key, newNodeId)) {
      const consumerLineage = index.byNode.get(consumer);
      const evidence = consumerLineage?.refs.filter((r) => r.key === key) ?? [];
      for (const ref of evidence.length > 0 ? evidence : [{ key, via: "sourceDfs" as LineageVia }]) {
        push(newNodeId, consumer, ref);
      }
    }
  }

  return ordered;
}

/** 有 ref 但 0 命中的键（诊断：引用了未上画布/已删除的对象） */
export function unresolvedRefs(index: LineageIndex, nodeId: string): string[] {
  const lineage = index.byNode.get(nodeId);
  if (!lineage) return [];
  return lineage.refs
    .map((r) => r.key)
    .filter((key) => key.startsWith("df:"))
    .filter((key) => providersOf(index, key).length === 0);
}

/**
 * I4 机器闸门：每条**推断**绿边都必须在消费方的 refs 里找到直接证据。
 *
 * 判定：存在 ref 键 `k` 使 `providers[k] === {sourceId}`。返回违规描述数组（空 = 通过）。
 * 专门用来钉死「A→B、B→C 时不得出现 A→C」这类传递边。
 */
export function assertDirectEvidence(nodes: LineageNodeLike[], edges: LineageEdgeLike[]): string[] {
  const index = rebuildLineageIndex(nodes, []);
  const violations: string[] = [];
  for (const edge of edges) {
    if (!edge || !isGreenEdgeData(edge.data)) continue;
    const data = edge.data && typeof edge.data === "object" ? (edge.data as Record<string, unknown>) : {};
    const lineageTag = data.lineage && typeof data.lineage === "object" ? (data.lineage as Record<string, unknown>) : null;
    if (!lineageTag || lineageTag.flow !== "inferred") continue;
    const targetLineage = index.byNode.get(edge.target);
    if (!targetLineage) {
      violations.push(`edge ${edge.source}->${edge.target}: 目标节点缺少血缘键`);
      continue;
    }
    const direct = targetLineage.refs.some((ref) => {
      const providers = providersOf(index, ref.key);
      return providers.length === 1 && providers[0] === edge.source;
    });
    if (!direct) violations.push(`edge ${edge.source}->${edge.target}: 无直接证据（疑为传递边）`);
  }
  return violations;
}
