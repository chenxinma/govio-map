/**
 * X38：血缘键的归一化与轻量 SQL 引用抽取（零依赖，前端/服务端共用）。
 *
 * 为什么单独一个模块：`lineage-index.ts` 会被 `canvas-store` 静态导入（进主 chunk），
 * 因此这条路径**绝不能**拉起 `node-sql-parser`（解析器只走 `sql-refs.ts`，由服务端与测试导入）。
 * 本模块只做字符串处理：df 键归一化、SQL 身份键（归一化 + 哈希）、正则兜底的引用名抽取。
 *
 * 归一化纪律见 `docs/tasks/X38-lineage-index/design.md` §5.3：
 * 单一 `df:` 命名空间，不去猜"这是表还是 df" —— 解析出的一切标识符都直接查 df 字典，
 * 查不到就丢弃（表引用因此天然不产边）。
 */

/** df 键命名空间前缀（唯一前缀，避免与旧 `tab:`/`sql:` 语义键混淆） */
export const DF_KEY_PREFIX = "df:";
/** SQL 身份键前缀：sqlQuery 提供、dataFrame 引用（F4 sqlQuery → dataFrame） */
export const SQL_KEY_PREFIX = "sql:";

/** 去标识符引号："x" / `x` / [x] / 'x'（与 `src/utils/sql-columns.ts` 同规则，此处独立实现避免拉起 parser） */
export function stripIdentQuotes(ident: string): string {
  return ident.replace(/^["'`\x5b]|["'`\x5d]$/g, "");
}

/**
 * DataFrame 名归一化：去引号 → 去 `DF: ` 标题前缀 → trim → 小写。
 *
 * `DF: ` 前缀来自标题惯用法（`title = \`DF: ${dfName}\``，见 `server/extensions/govio-canvas.ts`
 * 的 handleLoadResult）；历史/手工节点的 label 里混进前缀时仍能对上同一个 df。
 */
export function normalizeDfName(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const unquoted = stripIdentQuotes(raw.trim());
  const withoutPrefix = unquoted.replace(/^df\s*:\s*/i, "");
  return withoutPrefix.trim().toLowerCase();
}

/** `dfName` → `df:<name>`；空名返回 null（不建键，不猜测） */
export function dfKey(rawName: unknown): string | null {
  const name = normalizeDfName(rawName);
  return name ? `${DF_KEY_PREFIX}${name}` : null;
}

/** 剥离 SQL 注释（`--` / `#` 行注释与 `/* *\/` 块注释，字符串与引号标识符内部不动） */
export function stripSqlCommentsLite(sql: string): string {
  let out = "";
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (ch === "'" || ch === '"' || ch === "`") {
      const close = ch;
      out += ch;
      i += 1;
      while (i < sql.length) {
        const cur = sql[i];
        out += cur;
        i += 1;
        if (cur === close) {
          if (sql[i] === close) {
            out += close;
            i += 1;
            continue;
          }
          break;
        }
      }
      continue;
    }
    if (ch === "-" && next === "-") {
      while (i < sql.length && sql[i] !== "\n") i += 1;
      continue;
    }
    if (ch === "#") {
      while (i < sql.length && sql[i] !== "\n") i += 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < sql.length && !(sql[i] === "*" && sql[i + 1] === "/")) i += 1;
      i += 2;
      out += " ";
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

/**
 * SQL 归一化（用于身份键 `sql:`）：剥注释 → 折叠空白 → 小写 → 去尾分号。
 *
 * 只做这些：不做标识符重写/别名消除——归一化口径一旦放宽，两个不同查询就可能撞成同一个键。
 */
export function normalizeSql(sql: string): string {
  return stripSqlCommentsLite(sql)
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[;\s]+$/, "")
    .toLowerCase();
}

/** FNV-1a 32 位哈希（十六进制 8 位）：纯 JS、无 crypto 依赖，前后端同值 */
export function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/** SQL → `sql:<hash>`；空 SQL 返回 null（不建键） */
export function sqlKey(sql: unknown): string | null {
  if (typeof sql !== "string") return null;
  const normalized = normalizeSql(sql);
  return normalized ? `${SQL_KEY_PREFIX}${fnv1a(normalized)}` : null;
}

/** 引用位（F1/F2/F3/F4）——写进 `NodeLineage.refs[].via`，供 UI/导出说明"凭什么连这一条" */
export type LineageVia = "sql" | "sourceDfs" | "sourceDf" | "sourceRefs" | "sqlEqual";

/**
 * 正则兜底的引用名抽取（无 parser 时使用；服务端有 parser 就走 `sql-refs.ts`）。
 *
 * - 只取 `FROM / JOIN / INTO / UPDATE / USING` 后的标识符 token（支持 `db.schema.df` 与引号形式）
 * - 点号名同时产出整名与末段（df 名无点号，但 `x.df_a` 这种写法能兜住）
 * - `WITH` 定义的 CTE 名放进 shadow 集合后剔除（`WITH df_x AS (...)` 不该连到真 df_x）
 *
 * 这是**降级通道**：宁可少抽（漏连）不可多抽（误连），与设计 §5.4 的纪律一致。
 */
export function extractRefNamesByRegex(sql: string): string[] {
  if (typeof sql !== "string" || !sql.trim()) return [];
  const text = stripSqlCommentsLite(sql);
  const shadowed = new Set<string>();
  // CTE 定义名：`WITH a AS (` / `, b AS (`（宽松匹配，只用于屏蔽，不用于建边）
  for (const m of text.matchAll(/(?:^|[,(])\s*(?:with\s+|with\s+recursive\s+)?([`"[]?[\w$]+[`"\]]?)\s+as\s*\(/gi)) {
    const name = normalizeDfName(m[1]);
    if (name) shadowed.add(name);
  }
  const names = new Map<string, string>();
  // 只认**读侧**关键字：`INTO` / `UPDATE` 后面是写入目标（`INSERT INTO df_new` / `UPDATE t SET`），
  // 当上游会让「输出」变成「来源」——画布上恰好有同名 df 时就是误连（评审 L1）。
  // 函数调用不是表引用：`from read_csv(...)` / `join unnest(...)` 一律丢弃。
  // `(?! [\w$.-])` 是为了堵住正则回溯：否则 `read_csv(` 会被倒退成 `read_cs` + 绕过 `(` 判定。
  const REF_RE =
    /\b(?:from|join|using)\s+([`"[]?[\w$][\w$.-]*[`"\]]?)(?![\w$.-])(?!\s*\()/gi;
  for (const m of text.matchAll(REF_RE)) {
    const raw = m[1];
    // 关键字/函数紧跟的形态（`from (`、`from select`）已在正则里排除掉括号
    const candidates = [raw, raw.split(".").pop() ?? raw];
    for (const candidate of candidates) {
      const name = normalizeDfName(candidate);
      if (!name || shadowed.has(name)) continue;
      // 值里保留归一化名（Map 用于保序去重）
      names.set(name, name);
    }
  }
  return [...names.keys()];
}
