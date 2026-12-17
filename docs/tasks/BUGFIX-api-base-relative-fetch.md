# BUGFIX：相对路径 API 调用在生产 SPA fallback 下打空（X36）

- **任务条目**：`docs/task-plan.json → crossCutting[X36]`
- **报告**：用户 2026-12-17 实测——`npx govio-map` 运行时，界面 SQL 编辑器执行
  `POST http://localhost:5173/api/execute-sql` 返回**页面本身**（index.html），SQL 未执行。
- **分支/PR**：`fix/x36-api-base-relative-fetch`（PR 见 task-plan history）

## 根因

dev 与生产的托管形态不同，相对路径 API 调用只在 dev「恰好可用」：

| 形态 | 页面 | API | 相对路径 `fetch('/api/…')` 的下场 |
|---|---|---|---|
| dev（`npm run dev`） | Vite 5173 | 5174 | Vite `server.proxy` 把 `/api` 代理到 5174 → **碰巧成功** |
| 生产（`npx govio-map` → `server/serve.ts`） | 静态 5173 | 5174 | 静态服务器**无 /api 代理**，未命中文件的请求一律 SPA fallback → 返回 index.html 200，**API 打空** |

违反 X25 基址纪律（`src/utils/share-link.ts`：API 一律 `apiBaseFrom(window.location.origin) ?? ''`，
即页面端口 +1）的共 3 处，全部被 dev 代理掩盖：

1. `src/components/Nodes/SQLModal.tsx:64` — `fetch('/api/sql-editor-init')`
   → 生产下 SQL 编辑器数据源/DataFrame 列表为空（res.json() 解析 HTML 抛错，被 catch 记 console）
2. `src/components/Nodes/SQLModal.tsx:97` — `fetch('/api/execute-sql')`（**本次报告主症状**）
   → 生产下返回 index.html，SQL 不执行
3. `src/components/Chat/ChatInput.tsx:174` — `fetch('/api/skills')`
   → 生产下 `/skill:` 建议项静默为空（`.catch(() => {})` 吞错）

后端无需改动：跨源调用的 CORS/预检基础设施已存在（`server/security.ts` `corsHeadersFor` +
preflight 204，X26/X27 已覆盖），`/api/preview`、`/api/rerun-dataframe` 等既有跨源调用同款路径。

## 修复

- `SQLModal.tsx`：两处 fetch 改为在 effect/handler 内惰性求值
  `const apiBase = apiBaseFrom(window.location.origin) ?? '';` 后拼 `${apiBase}/api/…`
  （不在模块顶层触碰 window，保持 node 环境可导入）。
- `ChatInput.tsx`：`/api/skills` 同款改造（该文件用双引号风格，`?? ""`）。
- 回归护栏：新增 `tests/integration/api-base-discipline.test.ts` ——
  静态扫描 `src/**/*.{ts,tsx}`，断言零 `fetch('/api…')` 相对路径字面量
  （整文件 `matchAll`，`\s*` 跨行，多行形态 `fetch(\n '/api/…'` 同样命中，附回归自测例；
  唯一豁免 `share-link.ts`，其文档注释引用反例说明纪律本身）；
  钉住三个曾违规调用点的 `apiBaseFrom` 用法（引号风格不敏感）与豁免清单不扩张。
  覆盖面声明（评审 L2）：不覆盖间接 URL 构造（`new Request('/api/…')`、变量中转、axios），
  间接形态靠 code review 把关。

**取舍**：不在 `serve.ts` 静态服务器上加 `/api` 代理。加了也能治好本 bug，但会
① 与 X25「后端 = 页面端口 +1」的既有推导（useChat/canvas-store/export-report 同款）并存出双事实源，
② 继续掩盖未来的相对路径违规。前端归位纪律 + 扫描护栏是更小、更防复发的面。

## 验证

- `npx vitest run tests/integration/api-base-discipline.test.ts tests/integration/share-link.test.ts`
  → 2 文件 14 例全绿（新增 3 例）
- `npm run build` / `npm run lint` / `npm run verify` 全绿（详见 PR 描述与 verificationBaseline 同步记录）
- 生产形态手工验收路径（acceptance）：`npm run build` 后 `node dist-server/cli.mjs`，
  打开 http://localhost:5173 → SQL 编辑器数据源列表非空 → 执行 SQL 建出 DataFrame 节点；
  聊天框输入 `/` 出现 `skill:` 建议项。

## 评审处置（PR #66 首轮评审，结论「可合」）

- **L1**（护栏逐行匹配漏多行形态）：已修——改整文件 `matchAll` + 行号由 match index 推导，附多行命中自测例
- **L2**（不覆盖间接 URL 构造）：已修——测试头注释与本文明说覆盖面局限
- **I1**（钉住断言引号风格敏感）：已修——放宽为 `\?\?\s*['"]`
- **I2**（vite `/api` 代理无消费者）：已在 vite.config.ts 注明死配置与保留理由，移除与否归 X37 评估
- **I3**（serve.ts 非 GET 未命中 405/404、port+1 手写推导收口、verificationBaseline 记账）：前两项立 X37 跟进；记账在合并验收时由主会话同步

## verificationBaseline 影响

新增 1 个 integration 测试文件（+4 例，含评审 L1 补的多行形态自测）：`verify:integration`（裸 `vitest run`，含 tests/ui）
计数 36·513 → 37·517。PR 合并后由主会话验收时同步
`docs/task-plan.json → verificationBaseline`。

## 遗留问题

- `serve.ts` 的 SPA fallback 对 **POST** 也返回 index.html 200（而非 404/405），把 API 打空
  伪装成「成功返回」。对非 GET 未命中路径返回 405 属加固项，评审 I3 建议尽早做 → 归口 **X37**。
- `canvas-store.ts:397/448` 与 `export-report.ts:1420` 各自手写 `location.port + 1` 推导而非
  `apiBaseFrom`（行为等价，仅在 origin 无端口时语义分叉：手写版会算出 NaN+1，`apiBaseFrom` 返回
  null 退回同源）。不属本 bug 面，未顺带重构 → 收口归 **X37**（评审 I3 同款建议）。
- `vite.config.ts` 的 `/api` 代理已无消费者，本 PR 仅注明死配置；移除评估归 **X37**（评审 I2）。
