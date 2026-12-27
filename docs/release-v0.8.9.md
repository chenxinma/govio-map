# Govio Map v0.8.9 — 画布表关系刷新通道 + govio-cli ≥ 0.9.4 随版

> 本版两块内容：① X45 画布表关系刷新通道（先建 sourceTable 节点、后导入表关系不再失效）；
> ② `MIN_GOVIO_CLI_VERSION` 0.9.3 → **0.9.4**（govio 0.9.4 发布：round11 失败可见性修正），
> 环境自检会把旧 govio-cli 自动升级到 ≥ 0.9.4。

## 变更

- **X45 画布表关系刷新通道（PR #80）**
  - 新增工具 `govio_refresh_source_table_relations`：按既有 sourceTable 节点的
    `qualifiedName`（可附 `tableName`/`schema`）重查图谱 `RELATES_TO`，推
    `sourceTableRelations` 增量事件刷新节点关系并重算表间语义边（**不新建节点**，
    未匹配不建节点只留痕；只走图谱、不猜字段级降级）
  - `govio_create_source_table` 同 `qualifiedName` 重复调用改为 **upsert**：节点 id/位置/lineage
    不动，`fields` 非空覆盖、标注标量按提供覆盖，关系三键先清后按事件重设（`tableRelationsError`
    随关系恢复清除），不再产生重复 sourceTable 节点
  - 表间语义边同步（`planTableSemanticEdgeSync`）：同向既有边复用 id 更新（不重复建边）、
    方向翻转拆旧建新、关系被删除后陈旧语义边收敛移除；**只动 touched 端点相关边**（评审 M1），
    多表逐事件刷新稳定保边；数据血缘边 / sqlQuery 语义边 / 非 sourceTable 端点边一律不动
  - 评审处置：L1 strict 匹配同名跨 schema 多命中时放弃匹配走新建（不误合并覆写）；
    I1 degraded 且无关系时保留既有 graph 关系与语义边、仅叠加 error 留痕（ok 空结果才清空）
  - 文档：docs/specs 02/05/06/09、`.pi/APPEND_SYSTEM.md`（relation none/degraded → 导关系后用刷新工具）
  - 测试：新增 `tests/integration/table-relation-refresh.test.ts` 13 例；
    vitest integration 41·593 → **42·606**，脚本断言 907 不变，UI 14·118 不变

- **govio-cli 最低版本抬到 0.9.4（`server/govio-installer.ts`）**
  - govio 0.9.4（round11 Q1–Q4）随版能力：
    - `meta rel` 严格校验：表引用全限定名契约、缺前缀唯一后缀自动补全（内存补全不动用户文件）、
      0/多候选报错列候选退 1、**0 条有效关系不再写盘**（修假成功）；
      两份 JSON Schema 收紧四项（全限定名 pattern / derived 禁 source_tables /
      atomic source_tables minItems / effective_from format 校验）
    - `import-report.json` 升 v2：新增 `applied`（本轮实际写入图行数）与 `graph_state`（写图后实测计数）；
      新增 `meta graph --only <Entity,...>` 部分实体增量（3 条边不再重导全表，端点缺失退 1）
    - `govio-cli query` 非法 Cypher 错误可读化：stderr ≤2 行原因 + 可操作提示（保留字别名 /
      标签或边类型不存在 / 属性名拼错），退出码仍 1；`GOVIO_DEBUG=1` 出完整栈帧
    - `meta rel --datasource <name>`：指定数据源作用域内确定性解析 `schema.table`/裸 `table`
  - 一并覆盖 0.9.3（PyPI-only）：凭据单点化（运行期密码去字符串化 + `onboard --password`
    特殊字符编码修复）、`onboard --test-datasource` 连接测试（只测不落盘）、`DatabaseManager.ping`

## ⚠ 行为变更提示（升级前请读）

1. `min govio-cli` 抬到 **0.9.4**：旧环境启动自检/向导会自动 `uv tool install --upgrade govio`；
   uv 镜像（aliyun/tsinghua）同步有延迟时可能短时拿不到 0.9.4，稍后重试或换源。
2. `govio-cli query` 非法 Cypher 失败输出改为 **stderr-only + 退出 1**（不再 stdout 回显原文）：
   自己脚本按 stdout 判失败的请改读退出码 + stderr（govio-map 的 `graph-query.ts` 已按退出码判失败，
   无需改动）。
3. `import-report.json` 升 `report_version: 2`，`changes` 明确为仓储视角增量（`skipped` ≠ 未写入图）；
   有下游脚本读旧字段的请按 `applied` / `graph_state` 口径适配。
4. `meta rel` 表引用无法解析现在整份失败退 1（不再静默跳过部分关系）；建议输入文件直接用全限定名
   `<datasource>.<schema>.<table>`，有数据源上下文时加 `--datasource`。

## 安装

```bash
npx govio-map@0.8.9
```

前置:Node.js(LTS)+ [uv](https://docs.astral.sh/uv/) + 任一 AI 供应商 API Key。

## 测试基线

- 脚本断言：907（逐项不变）
- vitest integration：42 文件 / 606 例
- vitest UI：14 文件 / 118 例
