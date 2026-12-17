# Govio Map v0.8.5 — 生产形态修复 + 多源一键导元数据

> 修复 `npx govio-map` 生产模式下 SQL 编辑器执行 SQL 返回页面本身（不执行）的缺陷，
> 并把「一键导入元数据」从仅 DuckDB 放开到全部已配置数据源类型（mysql/postgres/trino）。
> 生产静态托管同步加固：API 打空不再被 SPA fallback 伪装成成功。

## 变更

- **fix(api-base) PR #66（X36）**：相对路径 API 调用在生产被 SPA fallback 吞掉
  - 症状：生产模式（`npx govio-map`，静态 5173 + 后端 5174 双端口）下 SQL 编辑器
    `POST /api/execute-sql` 打到 5173，被静态服务器 fallback 成 index.html 200——
    **返回页面本身、SQL 不执行**；同因还有编辑器数据源列表为空、`/skill:` 建议项静默为空
  - 根因：dev 下 Vite 代理 `/api`→5174 掩盖了 3 处相对路径 fetch（违反 X25 基址纪律）
  - 修复：3 处调用点归位 `apiBaseFrom(window.location.origin)`（页面端口 +1）；
    新增 CI 静态扫描护栏（`api-base-discipline.test.ts`：src/ 零相对路径 `fetch('/api…')`）

- **feat(meta-import) PR #67（X35）**：一键导元数据支持全部已配置数据源类型
  - 数据源管理器「元数据」一键导入不再限 DuckDB：duckdb / mysql / postgres / trino
    均可（依赖 govio-cli ≥ **0.9.1**，`MIN_GOVIO_CLI_VERSION` 已抬升，环境自检自动升级；
    凭据仍由 CLI 进程内回填，零进 argv/日志/大模型）
  - 失败可读分类：schema 错误**原样转述 CLI 的可导入 schema 清单**；数据源不存在 →
    指引先添加；旧版 CLI → 升级引导；连接失败 → 「测试连接」指引（auth/host/port/
    timeout/dns 细分沿用 X34 资产）
  - schemas 输入框给出各类型惯用值提示（DuckDB=main / PostgreSQL=public / MySQL=库名 /
    Trino=catalog.schema）
  - 实测：wslc 起 mysql:8 / postgres:17 真实容器双源端到端通过（导入 → 图库
    source_type/OWNS/HAS_COLUMN 取证 → 全量还原）

- **fix(serve) PR #68（X37）**：生产托管与 API 基址加固
  - 静态服务器（5173）对 `/api/*` 未命中一律 **404 JSON**（指路相邻端口后端）、
    非 GET 未命中 **405**——SPA fallback 只留给 GET（`/share/<token>` 前端路由不受影响），
    API 打空从此报错而不是伪装成功
  - 手写「页面端口 +1」推导 5 处收口 `apiBaseFrom` / 新增 `wsBaseFrom`（WS /ws 与
    /canvas）：origin 无端口时不再算出 NaN、hostname 跟随页面真实值（127.0.0.1/LAN 不断）
  - 移除 vite `/api` 死代理：dev 与生产行为完全一致，未来相对路径违规在 dev 即暴露

## 安装

```bash
npx govio-map@0.8.5
```

前置：Node.js（LTS）+ [uv](https://docs.astral.sh/uv/) + 任一 AI 供应商 API Key。
首次启动的环境自检会把 govio-cli 自动升级到 ≥0.9.1（多源一键导入所需）。

## 已知取舍

- 同 v0.8.0–v0.8.4（可用性测试持续收集中；遥测埋点延后）
- 非 DuckDB 一键导入的 trino 类型未在 govio-map 侧实测（govio CLI 仓已覆盖三库端到端）
- 存量环境 `.agents/skills` 技能文档不随 CLI 升级自动刷新（下载器已装即跳过），
  影响聊天路径的 agent 口径而非一键导入功能；已记录待后续条目
- dev 全链路真机冒烟随升级后首次 `npm run dev` 自然验证（本仓 CI 以静态护栏 + 路由
  行为测试兜底）
