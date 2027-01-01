/**
 * X46 characterization：节点颜色与对话引用外观在合并重复映射前已有的行为。
 * 只锁既有取值和未知类型回退，不引入新的视觉或产品期望。
 */
import { describe, expect, it } from "vitest";
import { BarChart3, Code, Database, FileText, Table2 } from "lucide-react";
import type { NodeType } from "../../src/types/index.js";
import { NODE_COLORS, nodeColorFor } from "../../src/utils/node-colors.js";
import {
  NODE_ICONS,
  NODE_TEXT_COLORS,
  nodeIconFor,
  nodeTextColorFor,
} from "../../src/components/Chat/node-appearance.js";

const NODE_TYPES: NodeType[] = ["sourceTable", "sqlQuery", "dataFrame", "report", "chart"];

describe("节点外观 characterization", () => {
  it("五类节点在 MiniMap/导出中的颜色与既有字面量一致", () => {
    const expected: Record<NodeType, string> = {
      sourceTable: "hsl(270, 60%, 60%)",
      sqlQuery: "hsl(152, 58%, 52%)",
      dataFrame: "hsl(25, 75%, 55%)",
      report: "hsl(270, 60%, 70%)",
      chart: "hsl(200, 70%, 55%)",
    };
    for (const type of NODE_TYPES) {
      expect(NODE_COLORS[type]).toBe(expected[type]);
      expect(nodeColorFor(type)).toBe(expected[type]);
    }
    expect(nodeColorFor("unknown")).toBe("#a7a7a7");
    expect(nodeColorFor("toString")).toBe("#a7a7a7");
    expect(nodeColorFor(undefined)).toBe("#a7a7a7");
    expect(nodeColorFor(null)).toBe("#a7a7a7");
  });

  it("Chat 引用图标、文字 class 与未知类型回退保持既有行为", () => {
    const expectedIcons: Record<NodeType, typeof Database> = {
      sourceTable: Database,
      sqlQuery: Code,
      dataFrame: Table2,
      report: FileText,
      chart: BarChart3,
    };
    const expectedClasses: Record<NodeType, string> = {
      sourceTable: "text-node-source",
      sqlQuery: "text-node-sql",
      dataFrame: "text-node-df",
      report: "text-node-report",
      chart: "text-node-chart",
    };
    for (const type of NODE_TYPES) {
      expect(NODE_ICONS[type]).toBe(expectedIcons[type]);
      expect(nodeIconFor(type)).toBe(expectedIcons[type]);
      expect(NODE_TEXT_COLORS[type]).toBe(expectedClasses[type]);
      expect(nodeTextColorFor(type)).toBe(expectedClasses[type]);
    }
    expect(nodeIconFor("unknown")).toBe(Database);
    expect(nodeIconFor(undefined)).toBe(Database);
    expect(nodeTextColorFor("unknown")).toBe("text-text-muted");
    expect(nodeTextColorFor(null)).toBe("text-text-muted");
  });
});
