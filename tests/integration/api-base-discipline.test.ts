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

/** 相对路径 fetch 直连 /api：fetch('/api…') / fetch("/api…") / fetch(`/api…`) */
const RELATIVE_API_FETCH = /fetch\(\s*['"`]\/api\//;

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
    const lines = readFileSync(file, "utf-8").split(/\r?\n/);
    lines.forEach((line, i) => {
      if (RELATIVE_API_FETCH.test(line)) {
        violations.push(`${rel.split(sep).join("/")}:${i + 1}: ${line.trim()}`);
      }
    });
  }
  return violations;
}

describe("API 基址纪律（X25/X36）：src/ 禁止相对路径 fetch('/api…')", () => {
  it("静态扫描零违规（生产 serve.ts 无 /api 代理，相对路径会被 SPA fallback 成 index.html）", () => {
    const violations = scanViolations();
    expect(
      violations,
      `发现相对路径 API 调用，改用 apiBaseFrom(window.location.origin) ?? '' 前缀:\n${violations.join("\n")}`,
    ).toEqual([]);
  });

  it("曾经的三个违规调用点已钉在 apiBaseFrom 惯用法上", () => {
    const sqlModal = readFileSync(join(SRC_DIR, "components", "Nodes", "SQLModal.tsx"), "utf-8");
    const chatInput = readFileSync(join(SRC_DIR, "components", "Chat", "ChatInput.tsx"), "utf-8");
    // SQLModal：sql-editor-init + execute-sql 两处；ChatInput：skills 一处
    expect(sqlModal.match(/apiBaseFrom\(window\.location\.origin\) \?\? ''/g)?.length).toBe(2);
    expect(chatInput.match(/apiBaseFrom\(window\.location\.origin\) \?\? ""/g)?.length).toBe(1);
  });

  it("豁免清单只允许 share-link.ts（纪律文档本体）", () => {
    expect([...EXEMPT]).toEqual([join("utils", "share-link.ts")]);
  });
});
