import { BarChart3, Code, Database, FileText, Table2 } from "lucide-react";
import type { NodeType } from "../../types";

/** 对话引用芯片在输入框与消息列表中的同一套图标。 */
export const NODE_ICONS: Record<NodeType, typeof Database> = {
  sourceTable: Database,
  sqlQuery: Code,
  dataFrame: Table2,
  report: FileText,
  chart: BarChart3,
};

/** 对话引用芯片的既有文字色 class。 */
export const NODE_TEXT_COLORS: Record<NodeType, string> = {
  sourceTable: "text-node-source",
  sqlQuery: "text-node-sql",
  dataFrame: "text-node-df",
  report: "text-node-report",
  chart: "text-node-chart",
};

export function nodeIconFor(type: string | null | undefined): typeof Database {
  return (NODE_ICONS as Record<string, typeof Database>)[type ?? ""] || Database;
}

export function nodeTextColorFor(type: string | null | undefined): string {
  return (NODE_TEXT_COLORS as Record<string, string>)[type ?? ""] || "text-text-muted";
}
