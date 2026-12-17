/**
 * X25/X36 基址纪律护栏：src/ 内禁止相对路径直连后端 /api/*。
 *
 * 回归来源（2026-12-17 用户实测，X36）：`npx govio-map` 生产模式下 SQL 编辑器
 * `POST http://localhost:5173/api/execute-sql` 返回 index.html 本身、SQL 未执行——
 * serve.ts 的静态服务器（5173）没有 /api 代理，未命中文件的请求一律 SPA fallback；
 * dev 下 Vite(5173) 把 /api 代理到 5174（vite.config.ts server.proxy），相对路径恰好可用，
 * 掩盖了 SQLModal（sql-editor-init / execute-sql）与 ChatInput（skills）三处违规调用。
 *
 * 纪律（src/utils/share-link.ts 头注释）：API 一律
 * `apiBaseFrom(window.location.origin) ?? ''` 前缀（dev/生产双端口 = 页面端口 +1；
 * origin 无端口的单端口同源托管才退回相对路径）。
 * 详见 docs/tasks/BUGFIX-api-base-relative-fetch.md。
 *
 * 覆盖面声明（评审 L2）：本护栏只扫 **fetch 直接字面量**（含 fetch( 换行后接字面量
 * 的多行形态，评审 L1）；不覆盖间接 URL 构造（`new Request('/api/…')`、变量中转后
 * fetch(u)、axios 等）——静态扫描固有局限，间接形态靠 code review 把关，
 * 不要把扫描绿当全覆盖。
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC_DIR = fileURLToPath(new URL("../../src", import.meta.url));

/**
 * 豁免清单：share-link.ts 的文档注释里引用了反例 `fetch("/api/...")` 来说明纪律本身，
 * 属唯一合法出现处；新增豁免必须在 PR 里说明理由。
 */
const EXEMPT = new Set([join("utils", "share-link.ts")]);

/**
 * 相对路径 fetch 直连 /api：fetch('/api…') / fetch("/api…") / fetch(`/api…`)。
 * `\s*` 跨行：多行形态 fetch(\n  '/api/…' 同样命中（评审 L1，逐行匹配会被绕过）。
 * 整文件 matchAll，行号由 match index 之前的换行数推导（报 `fetch(` 起始行，足够定位调用）。
 */
const RELATIVE_API_FETCH = /fetch\(\s*['"`]\/api\//g;

function collectSourceFiles(dir: string, acc: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      collectSourceFiles(full, acc);
    } else if (/\.(ts|tsx)$/.test(entry)) {
      acc.push(full);
    }
  }
  return acc;
}

function scanViolations(): string[] {
  const violations: string[] = [];
  for (const file of collectSourceFiles(SRC_DIR)) {
    const rel = relative(SRC_DIR, file);
    if (EXEMPT.has(rel)) continue;
    const content = readFileSync(file, "utf-8");
    for (const m of content.matchAll(RELATIVE_API_FETCH)) {
      const line = content.slice(0, m.index).split(/\r?\n/).length;
      violations.push(`${rel.split(sep).join("/")}:${line}: ${m[0].trim()}`);
    }
  }
  return violations;
}

describe("API 基址纪律（X25/X36）：src/ 禁止相对路径 fetch('/api…')", () => {
  it("静态扫描零违规（含多行 fetch 形态；生产 serve.ts 无 /api 代理，相对路径会被 SPA fallback 成 index.html）", () => {
    const violations = scanViolations();
    expect(
      violations,
      `发现相对路径 API 调用，改用 apiBaseFrom(window.location.origin) ?? '' 前缀:\n${violations.join("\n")}`,
    ).toEqual([]);
  });

  it("多行形态 fetch(\\n '/api/…') 也能被扫到（评审 L1 回归自测）", () => {
    // 直接复用扫描正则验证多行命中，不往 src/ 里真植违规代码
    const multiline = "const res = await fetch(\n  '/api/execute-sql',\n  { method: 'POST' },\n);";
    const hits = [...multiline.matchAll(RELATIVE_API_FETCH)];
    expect(hits.length).toBe(1);
    // 行号推导：报的是 `fetch(` 起始行（调用头，第 1 行），足够定位违规调用
    expect(multiline.slice(0, hits[0].index).split(/\r?\n/).length).toBe(1);
  });

  it("曾经的三个违规调用点已钉在 apiBaseFrom 惯用法上（引号风格不敏感，评审 I1）", () => {
    const sqlModal = readFileSync(join(SRC_DIR, "components", "Nodes", "SQLModal.tsx"), "utf-8");
    const chatInput = readFileSync(join(SRC_DIR, "components", "Chat", "ChatInput.tsx"), "utf-8");
    // SQLModal：sql-editor-init + execute-sql 两处；ChatInput：skills 一处
    expect(sqlModal.match(/apiBaseFrom\(window\.location\.origin\)\s*\?\?\s*['"]/g)?.length).toBe(2);
    expect(chatInput.match(/apiBaseFrom\(window\.location\.origin\)\s*\?\?\s*['"]/g)?.length).toBe(1);
  });

  it("豁免清单只允许 share-link.ts（纪律文档本体）", () => {
    expect([...EXEMPT]).toEqual([join("utils", "share-link.ts")]);
  });

  it("手写 `location.port` 推导零残留（X37 收口：HTTP→apiBaseFrom / WS→wsBaseFrom）", () => {
    // 页面端口只允许经 share-link.ts 的两个推导函数获取（它们解析 origin，
    // 无端口时退回同源而不是 NaN）；src/ 内直接碰 location.port 即违规。
    const offenders: string[] = [];
    for (const file of collectSourceFiles(SRC_DIR)) {
      if (/location\.port/.test(readFileSync(file, "utf-8"))) {
        offenders.push(relative(SRC_DIR, file).split(sep).join("/"));
      }
    }
    expect(
      offenders,
      `发现手写 location.port 推导，HTTP 改用 apiBaseFrom / WS 改用 wsBaseFrom（src/utils/share-link.ts）: ${offenders.join(", ")}`,
    ).toEqual([]);
  });
});
