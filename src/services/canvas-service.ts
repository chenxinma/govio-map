import type { AnalysisManifest, CaliberCheck, DatasourceType, SemanticRef, TableRelation, TableRelationsSource } from '../types';
import { wsBaseFrom } from '../utils/share-link';

export interface CanvasEvent {
  type: "govio_node_create";
  /** X45：`sourceTableRelations` 为刷新既有 sourceTable 节点关系的增量事件（不新建节点） */
  nodeType: "sqlQuery" | "dataFrame" | "report" | "sourceTable" | "chart" | "sourceTableRelations";
  title: string;
  sql?: string;
  outputColumns?: string[];
  dfName?: string;
  sourceName?: string;
  totalRows?: number;
  totalColumns?: number;
  memoryUsage?: string;
  columns?: Array<{ name: string; nonNull: number; dtype: string }>;
  reportType?: "diff" | "correlation";
  content?: string;
  sourceRefs?: Array<{ label: string }>;
  tableName?: string;
  database?: string;
  fields?: Array<{ name: string; type: string; nullable: boolean; description?: string; isPrimaryKey?: boolean; isForeignKey?: boolean; references?: { table: string; field: string } }>;
  /** sourceTable 数据源标注（T2.0）：字段语义见 SourceTableNodeData，缺失时不建键 */
  datasource?: string;
  datasourceType?: DatasourceType;
  schema?: string;
  qualifiedName?: string;
  /**
   * sourceTable 表间语义关系（X10）：服务端 GovioNodeCreateEvent 的手工镜像（形状纪律沿用
   * T2.0：拿不到就不建键）。canvas-store 据此在 sourceTable 之间建语义血缘边。
   */
  tableRelations?: TableRelation[];
  /** 关系来源留痕：graph = 图谱 RELATES_TO；fields = 字段级 references 降级 */
  tableRelationsSource?: TableRelationsSource;
  /** 图谱查询降级原因（仅 degraded 时写键） */
  tableRelationsError?: string;
  referencedNodes?: Array<{ nodeId: string; label: string }>;
  /**
   * X38：服务端用 `node-sql-parser` 解析出的 SQL 引用名（去引号/小写/去 CTE shadow）。
   * 缺失时前端用正则兜底（宁可少抽不可多抽），不建键时不应假定“无上游”。
   */
  lineage?: { sqlRefs?: string[] };
  // chart (Plotly figure)
  config?: {
    type?: string;
    data: Array<Record<string, unknown>>;
    layout?: Record<string, unknown>;
  };
  sourceDf?: string;
  /** 分析留痕（Phase 1 KR1）：服务端事件流填充，写入 node.data.manifest */
  manifest?: AnalysisManifest;
  /** 语义引用（T2.2 口径溯源）：sqlQuery 节点由服务端归因填充，无注入时不建键 */
  semanticRefs?: SemanticRef[];
  /** 口径冲突检测结果（T2.3）：服务端比对后填充，CLI 失败降级时不建键 */
  caliberCheck?: CaliberCheck;
}

export interface CanvasService {
  subscribe(callback: (event: CanvasEvent) => void): () => void;
  isConnected(): boolean;
}

class WebSocketCanvasService implements CanvasService {
  private ws: WebSocket | null = null;
  private callbacks: Set<(event: CanvasEvent) => void> = new Set();

  constructor() {
    this.connect();
  }

  private connect() {
      // X37 收口：WS 基址走 share-link.wsBaseFrom（与 useChat 的 /ws 同一推导）
      const wsProto = window.location.protocol === "https:" ? "wss:" : "ws:";
      const wsBase = wsBaseFrom(window.location.origin) ?? `${wsProto}//${window.location.host}`;
      this.ws = new WebSocket(`${wsBase}/canvas`);

      this.ws.onopen = () => {
        console.log("[canvas-service] Connected to /canvas");
      };
      this.ws.onclose = () => {
        console.log("[canvas-service] Disconnected from /canvas");
      };
      this.ws.onerror = () => {
        console.warn("[canvas-service] Failed to connect to /canvas");
      };

      this.ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          this.callbacks.forEach((cb) => {
            try {
              cb(data);
            } catch (err) {
              console.error("[canvas-service] callback error:", err);
            }
          });
        } catch (err) {
          console.error("[canvas-service] parse error:", err);
        }
      };
  }

  subscribe(callback: (event: CanvasEvent) => void): () => void {
    this.callbacks.add(callback);
    return () => {
      this.callbacks.delete(callback);
    };
  }

  isConnected(): boolean {
    return this.ws?.readyState === WebSocket.OPEN;
  }
}

class MockCanvasService implements CanvasService {
  subscribe(_callback: (event: CanvasEvent) => void): () => void {
    void _callback;
    return () => {};
  }

  isConnected(): boolean {
    return false;
  }
}

let instance: CanvasService | null = null;

export function getCanvasService(): CanvasService {
  if (!instance) {
    try {
      instance = new WebSocketCanvasService();
    } catch {
      console.warn("[canvas-service] WebSocket not available, using mock");
      instance = new MockCanvasService();
    }
  }
  return instance;
}
