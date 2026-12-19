// @vitest-environment jsdom
/**
 * X38：ReportNode 的上游标签提示 —— 上游 DataFrame 不在画布上时（`lineage.unresolved`），
 * 标签要自解释地标出「未在画布」，否则用户会看到「两个上游标签却只连了一条线」无从判断。
 *
 * 反例即冒烟现场：`Diff: diff_org1_dedup vs comp_no_party_dedup`，后者从未加载成画布节点，
 * 因此只有一条上游边是**正确行为**，缺的是"为什么"。这些断言钉住这个提示的存在。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { ReactFlowProvider, type NodeProps } from "@xyflow/react";
import ReportNode from "../../src/components/Nodes/ReportNode.js";
import type { ReportNodeData } from "../../src/types/index.js";

vi.mock("../../src/store/canvas-store", () => ({
  useCanvasStore: (selector: (state: Record<string, unknown>) => unknown) =>
    selector({ addReference: vi.fn(), deleteNodes: vi.fn() }),
}));

function reportData(overrides: Partial<ReportNodeData> = {}): ReportNodeData {
  return {
    type: "report",
    title: "Diff: diff_org1_dedup vs comp_no_party_dedup",
    createdAt: "2026-12-18T23:20:00.000Z",
    reportType: "diff",
    sourceRefs: [{ label: "diff_org1_dedup" }, { label: "comp_no_party_dedup" }],
    content: "| key |\n|---|\n| a |",
    ...overrides,
  };
}

function renderNode(data: ReportNodeData, id = "gov-74") {
  const props = { id, data } as unknown as NodeProps;
  return render(
    <ReactFlowProvider>
      <ReportNode {...props} />
    </ReactFlowProvider>
  );
}

afterEach(() => {
  cleanup();
});

describe("X38 ReportNode 未解析上游提示", () => {
  it("lineage.unresolved 里的标签标注「未在画布」并带说明", () => {
    renderNode(
      reportData({
        lineage: {
          v: 1,
          provides: [],
          refs: [
            { key: "df:diff_org1_dedup", via: "sourceRefs" },
            { key: "df:comp_no_party_dedup", via: "sourceRefs" },
          ],
          unresolved: ["df:comp_no_party_dedup"],
        },
      } as never),
    );
    const missing = screen.getByText(/comp_no_party_dedup ·未在画布/);
    expect(missing.getAttribute("title")).toContain("不在画布上");
    // 已在画布上的上游不加标记
    expect(screen.getByText("diff_org1_dedup").textContent).toBe("diff_org1_dedup");
  });

  it("旧节点（无 lineage 键）不渲染任何标记", () => {
    renderNode(reportData());
    expect(screen.getByText("comp_no_party_dedup").textContent).toBe("comp_no_party_dedup");
  });
});
