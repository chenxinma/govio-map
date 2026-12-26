# Govio Map v0.8.8 — 依赖版本全面升级:TypeScript 7 双别名并行 + xyflow 13 / react-table 9 / pi 1.12

> 常规依赖维护版本（X44）：把依赖树整体升到当期最新并保持运行时行为不变。
> 分 6 波独立验证：低风险 patch/minor、`@xyflow/react` 13、`@tanstack/react-table` 9、
> `pi-coding-agent` 1.12 + `pi-subagents` 0.91、`jsdom` 31、TypeScript 7.1.2（双别名并行）。
> 全部波次 build / lint / verify 全绿，断言基线零回归（脚本 907、integration 41·593、UI 14·118）。

## 变更

- **Wave 1 低风险 patch/minor（27 包）**
  - `react`/`react-dom` 19.3.1、`vite` 8.4.6、`@vitejs/plugin-react` 6.4.0、`vitest` 5.1.2、
    `eslint` 10.17.0、`typescript-eslint` 8.77.0、`tailwindcss`/`@tailwindcss/vite` 4.3.5、
    `zustand` 5.1.1、`lucide-react` 1.96.0、`typebox` 1.4.12、`ws` 8.23.4、`plotly.js-dist-min` 4.4.0、
    `sql-formatter` 15.10.1、`hyparquet` 1.35.3、`fflate` 0.8.4 等
  - fflate 0.8.4 `UnzipFileInfo` 新增必填 `mtime`/`attrs`：
    `server/session-import.ts` 的 `inspectBundleEntries` 补齐这两个字段（类型适配，行为不变）

- **`@xyflow/react` 12.12 → 13.1**
  - `onNodesChange`/`onEdgesChange` 参数改为 `NodeChangeset`/`EdgeChangeset`，
    `applyNodeChanges`/`applyEdgeChanges` 已不再导出 → `canvas-store.ts` 改用 `changes.applyTo(...)`
  - v13 起 `fitViewOptions.padding` 无单位值按**像素**解释 → `CanvasToolbar.tsx`
    整理画布 `fitView` 的 `padding: 0.15` 改为 `'15%'`
  - 样式移入 `@layer xyflow` → `src/index.css` 顶部补
    `@layer theme, base, xyflow, components, utilities;`（现有 `.react-flow__*` 覆写为未分层规则仍胜出）

- **`@tanstack/react-table` 8.21 → 9.3**
  - `preview-table-utils.ts` 导出 `previewTableFeatures`（显式注册 columnFiltering /
    globalFiltering / rowSorting / rowPagination / columnSizing / columnVisibility +
    `filteredRowModel`/`sortedRowModel`/`paginatedRowModel` + `sortFns` 注册表），
    `numericSort`/`textIncludes` 改为 `SortFn`/`FilterFn<typeof previewTableFeatures, PreviewRow>`
  - `FloatingPreviewPanel.tsx`：`useReactTable` → `useTable` + `features`、
    `sortingFn` → `sortFn`、`table.getState()` → `table.state`；同步消除此前
    `useReactTable` 的 `react-hooks/incompatible-library` warning

- **`@earendil-works/pi-coding-agent` 1.4 → 1.12 + `pi-subagents` 0.81 → 0.91**
  - 我们使用到的 API（`createAgentSession` / `SessionManager` / `DefaultResourceLoader` /
    `getAgentDir` / `ModelRuntime` / `isToolCallEventType` / `ExtensionAPI`）签名零改动；
    TypeBox 工具 schema 仅用 JSON-Schema 兼容特性
  - **上游行为变化**：pi-coding-agent ≥ 1.5.0 修复了 Windows 路径大小写比较
    （#10488，`pathsEqual` 在 win32 上 case-fold），X7 当年的「大小写不符会丢会话」
    上游已修；`scripts/verify-cwd-normalize.ts` 两条「旧 bug 复现」断言改为锁定新语义
    （仍 13 项断言），`server/cwd-normalize.ts`/`agent.ts` 注释同步为「双保险」
  - pi-subagents 0.91 工具面重写（1 个 `subagent` → 9 个小工具 + `contact_supervisor`，
    移除 bundled `pi-subagents` skill）；本仓库 prompt/配置无旧工具名引用；
    冒烟 `DefaultResourceLoader` 加载 0 extension error

- **`jsdom` 27.2 → 31.3**
  - 测试环境升级，零代码改动；UI 测试 14 文件 · 118 例全绿

- **TypeScript 7.1.2 双别名并行**
  - 删除 `overrides.typescript`；`typescript` 改为 `npm:@typescript/typescript6@^6.0.2`
    （TS6 API + `tsc6`，满足 typescript-eslint peer `>=4.8.4 <6.1.0`）；
    新增 `@typescript/native: npm:typescript@^7.1.2`（提供原生 `tsc`）
  - `npm run build` 的 `tsc -b` 走 TS 7.1.2（`tsc -b --force` 实测约 1.8s）；
    `npm run lint` 的 typescript-eslint 仍通过 TS 6 API 运行（TS 7.1 原生 lint 后端仍为
    experimental，#13457 未关）

## 安装

```bash
npx govio-map@0.8.8
```

前置:Node.js(LTS)+ [uv](https://docs.astral.sh/uv/) + 任一 AI 供应商 API Key。

## ⚠ 升级前必读：先干净安装（旧工作区 / 其他 worktree / 开发机）

切到本版（或合入本版依赖变更）后，**首次必须**删除旧 `node_modules` 再安装：

```bash
rm -rf node_modules && npm ci
```

原因：TypeScript 7 改为双别名并行后，增量 `npm install` 可能不会重链
`node_modules/.bin/tsc`，旧链接仍指向 TS 6（build 看似能跑，实际没用上 TS 7 native）。
安装后自检：

```bash
./node_modules/.bin/tsc --version   # 应为 Version 7.1.2
./node_modules/.bin/tsc6 --version  # 应为 Version 6.0.3
```

CI 是全新 `npm ci`，不受此影响。另：devDependency `jsdom@31.3.0` 的 engines 为
`^22.22.2 || ^24.15.0 || >=26.0.0`，使用旧 Node 22.x 的贡献者安装开发依赖会失败
（`npx govio-map` 消费者不受影响）。

## 验证基线

合并态全量复跑:脚本断言 **907**(逐项不变)、vitest integration **41 文件 · 593 例**、
UI **14 文件 · 118 例**;build / lint / verify 全绿。TS 7 验证:`tsc --version` 输出 7.1.2、
`tsc6 --version` 输出 6.0.3、`tsc -b --force` 通过。

## 已知取舍

- **双编译器并存的权威口径（过渡态）**：发布门禁以 `tsc -b`（TypeScript 7.1.2 native）为准，
  eslint/typescript-eslint（经 TS 6 API）仅承担规则面；跟踪 typescript-eslint #13457
  落地后收敛回单编译器。
- **typescript-eslint 暂时仍依赖 TS 6 API**：TS 7.1 的原生 lint 后端是实验性能力且仍有未闭合项
  （#13457/#13407），本版不启用；`projectService.EXPERIMENTAL_backend` 不在本仓配置中。
- **pi-subagents 0.91 工具拆分是破坏面**：若用户侧全局 `AGENTS.md`/权限规则/提示词引用了旧
  `subagent` 多动作写法或 `bg_wait`/`subagent_supervisor`，需按上游迁移说明更新。
- `@earendil-works/pi-ai` 仍是经由 `pi-coding-agent` 提升的未声明直接依赖
  （`server/models-config.ts` 导入 `getSupportedThinkingLevels`），列为遗留。
