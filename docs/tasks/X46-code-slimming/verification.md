# X46 验证记录

## 环境与工作区基线（2027-01-01）

- 项目：`D:/Work/gov-io/govio-map`；Orca 已预置独立本地 worktree：`D:/Work/orca/workspaces/govio-map/govio-map-slim-code`。
- 分支：`chenxinma/govio-map-slim-code`；起点与本地 `main` 均为 `5234082fee8447036fb31b5f7df9fc966f3e7c81`，起点 `git status --short --branch` 无文件改动；本地 `main` 比 `origin/main` 领先 1 个归档提交。
- 适用规范：已读工作树及项目根 `AGENTS.md`（两者相同）、`docs/task-plan.json`、`docs/ROADMAP.md`、`docs/DESIGN.md`、`docs/specs/00-overview.md`、`.pi/APPEND_SYSTEM.md`。仓库内无其他 `AGENTS.md`；更上层规定目录未发现附加 `AGENTS.md`。
- Orca `worktree current --json` 确认 `isMainWorktree:false`、`parentWorktreeId:null`、`environment:local`，且 orchestration provenance 指向本任务。
- Node `v24.16.0`、npm `11.18.0`；`npm ls --package-lock-only --depth=0` 在安装前与 lockfile 一致。

### 工具与索引限制

- CodeGraph MCP 的直接 `status` 返回 `CodeGraph CLI is unavailable on PATH: spawn codegraph ENOENT`；Git Bash 中 `codegraph 1.6.2` 可用。
- 当前 worktree 初始无 `.codegraph/`，CLI `codegraph status` 返回 `Not initialized`。已按任务要求在本 worktree 执行 `codegraph init --yes`：索引 206 文件、4,667 节点、14,196 边。索引被 `.gitignore` 排除，不进入提交。
- 主仓虽有 `.codegraph/`，`codegraph status D:/Work/gov-io/govio-map` 报告 32 个新增、56 个修改、1 个删除的待处理变更，故未把旧索引结论当成当前工作树证据。
- 新 worktree 初始缺少 `node_modules/.bin`，`npm ls --depth=0` 报告多个 invalid/extraneous。首次直接运行三项门槛均为环境失败：`tsc`、`eslint`、`tsx` 未识别。执行 `npm ci --registry=https://registry.npmjs.org --no-audit --no-fund` 安装 500 包后，`npm ls --depth=0` 正常；lockfile 未改。
- 独立 worktree 初始未含 `.agents/`；现有 build/lint/verify 不依赖它。UI 冒烟曾触发生成 `.agents/govio-skills.zip`，结束后已删除。真实 AI provider/govio-cli 推理链路未纳入本次回归，不据此宣称已覆盖。
- 构建已有非阻断警告：Vite chunk 大小（`index` 约 1,629.24 kB、`sql-columns` 约 2,428.31 kB、`plotly` 约 4,518.29 kB）及 React Compiler runtime 的 `"use no memo"` 提示；基线均存在。

## 修改前回归基线

命令按项目现有脚本原样执行，未跳过或放宽断言：

| 命令 | 结果 |
| --- | --- |
| `npm run build` | exit 0；TypeScript、Vite client、server bundle 均成功 |
| `npm run lint` | exit 0，无 ESLint 错误 |
| `npm run verify` | exit 0；12 个脚本验证器共 907 项断言、0 失败；全量 Vitest 42 文件/606 例；UI 子集 14 文件/118 例 |
| `git status --porcelain=v1 --untracked-files=all` | 验证后仅 `M docs/task-plan.json`（本任务新增 X46 记账）；无生成物污染 |

脚本分项：manifest 92、rerun 71、audit 119、export 160、source-table 39、semantic-lineage 54、lineage 9、caliber-conflict 77、cwd 13、prompt-injection 58、secrets-isolation 148、onboarding 67，合计 907。`verify:integration = vitest run` 包含 `tests/ui`，表中 UI 是其子集而非额外相加。

原始输出保存在执行机临时目录 `C:/Users/ADMINI~1/AppData/Local/Temp/govio-map-X46/` 的 `baseline-build.log`、`baseline-lint.log`、`baseline-verify.log`。

## 同口径代码量基线

主比较口径：`src/**` 与 `server/**` 的当前全部文件（含 TS/TSX/CSS/JSON/类型声明；最终快照也包含本次新增、尚未提交的生产文件，基线没有未跟踪生产文件，故前后同口径）的物理行、非空行；另列其中 TS/TSX。物理行不含文件末尾换行产生的空元素。复杂度仅作内部排序提示：TypeScript AST 的函数数，以及 if/三元/循环/case/catch/`&&`/`||`/`??` 节点数，不冒充标准外部工具指标。

| 分类 | 文件 | 物理行 | 非空行 | 说明 |
| --- | ---: | ---: | ---: | --- |
| 前端生产 `src/**` | 89 | 16,126 | 14,993 | 其中 TS/TSX 87 文件、15,891 行 |
| 后端生产 `server/**` | 40 | 9,481 | 8,745 | 全部为 TS |
| **生产合计** | **129** | **25,607** | **23,738** | TS/TSX 127 文件、25,372 行、23,522 非空行 |
| 测试 `tests/**` | 42 | 11,759 | 10,540 | 不计为生产实现 |
| 验证与 CI 脚本 | 18 | 6,362 | 5,795 | `scripts/**` 与 `.github/workflows/scripts/**` |
| 其它文档 `docs/**`（排除两个 JSON 台账） | 280 | 44,999 | 37,756 | 含既有任务文档，不计生产 |
| 任务计划 `docs/task-plan.json` | 1 | 320 | 320 | X46 立项后快照 |
| 任务归档 `docs/task-archive.json` | 1 | 3,355 | 3,355 | 归档数据，明确排除生产统计 |
| 锁文件 `package-lock.json` | 1 | 13,478 | 13,478 | 不计生产 |
| 运行时资产 `public/**`、`index.html` | 3 | 44 | 44 | 单独分类 |
| 配置与其它跟踪文件 | 18 | 1,546 | 1,278 | 不计入上述生产合计 |
| 生成物 `dist` / `dist-server` | 10 / 1 | 不适用 | 不适用 | 约 8,712,438 / 276,483 字节，不计生产行数 |
| vendor `node_modules` | 36,346 | 不适用 | 不适用 | 500 个安装包、约 504,560,534 字节，完全排除 |

生产 TS/TSX 基线共有 1,737 个含 body 的函数、3,900 个上述分支型 AST 节点。体量/分支集中处包括 `src/utils/export-report.ts`（1,764 行、407 分支节点）、`server/extensions/govio-canvas.ts`（1,059、251）、`src/store/canvas-store.ts`（1,020、232）、`src/hooks/useChat.ts`（996、193）、`server/ws-handler.ts`（828、133）、`server/session-import.ts`（644、115）。这些只是调查入口，不能单凭行数判定过度实现或死代码。

原始分类与逐文件统计保存在临时目录 `baseline-inventory.json`、`baseline-inventory.txt`，使用同一 `measure.mjs` 脚本生成。

## 第一轮修改后回归

所有项目脚本按原样执行，未放宽或跳过断言：

| 命令/范围 | 结果 |
| --- | --- |
| `npm run build` | exit 0；TypeScript、Vite client、server bundle 成功；仍有既有 chunk 大小与 React Compiler runtime 非阻断提示 |
| `npm run lint` | exit 0，无 ESLint 错误 |
| `npm run verify` | exit 0；脚本 907 项断言/0 失败；全量 Vitest 43 文件/608 例；UI 子集 14 文件/118 例 |
| 新增 characterization | `npm run test:integration -- tests/integration/node-appearance.test.ts`：1 文件/2 例通过；包含未知 `toString`/缺失类型的原回退 |
| 秘密隔离与 WS | `npm run verify:secrets-isolation` 148/148；`vitest run tests/integration/ws-handler.test.ts tests/integration/cors-preflight.test.ts` 2 文件/32 例通过 |
| 血缘/布局/store | `vitest run tests/integration/lineage-index.test.ts tests/integration/lineage-store.test.ts tests/integration/layout.test.ts tests/integration/canvas-store.test.ts` 4 文件/82 例通过；`verify:lineage` 9/9、`verify:semantic-lineage` 54/54 |
| 复跑/Manifest/导出 | `verify:rerun` 71/71、`verify:manifest` 92/92、`verify:export` 160/160；分享页、小地图与导出命令定向 UI 3 文件/27 例通过 |
| 构建类型检查 | `npm run typecheck` 多次 exit 0 |

最终脚本分项仍为 manifest 92、rerun 71、audit 119、export 160、source-table 39、semantic-lineage 54、lineage 9、caliber-conflict 77、cwd 13、prompt-injection 58、secrets-isolation 148、onboarding 67，合计 907。全量 Vitest 相对基线恰好 +1 文件/+2 例，来自新增 `node-appearance.test.ts`；既有用例与期望未改。

CodeGraph 在修改后执行 `sync`，状态为 up to date；新增/收敛符号的调用者和测试影响已复核。同步输出有 2 个未解析引用提示，因此没有仅靠该提示作删除决定，仍使用 TypeScript、调用点检索和完整回归取证。

## 第一轮 HTTP 与真实 UI 冒烟

使用构建产物 `node dist-server/cli.mjs`，以独立临时 `USERPROFILE/HOME` 和 `NODE_ENV=production` 启动 127.0.0.1:5173/5174；没有读取或写入真实模型配置、数据源凭据或会话数据。

- HTTP：`/` 200；缺失 parquet 的 `/api/preview?df=x&rows=1` 为 404 `{"error":"DataFrame 'x' not found"}`；未知 `/api/not-found` 为 404 `{"error":"Not found"}`；非法 JSON `/api/session-import` 为 400 `{"error":"invalid-json-body"}`。
- Orca 内置浏览器实际打开应用：标题/版本/连接状态正常；关闭初始向导后点击 SQL，出现 `New Query`、SQL 输入框、引用/编辑/删除入口，导出按钮由禁用变为可用。
- 点击「引用」并展开对话，引用芯片正常显示；DOM 实测为 `svg.lucide.lucide-code.text-node-sql`，尺寸 12×12，移除入口可用。共享颜色/图标映射在真实页面生效。
- 点击「导出交付报告」实际下载 `govio-delivery-report-20270101-1136.html`，页面反馈 `15 KB · 1 个节点 · 图表静态渲染 0 个`；未新增运行时错误。
- 环境限制与既有失败如实保留：隔离 home 没有 `models.json`，UI 出现读取模型的 ENOENT；无完整技能包下载条件，环境自检显示未就绪/下载失败。这些不是本次精简新增错误，也不代表真实 AI/onboarding 链路已端到端通过。
- 冒烟后关闭浏览器页与服务进程，删除测试产生的 `.agents/govio-skills.zip`；`dist`/`dist-server` 为忽略的构建产物。

## 第一轮同口径前后代码量

| 分类 | 修改前 | 修改后 | 差值 |
| --- | ---: | ---: | ---: |
| 前端生产 `src/**` 文件/物理行 | 89 / 16,126 | 91 / 16,090 | +2 文件 / -36 行 |
| 后端生产 `server/**` 文件/物理行 | 40 / 9,481 | 40 / 9,439 | 0 / -42 行 |
| **生产合计文件/物理行** | **129 / 25,607** | **131 / 25,529** | **+2 / -78（-0.30%）** |
| **生产合计非空行** | **23,738** | **23,665** | **-73（-0.31%）** |
| 生产 TS/TSX 文件/物理行 | 127 / 25,372 | 129 / 25,294 | +2 / -78 |
| 生产 TS/TSX 非空行 | 23,522 | 23,449 | -73 |
| AST 含 body 函数数 | 1,737 | 1,738 | +1（新增小模块，同时删除/合并多个函数） |
| AST 分支型节点数 | 3,900 | 3,883 | -17 |
| 测试文件/物理行 | 42 / 11,759 | 43 / 11,822 | +1 / +63（新增 characterization，不计生产收益） |
| 任务归档 / 锁文件 | 3,355 / 13,478 | 3,355 / 13,478 | 不变，仍排除生产统计 |

目录变化：server 根 32 文件 7,582→7,574 行；server/extensions 1,059→1,037；server/storage 840→828；src/components 37→38 文件、6,180→6,158；src/types 1,535→1,512；src/utils 23→24 文件、5,069→5,078。src 根、commands、data、hooks、services、store 行数不变。

逐文件物理行（新增文件按 0 起算）：

| 文件 | 前 | 后 | 差值 |
| --- | ---: | ---: | ---: |
| `server/dataframe-rerun.ts` | 356 | 365 | +9 |
| `server/extensions/govio-canvas.ts` | 1,059 | 1,037 | -22 |
| `server/permission-audit.ts` | 216 | 213 | -3 |
| `server/storage/canvas-storage.ts` | 216 | 209 | -7 |
| `server/storage/local-backend.ts` | 84 | 79 | -5 |
| `server/ws-handler.ts` | 828 | 814 | -14 |
| `src/components/Canvas/Canvas.tsx` | 94 | 84 | -10 |
| `src/components/Chat/ChatInput.tsx` | 390 | 375 | -15 |
| `src/components/Chat/ChatMessage.tsx` | 254 | 239 | -15 |
| `src/components/Chat/node-appearance.ts`（新增） | 0 | 28 | +28 |
| `src/components/Share/ShareView.tsx` | 258 | 248 | -10 |
| `src/types/index.ts` | 289 | 266 | -23 |
| `src/utils/export-report.ts` | 1,764 | 1,757 | -7 |
| `src/utils/layout.ts` | 320 | 315 | -5 |
| `src/utils/lineage-index.ts` | 468 | 471 | +3 |
| `src/utils/node-colors.ts`（新增） | 0 | 18 | +18 |

最终分类与逐文件快照为临时目录 `final-inventory.json`、`final-inventory.txt`。修改原因是删除不可达/无调用实现和等价重复规则，而不是以行数为目标；新增共享模块和必要说明的正行数也如实计入。

## 第一轮交付状态

- 实际修改、未实施候选与风险见 `design.md`、`CHANGES.md`；任务仅置 `done`，未自置 `accepted`。
- 分支/独立 worktree 不变，起点为 `5234082fee8447036fb31b5f7df9fc966f3e7c81`；本次仅本地提交，最终 HEAD 由 worker_done 汇报。
- 未 push、未开 PR、未合并、未发布；T3.3、T3.4、X24 保持 pending，归档文件未改。

## 第二轮增量基线（f8bd72b）

- 沿用同一 worker、worktree `D:/Work/orca/workspaces/govio-map/govio-map-slim-code` 与分支 `chenxinma/govio-map-slim-code`，起点为第一轮本地提交 `f8bd72b32085f24eafe1e60ced1094e58e77ee36`，起点工作区干净。
- 增量基线 `npm run build`、`npm run lint`、`npm run verify` 均 exit 0；脚本 907、全量 Vitest 43·608、UI 14·118。
- CodeGraph 初始为 up to date（209 文件、4,667 节点、14,228 边）；第二轮修改后再次 `sync`，最终 up to date（210 文件、4,687 节点、14,327 边），本次同步无未解析引用提示。

## 第二轮实施与回归

新增/执行的针对性检查：

| 范围 | 结果 |
| --- | --- |
| `tests/integration/request-body.test.ts` | 15 例通过：三路由真实 HTTP、空体、非法 JSON、长度上限、destroy/socket reset、UTF-8 跨 chunk、error 原样传播、sendJson 头顺序 |
| `readJsonBody` 直接契约 | 跨 chunk UTF-8 与原始 Error 对象原样 reject，2 例通过 |
| `sendJson` 直接契约 | 状态、JSON body、Content-Type 与附加头顺序，2 例通过 |
| HTTP 既有回归 | request-body、cors-preflight、session-import、share-live、export-bundle 共 5 文件/128 例通过；`verify:cwd` 13/13 |
| canvas-store/lineage/table relations | canvas-store、lineage-store、table-relation-refresh、table-relations 共 4 文件/88 例通过；`verify:source-table` 39/39、`verify:semantic-lineage` 54/54 |
| govio 工具链路 | govio-canvas-extension、table-relation-refresh 共 2 文件/33 例通过；`verify:manifest` 92/92、`verify:caliber-conflict` 77/77 |
| 类型/lint/构建 | `npm run typecheck`、`npm run lint`、`npm run build` 均 exit 0 |
| 完整 `npm run verify` | exit 0；脚本 907 项/0 失败；全量 Vitest 44 文件/624 例；UI 子集仍 14 文件/118 例 |

全量集成相对第二轮基线增加 1 文件/16 例：新增 request-body 15 例，lineage-store 新增 sourceRefs 重复 label 1 例。既有断言与期望未改。

### 三份 HTTP body 的逐项等价证据

| 路由 | 条件 | handler/fake request 层 | 真实 HTTP 层 |
| --- | --- | --- | --- |
| `/api/session-import` | 非法 JSON | 400 `invalid-json-body` | 同左 |
| `/api/session-import` | 空 body | 400 `invalid-request`，按 `{}` 继续 | 同左 |
| `/api/session-import` | 超过 8KB | 413 `request-too-large`，destroy 一次 | `ECONNRESET / socket hang up`，无响应（既有行为） |
| `/api/execute-sql` | 非法 JSON | 500，保留 JSON.parse 原文 | 同左 |
| `/api/execute-sql` | 空 body | 500 `Unexpected end of JSON input`，不转成 `{}` | 同左 |
| `/api/execute-sql` | 合法 `{}` | 400 `Missing required fields: datasource, name, sql` | 同左 |
| `/api/execute-sql` | 超过 2MB | 500 `Request body too large`，destroy 一次 | `ECONNRESET / socket hang up`，无响应（既有行为） |
| `/api/canvas-storage` | 非法 JSON | 500，保留 JSON.parse 原文 | 同左 |
| `/api/canvas-storage` | 空 body | 400 `Missing required field: profile`，按 `{}` 继续 | 同左 |
| `/api/canvas-storage` | 超过 1MB | 500 `Request body too large`，destroy 一次 | 有活动会话时 `ECONNRESET / socket hang up`（集成测试）；无活动会话时先 409，不读 body |

因此「状态码、错误响应、长度上限、异常/提前退出与真实 HTTP 行为」是分层保持的：handler 的 413/500 JSON 与真 HTTP 的既有 socket reset 都没有被「顺手修复」。共享实现没有改变其中任一层。

## 第二轮真实 HTTP/UI 冒烟

仍以构建产物 `node dist-server/cli.mjs`、独立临时 `USERPROFILE/HOME`、`NODE_ENV=production` 启动 127.0.0.1:5173/5174，不使用真实模型配置、凭据或业务数据。

- 真 HTTP：根路径 200；preview 缺失 404；未知 API 404；非法 import 400 `invalid-json-body`；空 import 400 `invalid-request`；execute-sql 非法 JSON 500 且保留 V8 原文，空 body 500 `Unexpected end of JSON input`，缺字段 400。
- 真 HTTP 超限：session-import 与 execute-sql 的原始 http 请求均为 `ECONNRESET / socket hang up`；当前无活动会话的 canvas-storage 先回 409，符合入口顺序。
- Orca 浏览器清空测试 origin 的 localStorage 后重新加载：初始向导、版本、连接状态正常；关闭向导并点击 SQL 后出现 New Query；引用芯片 DOM 为 `svg.lucide.lucide-code.text-node-sql`，12×12；导出实际下载 `govio-delivery-report-20270101-1158.html`，反馈 15 KB/1 节点/0 图表。
- 环境限制与第一轮相同：隔离 home 缺少 models.json，UI 出现对应 ENOENT；完整技能包未就绪。未新增由本次精简导致的运行时错误。冒烟后关闭服务与浏览器页，删除测试产生的 `.agents/govio-skills.zip`。

## 第二轮同口径代码量

| 分类 | 原始 main | 第二轮基线 f8bd72b | 最终 | 第二轮差值 | 相对原始 main |
| --- | ---: | ---: | ---: | ---: | ---: |
| 生产文件数 | 129 | 131 | 131 | 0 | +2 |
| 生产物理行 | 25,607 | 25,529 | 25,461 | -68 | -146 |
| 生产非空行 | 23,738 | 23,665 | 23,593 | -72 | -145 |
| TS/TSX 物理行 | 25,372 | 25,294 | 25,226 | -68 | -146 |
| TS/TSX 非空行 | 23,522 | 23,449 | 23,377 | -72 | -145 |
| AST 含 body 函数数 | 1,737 | 1,738 | 1,732 | -6 | -5 |
| AST 分支型节点数 | 3,900 | 3,883 | 3,866 | -17 | -34 |
| 测试文件/物理行 | 42 / 11,759 | 43 / 11,822 | 44 / 12,087 | +1 / +265 | +2 / +328 |
| 任务归档 / 锁文件 | 3,355 / 13,478 | 不变 | 不变 | 0 | 0 |

生产前端 src 从 16,090→16,067（-23），后端 server 从 9,439→9,394（-45）。具体变动文件：

| 文件 | f8bd72b | 最终 | 差值 |
| --- | ---: | ---: | ---: |
| `server/backend.ts` | 83 | 82 | -1 |
| `server/bundle-api.ts` | 207 | 186 | -21 |
| `server/extensions/govio-canvas.ts` | 1,037 | 1,024 | -13 |
| `server/parquet-api.ts` | 372 | 334 | -38 |
| `server/security.ts` | 95 | 145 | +50（两个共享 helper） |
| `server/share-api.ts` | 226 | 204 | -22 |
| `src/store/canvas-store.ts` | 1,020 | 997 | -23 |

新增测试与必要说明不计入生产收益。原始 main 到最终累计生产物理行减少 146（-0.57%），非空行减少 145（-0.61%）；这不是大幅缩减，但对应的是 HTTP 安全边界、画布核心边规则、工具回执与响应写出的实际结构收口，而非无代表性的微小清理。

原始与增量分类快照分别为 `round2-baseline-inventory.json`、`round2-final-inventory.json`，功能分组为 `round2-capability.json`。整体定量判断、热点预计与本轮安全边界见 `design.md`。

## 第二轮交付状态

- X46 保持 `done`，未自置 `accepted`；未 push、开 PR、合并或发布，T3.3/T3.4/X24 与归档未改。
- 同一 worktree/分支追加本地提交，确切 HEAD 与提交后独立复跑结果由 worker_done 汇报。
