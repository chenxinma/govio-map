# Govio Map v0.8.2 — 画布图表小图静态预览（patch）

> v0.8.1 的补丁发版：修复 chart 节点小图「框选放大后无法复原」的交互陷阱。
> 画布小图改为纯静态预览，交互式缩放移到放大弹窗（自带工具栏可复原）。

## 变更

- **BUGFIX-chart-node-static-preview**（PR #60）：
  - `ChartNode` 小图渲染加 `staticPlot: true`——框选放大 / 滚轮缩放 / 双击复位 / 轴拖 /
    悬停提示全部关闭，小图不再进入「放大后无工具栏、无法复原」的卡死态
  - 单击小图仍打开放大弹窗；弹窗内保持交互式缩放，`displayModeBar: 'hover'` 工具栏
    （Reset axes / Autoscale）保证放大后随时复原
  - ShareView 只读分享视图复用同一 ChartNode，一并生效；交付导出本就静态渲染，不受影响

## 安装

```bash
npx govio-map@0.8.2
```

前置：Node.js（LTS）+ [uv](https://docs.astral.sh/uv/) + 任一 AI 供应商 API Key。

## 已知取舍

- 同 v0.8.0/v0.8.1（可用性测试持续收集中；遥测埋点延后；「测试模型」为保存并测试）
- 画布小图为纯静态预览：悬停取数提示一并关闭，查看数值请打开放大弹窗
  （若后续反馈需要小图悬停取数，可改为只锁缩放的部分锁定方案）
