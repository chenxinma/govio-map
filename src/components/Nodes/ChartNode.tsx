import { memo, useEffect, useRef, useState } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import { BarChart3, Maximize2, Quote, Trash2 } from 'lucide-react';
import type { ChartNodeData } from '../../types';
import { useCanvasStore } from '../../store/canvas-store';
import { useReadOnlyCanvas } from '../../hooks/useReadOnlyCanvas';
import ChartModal from './ChartModal';
import { loadPlotly, type PlotlyModule } from './use-plotly';

function ChartNode({ data, id }: NodeProps) {
  const nodeData = data as unknown as ChartNodeData;
  const addReference = useCanvasStore((s) => s.addReference);
  const deleteNodes = useCanvasStore((s) => s.deleteNodes);
  // T3.5 只读活视图：隐藏引用/删除等会改动源画布的入口（详见 useReadOnlyCanvas）
  const readOnly = useReadOnlyCanvas();
  const plotRef = useRef<HTMLDivElement>(null);
  const [showModal, setShowModal] = useState(false);
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    const el = plotRef.current;
    if (!el) return;
    setHasError(false);
    let cancelled = false;
    let plotly: PlotlyModule | null = null;
    loadPlotly()
      .then((P) => {
        if (cancelled) return;
        plotly = P;
        // BUGFIX-chart-node-static-preview：画布小图是静态预览，staticPlot 关掉框选放大/
        // 滚轮/双击等一切交互（悬停提示一并关闭）。此前小图默认 dragmode='zoom' 可框选
        // 放大，但 displayModeBar:false 把工具栏藏了，放大后没有「复位视图」入口、图表
        // 永久卡在放大态。交互式缩放/取数一律走 ChartModal（点「放大」打开，自带工具栏
        // 可复原），小图只负责展示与点击打开放大。
        return P.react(el, nodeData.config.data, nodeData.config.layout ?? {}, { responsive: true, displayModeBar: false, staticPlot: true });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        console.error('[ChartNode] chart render failed:', err);
        setHasError(true);
      });
    return () => {
      cancelled = true;
      if (plotly) plotly.purge(el);
    };
  }, [nodeData.config]);

  return (
    <div className="w-[420px] rounded-lg border border-border-default bg-bg-card overflow-hidden">
      <div className="border-l-[3px] border-l-node-chart px-4 py-3">
        <div className="flex items-center gap-2 mb-1">
          <BarChart3 size={14} className="text-node-chart" />
          <span className="text-sm font-medium text-text-primary">{nodeData.title}</span>
        </div>
        {nodeData.sourceDf && (
          <div className="flex items-center gap-1.5">
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-bg-surface text-text-muted font-mono border border-border-subtle">
              {nodeData.sourceDf}
            </span>
            <span className="text-[10px] text-text-dim font-mono uppercase">
              {nodeData.config.type}
            </span>
          </div>
        )}
      </div>

      <div
        className="border-t border-border-subtle p-2 cursor-zoom-in"
        onClick={() => setShowModal(true)}
      >
        <div className="relative">
          <div ref={plotRef} className={`w-full h-[260px] ${hasError ? 'hidden' : ''}`} />
          {hasError && (
            <div className="flex items-center justify-center h-[260px] text-xs text-text-muted">
              图表配置错误
            </div>
          )}
        </div>
      </div>

      <div className="border-t border-border-subtle px-4 py-2 flex gap-2">
        {!readOnly && (
          <button
            onClick={(e) => { e.stopPropagation(); addReference(id); }}
            className="flex items-center gap-1 text-xs text-text-muted hover:text-brand transition-colors px-2 py-1 rounded-md hover:bg-brand/5"
          >
            <Quote size={12} />
            <span>引用</span>
          </button>
        )}
        <button
          onClick={(e) => { e.stopPropagation(); setShowModal(true); }}
          className="flex items-center gap-1 text-xs text-text-muted hover:text-brand transition-colors px-2 py-1 rounded-md hover:bg-brand/5"
        >
          <Maximize2 size={12} />
          <span>放大</span>
        </button>
        {!readOnly && (
          <button
            onClick={(e) => { e.stopPropagation(); deleteNodes([id]); }}
            className="ml-auto flex items-center text-text-muted hover:text-error transition-colors p-1 rounded-md hover:bg-error/10"
          >
            <Trash2 size={12} />
          </button>
        )}
      </div>

      <Handle type="source" position={Position.Right} className="!bg-brand" />
      <Handle type="target" position={Position.Left} className="!bg-brand" />

      {showModal && (
        <ChartModal
          config={nodeData.config}
          title={nodeData.title}
          onClose={() => setShowModal(false)}
        />
      )}
    </div>
  );
}

export default memo(ChartNode);
