/**
 * 静态托管（`npx govio-map` / `npm run serve` 的生产形态）：只发 dist/ 文件与 SPA
 * 前端路由 fallback，**不代理 /api**。
 *
 * X37 加固（X36 根因面）：
 *  - `/api/*` 归相邻端口的后端（页面端口 +1，前端经 `apiBaseFrom` 推导）。静态侧未命中
 *    一律 404 JSON——否则 SPA fallback 会把 API 打空伪装成「index.html 200 成功返回」
 *    （X36：POST /api/execute-sql 返回页面本身、SQL 不执行）。
 *  - 非 GET/HEAD 的未命中路径返回 405 JSON：SPA fallback 只对 GET 有意义（前端路由
 *    `/share/<token>` 依赖它）。
 *
 * 从 serve.ts 抽出为独立模块：serve.ts 是无条件执行 main() 的入口，vitest 无法直接
 * import；handler 工厂化后可用临时 root + 临时端口做路由行为断言
 * （tests/integration/static-server.test.ts）。
 */
import { createServer, type IncomingMessage, type ServerResponse } from "http";
import { readFile, stat } from "fs/promises";
import { existsSync } from "fs";
import { join, extname, normalize, sep } from "path";

export const STATIC_MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
};

export type StaticHandler = (req: IncomingMessage, res: ServerResponse) => Promise<void>;

export function createStaticHandler(root: string): StaticHandler {
  const normalizedRoot = normalize(root);
  return async function handle(req, res) {
    try {
      const url = new URL(req.url || "/", "http://localhost");
      const pathname = decodeURIComponent(url.pathname);

      // /api/* → 404 JSON：后端在相邻端口，静态侧不代理、不 fallback（X37）
      if (pathname === "/api" || pathname.startsWith("/api/")) {
        res.writeHead(404, { "Content-Type": "application/json; charset=utf-8" });
        res.end(
          JSON.stringify({
            error: "API 由相邻端口的后端提供（页面端口 +1），静态服务器不代理 /api",
            code: "api_not_here",
          }),
        );
        return;
      }

      const target = pathname === "/" ? "/index.html" : pathname;
      const filePath = normalize(join(root, target));
      // Path traversal guard: must stay strictly inside root (compare with the
      // trailing separator so sibling dirs like "dist-server" cannot match "dist").
      if (filePath !== normalizedRoot && !filePath.startsWith(normalizedRoot + sep)) {
        res.writeHead(403);
        res.end("Forbidden");
        return;
      }

      const exists = existsSync(filePath);
      const isDir = exists && (await stat(filePath)).isDirectory();
      if (!exists || isDir) {
        // SPA fallback 只对 GET/HEAD 有意义（前端路由）；非 GET 未命中 → 405，
        // 不再用 index.html 200 伪装成功（X37）
        if (req.method !== "GET" && req.method !== "HEAD") {
          res.writeHead(405, { "Content-Type": "application/json; charset=utf-8", Allow: "GET, HEAD" });
          res.end(JSON.stringify({ error: "Method Not Allowed", code: "method_not_allowed" }));
          return;
        }
        const data = await readFile(join(root, "index.html"));
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(data);
        return;
      }

      const data = await readFile(filePath);
      res.writeHead(200, {
        "Content-Type": STATIC_MIME[extname(filePath)] || "application/octet-stream",
      });
      res.end(data);
    } catch (err) {
      res.writeHead(500);
      res.end(String(err));
    }
  };
}

export function startStaticServer(root: string, port: number, host = "127.0.0.1") {
  const server = createServer(createStaticHandler(root));
  // Bind to loopback only: the static server and backend must not be exposed on the LAN.
  server.on("error", (err: NodeJS.ErrnoException) => {
    if (err.code === "EADDRINUSE") {
      console.error(`[serve] 端口 ${port} 已被占用（若正在运行 npm run dev，请先停止它，或改用 http://localhost:${port}）`);
    } else {
      console.error("[serve] static server error:", err);
    }
    process.exit(1);
  });
  server.listen(port, host, () => {
    console.log(`[static] serving ${root} on ${host}:${port}`);
  });
  return server;
}
