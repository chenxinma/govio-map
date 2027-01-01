import type { NodeType } from '../types';

/** 五类节点在 MiniMap 与静态导出中的既有颜色。 */
export const NODE_COLORS: Record<NodeType, string> = {
  sourceTable: 'hsl(270, 60%, 60%)',
  sqlQuery: 'hsl(152, 58%, 52%)',
  dataFrame: 'hsl(25, 75%, 55%)',
  report: 'hsl(270, 60%, 70%)',
  chart: 'hsl(200, 70%, 55%)',
};

const NODE_FALLBACK_COLOR = '#a7a7a7';

/** 未知/缺失类型保持 MiniMap 原有的中性色回退。 */
export function nodeColorFor(type: string | null | undefined): string {
  const color = (NODE_COLORS as Record<string, string>)[type ?? ''];
  return typeof color === 'string' ? color : NODE_FALLBACK_COLOR;
}
