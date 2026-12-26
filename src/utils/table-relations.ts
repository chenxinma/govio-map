/**
 * X10 表间语义关系：画布侧的**限定名变体匹配**与**语义边候选**纯函数。
 *
 * 为什么需要变体匹配：图谱 `RELATES_TO` 给出的 `targetTable` 是 `full_table_name`
 * 原值（duckdb 三段式 `chocolate.chocolate.dim_product`），而画布 sourceTable 节点的
 * `tableName` 通常是裸表名（`dim_product`），`qualifiedName` 才是三段式（T2.0，可选、
 * 可能缺失）。段数不一致会让匹配恒空（BUGFIX-injection-graph-key 同款教训），故两侧都
 * 展开为「点号后缀变体集合」再求交：`a.b.c` → {`a.b.c`, `b.c`, `c`}。
 *
 * 取舍：变体匹配是**尽力而为**——同名表出现在多个 catalog/schema 时可能误配。优先命中
 * 更长的变体（qualifiedName 在场时三段式先匹配上），且只在 sourceTable ↔ sourceTable
 * 之间建边，误配面有限。已知局限记录在 docs/tasks/X10-table-semantic-edges/design.md。
 *
 * X17 档 A（全限定名全等优先）：关系带 `targetQualifiedName`（图谱 `b.full_table_name` 原值）时，
 * 先与节点 `qualifiedName` **全等（大小写归一）**比较——命中即止（该关系不再进变体求交，
 * 杜绝同名跨库误配）；未命中才退回上述变体匹配（段数不一致 / 旧数据没有全限定名时的兜底）；
 * 都不中不建边。关系不带该键（字段级降级 / 旧数据）时行为与 X10 完全一致。
 *
 * 纯函数、无副作用：canvas-store 负责把候选转成 ReactFlow Edge（样式/去重/id 规则），
 * 本模块不依赖 @xyflow/react，便于 node 环境单测。
 */
import type { TableRelation } from '../types';
import { lineageKindOf } from './lineage';

/** 参与匹配的最小节点形状（避免绑定 ReactFlow 类型，测试可直接传字面量） */
export interface TableNodeLike {
  id: string;
  data?: unknown;
}

/** 参与去重判定的最小边形状 */
export interface TableEdgeLike {
  id?: string;
  source: string;
  target: string;
  data?: unknown;
}

/**
 * 表间语义边候选：source → target 的节点 ID 对（已去重、已排除自环与既有语义边）。
 *
 * `relations`（X13 加法扩展）：命中该节点对的关系原文，方向与候选一致（即 `sourceId`
 * 节点上的 `tableRelations`）。同一对节点被多条关系命中时并入同一条边（无向去重规则
 * 不变），供边侧 UI（label / `edge.data`）与导出报告说明「这条边基于哪几列」。
 * 无关系可挂的候选省略该键——消费方必须容忍缺失（旧数据、sqlQuery 口径沿袭边）。
 */
export interface TableSemanticEdgeCandidate {
  sourceId: string;
  targetId: string;
  relations?: TableRelation[];
}

/** 键归一：去空白 + 小写（DuckDB/Postgres 表名大小写不敏感的场景不因大小写漏配） */
export function normalizeTableKey(name: string): string {
  return name.trim().toLowerCase();
}

/**
 * 表名的点号后缀变体（含原值），归一后去重、去空。
 * `chocolate.chocolate.fact_sales` → ['chocolate.chocolate.fact_sales', 'chocolate.fact_sales', 'fact_sales']
 */
export function tableKeyVariants(name?: string | null): string[] {
  if (typeof name !== 'string') return [];
  const trimmed = name.trim();
  if (!trimmed) return [];
  const parts = trimmed.split('.');
  const out: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const variant = normalizeTableKey(parts.slice(i).join('.'));
    // 中间段为空（如 `a..b`）会产生空串/畸形键，一律丢弃
    if (variant && !variant.startsWith('.') && !variant.endsWith('.') && !out.includes(variant)) {
      out.push(variant);
    }
  }
  return out;
}

function dataOf(node: TableNodeLike): Record<string, unknown> | null {
  const d = node?.data;
  return d !== null && typeof d === 'object' ? (d as Record<string, unknown>) : null;
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim().length > 0 ? v : undefined;
}

/**
 * sourceTable 节点的匹配键集合：`qualifiedName`（T2.0，最精确）→ `schema.tableName` →
 * `tableName`，逐个展开为后缀变体。非 sourceTable 节点返回空集（不参与表间匹配）。
 */
export function sourceTableMatchKeys(node: TableNodeLike): Set<string> {
  const d = dataOf(node);
  if (!d || d.type !== 'sourceTable') return new Set();
  const keys = new Set<string>();
  const tableName = str(d.tableName);
  const schema = str(d.schema);
  for (const name of [str(d.qualifiedName), schema && tableName ? `${schema}.${tableName}` : undefined, tableName]) {
    for (const variant of tableKeyVariants(name)) keys.add(variant);
  }
  return keys;
}

/** 读节点的表间关系（缺失/非数组/元素形状不合法一律过滤掉，不猜测补全） */
export function nodeTableRelations(node: TableNodeLike): TableRelation[] {
  const d = dataOf(node);
  const raw = d?.tableRelations;
  if (!Array.isArray(raw)) return [];
  const out: TableRelation[] = [];
  for (const item of raw) {
    if (item === null || typeof item !== 'object') continue;
    const rel = item as Record<string, unknown>;
    const targetTable = str(rel.targetTable);
    if (!targetTable) continue;
    out.push({
      targetTable,
      relationshipType: str(rel.relationshipType) ?? '',
      ...(str(rel.targetQualifiedName) ? { targetQualifiedName: str(rel.targetQualifiedName)! } : {}),
      ...(str(rel.description) ? { description: str(rel.description) } : {}),
      ...(Array.isArray(rel.sourceColumns) ? { sourceColumns: rel.sourceColumns.filter((c): c is string => typeof c === 'string') } : {}),
      ...(Array.isArray(rel.targetColumns) ? { targetColumns: rel.targetColumns.filter((c): c is string => typeof c === 'string') } : {}),
    });
  }
  return out;
}

/** 关系目标表的匹配键集合（图谱三段式原值 / 字段级裸表名都能对上） */
export function relationTargetKeys(targetTable: string): Set<string> {
  return new Set(tableKeyVariants(targetTable));
}

/**
 * 关系目标全限定名的归一全等键（X17 档 A 匹配第①级）。
 * 无键 / 空串 / 非字符串 → undefined（该关系走第②级变体兜底，行为同 X10）。
 */
export function relationExactTargetKey(rel: TableRelation): string | undefined {
  const q = str(rel.targetQualifiedName);
  return q ? normalizeTableKey(q) : undefined;
}

/**
 * sourceTable 节点归一后的 `qualifiedName`（X17 档 A 第①级匹配主体）。
 * 非 sourceTable / 缺失 / 空白 → undefined（节点不可能被第①级命中，只能接住第②级变体匹配）。
 */
export function sourceTableQualifiedNameKey(node: TableNodeLike): string | undefined {
  const d = dataOf(node);
  if (!d || d.type !== 'sourceTable') return undefined;
  const q = str(d.qualifiedName);
  return q ? normalizeTableKey(q) : undefined;
}

function intersects(a: Set<string>, b: Set<string>): boolean {
  if (a.size === 0 || b.size === 0) return false;
  for (const k of a) if (b.has(k)) return true;
  return false;
}

/** 无向节点对键：同一对节点无论方向只算一条（避免 a→b 与 b→a 画出两条重叠边） */
function pairKey(a: string, b: string): string {
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

/**
 * 计算新 sourceTable 节点与既有 sourceTable 节点之间的**表间语义边候选**（双向匹配）：
 * ① 新节点的 `tableRelations.targetTable` 指向既有节点 → 边 新 → 既有；
 * ② 既有节点的 `tableRelations.targetTable` 指向新节点 → 边 既有 → 新
 *    （星型模型里 dim 表可能后上画布，此时关系挂在先落地的 fact 节点上）。
 *
 * 匹配优先级（X17 档 A，两个方向同规则）：
 * 第①级 关系的 `targetQualifiedName` 与节点 `qualifiedName` 全等（大小写归一）→ 命中即止，
 *        该关系不再走第②级（同名表跨 catalog/schema 时边只会连到全限定名一致的那个节点）；
 * 第②级 第①级未命中（关系无全限定名、节点无 qualifiedName、或全限定名对不上）→
 *        退回 `tableKeyVariants` 点号后缀变体集合求交（既有行为，一字不改）；
 * 第③级 都不中 → 不建边。
 *
 * 去重规则：**同一对节点只保留一条**（无向去重——图谱里 a→b 与 b→a 同时存在时也只画一条，
 * 先产出的候选胜出，① 优先于 ②）；自环丢弃；`existingEdges` 中已存在的语义边（按
 * `lineageKindOf` 判定）覆盖的节点对不再产出候选——与数据血缘边可并存（数据边不参与该判定）。
 *
 * 关系目标不在画布上 → 不产出候选、不报错（图谱里的表未必都上了画布）。
 */
export function tableSemanticEdgeCandidates(
  existingNodes: TableNodeLike[],
  newNode: TableNodeLike,
  existingEdges: TableEdgeLike[] = [],
): TableSemanticEdgeCandidate[] {
  const out: TableSemanticEdgeCandidate[] = [];
  // 已存在的语义边不再重复建：id 规则见 canvas-store（`e-<src>-<tgt>-sem`），
  // 但历史边可能来自其它 id 规则，故按端点 + lineageKind 判定而非按 id。
  const blocked = new Set<string>();
  for (const e of existingEdges) {
    if (lineageKindOf(e) === 'semantic') blocked.add(pairKey(e.source, e.target));
  }
  // 本轮已产出的候选：节点对键 → 候选。X13 还用它把同方向后续命中的关系并入同一条边
  // （不能复用 blocked 提前 return，否则第二条关系会被吞掉）。
  const byPair = new Map<string, TableSemanticEdgeCandidate>();

  const push = (sourceId: string, targetId: string, relation?: TableRelation): void => {
    if (!sourceId || !targetId || sourceId === targetId) return;
    const key = pairKey(sourceId, targetId);
    if (blocked.has(key)) return;
    const existing = byPair.get(key);
    if (existing) {
      // 同一节点对、同一方向再多一条关系仍只画一条边（合并关系）；方向不同
      // （② 撞上 ① 已占用的节点对）沿用既有「先产出者胜出」去重，不并入。
      if (relation && existing.sourceId === sourceId && existing.targetId === targetId) {
        existing.relations = [...(existing.relations ?? []), relation];
      }
      return;
    }
    const candidate: TableSemanticEdgeCandidate = {
      sourceId,
      targetId,
      ...(relation ? { relations: [relation] } : {}),
    };
    byPair.set(key, candidate);
    out.push(candidate);
  };

  const newKeys = sourceTableMatchKeys(newNode);
  if (newKeys.size === 0) return out;

  const existingTables = (existingNodes ?? [])
    .filter((n) => n && n.id !== newNode.id)
    .map((n) => ({ node: n, keys: sourceTableMatchKeys(n), qualified: sourceTableQualifiedNameKey(n) }))
    .filter((e) => e.keys.size > 0);
  const newQualified = sourceTableQualifiedNameKey(newNode);

  // ① 新节点的关系指向既有节点（关系原文随候选一起带出，供边侧 UI 消费）
  for (const rel of nodeTableRelations(newNode)) {
    const exact = relationExactTargetKey(rel);
    if (exact) {
      const hits = existingTables.filter((e) => e.qualified === exact);
      if (hits.length > 0) {
        // 第①级命中即止：同名跨库的其余节点不再进入变体求交
        for (const hit of hits) push(newNode.id, hit.node.id, rel);
        continue;
      }
    }
    // 第②级兜底：变体集合求交（第①级未命中 / 关系无全限定名）
    const targetKeys = relationTargetKeys(rel.targetTable);
    for (const { node, keys } of existingTables) {
      if (intersects(targetKeys, keys)) push(newNode.id, node.id, rel);
    }
  }

  // ② 既有节点的关系指向新节点
  for (const { node } of existingTables) {
    for (const rel of nodeTableRelations(node)) {
      const exact = relationExactTargetKey(rel);
      if (exact && newQualified === exact) {
        // 第①级命中即止（新节点是唯一目标主体，全等命中后不再对该关系做变体兜底）
        push(node.id, newNode.id, rel);
        continue;
      }
      if (intersects(relationTargetKeys(rel.targetTable), newKeys)) push(node.id, newNode.id, rel);
    }
  }

  return out;
}

/**
 * X45：按表标识定位画布上已有 sourceTable 节点的入参形状。
 * 三键均可选（至少给一个），取值必须来自节点/工具参数原值（不猜测）。
 */
export interface SourceTableRefLike {
  qualifiedName?: string | null;
  tableName?: string | null;
  schema?: string | null;
}

/**
 * X45：按表标识找到画布上已有 sourceTable 节点的 id 列表（找不到返回空数组）。
 *
 * 匹配层级（禁止猜测）：
 * 1. `qualifiedName` 归一全等优先（与 X17 档 A 第①级同口径，大小写归一）；
 * 2. `tableName` 归一全等 + schema 兼容（双方都有 schema 时必须相等）；
 * 3. `strict:false`（关系刷新事件用）才退回 `sourceTableMatchKeys` 变体交集（与建边同一口径）；
 *    `strict:true`（`govio_create_source_table` upsert 用）不做变体兜底——"qualifiedName 给了却对不上，
 *    仅兜底「缺 qualifiedName 的旧节点」的 tableName 全等，避免同名跨库误合并。
 */
export function findSourceTableNodeIds(
  nodes: TableNodeLike[],
  ref: SourceTableRefLike,
  opts: { strict?: boolean } = {},
): string[] {
  const strict = opts.strict === true;
  const tables = (nodes ?? []).filter((n) => {
    const d = dataOf(n);
    return d?.type === 'sourceTable';
  });
  const q = str(ref.qualifiedName);
  const qKey = q ? normalizeTableKey(q) : undefined;
  if (qKey) {
    const exact = tables.filter((n) => sourceTableQualifiedNameKey(n) === qKey);
    if (exact.length > 0) return exact.map((n) => n.id);
  }
  const tName = str(ref.tableName);
  const schema = str(ref.schema);
  // qualifiedName 可解析出末段表名 / 次末段 schema（仅解析给定标识，不猜测表是否存在）——
  // 用于兜底缺 tableName / schema 的旧节点
  const qParts = q ? q.split('.').filter((p) => p.length > 0) : [];
  const effectiveTableName = tName ?? (qParts.length > 0 ? qParts[qParts.length - 1] : undefined);
  const effectiveSchema = schema ?? (qParts.length >= 2 ? qParts[qParts.length - 2] : undefined);
  if (effectiveTableName) {
    const tKey = normalizeTableKey(effectiveTableName);
    const byName = tables.filter((n) => {
      const d = dataOf(n)!;
      const name = str(d.tableName);
      if (!name || normalizeTableKey(name) !== tKey) return false;
      // strict 且给了 qualifiedName：只兜底缺 qualifiedName 的旧节点（有则说明全等没命中，不合并）
      if (strict && qKey && sourceTableQualifiedNameKey(n) !== undefined) return false;
      const nodeSchema = str(d.schema);
      if (effectiveSchema && nodeSchema && normalizeTableKey(effectiveSchema) !== normalizeTableKey(nodeSchema)) return false;
      return true;
    });
    if (byName.length > 0) {
      // 评审 L1（strict 模糊多命中）：strict 且命中多个节点时，若 schema 不一致（含一方缺失）→ 放弃匹配，
      // 宁可走新建也不误合并同名跨库节点；schema 全一致（历史重复节点）才允许全部命中做纠正。
      if (strict && byName.length > 1) {
        const schemas = new Set(byName.map((n) => normalizeTableKey(str(dataOf(n)?.schema) ?? '')));
        if (schemas.size > 1) return [];
      }
      return byName.map((n) => n.id);
    }
  }
  if (strict) return [];
  const refKeys = new Set<string>();
  for (const name of [q, effectiveSchema && effectiveTableName ? `${effectiveSchema}.${effectiveTableName}` : undefined, effectiveTableName]) {
    for (const v of tableKeyVariants(name)) refKeys.add(v);
  }
  if (refKeys.size === 0) return [];
  return tables
    .filter((n) => {
      const keys = sourceTableMatchKeys(n);
      for (const k of refKeys) if (keys.has(k)) return true;
      return false;
    })
    .map((n) => n.id);
}

/** 表间语义边同步结果的一条：命中既有同向边时带 `existingEdgeId`（更新而非新建） */
export interface TableSemanticEdgeSyncEntry extends TableSemanticEdgeCandidate {
  existingEdgeId?: string;
}

/** 表间语义边同步计划：要 upsert 的候选 + 要删除的既有边 id */
export interface TableSemanticEdgeSyncPlan {
  upsert: TableSemanticEdgeSyncEntry[];
  removeEdgeIds: string[];
}

/**
 * X45：已上画布 sourceTable 节点刷新关系后的表间语义边同步计划（纯函数）。
 *
 * 对每个 touched 节点以 `tableSemanticEdgeCandidates(otherNodes, node, [])`（blocked 置空）算出
 * **期望**的节点对与关系（双向、第①/②级匹配规则全部复用），再与现有「两端口均为 sourceTable 的
 * `lineageKind:'semantic'` 边」对比：
 * - 期望对 + 同方向既有边 → upsert 带 existingEdgeId（更新 data.tableRelations/label，边 id 不变）；
 * - 期望对 + 无既有边或方向相反 → 旧边（如有）进 removeEdgeIds，候选无 existingEdgeId（按新方向新建）；
 * - 既有边对应的节点对不再被期望（关系被删）→ 进 removeEdgeIds（边随关系收敛）。
 *
 * 只处理两端口均为 sourceTable 的语义边：数据血缘边、sqlQuery 口径沿袭边、其它节点对一律不动。
 */
export function planTableSemanticEdgeSync(
  nodes: TableNodeLike[],
  edges: TableEdgeLike[],
  touchedNodeIds: string[],
): TableSemanticEdgeSyncPlan {
  const allNodes = nodes ?? [];
  const nodeById = new Map(allNodes.map((n) => [n.id, n]));
  const touched = (touchedNodeIds ?? []).filter((id) => nodeById.has(id));
  if (touched.length === 0) return { upsert: [], removeEdgeIds: [] };
  const touchedSet = new Set(touched);

  const isSourceTable = (n: TableNodeLike | undefined): boolean => {
    const d = dataOf(n ?? ({} as TableNodeLike));
    return d?.type === 'sourceTable';
  };

  // 现有语义边（两端口均为 sourceTable）按节点对索引。
  // 评审 M1：只收「至少一端在 touched 里」的边——否则刷新子集时，与 touched 无关的既有边
  // 会因不在 desired 里而被误删（多表逐事件刷新时甚至只剩最后一张表的边）。
  const existingByPair = new Map<string, TableEdgeLike>();
  for (const e of edges ?? []) {
    if (lineageKindOf(e) !== 'semantic') continue;
    if (!isSourceTable(nodeById.get(e.source)) || !isSourceTable(nodeById.get(e.target))) continue;
    if (!touchedSet.has(e.source) && !touchedSet.has(e.target)) continue;
    existingByPair.set(pairKey(e.source, e.target), e);
  }

  // 期望候选：touched 每个节点与其余节点（含其它 touched 节点）双向匹配
  const desired = new Map<string, TableSemanticEdgeCandidate>();
  for (const id of touched) {
    const node = nodeById.get(id)!;
    const others = allNodes.filter((n) => n.id !== id);
    for (const cand of tableSemanticEdgeCandidates(others, node, [])) {
      const key = pairKey(cand.sourceId, cand.targetId);
      if (desired.has(key)) continue;
      desired.set(key, cand);
    }
  }

  const upsert: TableSemanticEdgeSyncEntry[] = [];
  const removeEdgeIds: string[] = [];
  const consumed = new Set<string>();

  for (const [key, cand] of desired) {
    const existing = existingByPair.get(key);
    consumed.add(key);
    if (existing && existing.id && existing.source === cand.sourceId && existing.target === cand.targetId) {
      upsert.push({ ...cand, existingEdgeId: existing.id });
      continue;
    }
    if (existing?.id) removeEdgeIds.push(existing.id);
    upsert.push(cand);
  }

  for (const [key, existing] of existingByPair) {
    if (consumed.has(key)) continue;
    if (existing.id) removeEdgeIds.push(existing.id);
  }

  return { upsert, removeEdgeIds };
}
