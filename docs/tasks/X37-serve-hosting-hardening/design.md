# X37 design — 生产托管与 API 基址加固

任务条目：`docs/task-plan.json → crossCutting[X37]`。来源：X36/PR #66 评审信息项 I2/I3 归口
（评审人建议 405 加固「尽早做」——它能兜住下一个 L1 式漏网违规）。

## 三个子项与方案

### 1. serve.ts 静态托管加固（SPA fallback 不再伪装成功）

原 `startStaticServer` 内联在 `server/serve.ts`（无条件执行 `main()` 的入口，vitest 无法 import），
抽为 **`server/static-server.ts`**：`createStaticHandler(root)` 工厂 + `startStaticServer(root, port)`。
serve.ts 只剩 launcher 职责（入口行为逐字保留，含 path traversal guard 与 EADDRINUSE 文案）。

路由行为变化（X37 加固）：

| 请求 | 原行为 | 新行为 |
|---|---|---|
| `/api/*` 任意方法 | SPA fallback → index.html **200**（X36 根因面） | **404 JSON** `{code:"api_not_here"}`（API 归相邻端口后端） |
| 非 GET/HEAD 未命中 | index.html 200 | **405 JSON** + `Allow: GET, HEAD` |
| GET 未命中（非 /api） | index.html 200 | 不变（前端路由 `/share/<token>` 依赖 SPA fallback） |
| GET 命中文件 / 穿越 guard | 200+MIME / 403 | 不变（逻辑逐字搬移） |

### 2. 手写「页面端口 +1」推导收口（评审 I3）

HTTP API 3 处收口到 `apiBaseFrom(window.location.origin) ?? ''`：
`canvas-store.ts` rerun（原 397）、preview（原 448，注释「X25 遗留 2 刻意不动」作废）、
`export-report.ts` `apiBase()`。

WS 2 处（X37 盘点时纳入——与 HTTP 同款手写推导，语义分叉同样存在）：新增
**`wsBaseFrom(pageOrigin)`**（share-link.ts，与 apiBaseFrom 同一推导，http→ws / https→wss），
收口 `useChat.ts`（/ws）与 `canvas-service.ts`（/canvas）。

收口后的行为差异（全部是修复方向）：
- origin 无端口（单端口同源托管）：手写版算出 `NaN+1`/`parseInt('')+1=NaN` → 收口版退回
  **同源相对路径**（HTTP `''` / WS 同源 host）
- hostname：手写版写死 `localhost` → 收口版跟随页面真实 hostname（127.0.0.1 / LAN 访问不再断）

护栏：`api-base-discipline.test.ts` 新增断言——src/ 内 `location.port` **零出现**
（页面端口只允许经 share-link 两个推导函数获取）。

### 3. vite `/api` 死代理移除（评审 I2）

X36 后 src/ 零相对路径 API 调用（护栏扫描保证），代理无消费者且会继续让未来违规在 dev
「恰好可用」→ **移除**，vite.config.ts 留注释说明移除理由与护栏位置。dev 形态从此与生产
serve.ts 完全一致：前端 5173 直连后端 5174（跨源 CORS/预检由 X26 基础设施覆盖，
`ALLOWED_ORIGIN_RE` 白名单含 5173）。

## 取舍

- **serve.ts 不做 /api 反向代理**：与 X36 决策一致（避免双事实源、避免掩盖违规），404 JSON
  的 `error` 文案直接指路「页面端口 +1」。
- **穿越 guard 不重写**：逐字搬移（WHATWG URL 已归一 dot-segments，guard 实际防的是
  `%5C` 等 Windows 分隔符形态，测试按平台条件断言）。
- **export-session.ts 与 fetchAuditAppendix 的重复拉取不合并**：基址差异已随收口消失，但
  报告上下文分离是历史决定，重构不属 X37 面（注释已更新说明）。

## 遗留问题

1. **dev 全链路真机冒烟未跑**：本机 5173/5174 被用户运行中的 `npx govio-map` 实例占用，
   不能起第二套 dev/serve 实测浏览器全链路。替代证据：路由行为测试（临时端口真实
   listen+fetch）、纪律扫描、CI 全套绿、CORS 白名单既有覆盖。合并后用户重启实例即自然验证。
2. `seedRuntimeDirs` 的 `.pi` 拷贝在包内无 `.pi/APPEND_SYSTEM.md` 时静默跳过（cpSync 会抛）——
   既有行为，未动。
3. verificationBaseline 待两 PR（#67 X35 + 本 PR）合并后统一同步：onboarding 63→67（X35）、
   integration 37·517→38·528（X37：+1 文件 static-server 7 例 + discipline 1 例 + wsBaseFrom 3 例）、
   scriptTotalWindows 883→887。
