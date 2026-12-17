/**
 * Standalone launcher: serves the built frontend (dist/) and the backend
 * (HTTP API + WebSocket) on two loopback ports. Entry point for
 * `npx govio-map` / `npm run serve` (bundled to dist-server/cli.mjs).
 *
 * The frontend derives the backend base as `apiBaseFrom(page origin)`（页面端口 +1）,
 * so the two ports must stay adjacent: static 5173 -> backend 5174 (same as dev).
 *
 * 静态托管的路由行为（含 X37 加固：/api 未命中 404 JSON、非 GET 未命中 405，
 * SPA fallback 只留给 GET）在 `static-server.ts`，由
 * tests/integration/static-server.test.ts 断言。
 */
import { existsSync, cpSync } from "fs";
import { join, normalize, dirname } from "path";
import { fileURLToPath } from "url";
import dotenv from "dotenv";
import { startBackend } from "./backend.js";
import { startStaticServer } from "./static-server.js";

const STATIC_PORT = 5173;
const BACKEND_PORT = STATIC_PORT + 1;

// Package root: works both from source (server/) and bundled (dist-server/).
const PKG_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const DIST_DIR = join(PKG_ROOT, "dist");

function seedRuntimeDirs(cwd: string) {
  // Package ships .agents/skills (govio skills) and .pi (APPEND_SYSTEM.md,
  // default settings). Seed them into the working directory the backend uses.
  if (normalize(PKG_ROOT) === normalize(cwd)) return; // dev: running inside the repo
  const agents = join(PKG_ROOT, ".agents");
  if (existsSync(agents)) {
    // Package-owned: overwrite so skills always match the installed version.
    cpSync(agents, join(cwd, ".agents"), { recursive: true, force: true });
  }
  const pi = join(PKG_ROOT, ".pi");
  if (existsSync(pi)) {
    // settings.json may hold user config: only fill in what's missing…
    cpSync(pi, join(cwd, ".pi"), { recursive: true, force: false });
    // …but APPEND_SYSTEM.md carries runtime constraints and is package-owned.
    cpSync(join(pi, "APPEND_SYSTEM.md"), join(cwd, ".pi", "APPEND_SYSTEM.md"), { force: true });
  }
}

async function main() {
  if (!existsSync(join(DIST_DIR, "index.html"))) {
    console.error(`[serve] ${DIST_DIR} 缺少前端构建产物，请先运行 npm run build`);
    process.exit(1);
  }

  // Working directory holds .env, .govio/, skills, .pi, etc.
  dotenv.config({ path: join(process.cwd(), ".env") });
  seedRuntimeDirs(process.cwd());

  startStaticServer(DIST_DIR, STATIC_PORT);
  await startBackend(BACKEND_PORT);
  console.log(`[serve] Govio Map ready at http://localhost:${STATIC_PORT}`);
}

main().catch((err) => {
  console.error("[serve] bootstrap failed:", err);
  process.exit(1);
});
