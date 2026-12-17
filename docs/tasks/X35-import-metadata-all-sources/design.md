# X35 design — 界面一键导元数据支持全部已配置数据源类型

任务条目：`docs/task-plan.json → crossCutting[X35]`。
上游能力：govio-cli 0.9.1（govio 仓 commit `67e7b41`，issue #30 / PR #34）`meta import-schema`
支持 duckdb/mysql/postgres/trino：`--datasource` 传数据源名，凭据进程内解密回填，零进 argv/日志。

## 方案

**后端（server/onboarding.ts `importMetadata`）**：解除「仅 DuckDB」门控——argv 构造本就类型无关
（`meta import-schema --datasource <名> --schemas <列表> --mode <m>`），改动集中在**失败分类**。
分类顺序（顺序重要，实测文案驱动）：

1. `schema`：「未发现任何表 / 在元数据源中不存在或为空 / 可导入的 schema」——0.9.1 报错自带
   可导入 schema 清单（实测：`可导入的 schema: chocolate(4 张表)、main(0 张表)`），**原样转述**。
   必须先于 not_found 判：该文案同时含「不存在」，会被 `includes("不存在")` 吞掉。
2. `not_found`：「数据源 'x' 不存在（已配置: …）」→ 指引先在数据源管理器添加。
3. `version`：旧 CLI（<0.9.1）报「仅支持 DuckDB / 不是 duckdb://」→ 从「换聊天路径」引导改为
   **升级引导**（MIN 已抬 0.9.1，`ensureGovioCli` 会自动升级；此分支是锁旧版环境的兜底）。
4. `connection`：CLI 包装过的连接/账号错误——实测样本「❌ 读取元数据失败: …（InternalError）；
   请检查网络/账号配置」无 auth/dns 关键词，`classifyDatasourceError` 会落 other，专门给
   「测试连接」指引。
5. 裸 sqlalchemy 异常形态兜底：复用 `classifyDatasourceError` + `CONNECTION_HINTS`（auth/host/
   port/timeout/dns，X34 既有资产）。
6. `exec`：其余通用失败。

**前端**：`DataSourcesModal` / `OnboardingWizard` 文案解除 DuckDB 限定；schemas 输入
placeholder 给出各类型惯用值（DuckDB=main / PostgreSQL=public / MySQL=库名 / Trino=catalog.schema），
默认值保留 `main`（最常见 duckdb 场景零回归；其它类型填错时 CLI 报错带清单，经 `schema` 分类转述）。

**版本闸门**：`MIN_GOVIO_CLI_VERSION` 0.8.1 → 0.9.1（环境自检/安装链路自动升级）。

**凭据纪律不变**：一键导入只传数据源名，密码由 CLI 进程内回填；进度回调仍经 `redactSecrets`。

## 取舍

- **不做前端按类型给默认 schema**：`observe info` 只回数据源名数组、无类型/scheme 信息，
  引入类型探测要动后端 status API + 脱敏下发 scheme，收益小。用「placeholder 说明 + 报错转述
  清单」自助闭环（见遗留 3）。
- **保留 version 分支而非删除**：MIN 抬高后理论上见不到旧文案，但用户锁旧版 CLI 的环境
  （手动 uv 安装、离线）仍可能触发，给升级引导比给过时行为文案更贴症。
- **mode 仍固定 update**：GUI 入口不暴露 rebuild/clear（CLI 已知尖角：import-schema 的 clear
  不清空图库），维持 X34 现状，不扩面。

## 实测证据（本机，Windows + govio-cli 0.9.1）

- **duckdb 成功路径**：`meta import-schema --datasource chocolate --schemas chocolate --mode update`
  → exit 0，`Ladybug 增量更新完成`、`校验报告 … pass`（幂等，chocolate 元数据本已在图库）。
- **mysql dispatch**：临时添加假源 `x35_probe_mysql`（`mysql+pymysql://root@127.0.0.1:3306/test`，
  3306 实为 Orca.exe 监听，无真实凭据）→ `import-schema` exit 1，报「读取元数据失败…（InternalError）；
  请检查网络/账号配置」——**dispatch 走了 MySQL 分支而非「仅支持 DuckDB」类型门控**。测毕已
  `--remove-datasource` 清理。
- 两条实测文案均固化为 verify-onboarding F 组断言样本。

## 遗留问题

1. ~~**非 DuckDB 真实库成功路径端到端证据缺失**~~ → **已闭合**（2026-12-17 用户指令：
   wslc 起 mysql:8/postgres:17 镜像实测）：零凭据容器 + PR 分支 importMetadata 直调，
   双源 ok:true，图库 source_type/OWNS/HAS_COLUMN 取证齐全，测毕全量还原——详见
   verification.md 第 5 节。trino 未测（指令范围 mysql/pg；govio 仓 wslc 三库端到端已覆盖）。
2. **`downloadGovioSkills` 已装即跳过、无版本校验**（server/govio-installer.ts:161-190）：
   存量环境 CLI 升到 0.9.1 后 `.agents/skills` 不会自动更新，旧技能文档仍写「仅 DuckDB」，
   聊天路径的 agent 口径会过时。不属 X35 面，建议归口后续条目（skills 版本对齐检测）。
3. **前端无数据源类型信息**：若未来要按类型给默认 schema / 图标区分，需后端 status API 下发
   脱敏 scheme（只回 `mysql`/`postgres` 等类型名，不回 URL/凭据）。
4. 本仓 dev 副本 `.agents/skills` 已按 AGENTS.md 规程从 govio 仓同步（tar 替代 rsync，本机无
   rsync；排除 assets/）。`.agents/` 不入 git，npm 包发布侧的 skills 新鲜度在 0.8.5 发版时确认。
