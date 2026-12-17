# X35 verification — 验证记录

环境：Windows / Git Bash，govio-cli **0.9.1**（`govio-cli --version` 实测），图库 ladybug（~/.govio/ontology.lbdb）。

## 1. 门槛（合并前本地全跑）

```bash
npm run build   # ✅（tsc + vite + esbuild dist-server/cli.mjs）
npm run lint    # ✅ 0 errors（1 个既有 warning：react-hooks/incompatible-library，非本次文件）
npm run verify  # ✅ 13 脚本全绿 + vitest integration 37·517 + UI 13·116（X35 未动 vitest）
```

verify 后 `git status --porcelain` 干净。

## 2. verify:onboarding 断言变化（63 → 67）

```
[F] importMetadata（全源分发、错误分类、argv 映射、进度脱敏）
  ✓ 旧 CLI 门控文案 → errorKind=version + 升级引导（不是异常堆栈）
  ✓ mysql 源名走同款 argv 映射（无类型门控，X35）
  ✓ schema 错误 → errorKind=schema + 原样转述可导入清单（不被 not_found 吞掉）
  ✓ 连接失败（CLI 包装文案，实测样本）→ errorKind=connection + 测试连接指引
  ✓ 连接失败（auth）→ 复用分类 errorKind=auth + 密码/账号指引
  ✓ 数据源不存在（0.9.1 实测文案）→ not_found + 指引先添加数据源
  ✓ 成功路径 argv 映射（meta import-schema + mode）
  ✓ mode 缺省 update
  ✓ 进度回调经 redactSecrets（stdout 夹带密码零明文）
  ✓ 通用失败 → errorKind=exec + hint

verify-onboarding: 67/67 通过
```

## 3. CLI 级端到端实测（本机真实 govio-cli 0.9.1）

**duckdb 成功路径（幂等）**：

```
$ govio-cli meta import-schema --datasource chocolate --schemas chocolate --mode update --output /tmp/x35-e2e
  Datasource.csv: 1 行 -> Datasource / HAS_COLUMN.csv: 17 行 / OWNS.csv: 4 行
  Ladybug 增量更新完成 ✓
  ✓ 校验报告已写入: …/import-report.json（校验结果: pass）
  ✅ import-schema 完成！        # exit 0
```

**mysql dispatch（非 DuckDB 不再被类型门控）**：

```
$ govio-cli onboard --add-datasource x35_probe_mysql --url "mysql+pymysql://root@127.0.0.1:3306/test"
已添加数据源: x35_probe_mysql                      # 3306 实为 Orca.exe，无真实凭据
$ govio-cli meta import-schema --datasource x35_probe_mysql --schemas test --mode update …
从 MySQL 读取元数据...
❌ 读取元数据失败: 数据源 'x35_probe_mysql'（mysql+pymysql://root@127.0.0.1:3306/test）
（InternalError）；请检查网络/账号配置            # exit 1 —— 走了 MySQL 分支，非「仅支持 DuckDB」
$ govio-cli onboard --remove-datasource x35_probe_mysql
已删除数据源: x35_probe_mysql                      # 测毕清理，配置无残留
```

两条实测文案已固化为 F 组断言样本（connection / schema / not_found 分类）。

**错误路径补充实测**（断言样本来源）：

- 不存在数据源：`❌ 数据源 'nonexistent_src' 不存在（已配置: chocolate），请先用 onboard --add-datasource 配置`（exit 1）
- schema 不存在：`❌ 未发现任何表: schema [nope_schema] 在元数据源中不存在或为空…可导入的 schema: chocolate(4 张表)、main(0 张表)`（exit 1）

## 4. skills 同步（本机运行时副本，不入 git）

按 AGENTS.md 规程从 `D:/Work/gov-io/govio/skills` 同步 6 个技能目录至 `.agents/skills/`
（本机无 rsync，用 `tar --exclude=assets` 等价执行）；`diff -rq` 校验残留仅 `assets/`（生成物）
与 `moli-*`（非 govio 仓技能）。

## 5. 非 DuckDB 真实库端到端实测（wslc 容器，2026-12-17 补证）

用户指令：用 wslc 启动 MySQL/PostgreSQL 镜像测试。配方同 govio 仓
`tests/test_real_import_schema.py`（mysql:8 → 13306、postgres:17 → 15432）；
**零凭据模式**（MYSQL_ALLOW_EMPTY_PASSWORD / POSTGRES_HOST_AUTH_METHOD=trust，
回环端口即用即毁），全程无任何口令进入命令/日志/输出。

**链路**：走 PR 分支真实后端代码 `importMetadata`（server/onboarding.ts，tsx 脚本直调，
cwd 隔离在 /tmp）→ spawn `govio-cli meta import-schema` → 真实容器库 → ladybug 图库。
fixture：两库各建 `govio_x35` schema（users 2 列 / orders 3 列，ASCII DDL）。

**结果**：

```
=== MYSQL (3027ms) ===     result: {"ok":true,"data":{"mode":"update"}}
  进度回调：「从 MySQL 读取元数据... ✓ 元数据已导出... PhysicalTable.csv: 6 行 -> PhysicalTable...」
=== POSTGRES (2900ms) ===  result: {"ok":true,"data":{"mode":"update"}}
  进度回调：「从 PostgreSQL 读取元数据... ✓ 元数据已导出: 3 个数据源, 8 张表, 27 个字段...」
SUMMARY: {"mysql_ok":true,"pg_ok":true}
```

**图库取证**（govio-cli query）：

```
Datasource: [{chocolate,duckdb}, {x35_mysql,mysql}, {x35_pg,postgres}]   ← source_type 正确
OWNS: x35_mysql → 2 表；x35_pg → 2 表
HAS_COLUMN: x35_mysql.govio_x35.users(2) / orders(3)；x35_pg.govio_x35.users(2) / orders(3)  ← 限定名与列数同 fixture
```

**测毕全量还原**（逐项验证）：数据源已删（observe info 回到 [chocolate]）；图库用测前
chocolate-only CSV `meta graph --mode rebuild` 还原（Datasource=chocolate、govio_x35 表零残留、
校验报告 pass）；容器 stop+remove（wslc list 空）；临时脚本与 /tmp 工件删除，工作树干净。

## 6. 未尽事项（诚实报告）

- ~~非 DuckDB 真实库成功路径未实测~~ → **已闭合**（第 5 节，mysql + postgres 双源）。
  trino 未测（用户指令范围 mysql/pg；govio 仓 wslc 三库端到端已覆盖 trino）。
- GUI 浏览器层未点按（端口被运行中实例占用）；后端链路以 importMetadata 直调证据为准，
  前端仅文案变更。合并后重启实例即可自然验证。
- verificationBaseline（verify:onboarding 63 → 67）合并验收时由主会话同步。
