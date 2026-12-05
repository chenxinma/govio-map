# BUGFIX-chart-node-static-preview：画布小图框选放大后无法复原

日期：2026-12-01（用户报障）→ 2026-12-01（修复）
状态：**已修复并验收（PR #60 已合并，2026-12-01 主会话于合并后 main 复跑验证全绿）**

## 现象

Plotly 图表默认 `dragmode='zoom'`，在画布节点的小图上框选即可放大；但小图渲染时
`displayModeBar: false` 把工具栏藏掉了，放大后没有任何「复位视图」入口（双击复位也
不可达——单击小图会打开放大弹窗），图表永久卡在放大态。

## 代码实证（修复前）

| 位置 | 现状 |
|---|---|
| `src/components/Nodes/ChartNode.tsx:30` | `P.react(el, ..., { responsive: true, displayModeBar: false })` —— 未锁交互，plotly 默认允许框选/滚轮/双击改视图 |
| `src/components/Nodes/ChartModal.tsx:27` | 放大弹窗 `displayModeBar: 'hover'` —— 弹窗内本就有工具栏可复原（保持不变） |
| `src/components/Share/ShareView.tsx` | 复用 `nodeTypes`（`../Nodes`）渲染 chart 节点，同一处陷阱，改 ChartNode 即覆盖 |
| `src/utils/export-report.ts:1457` | 交付导出离屏绘图已是 `staticPlot: true`，不受影响 |

## 根因

小图是「预览」定位，却保留了 plotly 的完整视图交互（框选放大/滚轮/双击），而复原
入口（modebar 的 Reset axes / Autoscale、双击复位）全部不可达：工具栏被 `displayModeBar:
false` 藏掉，双击复位被「单击小图 → 打开放大弹窗」的交互截走。缩放状态只存在内存中的
`_fullLayout` 里，无外部 API 可重置 → 卡死。

## 修复（用户定调：小图取消交互，放大后才可操作）

`ChartNode.tsx` 渲染配置加 `staticPlot: true`：画布小图彻底静态预览——框选放大、滚轮
缩放、双击、轴拖拽、悬停提示一并关闭；单击小图仍打开放大弹窗（外层 onClick 不受
`staticPlot` 影响）。交互式缩放/取数只在 ChartModal 里做，弹窗 `displayModeBar: 'hover'`
工具栏（含 Reset axes）保证放大后可复原。

- `src/types/plotly.d.ts` 给 `PlotlyConfig` 补显式 `staticPlot?: boolean` 声明
- ShareView 只读分享视图走同一 ChartNode，自动获得同样行为
- 副作用：小图不再有悬停取数提示（用户口径「取消交互操作」涵盖 hover fx）；若后续要
  保留悬停取数，改为锁 `dragmode:false` + 各轴 `fixedrange:true` + `scrollZoom:false` +
  `doubleClick:false` 的部分锁定方案即可

## 验证

- `npm run build` / `npm run lint` / `npm run verify` 全绿（13 步 && 链，服务端 500 + UI 103 测试；合并后 main 复跑退出码全 0）
- 手动验证点：画布上 chart 节点框选不再放大、单击小图打开弹窗、弹窗内框选放大后可
  用工具栏「Reset axes / Autoscale」复原
