// @vitest-environment jsdom

/**
 * FloatingPreviewPanel（TanStack Table v8 版）交互测试 —— GitHub issue #63 的回归锁：
 *
 * - 数值列排序：数值比较（非字典序）、空值在**升/降序都沉底**
 *   （旧实现在 comparator 里手动沉底，被 getSortedRowModel 的 `isDesc *= -1` 整体
 *   取反，降序时空值翻到最前；修法是 accessor 空值归一成 undefined + `sortUndefined:'last'`）
 * - toTsvCell：单元格内换行/Tab 压平，TSV 行列结构不被撑破
 * - 复制 TSV：复制「筛选+排序后全量加载行」（跨页不分页截断），表头 + 列顺序正确
 * - 列筛选行开关：收起时清空列筛选；footer「匹配 N 行 / 无匹配数据」文案
 * - 重名列 id 消歧：SELECT a, a 形状不崩、排序与 TSV 表头保留原始列名
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import FloatingPreviewPanel from "../../src/components/Canvas/FloatingPreviewPanel.js";
import {
  numericSort,
  toTsvCell,
} from "../../src/components/Canvas/preview-table-utils.js";
import type { DataFrameNodeData } from "../../src/types/index.js";

function dfData(overrides: Partial<DataFrameNodeData> = {}): DataFrameNodeData {
  return {
    type: "dataFrame",
    title: "df_test",
    createdAt: "2026-11-17T00:00:00.000Z",
    dfName: "df_test",
    sourceName: "duckdb://TEST-ONLY",
    totalRows: 0,
    totalColumns: 1,
    memoryUsage: "1 KB",
    columns: [{ name: "amount", dtype: "float64", nonNull: 0 }],
    previewData: [],
    ...overrides,
  } as DataFrameNodeData;
}

function renderPanel(data: DataFrameNodeData) {
  return render(<FloatingPreviewPanel panel={{ id: "p1", nodeId: "n1", data, x: 0, y: 0 }} />);
}

/** 表体行的首列（`#` 原始行号）序列，用于断言排序后的行序 */
function rowIndexOrder(): string[] {
  return screen
    .getAllByRole("row")
    .filter((r) => r.querySelector("td"))
    .map((r) => r.querySelector("td")!.textContent ?? "");
}

function makeRow(cells: Record<string, unknown>, rowIndex = 0) {
  // SortingFn 收到的是 TanStack Row（有 getValue），测试替身补上同形方法
  return { rowIndex, cells, getValue: (id: string) => cells[id] };
}

const writeText = vi.fn(async () => {});

beforeEach(() => {
  writeText.mockClear();
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText },
    configurable: true,
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("numericSort 数值比较", () => {
  const cmp = (a: unknown, b: unknown) => numericSort(makeRow({ c: a }), makeRow({ c: b }), "c");

  it("数值大小比较（非字典序），数字与数值字符串混用", () => {
    expect(cmp(2, 10)).toBeLessThan(0); // '2'<'10' 的字典序在这里必须失效
    expect(cmp(10, 2)).toBeGreaterThan(0);
    expect(cmp("5", 5)).toBe(0);
  });

  it("非数值混合：不抛错，返回 0 保持稳定顺序", () => {
    expect(cmp("abc", 5)).toBe(0);
    expect(cmp("abc", "abd")).toBe(0);
    expect(cmp(null, 3)).toBe(0);
    expect(cmp(undefined, undefined)).toBe(0);
  });
});

describe("toTsvCell TSV 结构保护", () => {
  it("单元格内换行/Tab 压成空格，TSV 行列结构不被撑破", () => {
    expect(toTsvCell("x\ty\r\nz")).toBe("x y z");
    expect(toTsvCell("a\nb\nc")).toBe("a b c");
    expect(toTsvCell("tab\t\tdouble")).toBe("tab double"); // 连续制表符合并成一个空格
  });

  it("null/undefined 归空串，数字原样转字符串", () => {
    expect(toTsvCell(null)).toBe("");
    expect(toTsvCell(undefined)).toBe("");
    expect(toTsvCell(42)).toBe("42");
  });
});

describe("数值列排序：空值升降序都沉底（issue #63 回归）", () => {
  const nullData = () =>
    dfData({
      columns: [{ name: "amount", dtype: "float64", nonNull: 2 }],
      // 原始行号：0=5, 1=null, 2=3, 3=''（空串同为空值）
      previewData: [{ amount: 5 }, { amount: null }, { amount: 3 }, { amount: "" }],
      totalRows: 4,
    });

  it("升序：数值在前，空值沉底", () => {
    renderPanel(nullData());
    fireEvent.click(screen.getByRole("button", { name: "amount" }));
    const order = rowIndexOrder();
    expect(order.slice(0, 2)).toEqual(["2", "0"]); // 3, 5
    expect([...order.slice(2)].sort()).toEqual(["1", "3"]); // null/'' 垫底（两者相对顺序不断言）
  });

  it("降序：空值仍在底部（旧实现会翻到最前）", () => {
    renderPanel(nullData());
    fireEvent.click(screen.getByRole("button", { name: "amount" })); // 升序
    fireEvent.click(screen.getByRole("button", { name: "amount" })); // 降序
    const order = rowIndexOrder();
    expect(order.slice(0, 2)).toEqual(["0", "2"]); // 5, 3
    expect([...order.slice(2)].sort()).toEqual(["1", "3"]); // 空值仍然垫底
  });
});

describe("复制 TSV（issue #63 口径回归）", () => {
  // 12 行（> PAGE_SIZE=10，跨页）：x1..x12，amount 乱序
  const twelveRows = () =>
    dfData({
      columns: [
        { name: "name", dtype: "string", nonNull: 12 },
        { name: "amount", dtype: "int64", nonNull: 12 },
      ],
      previewData: [
        { name: "x1", amount: 5 }, { name: "x2", amount: 11 },
        { name: "x3", amount: 3 }, { name: "x4", amount: 9 },
        { name: "x5", amount: 1 }, { name: "x6", amount: 12 },
        { name: "x7", amount: 4 }, { name: "x8", amount: 8 },
        { name: "x9", amount: 2 }, { name: "x10", amount: 7 },
        { name: "x11", amount: 6 }, { name: "x12", amount: 10 },
      ],
      totalRows: 12,
      totalColumns: 2,
    });

  it("复制「排序后全量加载行」：跨页不截断，表头 + 列顺序正确", async () => {
    renderPanel(twelveRows());
    fireEvent.click(screen.getByRole("button", { name: "amount" }));
    fireEvent.click(screen.getByRole("button", { name: "amount" })); // 降序
    fireEvent.click(screen.getByRole("button", { name: "复制" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText.mock.calls[0][0]).toBe(
      ["name\tamount", "x6\t12", "x2\t11", "x12\t10", "x4\t9", "x8\t8", "x10\t7",
       "x11\t6", "x1\t5", "x7\t4", "x3\t3", "x9\t2", "x5\t1"].join("\n"),
    );
  });

  it("复制口径跟随筛选：只含筛选命中且排序后的行", async () => {
    renderPanel(twelveRows());
    fireEvent.change(screen.getByPlaceholderText("筛选全部列…"), { target: { value: "x1" } });
    fireEvent.click(screen.getByRole("button", { name: "amount" }));
    fireEvent.click(screen.getByRole("button", { name: "amount" })); // 降序
    fireEvent.click(screen.getByRole("button", { name: "复制" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText.mock.calls[0][0]).toBe(
      ["name\tamount", "x12\t10", "x10\t7", "x11\t6", "x1\t5"].join("\n"),
    );
    await waitFor(() => expect(screen.getByText(/已复制 4 行/)).toBeTruthy());
  });

  it("剪贴板不可写 → 显示「复制失败」，不假报「已复制」（PR #64 复核意见）", async () => {
    writeText.mockRejectedValueOnce(new Error("Write permission denied."));
    renderPanel(twelveRows());
    fireEvent.click(screen.getByRole("button", { name: "复制" }));
    await waitFor(() => expect(screen.getByText("复制失败")).toBeTruthy());
    expect(screen.queryByText(/已复制/)).toBeNull();
  });
});

describe("列筛选行开关与 footer 文案（issue #63）", () => {
  const rows = () =>
    dfData({
      columns: [{ name: "name", dtype: "string", nonNull: 3 }],
      previewData: [{ name: "apple" }, { name: "banana" }, { name: "cherry" }],
      totalRows: 3,
    });

  it("列筛选命中 → footer「匹配 N 行」；收起筛选行自动清空列筛选", () => {
    renderPanel(rows());
    fireEvent.click(screen.getByRole("button", { name: "筛选" }));
    const inputs = screen.getAllByPlaceholderText("筛选…");
    expect(inputs.length).toBe(1); // # 列不提供列筛选输入框
    fireEvent.change(inputs[0], { target: { value: "an" } }); // banana
    expect(screen.getByText(/匹配 1 行/)).toBeTruthy();
    expect(rowIndexOrder().length).toBe(1);

    fireEvent.click(screen.getByRole("button", { name: "筛选" })); // 收起
    expect(screen.queryByText(/匹配/)).toBeNull(); // 不再有过滤，footer 不再显示匹配数
    expect(rowIndexOrder().length).toBe(3); // 列筛选已清空，全部行回归
  });

  it("筛选无命中 → 表体「无匹配数据」+ footer「匹配 0 行」", () => {
    renderPanel(rows());
    fireEvent.click(screen.getByRole("button", { name: "筛选" }));
    fireEvent.change(screen.getAllByPlaceholderText("筛选…")[0], { target: { value: "zzz" } });
    expect(screen.getByText("无匹配数据")).toBeTruthy();
    expect(screen.getByText(/匹配 0 行/)).toBeTruthy();
  });
});

describe("重名列 id 消歧（issue #63）", () => {
  it("SELECT a, a 形状：两列都能渲染与排序，TSV 表头保留两个原始列名", async () => {
    renderPanel(
      dfData({
        columns: [
          { name: "a", dtype: "int64", nonNull: 2 },
          { name: "a", dtype: "int64", nonNull: 2 },
        ],
        previewData: [{ a: 2 }, { a: 1 }],
        totalRows: 2,
        totalColumns: 2,
      }),
    );
    const headers = screen.getAllByRole("button", { name: "a" });
    expect(headers.length).toBe(2);
    fireEvent.click(headers[0]); // 第一列 a 升序
    expect(rowIndexOrder()).toEqual(["1", "0"]); // 值 1, 2

    fireEvent.click(screen.getByRole("button", { name: "复制" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText.mock.calls[0][0]).toBe("a\ta\n1\t1\n2\t2");
  });
});

describe("数据列与行号列同名（PR #64 复核 nit）", () => {
  it("列名为 __rowIndex 时不与行号列撞 id，TSV 表头保留原名", async () => {
    renderPanel(
      dfData({
        columns: [{ name: "__rowIndex", dtype: "string", nonNull: 1 }],
        previewData: [{ __rowIndex: "hello" }],
        totalRows: 1,
      }),
    );
    expect(screen.getByRole("button", { name: "__rowIndex" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "复制" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText.mock.calls[0][0]).toBe("__rowIndex\nhello");
  });
});
