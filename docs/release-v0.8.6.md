# Govio Map v0.8.6 — 数据血缘证据体系：索引驱动标定 + CI 闸门 + 导出可审计 + 一次性补齐

> 把绿色数据血缘边从「字符串恰好相等才连」升级为**索引驱动、可自证**的证据体系：
> 每条推断边带建边依据（键 + via），不传递、唯一命中、禁环、尊重用户删边；
> 闸门进 CI 防手搓边回归，交付报告渲染证据可审计，历史画布可用 `/reconcile` 一次性补齐。
> 紫虚线（语义血缘 / 表间关系）全程零改动。

## 变更

- **feat(lineage) PR #70（X38）**：dataFrame 血缘索引表与有向加工流向标定
  - 四条家族证据边：F1 df→df（`--memory` 上游 / SQL 引用）、F2 df→chart（`sourceDf`）、
    F3 df→report（`sourceRefs`）、F4 sqlQuery→df（SQL 归一化相等）
  - **索引唯一命中**：键命中恰好 1 个节点才建边，0/≥2 宁漏不误；**不传递**（A→B、B→C 不出 A→C）；
    自环/成环丢弃；用户删掉的推断边记 `dismissed` 不复活；反向补齐（chart/report 先于 df 落地也能接上）
  - 扇出收窄：引用 R 后同回合证据链只连链根，不再「每个节点都连 R」
  - 服务端 `node-sql-parser` 主解析下发 `sqlRefs`（正则兜底），SQL 就地编辑失效重算不掉线；
    写入侧目标（INTO/UPDATE/INSERT）不当上游；report 未解析上游标「未在画布」
  - 边带 `data.lineage = {flow: inferred|declared, evidence:[{key,via}]}`，随 sidecar/导出/bundle 持久化

- **feat(lineage-gate) PR #73（X39）**：血缘闸门进 CI + `/reconcile` 一次性补齐
  - `verify:lineage` 把 `assertDirectEvidence`（不传递/唯一命中/形状守卫）提升为 CI 闸门，
    内置**负例自测**（注入 df_a→df_c 传递边必报违规），`--demo-violation` 可复现退出码 1
  - `/reconcile` 斜杠命令：全画布重建索引补建缺失证据边 + 升级历史手搓绿边为证据边形状；
    **幂等**（跑两次边集一致）、尊重 dismissed、禁环、不碰紫虚线、不删用户既有图（无证据边保持原样）；
    默认不自动跑，避免旧画布突然长边

- **feat(export) PR #72（X40）**：交付报告渲染血缘证据
  - 绿边悬停 + 新增**附录 C** 列出每条边的 evidence（键 + via 文案：SQL 引用 / 内存加载上游 /
    图表上游 / 报告引用 / SQL 等价），区分**推断**与**引用声明**
  - report 未解析上游在导出可见（chip「·未在画布」+ 附录清单），与画布一致
  - 条件渲染：历史画布（无 lineage）导出产物**逐字节不变**；样式唯一来源 APPEARANCE 零改动

- **fix(explore) PR #71（X41）**：explore `--dataframes` 参数优先透传为 report.sourceRefs
  - 逗号/空白/等号三形态正确拆分，尾部 `--output` / 重定向 / `2>&1` 不再吞进 df 名单，
    消除 `--dataframes a,b` 被当单标签导致的 correlation 报告孤立；无参时降级路径恢复可达

- **fix(review-L1) PR #74**：两条评审低风险修正
  - 导出 evidence 元素逐个校验 + via 归一化：sidecar 被手改塞入脏元素不再让整份导出崩掉（退化为无该条证据）
  - reconcile 升级保留原手搓边 id：避免与既有推断边撞 id（React Flow key 冲突 / 误删两条）

## 安装

```bash
npx govio-map@0.8.6
```

前置：Node.js（LTS）+ [uv](https://docs.astral.sh/uv/) + 任一 AI 供应商 API Key。
首次启动环境自检会把 govio-cli 自动升级到 ≥0.9.1（多源一键导入所需，沿用 v0.8.5）。

## 验证基线

合并态全量复跑：脚本断言 **908**（含新增 `verify:lineage` 9、`verify:export` 160）、
vitest integration **41 文件 · 593 例**、UI **14 文件 · 118 例**；build / lint / verify 全绿，紫虚线零回归。

## 已知取舍

- **X41 无参降级**：explore 不带 `--dataframes` 时 sourceRefs 取自 CLI 结果 table 名，与画布 dfName
  不一致时报告仍可能孤立（X38 §14-5 本源）；本版只保证「参数优先」，孤立率未改善也未恶化。
- **X39 闸门边界**：`assertDirectEvidence` 只查 `flow:'inferred'` 边；运行期无标记的手搓传递边不进闸门，
  reconcile 按「不删用户既有图」保留——文档化取舍（只有推断边自称权威），非漏洞。
- **`/reconcile` 反馈**：走 `CommandContext.addSystemMessage`（ChatInput 当前 visual-only），
  画布边变化本身即反馈；reconcile 只补/升级边，不回写节点 `unresolved`。
- 同 v0.8.0–v0.8.5（可用性测试持续收集中；遥测埋点延后）；存量环境 `.agents/skills` 技能文档
  不随 CLI 升级自动刷新（影响聊天路径 agent 口径而非血缘功能）。