# X37 verification — 验证记录

环境：Windows / Git Bash；本机 5173/5174 被用户运行中的 `npx govio-map` 实例占用（dev 真机冒烟受限，见 design.md 遗留 1）。

## 1. 门槛（本地全跑，分支 feat/x37-serve-hosting-hardening）

```bash
npm run build   # ✅（tsc + vite + esbuild dist-server/cli.mjs 261.7kb）
npm run lint    # ✅ 0 errors（1 个既有 warning：react-hooks/incompatible-library，非本次文件）
npm run verify  # ✅ 13 脚本全绿 + vitest integration 38·528 + UI 13·116
```

verify 后 `git status --porcelain` 仅剩本任务预期变更。

## 2. 断言变化

| 套件 | 前 | 后 | 增量来源 |
|---|---|---|---|
| vitest integration | 37·517 | **38·528** | +static-server.test.ts（7 例）；api-base-discipline +1（location.port 零残留）；share-link +3（wsBaseFrom） |
| verify:rerun | 71 | 71 | mock 补 origin 后全绿（收口兼容性证据） |
| verify:onboarding | 63（本分支） | 63 | X35 的 63→67 在 PR #67 分支，两 PR 文件零重叠 |
| UI | 13·116 | 13·116 | jsdom origin=localhost:3000 → apiBaseFrom 推导与原手写 port+1 等价，零改动通过 |

关键新断言（static-server.test.ts，临时端口真实 listen + fetch）：

```
✓ GET / → 200 text/html（首页）
✓ GET 命中文件 → 200 + 正确 MIME
✓ GET 前端路由未命中 → 200 index.html（SPA fallback 保留，/share/<token> 依赖）
✓ GET /api/* → 404 JSON（API 归相邻端口后端，静态侧不回 HTML）
✓ POST /api/execute-sql → 404 JSON，绝不是 index.html 200（X36 根因的确切形态）
✓ POST 非 /api 未命中 → 405 JSON + Allow: GET, HEAD
✓ 路径穿越（Windows 分隔符形态）→ 403（guard 不回归；POSIX 跳过）
```

## 3. 收口等价性证据

- `verify:rerun` 71/71：canvas-store rerun 收口后 URL 仍 `http://localhost:5174/api/rerun-dataframe`
  （mock origin 5173 → apiBaseFrom +1）
- UI 套件 116 例零改动全绿：jsdom `localhost:3000` → `apiBaseFrom` 推导 `localhost:3001`，
  与原手写 `port+1` 逐字等价
- `api-base-discipline` 扫描：src/ 内 `location.port` 与相对路径 `fetch('/api…')` 均零残留

## 4. vite /api 代理移除依据

- 静态扫描（api-base-discipline 护栏）：src/ 零相对路径 API 调用 → 代理零消费者
- dev 跨源链路依赖既有 X26 基础设施：`security.ts` `corsHeadersFor` + preflight 204，
  `ALLOWED_ORIGIN_RE` 白名单含 5173；cors-preflight.test.ts 套件继续兜底
- **未尽事项（诚实报告）**：dev 全链路真机冒烟因端口被用户实例占用未跑；合并后重启
  `npm run dev` 即自然验证（聊天 WS/画布 WS/预览/SQL 编辑器/技能列表/分享）

## 5. verificationBaseline（两 PR 合并后由主会话验收时统一同步）

- scriptTotalWindows 883 → **887**（verify:onboarding 63→67，X35/PR #67）
- integration 37·517 → **38·528**（X37/本 PR）
- UI 13·116 不变
