# X37 CHANGES — 文件清单

| 文件 | 变更 |
|---|---|
| `server/static-server.ts`（新） | 从 serve.ts 抽出静态托管：`createStaticHandler(root)` + `startStaticServer(root, port)` + `STATIC_MIME`。X37 加固：`/api/*` 任意方法 → 404 JSON（`code:"api_not_here"`）；非 GET/HEAD 未命中 → 405 JSON + `Allow: GET, HEAD`；GET 未命中 SPA fallback、文件命中 MIME、穿越 guard 逐字保留 |
| `server/serve.ts` | 只剩 launcher（seedRuntimeDirs + main）；静态托管改 import static-server.js；头注释更新（apiBaseFrom 推导 + X37 路由行为指向测试） |
| `src/utils/share-link.ts` | 新增 `wsBaseFrom(pageOrigin)`：与 apiBaseFrom 同一推导（页面端口 +1），http→ws / https→wss；无端口/不可解析 → null |
| `src/hooks/useChat.ts` | WS /ws 基址收口 `wsBaseFrom`（null 时退回同源 ws）；删手写 `parseInt(location.port)+1` |
| `src/services/canvas-service.ts` | WS /canvas 同款收口 |
| `src/store/canvas-store.ts` | rerun 与 preview 两处 API 基址收口 `apiBaseFrom(window.location.origin) ?? ''`（原注释「X25 遗留 2 归口 T3.4 刻意不动」作废）；hostname 跟随页面真实值 |
| `src/utils/export-report.ts` | `apiBase()` 收口 `apiBaseFrom`（原手写 `http://localhost:${port+1}`） |
| `src/commands/export-session.ts` | 过时注释更新（apiBase() 已收口；审计通道分离原因改为报告上下文，非基址） |
| `vite.config.ts` | **移除 `/api` 代理**（X36 后零消费者；保留会让未来违规在 dev「恰好可用」），留注释说明理由与护栏位置 |
| `scripts/verify-rerun-drift.ts` | window mock 补 `origin: "http://localhost:5173"`（收口后 canvas-store 经 origin 推导） |
| `tests/integration/static-server.test.ts`（新） | 路由行为 7 例：首页/文件 MIME/SPA fallback 保留/GET api 404 JSON/POST api 404 非 HTML（X36 确切形态）/POST 未命中 405+Allow/穿越 403（win32 条件） |
| `tests/integration/api-base-discipline.test.ts` | +1 例：src/ 内 `location.port` 零残留（X37 收口钉住） |
| `tests/integration/share-link.test.ts` | +3 例：wsBaseFrom（http→ws、https→wss、无端口/脏输入 → null） |
| `docs/tasks/X37-serve-hosting-hardening/` | 三件套 |

不在本 PR：export-session/fetchAuditAppendix 重复拉取合并（design 取舍 3）；serve.ts /api
反向代理（明确不做）。
