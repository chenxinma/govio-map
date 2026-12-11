# BUGFIX：数值列降序空值排序反向 + FloatingPreviewPanel 测试补齐（issue #63）

来源：GitHub issue #63 —— PR #62（TanStack Table v8 迁移）的事后评审。

## 现象
数值列点击两次（降序）后，空值行翻到表格**最前**，与 PR #62 描述的「null/空值沉底」相反；升序时空值沉底正常。

## 根因
旧 `numericSort` 在 comparator 里手动沉底（`a === null ? 1 : …`），但
`getSortedRowModel` 对 comparator 结果在降序时整体取反（table-core
`if (isDesc) sortInt *= -1`）——手动沉底方向随排序方向翻转。

## 修复
1. **降序空值反向（issue #63-1）**：数值列 accessor 把 `null/''/undefined` 归一成
   `undefined`，列配 `sortUndefined: 'last'`（table-core 在 isDesc 取反**之前**
   early return，升降序都沉底）；`numericSort` 只做数值比较，去掉手动沉底。
   沉底逻辑与回归测试见 `src/components/Canvas/preview-table-utils.ts`。
   附带统一首击方向 `sortDescFirst: false`（TanStack 默认数值列首击降序、
   字符串列首击升序，行为分裂；预览表统一从升序开始）。
2. **测试缺口（issue #63-2）**：新增 `tests/ui/preview-table.test.tsx` 11 例——
   `numericSort`（数值比较/非数值混合）、`toTsvCell`（换行/Tab 压平）、
   空值沉底**升/降序各一条**（锁死 #63-1 的回归）、复制 TSV 口径（跨页全量 +
   表头列顺序 + 跟随筛选）、列筛选行开关清空与 footer 文案、重名列消歧。
3. **次要问题（issue #63-3）**：
   - 重名列（`SELECT a, a`）列 id 按出现次序消歧（`a`, `a (2)`），展示名/TSV 表头保留原始列名；
   - `toggleFilters` 的状态 updater 纯化（清列筛选移出 updater 回调）；
   - 「已复制」提示定时器存 ref：重复复制先清旧定时器（不再被提前收掉），卸载统一清理；
   - `execCommand` 降级路径加 try/catch，不再产生 unhandled rejection；
     `writeClipboard` 如实返回布尔（取 `execCommand` 返回值）——PR #64 复核发现首版
     catch 是死路（永远 resolve 正常、失败仍假报「已复制」），改为按真实结果给
     「复制失败」反馈；
   - `usedIds` 预置 `__rowIndex`（复核 nit）：数据列与行号列同名不再撞 id。
   - 顺带：数值列空值归一成 undefined 后 `includesString` 会把 `String(undefined)='undefined'`
     当匹配值，筛选换成空值安全的 `textIncludes`。

## 抽取
纯函数（`numericSort`/`toTsvCell`/`textIncludes`/`PreviewRow`）从组件抽到
`src/components/Canvas/preview-table-utils.ts`——react-refresh/only-export-components
禁止组件文件导出非组件符号。

## 回归断言（tests/ui/preview-table.test.tsx，+13 例）
- 空值沉底：升序「数值在前、空值垫底」；**降序空值仍垫底**（旧实现翻最前）
- 复制 TSV：排序后全量行跨页不截断、表头 + 列顺序、跟随筛选只复制命中行
- 列筛选行收起自动清空列筛选；「匹配 N 行 / 无匹配数据」footer 文案
- 重名列两列都可渲染/排序，TSV 表头保留两个原始列名
- 剪贴板不可写 →「复制失败」不假报（复核意见）；数据列名 `__rowIndex` 不撞行号列（复核 nit）

## 验证
build ✓ · lint 0 error（1 既有 TanStack react-hooks/incompatible-library warning）·
verify 77/77 断言、511 tests（+13）+ 116 UI tests（+13）全绿。

## 遗留
- 重名列的两个单元格取值同源（previewData 是 Record，JSON 键天然折叠），只保证不崩、可排序，不做列值拆分
- 非数值列空值的降序位置未承诺沉底（PR #62 口径只覆盖数值列；如需统一另起小任务）
