/**
 * X37：静态托管路由行为（server/static-server.ts，`npx govio-map` 生产形态）。
 *
 * 回归来源（X36，2026-12-17 用户实测）：静态服务器对未命中文件的 **POST /api/***
 * 也走 SPA fallback 返回 index.html 200，把「API 打空」伪装成「成功返回」。
 * 加固断言：
 *  - `/api/*`（任何方法）→ 404 JSON（API 归相邻端口后端），绝不回 HTML
 *  - 非 GET/HEAD 未命中 → 405 JSON + `Allow: GET, HEAD`
 *  - GET 未命中 → SPA fallback 保留（前端路由 `/share/<token>` 依赖）
 *  - 文件命中 MIME 与路径穿越 guard 不回归（guard 为原 serve.ts 逻辑逐字搬移）
 */
import { createServer, request, type Server } from "node:http";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createStaticHandler } from "../../server/static-server.js";

let root: string;
let server: Server;
let base: string;
let port: number;

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "govio-static-"));
  writeFileSync(join(root, "index.html"), "<!doctype html><title>govio-map</title>");
  mkdirSync(join(root, "assets"));
  writeFileSync(join(root, "assets", "app.js"), "console.log('app')");
  server = createServer(createStaticHandler(root));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  if (addr === null || typeof addr === "string") throw new Error("no ephemeral port");
  port = addr.port;
  base = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  rmSync(root, { recursive: true, force: true });
});

/** 原始路径请求（不经 fetch 的 URL 归一化，用于穿越 guard 这类需要精确 path 的场景） */
function rawGet(path: string): Promise<{ status: number }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path, method: "GET" }, (res) => {
      res.resume();
      resolve({ status: res.statusCode ?? 0 });
    });
    req.on("error", reject);
    req.end();
  });
}

describe("静态托管（X37 加固）：/api 不代理、非 GET 未命中 405、SPA fallback 只留 GET", () => {
  it("GET / → 200 text/html（首页）", async () => {
    const res = await fetch(`${base}/`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(await res.text()).toContain("govio-map");
  });

  it("GET 命中文件 → 200 + 正确 MIME", async () => {
    const res = await fetch(`${base}/assets/app.js`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/javascript");
  });

  it("GET 前端路由未命中 → 200 index.html（SPA fallback 保留，/share/<token> 依赖）", async () => {
    const res = await fetch(`${base}/share/6d6aa27396782536ecad2be1a3ac5597`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    expect(await res.text()).toContain("govio-map");
  });

  it("GET /api/* → 404 JSON（API 归相邻端口后端，静态侧不回 HTML）", async () => {
    const res = await fetch(`${base}/api/skills`);
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(((await res.json()) as { code?: string }).code).toBe("api_not_here");
  });

  it("POST /api/execute-sql → 404 JSON，绝不是 index.html 200（X36 根因的确切形态）", async () => {
    const res = await fetch(`${base}/api/execute-sql`, { method: "POST", body: "{}" });
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(await res.text()).not.toContain("<!doctype");
  });

  it("POST 非 /api 未命中 → 405 JSON + Allow: GET, HEAD", async () => {
    const res = await fetch(`${base}/some/route`, { method: "POST", body: "{}" });
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("GET, HEAD");
    expect(((await res.json()) as { code?: string }).code).toBe("method_not_allowed");
  });

  it("路径穿越（Windows 分隔符形态）→ 403（guard 不回归；POSIX 上反斜杠是文件名字符，跳过）", async () => {
    if (process.platform !== "win32") return;
    // %5C 不会被 URL 解析归一成 dot-segment，能原样抵达 handler 的 decodeURIComponent
    const { status } = await rawGet("/..%5Cpackage.json");
    expect(status).toBe(403);
  });
});
