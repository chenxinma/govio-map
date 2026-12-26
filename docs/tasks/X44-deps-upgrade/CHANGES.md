# X44 依赖版本升级 — 文件清单与变更摘要

## 代码与配置

| 文件 | 变更摘要 |
|---|---|
| `package.json` | 27 个 patch/minor 依赖升级；`@xyflow/react` ^13.1.0；`@tanstack/react-table` ^9.3.8；`@earendil-works/pi-coding-agent` ^1.12.0；`pi-subagents` ^0.91.0；`jsdom` ^31.3.0；删除 `overrides.typescript`；新增 `@typescript/native: npm:typescript@^7.1.2`；`typescript` 改为 `npm:@typescript/typescript6@^6.0.2`；version 0.8.7 → 0.8.8 |
| `package-lock.json` | 随依赖重解析（含 `@typescript/typescript6`、`@typescript/old`、`@typescript/native` 及 21 个平台可选包）；根条目 version 同步 0.8.8 |
| `server/session-import.ts` | fflate 0.8.4 `UnzipFileInfo` 新增必填字段：`inspectBundleEntries` 补 `mtime: info.mtime`、`attrs: info.attrs`（第 189-198 行） |
| `src/store/canvas-store.ts` | 移除 `applyNodeChanges`/`applyEdgeChanges` 导入；`onNodesChange` 用 `changes.applyTo(get().nodes)`；`onEdgesChange` 用 `changes.applyTo(edges)`（xyflow v13 changeset API） |
| `src/components/Canvas/CanvasToolbar.tsx` | 整理画布 `fitView({ padding: 0.15, duration: 300 })` → `fitView({ padding: '15%', duration: 300 })`（v13 无单位 padding 按像素） |
| `src/index.css` | 文件首部（BOM 之后）新增 `@layer theme, base, xyflow, components, utilities;`，保证 xyflow 样式层位于 Tailwind base 与 utilities 之间 |
| `src/components/Canvas/preview-table-utils.ts` | 新增并导出 `previewTableFeatures`（`tableFeatures({ columnFilteringFeature, columnSizingFeature, columnVisibilityFeature, globalFilteringFeature, rowSortingFeature, rowPaginationFeature, filteredRowModel, sortedRowModel, paginatedRowModel, sortFns })`）；新增类型别名 `PreviewSortFn`/`PreviewFilterFn`；`numericSort` 用 `SortFn<typeof previewTableFeatures, PreviewRow>`、`textIncludes` 用 `FilterFn<typeof previewTableFeatures, PreviewRow>` |
| `src/components/Canvas/FloatingPreviewPanel.tsx` | 改 `useTable` + `features: previewTableFeatures`；`ColumnDef<typeof previewTableFeatures, PreviewRow>`；列配置 `sortingFn` → `sortFn`；`table.getState().pagination.pageIndex` → `table.state.pagination.pageIndex`；移除 `getCoreRowModel`/`getSortedRowModel` 等旧 row model 选项 |
| `scripts/verify-cwd-normalize.ts` | pi ≥ 1.5.0（#10488）上游已修 Windows 路径大小写比较：两条「bug 复现」断言改为锁定新上游语义（大小写不符也命中/可见），断言总数仍 13；头部注释同步；移除不再使用的 `existsSync` 导入 |
| `server/cwd-normalize.ts` | 注释补充「pi ≥ 1.5.0 上游 #10488 已修，本模块保留为双保险」 |
| `server/agent.ts` | 两处 cwd 大小写注释同步为「pi ≥ 1.5.0 also case-folds Windows paths (#10488) + defense-in-depth」 |

## 文档与台账

| 文件 | 变更摘要 |
|---|---|
| `docs/release-v0.8.8.md` | 新增 v0.8.8 发版说明（6 波变更、安装、验证基线、已知取舍） |
| `docs/tasks/X44-deps-upgrade/design.md` | 方案与取舍 + 遗留问题 |
| `docs/tasks/X44-deps-upgrade/CHANGES.md` | 本文件 |
| `docs/tasks/X44-deps-upgrade/verification.md` | 验证命令与关键输出 |
| `docs/task-plan.json` | crossCutting 新增 X44 条目（含 history）+ `updatedAt` 刷新；PR 台账登记 `x44-deps-upgrade`（PR 打开后补记） |
