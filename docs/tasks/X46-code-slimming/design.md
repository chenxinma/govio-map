# X46 govio-map 代码评估与精简方案

## 背景与目标

任务要求在保持现有功能不变的前提下，评估 govio-map 生产实现的过度实现、死代码、冗余逻辑，并落实证据充分的小范围精简。起点为本地 `main` 的 `5234082fee8447036fb31b5f7df9fc966f3e7c81`；独立 worktree、依赖恢复、回归基线和代码量分类见 `verification.md`。

## 架构与入口核对

本 worktree 的 CodeGraph 已通过 CLI 新建并索引。结合源码、`package.json`、Vite/服务端入口与全仓文本检索，确认实际入口如下：

- 浏览器：`src/main.tsx` → `App` / `/share/<token>`；`src/services/canvas-service.ts` 接 `/canvas`，`src/hooks/useChat.ts` 接 `/ws`。
- 服务端：`server/index.ts` 是 Vite dev 插件入口，`server/serve.ts` 是编译后 CLI 启动入口，`server/cli.ts` 还由 `npm run ask` 使用。
- 后端链路：`server/backend.ts` 统一挂载 preview、share、session bundle/import 与 CORS；`server/ws-handler.ts` 处理会话、画布、权限、模型配置与 onboarding 消息。
- AI 扩展：`server/agent.ts` 注册 `server/extensions/govio-canvas.ts`，动态注册四类 govio 工具并监听 `tool_call`、`tool_result`、`message_end`。
- 构建/发布公共面：`package.json` 的 `bin` 仅发布 `dist-server/cli.mjs`，`files` 为 `dist`、`dist-server`、`.agents`、`.pi`，没有 `main`、`module` 或 `exports` 指向 `src/**` / `server/**` 源码。

静态分析仅用于产生候选；每个候选用调用点、动态 import/注册、CLI、WS/HTTP 路由、当前文档、验证脚本和测试交叉核对。没有把「导出但暂时没调用」直接等同于可删除。

## 代码量与复杂度来源

主口径为 `src/**` + `server/**` 的全部 Git 跟踪文件：129 文件、25,607 物理行、23,738 非空行。其中 TS/TSX 127 文件、25,372 行；AST 口径含 body 的函数 1,737 个，if/条件/循环/case/catch/逻辑运算节点 3,900 个。完整分类与逐文件基线见 `verification.md`。

集中区不是归档 JSON，而是实际产品能力：

| 区域 | 基线物理行 | 主要复杂度来源与保留理由 |
| --- | ---: | --- |
| `src/utils/export-report.ts` | 1,764 | 自包含 HTML、转义、确定性布局、五类节点、Manifest/审计/血缘附录；160 项验证脚本直接锁定输出与安全边界 |
| `server/extensions/govio-canvas.ts` | 1,059 | 工具 schema、命令解析、降级、权限、Manifest、语义与口径检测；多处有兼容回归 |
| `src/store/canvas-store.ts` | 1,020 | 节点/边、恢复、预览、复跑、血缘与表关系同步；多个 spec 与集成测试覆盖 |
| `src/hooks/useChat.ts` | 996 | WS 状态、流、队列、分页、模型/onboarding；协议与 UI 行为多，不能按行数判过度 |
| `server/ws-handler.ts` | 828 | `/ws`、`/canvas`、权限、秘密拦截、会话与 onboarding 分发；公开协议不可删减 |
| `server/session-import.ts` | 644 | 路径、zip、清单、校验和、回滚的零写入安全链；分支主要是防线而非多余分支 |

`src/components`、`src/utils`、`server/storage` 等均服务于现有 UI/API/兼容。没有证据支持通过关闭功能、删除测试或砍兼容层来获得大幅减行。

## 三类评估与证据

### A. 过度实现 / 不必要分支或包装

| 候选 | 证据 | 处理与风险 |
| --- | --- | --- |
| `server/extensions/govio-canvas.ts` 的注释版 `parseReleaseArgs`、`handleReleaseResult` 与注释调用 | 无可执行引用；`release` 的实际动作由 govio-cli 完成，现有文档明确 `/release-df` 让 AI 执行释放，当前扩展不建节点 | **实施**：删除注释掉的代码，保留 `release` 的显式 no-op 语义；不改变 CLI、命令模板或画布行为 |
| `extractAssistantText(message)` | 仅一行调用 `extractTextContent(message.content)`，无其它调用/公开入口 | **实施**：在唯一调用点直接取文本，删除透传包装 |
| `src/utils/layout.ts` 私有 `findNonOverlappingPosition` 的 `direction:'right'` 分支 | 四处调用全部传 `'down'`；函数未导出，无动态调用或文档 API | **实施**：删除方向参数与不可达 right 分支；下移、50 次尝试与返回值不变 |
| `queueRemoteDelete` 的 `.then(() => undefined)` | 唯一生产调用在 `session-history.ts`，`remove` 返回 Promise；删除该成功路径空包装不改变 catch 或返回值用途 | **实施**：保留 fire-and-forget、错误日志与无绑定 no-op |
| `CanvasEvent` 与 `GovioNodeCreateEvent` 两套手工镜像 | 字段与注释确有重复，但 `type`、`fields.nullable` 和服务端 schema 形状不同；WS 是公开兼容面 | **不实施**：统一类型会改变边界类型/校验风险，只保留为高风险建议 |
| `export-report.ts` 拆成更多模块 | 文件最大，但动态 chunk 与纯函数验证边界清楚；单纯拆分不减逻辑且会扩大导入/构建风险 | **不实施**：没有可靠净收益，不为行数重构 |

### B. 死代码与「未使用」但必须保留的兼容面

已对全仓（含文档、脚本、测试与生成产物）检索以下无实际调用符号：

- `server/storage/canvas-storage.ts: effectiveBackend`
- `server/storage/local-backend.ts: localCanvasFileName`
- `server/permission-audit.ts: PermissionAuditEventType`
- `src/types/index.ts: MockResponse / MockDataFrameResponse / MockReportResponse`

它们均只出现在自身声明；没有生产/测试/脚本调用、动态注册、当前文档或公开包导出。包不发布源码入口，故属于仓内未使用的实现/类型，**实施删除**。`localEtag`、`LocalCanvasBackend`、其它审计类型等仍被测试或生产使用，不随之删除。

以下候选**不删除**：

| 表面 | 证据与结论 |
| --- | --- |
| `restoreCanvas`、`observeList`、`observe_list` 协议 | 当前 store/hook/WS 文档仍列为接口；`docs/specs/01-canvas.md` 明确历史恢复按钮不在工具栏，但协议仍公开，外部客户端可能使用；需要产品裁决，不属可直接判定的无兼容用途代码 |
| `addSourceTableToCanvas`、`MOCK_TABLES` | 当前 `docs/specs/01-canvas.md`、`05-store.md` 仍描述 Sidebar 拖表与 store action；仓内未找到写入 `application/reactflow` 的 Sidebar，但不能据此删除文档化入口 |
| `ChartErrorBoundary` | 无生产/测试 import，但 `docs/specs/02-nodes.md` 仍明确记录节点/弹窗使用它；实际 `ChartNode`/`ChartModal` 使用本地错误态。删除会处理掉文档化表面，先保留并记录文档漂移 |
| `resetStorageProfilesCacheForTests`、`setBackendFactoryForTests`、`clearGraphQueryCache` | 明确的测试/缓存失效入口，其中多项有测试或脚本实际调用，不能按「未被主路径调用」删除 |
| `mock-ai.ts` 与 `MockCanvasService` | 前者是仍在使用的 ID 生成器；后者是 WebSocket 构造失败时的实际降级路径，`docs/specs/09-frontend-services.md` 仍定义它们，不是已退役的 Mock AI |
| `*.d.ts` 兼容声明 | TypeScript 编译边界需要，不能因没有运行时 import 删除 |

### C. 冗余逻辑 / 可安全收敛的重复规则

| 候选 | 证据 | 处理与风险 |
| --- | --- | --- |
| `/ws` 的 `prompt`、`steer`、`followUp` 三处秘密检测→审计→重定向块 | 三块的顺序、输入、输出与提前退出语义完全相同；`verify:secrets-isolation` 148 项及 `ws-handler` 测试覆盖三通道 | **实施**：提取一个局部 helper，保持先检测、再记审计、后回 `secret_redirect`，不改变任何公开消息 |
| `upsertLineageNode` 与 `rebuildLineageIndex` 的 `byNode/providers/refOwners` 注册循环 | 两处等价，`upsert` 还有 unregister 与计算方式差异 | **实施**：只合并共同注册步骤，保留计算、unregister、幂等和索引顺序 |
| `compareRerunResult` 与私有 `describeDrift` 重复计算行/列 delta 和 schema 是否变化 | `describeDrift` 只有唯一调用者；相同输入重算同一规则 | **实施**：把已算出的 delta/schemaChanged 传入摘要函数，保持中文摘要、三态与基线不完整语义 |
| 主画布、分享页、导出报告三份五类节点颜色规则 | `Canvas.tsx` 与 `ShareView.tsx` 的五个 case 完全同值，`export-report.NODE_COLORS` 同值；未知类型回退均为 `#a7a7a7` | **实施**：建立小型无依赖颜色模块并共用，`export-report.ts` 继续导出 `NODE_COLORS` 兼容路径；CSS 与导出 HTML 字符串不改 |
| `ChatInput.tsx` 与 `ChatMessage.tsx` 的节点图标/文字 class 两份映射 | 五个 NodeType 的图标与 `text-node-*` 规则完全一致，未知值均回退 Database/`text-text-muted` | **实施**：共用 Chat 内部映射与回退函数，不改变图标、尺寸或 DOM class |
| 三个 HTTP 路由各有一份 `readJsonBody` | 流式限长算法相同，但空 body 与 too-large 错误文案不同：bundle/share 空 body 视为 `{}`，parquet 不是；bundle 错误小写，另两处首字母大写 | **不实施**：这是安全/错误处理敏感且确有差异的边界；先保留原实现。若后续要统一，应先补三套错误与空 body characterization 并单独审阅 |
| `stripSqlCommentsLite` 与 `stripSqlComments`、两套表键变体 | 表面相似，但一个刻意避免把 parser 拉进前端，另一个的畸形点号处理/trim 语义不同 | **不实施**：不是可直接合并的等价逻辑 |

## 本次实施范围

仅落实上表标为「实施」的项目：注释与透传死代码、不可达定位分支、无调用且非公开兼容面的内部符号、等价秘密拦截/血缘注册/漂移摘要逻辑、节点颜色与 Chat 展示映射。不新增产品行为，不改 WS/HTTP 形状，不改导出字节格式，不改安全策略、超时、数据源兼容或既定测试期望。

若实施中发现某项不能在现有回归下保持行为，将撤回该项并保留原实现，而不是放宽测试。

实际各项均已完成，无需撤回。节点外观合并前先以 2 个 characterization 用例锁定既有取值和未知类型回退；随后完整 `build/lint/verify`、真实 HTTP/UI 冒烟均通过，命令与同口径代码量前后对比见 `verification.md`。

## 遗留问题

1. **历史入口需要产品裁决**：`restoreCanvas/observeList` 与 `addSourceTableToCanvas/MOCK_TABLES` 在当前文档仍可见，但 UI 调用链不完整；本次不删。
2. **图表错误边界文档漂移**：当前文档声称使用 `ChartErrorBoundary`，实际组件使用局部错误态。需由产品/维护者决定是恢复共同边界能力，还是修正文档并删除旧组件；本次均不做。
3. **HTTP body 读取三份实现**：可进一步收敛，但必须分别锁住空 body、非法 JSON、流式超限、销毁连接与错误文案。本次因风险/收益不实施，建议另做小变更。
4. **大文件与事件类型镜像**：`export-report.ts` 拆分、服务端/客户端 Canvas 事件类型统一可能改善维护，但不构成可靠净精简，且影响面大；不在本次范围。
5. **真实 AI 环境与技能包**：基线构建/验证可用，但真实模型推理与完整 govio 技能包安装不作为本次已验证能力；详见验证记录。
