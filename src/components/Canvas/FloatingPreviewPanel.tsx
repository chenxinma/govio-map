import { useRef, useCallback, useEffect, useMemo, useState } from 'react';
import {
  useReactTable,
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  type ColumnDef,
  type SortingState,
  type ColumnFiltersState,
} from '@tanstack/react-table';
import {
  Table2,
  X,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ChevronDown,
  ChevronsUpDown,
  Copy,
  Check,
  Info,
  Filter,
  Search,
} from 'lucide-react';
import type { PreviewPanel } from '../../store/canvas-store';
import { useCanvasStore } from '../../store/canvas-store';
import { numericSort, textIncludes, toTsvCell, type PreviewRow } from './preview-table-utils';

const PAGE_SIZE = 10;

/** 剪贴板写入：优先 Clipboard API，非安全上下文降级 execCommand */

/**
 * 剪贴板写入：优先 Clipboard API，非安全上下文降级 execCommand。
 * 如实返回是否写入成功（取 execCommand 的布尔返回值），供调用方给「复制失败」反馈
 * ——否则失败时按钮仍会假报「已复制」（PR #64 复核意见）。
 */
async function writeClipboard(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      /* fallthrough 到降级路径 */
    }
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  let ok = false;
  try {
    ta.select();
    ok = document.execCommand('copy');
  } catch {
    /* 降级路径失败不抛未捕获异常（issue #63），如实返回 false 由调用方给反馈 */
  }
  ta.remove();
  return ok;
}

export default function FloatingPreviewPanel({ panel }: { panel: PreviewPanel }) {
  const close = useCanvasStore((s) => s.closePreviewPanel);
  const move = useCanvasStore((s) => s.movePreviewPanel);
  const dragRef = useRef<{ startX: number; startY: number; panelX: number; panelY: number } | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const [sorting, setSorting] = useState<SortingState>([]);
  const [columnFilters, setColumnFilters] = useState<ColumnFiltersState>([]);
  const [globalFilter, setGlobalFilter] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [showInfo, setShowInfo] = useState(false);
  const [copyState, setCopyState] = useState<{ ok: boolean; count: number } | null>(null);
  const copyTimerRef = useRef<number | undefined>(undefined);

  // 「已复制」提示定时器随卸载清理（issue #63）
  useEffect(() => () => window.clearTimeout(copyTimerRef.current), []);

  const { data } = panel;

  const rows = useMemo<PreviewRow[]>(
    () => data.previewData.map((cells, i) => ({ rowIndex: i, cells })),
    [data.previewData]
  );

  const { columns, nameById } = useMemo(() => {
    const indexCol: ColumnDef<PreviewRow> = {
      id: '__rowIndex',
      header: '#',
      cell: (info) => info.row.original.rowIndex,
      enableSorting: false,
      enableColumnFilter: false,
      enableGlobalFilter: false,
      size: 48,
    };
    // 重名列（如 SELECT a, a）按出现次序消歧 id（issue #63），展示名/TSV 表头仍是原始列名。
    // '__rowIndex' 预置给行号列，防数据列同名撞车（PR #64 复核 nit）
    const usedIds = new Set<string>(['__rowIndex']);
    const names = new Map<string, string>();
    const dataCols: ColumnDef<PreviewRow>[] = data.columns.map((col) => {
      let id = col.name;
      for (let n = 2; usedIds.has(id); n += 1) id = `${col.name} (${n})`;
      usedIds.add(id);
      names.set(id, col.name);
      const isNumeric = /int|float|double|decimal|real|number/i.test(col.dtype);
      return {
        id,
        accessorFn: (row) => {
          const v = row.cells[col.name];
          // 数值列空值归一成 undefined，配合 sortUndefined:'last' 实现升降序都沉底
          return isNumeric && (v == null || v === '') ? undefined : v;
        },
        header: col.name,
        cell: (info) => String(info.getValue() ?? ''),
        sortingFn: isNumeric ? numericSort : 'auto',
        sortUndefined: isNumeric ? 'last' : undefined,
        filterFn: textIncludes,
      };
    });
    return { columns: [indexCol, ...dataCols], nameById: names };
  }, [data.columns]);

  const table = useReactTable({
    data: rows,
    columns,
    state: { sorting, columnFilters, globalFilter },
    onSortingChange: setSorting,
    onColumnFiltersChange: setColumnFilters,
    onGlobalFilterChange: setGlobalFilter,
    globalFilterFn: textIncludes,
    // 统一首击升序：TanStack 默认数值列首击降序（getFirstSortDir 的 getAutoSortDir 启发式），
    // 与字符串列首击升序不一致，预览表统一从升序开始
    sortDescFirst: false,
    initialState: { pagination: { pageIndex: 0, pageSize: PAGE_SIZE } },
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
  });

  const filteredRowCount = table.getFilteredRowModel().rows.length;
  const isFiltering = globalFilter.trim() !== '' || columnFilters.length > 0;
  const pageIndex = table.getState().pagination.pageIndex;
  const rangeStart = filteredRowCount === 0 ? 0 : pageIndex * PAGE_SIZE + 1;
  const rangeEnd = Math.min((pageIndex + 1) * PAGE_SIZE, filteredRowCount);

  const onMouseDown = useCallback(
    (e: React.MouseEvent) => {
      if ((e.target as HTMLElement).closest('button, table, input, .no-drag')) return;
      e.preventDefault();
      dragRef.current = { startX: e.clientX, startY: e.clientY, panelX: panel.x, panelY: panel.y };
      const onMouseMove = (ev: MouseEvent) => {
        if (!dragRef.current) return;
        const dx = ev.clientX - dragRef.current.startX;
        const dy = ev.clientY - dragRef.current.startY;
        move(panel.id, dragRef.current.panelX + dx, dragRef.current.panelY + dy);
      };
      const onMouseUp = () => {
        dragRef.current = null;
        window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('mouseup', onMouseUp);
      };
      window.addEventListener('mousemove', onMouseMove);
      window.addEventListener('mouseup', onMouseUp);
    },
    [panel.id, panel.x, panel.y, move]
  );

  // 复制口径：当前筛选 + 排序后的全部加载行（不分页），TSV（制表符分隔 + 表头行）
  const copyTsv = useCallback(async () => {
    const cols = table.getAllLeafColumns().filter((c) => c.id !== '__rowIndex');
    const dataRows = table.getSortedRowModel().rows;
    const lines = [
      cols.map((c) => nameById.get(c.id) ?? c.id).join('\t'),
      ...dataRows.map((row) => cols.map((c) => toTsvCell(row.getValue(c.id))).join('\t')),
    ];
    try {
      const ok = await writeClipboard(lines.join('\n'));
      setCopyState({ ok, count: dataRows.length });
    } catch (err) {
      console.error('[preview] Failed to copy TSV:', err);
      setCopyState({ ok: false, count: 0 });
    }
    // 先清旧定时器（1.5s 内重复复制不被旧定时器提前收掉提示），卸载时统一清理（issue #63）
    window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setCopyState(null), 1500);
  }, [table, nameById]);

  const toggleFilters = useCallback(() => {
    // 收起筛选行时清掉列筛选，避免「看不见的过滤」；updater 保持纯函数（issue #63）
    if (showFilters) setColumnFilters([]);
    setShowFilters(!showFilters);
  }, [showFilters]);

  return (
    <div
      ref={panelRef}
      className="absolute z-40 w-[700px] rounded-lg border border-border-default bg-bg-primary shadow-[0_8px_32px_rgba(0,0,0,0.4)] flex flex-col overflow-hidden select-none"
      style={{ left: panel.x, top: panel.y }}
    >
      <div
        className="flex items-center justify-between px-4 py-2.5 border-b border-border-subtle cursor-grab active:cursor-grabbing"
        onMouseDown={onMouseDown}
      >
        <div className="flex items-center gap-2">
          <Table2 size={14} className="text-node-df" />
          <span className="text-sm font-medium text-text-primary">{data.dfName}</span>
          <span className="text-[11px] text-text-dim font-mono">{data.sourceName}</span>
        </div>
        <button
          onClick={() => close(panel.id)}
          className="text-text-muted hover:text-text-primary transition-colors p-1 rounded hover:bg-bg-surface no-drag"
        >
          <X size={14} />
        </button>
      </div>

      {panel.previewError ? (
        // 降级提示（T3.7）：导入会话的 DataFrame 大概率不在本机，parquet 不入包（T3.6 裁决 ③）。
        // 以前这里会渲染成一张「0 rows」的空表（静默失败），现在把原因直接说给用户听。
        <div
          role="alert"
          className="px-4 py-3 text-xs leading-relaxed text-error bg-error/5 border-b border-border-subtle font-mono break-all"
        >
          {panel.previewError}
        </div>
      ) : (
        <>
          {/* 控制行：全局筛选 + 列筛选开关 + info 开关 + TSV 复制 */}
          <div className="flex items-center gap-2 px-4 py-2 border-b border-border-subtle no-drag">
            <div className="relative flex-1">
              <Search size={12} className="absolute left-2 top-1/2 -translate-y-1/2 text-text-dim" />
              <input
                type="text"
                value={globalFilter}
                onChange={(e) => setGlobalFilter(e.target.value)}
                placeholder="筛选全部列…"
                className="w-full pl-7 pr-2 py-1 text-[11px] font-mono rounded border border-border-subtle bg-bg-surface text-text-primary placeholder:text-text-dim focus:outline-none focus:border-border-default"
              />
            </div>
            <button
              onClick={toggleFilters}
              title="列筛选"
              className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] transition-colors ${
                showFilters ? 'bg-node-df/10 text-node-df' : 'text-text-muted hover:bg-bg-surface'
              }`}
            >
              <Filter size={12} />
              筛选
            </button>
            <button
              onClick={() => setShowInfo((v) => !v)}
              title="数据信息"
              className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] transition-colors ${
                showInfo ? 'bg-node-df/10 text-node-df' : 'text-text-muted hover:bg-bg-surface'
              }`}
            >
              <Info size={12} />
              info
            </button>
            <button
              onClick={copyTsv}
              title="复制为 TSV（当前筛选结果）"
              className="flex items-center gap-1 px-2 py-1 rounded text-[11px] text-text-muted hover:bg-bg-surface transition-colors"
            >
              {copyState?.ok ? (
                <>
                  <Check size={12} className="text-success" />
                  <span className="text-success">已复制 {copyState.count} 行</span>
                </>
              ) : copyState ? (
                <span className="text-error">复制失败</span>
              ) : (
                <>
                  <Copy size={12} />
                  复制
                </>
              )}
            </button>
          </div>

          {/* info 显示：DataFrame 概览 + 列信息（dtype / 非空 / 空值） */}
          {showInfo && (
            <div className="px-4 py-2.5 border-b border-border-subtle bg-bg-surface/40 text-[11px] font-mono no-drag">
              <div className="flex flex-wrap gap-x-5 gap-y-1 text-text-secondary">
                <span>
                  行数 <b className="text-text-primary">{data.totalRows}</b>
                </span>
                <span>
                  列数 <b className="text-text-primary">{data.totalColumns}</b>
                </span>
                <span>
                  内存 <b className="text-text-primary">{data.memoryUsage}</b>
                </span>
                <span>
                  预览加载 <b className="text-text-primary">{data.previewData.length}</b> 行
                </span>
              </div>
              <div className="mt-2 max-h-[140px] overflow-auto">
                <table className="w-full">
                  <thead>
                    <tr className="text-text-dim">
                      <th className="text-left font-normal py-0.5 pr-4">列名</th>
                      <th className="text-left font-normal py-0.5 pr-4">类型</th>
                      <th className="text-left font-normal py-0.5 pr-4">非空</th>
                      <th className="text-left font-normal py-0.5">空值</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.columns.map((col) => (
                      <tr key={col.name} className="text-text-secondary">
                        <td className="py-0.5 pr-4">{col.name}</td>
                        <td className="py-0.5 pr-4">{col.dtype}</td>
                        <td className="py-0.5 pr-4 tabular-nums">{col.nonNull}</td>
                        <td className="py-0.5 tabular-nums">{Math.max(data.totalRows - col.nonNull, 0)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="overflow-auto max-h-[360px]">
            <table className="w-full text-xs font-mono">
              <thead className="sticky top-0 bg-bg-surface z-10">
                {table.getHeaderGroups().map((headerGroup) => (
                  <tr key={headerGroup.id}>
                    {headerGroup.headers.map((header) => {
                      const sortDir = header.column.getIsSorted();
                      return (
                        <th
                          key={header.id}
                          className="text-left px-3 py-2 text-text-muted font-normal border-b border-border-subtle"
                        >
                          {header.isPlaceholder ? null : header.column.getCanSort() ? (
                            <button
                              type="button"
                              onClick={header.column.getToggleSortingHandler()}
                              title="点击排序"
                              className="flex items-center gap-1 hover:text-text-primary transition-colors"
                            >
                              {flexRender(header.column.columnDef.header, header.getContext())}
                              {sortDir === 'asc' ? (
                                <ChevronUp size={12} />
                              ) : sortDir === 'desc' ? (
                                <ChevronDown size={12} />
                              ) : (
                                <ChevronsUpDown size={12} className="opacity-40" />
                              )}
                            </button>
                          ) : (
                            flexRender(header.column.columnDef.header, header.getContext())
                          )}
                        </th>
                      );
                    })}
                  </tr>
                ))}
                {/* 列筛选行（可开关） */}
                {showFilters && (
                  <tr>
                    {table.getAllLeafColumns().map((column) => (
                      <th key={column.id} className="px-2 py-1 border-b border-border-subtle bg-bg-surface">
                        {column.getCanFilter() ? (
                          <input
                            type="text"
                            value={(column.getFilterValue() as string) ?? ''}
                            onChange={(e) => column.setFilterValue(e.target.value)}
                            placeholder="筛选…"
                            className="w-full px-1.5 py-0.5 text-[11px] font-mono rounded border border-border-subtle bg-bg-primary text-text-primary placeholder:text-text-dim focus:outline-none focus:border-border-default"
                          />
                        ) : null}
                      </th>
                    ))}
                  </tr>
                )}
              </thead>
              <tbody>
                {table.getRowModel().rows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={columns.length}
                      className="px-3 py-6 text-center text-text-dim"
                    >
                      {isFiltering ? '无匹配数据' : '暂无预览数据'}
                    </td>
                  </tr>
                ) : (
                  table.getRowModel().rows.map((row) => (
                    <tr key={row.id} className="border-b border-border-subtle/50 hover:bg-bg-surface/50">
                      {row.getVisibleCells().map((cell) => (
                        <td
                          key={cell.id}
                          className={`px-3 py-1.5 ${
                            cell.column.id === '__rowIndex' ? 'text-text-dim' : 'text-text-secondary'
                          }`}
                        >
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </td>
                      ))}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="flex items-center justify-between px-4 py-2 border-t border-border-subtle text-[11px] text-text-muted no-drag">
            <span>
              {data.totalRows} rows · {rangeStart}–{rangeEnd}
              {isFiltering ? ` · 匹配 ${filteredRowCount} 行` : ''}
            </span>
            <div className="flex items-center gap-1">
              <button
                disabled={!table.getCanPreviousPage()}
                onClick={() => table.previousPage()}
                className="p-1 rounded hover:bg-bg-surface disabled:opacity-30 disabled:cursor-not-allowed"
              >
                <ChevronLeft size={14} />
              </button>
              <span className="px-2 tabular-nums">
                {pageIndex + 1}/{Math.max(table.getPageCount(), 1)}
              </span>
              <button
                disabled={!table.getCanNextPage()}
                onClick={() => table.nextPage()}
                className="p-1 rounded hover:bg-bg-surface disabled:opacity-30 disabled:cursor-not-allowed"
              >
                <ChevronRight size={14} />
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
