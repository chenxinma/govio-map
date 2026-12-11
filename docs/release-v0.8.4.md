# Govio Map v0.8.4 — 数据表预览可筛可排可复制

> 数据表预览面板（FloatingPreviewPanel）从手写 HTML 表格重构为 TanStack Table v8：
> 支持列排序、全局/逐列筛选、列信息（info）查看与一键 TSV 复制；
> 数据量展示限制与预览口径保持不变。含 GitHub issue #63 事后评审的全部修复。

## 变更

- **feat(preview) PR #62**：FloatingPreviewPanel 接入 TanStack Table v8
  - 列头点击切换升/降/取消排序；数值 dtype 走数值比较，`#` 行号列保留原始行号
  - 全局筛选输入框（全列匹配）+ 可开关的每列筛选行；收起时自动清空列筛选
  - info 显示：DataFrame 概览（行列数/内存/预览加载行数）+ 列信息（dtype / 非空 / 空值）
  - TSV 复制：复制当前筛选+排序后的全部加载行（表头行 + 制表符分隔，单元格内换行/Tab 压平）
  - 数据量展示限制保留：预览取数 50 行上限、10 行/页分页；previewError 降级提示不变

- **fix(preview) PR #64（Closes #63）**：PR #62 事后评审修复
  - 数值列**降序空值沉底失效**：comparator 手动沉底被 `isDesc *= -1` 整体取反；
    改为 accessor 空值归一 `undefined` + `sortUndefined: 'last'`（升降序都垫底）
  - 首击升序统一（TanStack 默认数值列首击降序、字符串列首击升序，行为分裂）
  - 重名列（`SELECT a, a`）列 id 消歧、toggleFilters updater 纯化、复制定时器清理、
    剪贴板失败如实显示「复制失败」
  - 新增 13 例回归测试（`tests/ui/preview-table.test.tsx`：空值升降序沉底、TSV
    结构保护、复制口径跨页/跟随筛选、筛选开关与 footer 文案、重名列）

## 安装

```bash
npx govio-map@0.8.4
```

前置：Node.js（LTS）+ [uv](https://docs.astral.sh/uv/) + 任一 AI 供应商 API Key。

## 已知取舍

- 同 v0.8.0–v0.8.2（可用性测试持续收集中；遥测埋点延后；「测试模型」为保存并测试）
- 重名列的两个单元格取值同源（previewData 为 Record，JSON 键天然折叠），只保证不崩、可排序
- 非数值列的降序空值位置不承诺沉底（排序口径只覆盖数值 dtype 列）
- 版本号 0.8.3 被跳过：0.8.2 → 0.8.4（注记见 issue #63，非问题）
