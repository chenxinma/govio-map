/**
 * FloatingPreviewPanel 的 TanStack Table 辅助逻辑（issue #63 抽出）：
 * 特性集定义、列排序函数、TSV 单元格转换、空值安全筛选。
 *
 * 独立成文件的原因：react-refresh/only-export-components 禁止组件文件导出
 * 非组件符号（Fast Refresh 会失效），可测的纯函数与静态特性集放这里给 tests/ui 复用。
 */
import {
  columnFilteringFeature,
  columnSizingFeature,
  columnVisibilityFeature,
  createFilteredRowModel,
  createPaginatedRowModel,
  createSortedRowModel,
  globalFilteringFeature,
  rowPaginationFeature,
  rowSortingFeature,
  sortFn_alphanumeric,
  sortFn_datetime,
  sortFn_text,
  tableFeatures,
  type FilterFn,
  type SortFn,
} from '@tanstack/react-table';

/** 行包装：保留原始行号（排序/筛选后 `#` 列仍显示数据在 previewData 中的位置） */
export interface PreviewRow {
  rowIndex: number;
  cells: Record<string, unknown>;
}

/**
 * TanStack Table v9 特性集：只注册预览表实际用到的特性与 row model 工厂
 * （v9 起 API 按特性门控，row model 不再走 useTable 选项）。
 * `sortFns` 注册表供列配置 `sortFn: 'auto'` 解析内置比较器（text / alphanumeric / datetime）。
 * `tableFeatures` 推荐在组件外静态定义，故与纯函数一起放本模块。
 */
export const previewTableFeatures = tableFeatures({
  columnFilteringFeature,
  // 列定义里的 `size`（列宽配置）与行渲染的 getVisibleCells() 分别由这两个特性提供
  columnSizingFeature,
  columnVisibilityFeature,
  globalFilteringFeature,
  rowSortingFeature,
  rowPaginationFeature,
  filteredRowModel: createFilteredRowModel(),
  sortedRowModel: createSortedRowModel(),
  paginatedRowModel: createPaginatedRowModel(),
  sortFns: {
    alphanumeric: sortFn_alphanumeric,
    datetime: sortFn_datetime,
    text: sortFn_text,
  },
});

/** 本表特性集下的排序函数类型（v9 的 SortFn 需要 TFeatures 泛型） */
export type PreviewSortFn = SortFn<typeof previewTableFeatures, PreviewRow>;

/** 本表特性集下的筛选函数类型 */
export type PreviewFilterFn = FilterFn<typeof previewTableFeatures, PreviewRow>;

/** 单元格转 TSV 文本：null 归空串，制表符/换行压成空格保证 TSV 结构不被撑破 */
export function toTsvCell(value: unknown): string {
  return String(value ?? '').replace(/[\t\r\n]+/g, ' ');
}

/**
 * 数值列排序：数值比较（非数值混入按 0 处理，保持稳定顺序）。
 *
 * 空值沉底**不在此处**处理：sortedRowModel 会把 comparator 结果在降序时整体
 * 取反（`if (isDesc) sortInt *= -1`），comparator 里手动沉底会在降序翻到最前
 * （issue #63）。方向稳定的沉底由列配置 `sortUndefined: 'last'`（在 isDesc
 * 取反**之前** return）+ 数值 accessor 把空值归一成 undefined 完成。
 */
export const numericSort: PreviewSortFn = (rowA, rowB, columnId) => {
  const toNum = (v: unknown): number | null => {
    if (v == null || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  const a = toNum(rowA.getValue(columnId));
  const b = toNum(rowB.getValue(columnId));
  if (a === null || b === null) return 0;
  return a - b;
};

/** 空值安全的「包含」筛选：undefined/null 按空串处理（配合数值列 accessor 的空值归一） */
export const textIncludes: PreviewFilterFn = (row, columnId, filterValue) =>
  String(row.getValue(columnId) ?? '')
    .toLowerCase()
    .includes(String(filterValue ?? '').toLowerCase());
