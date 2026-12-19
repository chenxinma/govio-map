/**
 * X38：SQL 引用名抽取（`node-sql-parser` 主解析 + 正则兜底）。
 *
 * 与 `src/utils/sql-columns.ts`（X21）同一范式：方言依次试 `postgresql` → `mysql`，
 * 解析成功以 AST 的 `tableList` 为准；方言不支持（DuckDB 的 `QUALIFY` / `* EXCLUDE` 等）
 * 或解析器不可用时回落 `extractRefNamesByRegex`。
 *
 * **本模块会被 `node-sql-parser` 拉进 bundle，因此只允许服务端与测试静态导入**；
 * 前端 store 路径只使用 `lineage-keys.ts`（零依赖）。设计依据见
 * `docs/tasks/X38-lineage-index/design.md` §5.4。
 */
import nodeSqlParser from "node-sql-parser";
import { extractRefNamesByRegex, normalizeDfName } from "./lineage-keys.js";

/** 依次尝试的方言：项目实际数据源是 DuckDB / Postgres，MySQL 仅用于反引号标识符 */
const PARSER_DIALECTS = ["postgresql", "mysql"];

/** tableList 的写入侧 action：这些条目的表是**输出目标**，不是上游（评审 L1） */
const WRITE_ACTIONS = new Set(["insert", "update", "create", "replace"]);

type ParserInstance = InstanceType<typeof nodeSqlParser.Parser>;

/** undefined=未初始化，null=不可用（构造失败），其余为单例 */
let parserInstance: ParserInstance | undefined | null;

function getParser(): ParserInstance | null {
  if (parserInstance === undefined) {
    try {
      parserInstance = new nodeSqlParser.Parser();
    } catch {
      parserInstance = null;
    }
  }
  return parserInstance ?? null;
}

export interface SqlRefExtraction {
  /** 归一化后的引用名（小写、去引号、去 CTE shadow、保序去重） */
  names: string[];
  /** 是否由 parser 解析成功（false = 正则兜底通道） */
  parsed: boolean;
}

type ParseResult = { tableList?: string[]; ast?: unknown };
type MaybeArray = ParseResult | ParseResult[];

/** 递归收集 CTE 定义名（node-sql-parser 把 `WITH` 放在每个 select 节点的 `with` 数组里） */
function collectCteNames(value: unknown, out: Set<string>, depth = 0): void {
  // 深度上限只防異常 AST 递归；嵌套极深的 CTE 漏屏蔽宁可漏（评估 L2）
  if (depth > 40 || value === null || typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (const item of value) collectCteNames(item, out, depth + 1);
    return;
  }
  const record = value as Record<string, unknown>;
  const withClause = record.with;
  if (Array.isArray(withClause)) {
    for (const entry of withClause) {
      if (!entry || typeof entry !== "object") continue;
      const name = (entry as Record<string, unknown>).name;
      if (name && typeof name === "object") {
        const value = (name as Record<string, unknown>).value;
        if (typeof value === "string") {
          const normalized = normalizeDfName(value);
          if (normalized) out.add(normalized);
        }
      }
    }
  }
  for (const child of Object.values(record)) {
    if (child !== withClause) collectCteNames(child, out, depth + 1);
  }
}

/**
 * `select::null::df_x` → `df_x`；`insert::db::t` → `t`（调用方会按 action 过滤输出侧）。
 * 返回的第二个值是 action（`select` / `insert` / `create` …），用于剔除写入目标。
 */
function tableEntryFromTableList(entry: string): { name: string | null; action: string } {
  if (typeof entry !== "string" || !entry.includes("::")) return { name: null, action: "" };
  const segments = entry.split("::");
  const action = (segments[0] ?? "").toLowerCase();
  for (let i = segments.length - 1; i >= 1; i--) {
    const segment = segments[i];
    if (segment && segment !== "null") {
      const name = normalizeDfName(segment);
      if (name) return { name, action };
    }
  }
  return { name: null, action };
}

/**
 * 从 SQL 抽引用名（FROM/JOIN/INSERT 目标等）。
 *
 * 返回的名单**不区分表与 DataFrame**：本仓上游只认 dataFrame，调用方拿这批名字直接查
 * `df:` 字典，查不到就丢弃（表引用因此天然不产边）——设计 §5.3 的核心简化。
 */
export function extractSqlRefs(sql: string): SqlRefExtraction {
  if (typeof sql !== "string" || !sql.trim()) return { names: [], parsed: false };
  const parser = getParser();
  if (!parser) return { names: extractRefNamesByRegex(sql), parsed: false };

  for (const database of PARSER_DIALECTS) {
    let result: MaybeArray;
    try {
      result = parser.parse(sql, { database }) as MaybeArray;
    } catch {
      continue;
    }
    const statements = Array.isArray(result) ? result : [result];
    const shadowed = new Set<string>();
    const names: string[] = [];
    const push = (name: string | null): void => {
      if (!name || shadowed.has(name) || names.includes(name)) return;
      names.push(name);
    };
    let sawTableList = false;
    for (const statement of statements) {
      if (!statement || typeof statement !== "object") continue;
      collectCteNames(statement.ast ?? statement, shadowed);
      const tableList = statement.tableList;
      if (Array.isArray(tableList)) {
        sawTableList = true;
        for (const entry of tableList) {
          const parsed = tableEntryFromTableList(entry);
          // 写入侧（INSERT INTO / CREATE / UPDATE 目标）不是上游（评审 L1）
          if (WRITE_ACTIONS.has(parsed.action)) continue;
          push(parsed.name);
        }
      }
    }
    // 解析成功但没有任何表引用（如 `SELECT 1`）：这是权威结果（无上游），不回落地正则
    if (sawTableList) return { names, parsed: true };
  }
  return { names: extractRefNamesByRegex(sql), parsed: false };
}
