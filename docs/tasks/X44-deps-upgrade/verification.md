# X44 依赖版本升级 — 验证记录

环境：Windows Git Bash / Node v24.16.0 / npm 11.18.0，分支 `chore/deps-upgrade`。
每个波次均执行 `npm run build`、`npm run lint`、`npm run verify`（含 12 个脚本 + vitest integration + UI）。

## 基线（升级前，main 65cfce9）

- 脚本断言：`scriptTotalWindows` 907（manifest 92 / rerun 71 / audit 119 / export 160 / source-table 39 /
  semantic-lineage 54 / caliber-conflict 77 / cwd 13 / prompt-injection 58 / secrets-isolation 148 / onboarding 67 / lineage 9）
- vitest：integration 41 文件 · 593 例；UI 14 文件 · 118 例

## W1（commit e952686）低风险 patch/minor

- `npm install` → added 6 / removed 16 / changed 60 packages
- 首跑 `npm run build` 报 `server/session-import.ts(189,19) TS2345`：fflate 0.8.4 `UnzipFileInfo`
  新增必填 `mtime`/`attrs` → 补齐字段后 build 通过
- `npm run lint`：0 errors，1 warning（`FloatingPreviewPanel.tsx` `react-hooks/incompatible-library`，
  为 `useReactTable` 既有告警）
- `npm run verify`：全绿；脚本 907（逐项不变）、integration 41·593、UI 14·118

## W2（commit 04a3a43）@xyflow/react 12.12 → 13.1

- 先 `tsc -b` 确认预期报错：`applyNodeChanges/applyEdgeChanges` 不再导出
- 改 `canvas-store.ts`（`applyTo`）、`CanvasToolbar.tsx`（`'15%'`）、`index.css`（layer 顺序）
- `npm run build` 通过（vite 额外提示 `react-compiler-runtime` 的 "use no memo" 指令保留警告，非阻塞）
- `npm run lint` 0 errors；`npm run verify` 全绿：脚本 907、integration 41·593、UI 14·118
  （含 `tests/ui/minimap-navigation.test.tsx`、`tests/ui/share-view.test.tsx` 等 xyflow 相关用例）

## W3（commit 8830a59）@tanstack/react-table 8.21 → 9.3

- 迁移 `preview-table-utils.ts` / `FloatingPreviewPanel.tsx`
- 中途 tsc 报 `size` 不存在（属性属 columnSizingFeature）与 `row.getVisibleCells` 不存在
  （属 columnVisibilityFeature）→ 在 `previewTableFeatures` 补齐这两个特性
- `npm run build` 通过；`npm run lint` **0 errors 0 warnings**（原 useReactTable 告警消除）
- `npm run verify` 全绿：脚本 907、integration 41·593、UI 14·118（含 `tests/ui/preview-table.test.tsx`）

## W4（commit 2ab8afb）pi-coding-agent 1.12 + pi-subagents 0.91

- `npm ls`：pi-coding-agent 1.12.0、pi-ai 1.12.0（提升）、pi-subagents 0.91.0、typebox 1.4.12 直接依赖 + pi 内部 1.3.27
- `npm run build` 通过；`npm run lint` 通过
- `npm run verify` 首跑：`verify:cwd` 11/13，两条「bug 复现」断言失败——
  `SessionManager.continueRecent(wrongCaseProject)` / `list(wrongCaseProject)` 现在命中历史会话
  （上游 pi-coding-agent ≥1.5.0 #10488 的 `pathsEqual` case-fold）。属预期上游行为变化，
  不是回归。
- 更新 `scripts/verify-cwd-normalize.ts` 断言为锁定新上游语义（仍 13 项），
  同步 `server/cwd-normalize.ts`、`server/agent.ts` 注释
- `npm run verify:cwd`：13/13 通过
- 临时 smoke（`npx tsx scripts/_smoke-agent-loader.ts`，验证后删除）：`DefaultResourceLoader`
  加载 pi-subagents 0.91 扩展 → `EXT_ERRORS []`；skills 列表含 council-mode + 6 个 govio + moli-websearch，
  `SKILL_DIAGS []`（bundled `pi-subagents` skill 已随 0.91 移除，符合上游 changelog）
- 全量 `npm run verify`：全绿；脚本 907、integration 41·593、UI 14·118

## W5（commit d85902b）jsdom 27.2 → 31.3

- `npm install` → jsdom@31.3.0（engines `^22.22.2 || ^24.15.0 || >=26.0.0`，本机 Node 24.16.0 满足）
- `npm run build` / `npm run lint` / `npm run verify` 全绿：脚本 907、integration 41·593、UI 14·118

## W6（commit 0aab386）TypeScript 7.1.2 双别名

- package.json：`"@typescript/native": "npm:typescript@^7.1.2"`、
  `"typescript": "npm:@typescript/typescript6@^6.0.2"`，删除 `overrides`
- 安装注意：增量 `npm install` 后 `node_modules/.bin/tsc` 仍指向旧 TS 6（npm 未重链 bin）→
  `rm -rf node_modules && npm ci` 后：
  - `./node_modules/.bin/tsc --version` → `Version 7.1.2`
  - `./node_modules/.bin/tsc6 --version` → `Version 6.0.3`
  - `.bin/tsc` 指向 `../@typescript/native/bin/tsc`
- `npm run build` 通过（tsc -b + vite build + compile:server）
- `./node_modules/.bin/tsc -b --force` → exit 0，耗时约 1.8s（确认非 tsbuildinfo 跳过）
- `npm run lint` 通过（typescript-eslint 8.77.0 通过 `typescript` 别名解析到 TS 6 API）
- `npm run verify` 全绿：脚本 907、integration 41·593、UI 14·118

## 版本与文档

- `package.json` / `package-lock.json` version 0.8.7 → 0.8.8
- 新增 `docs/release-v0.8.8.md`、`docs/tasks/X44-deps-upgrade/{design,CHANGES,verification}.md`
- `docs/task-plan.json` 新增 X44 条目（done，PR 待用户合并）

## 最终状态

- 分支 `chore/deps-upgrade`，6 个升级 commit + 版本/文档 commit
- `git status --short` 干净（verify 后无工作区污染）
