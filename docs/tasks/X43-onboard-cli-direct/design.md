# X43 design — 凭据通道改 govio-cli ≥0.9.3 直调(python wrapper 退役)

## 背景与动机

X34 时期 govio-cli 的密码只收 argv(`--password`/URL 内嵌),为满足「凭据零 argv」不变量,
`server/onboarding.ts` 内嵌了静态 python 源码 `GOVIO_WRAPPER_SOURCE`,经
`resolveGovioPython`(uv tool 目录解析 + `uv run --from govio python` fallback)以
`python -c <源码>` 注入执行,秘密走 stdin JSON。这是全仓唯一的 python 注入点,
维护成本:依赖 uv tool 安装布局、wrapper 与 CLI 内部函数(`add_datasource`/
`parse_cli_connect_args`/`_attach_password`)的私有耦合、双份错误脱敏逻辑。

govio 0.9.3(PyPI 已发布)新增 `onboard --test-datasource`(需 `--url`,可选
`--password`/`--connect-args`;只测不落盘,成功 exit 0 + stdout「✅ 连接成功」,
失败 exit 1 + stderr「❌ 连不上/错误:」)。用户指令:不再用 python 注入方式执行,
并确认**方案 A**——`addDatasource` 与 `testDatasource` 都改 CLI 直调,注入机制整体删除。

## 决策与取舍

**不变量放宽(用户拍板)**:X34 的「凭据零 argv/env」调整为「凭据只来自 GUI 表单
payload → govio-cli 子进程 argv,零日志 / 零 LLM 上下文」。代价:密码短暂出现在
子进程 argv(同机进程列表可读);收益:删除全部 python 注入机制(-126 行净减)、
不再依赖 uv tool 目录布局、错误文案与 CLI 单一事实源。日志/LLM 隔离不变:
ws-handler 不落凭据 payload,所有错误/进度出口过 `redactSecrets`。

**防回潮护栏**:verify-secrets-isolation E 段新增结构性断言——onboarding.ts 中
`GOVIO_WRAPPER_SOURCE`/`resolveGovioPython`/`runGovioWrapper`/`"-c"` 零残留。

## 实现要点

1. `datasourceConnArgs(url, password?, connectArgs?)` 共用 argv 组装:
   `--url`(入口统一过 `normalizeDatasourceUrl` 纠正 Windows 盘符形态)、
   `--password` 仅独立给出时携带(URL 内嵌互斥由 CLI 校验)、`--connect-args k=v` 可重复。
2. `addDatasource` → `onboard --add-datasource <name> ... [--overwrite]`(30s 超时);
   `testDatasource` → `onboard --test-datasource ...`(payload.timeoutMs ?? 20s,
   Node 侧计时 latencyMs)。成功判据统一为 exit 0。
3. 错误分类:失败取 `stderr || stdout`(800 字符截断,沿 wrapper 旧上限)。
   **校验类文案先行**(`VALIDATION_MARKERS`:不含用户信息/已包含密码/URL 不合法/
   需同时提供)→ `invalid_args` + `datasourceHint`——避免 CLI 校验文案里的
   `--password` 字样被关键词分类误判为 auth;其余走 `classifyDatasourceError`
   (dns/host/port/auth/timeout/other)。`datasourceHint` 新增「URL 不合法」matcher
   (0.9.3 实测文案「连接 URL 不合法」,旧「URL 格式无效」保留兼容)。
4. `MIN_GOVIO_CLI_VERSION` 0.9.1 → **0.9.3**(installer 自动升级路径既有),
   直接吸收 X42(其目标 0.9.2 被 0.9.3 覆盖)。
5. 注释/spec 同步:onboarding.ts 头注释、ws-protocol.ts payload 注释与 union
   description、ws-handler.ts 两处纪律注释、specs/07「凭据纪律」段。

## 0.9.3 CLI 实测样本(本机,映射与文案依据)

| 场景 | 输出 | exit |
|---|---|---|
| duckdb 连通 | stdout `✅ 连接成功: duckdb D:/...（SELECT 1 通过）` | 0 |
| 路径不存在 | stderr `❌ 连不上: duckdb 路径不存在: D:/...` | 1 |
| URL 不合法 | stderr `❌ 连不上: 连接 URL 不合法: notaurl（Could not parse SQLAlchemy URL...）` | 1 |
| URL 无用户信息 + --password | stderr `错误: URL 不含用户信息(@)，无法通过 --password 嵌入密码: ...` | 1 |
| URL 内嵌密码 + --password | stderr `错误: URL 中已包含密码，请勿同时使用 --password` | 1 |
| 添加成功 | stdout `已添加数据源: <name>` | 0 |
| 同名冲突 | stderr `错误: 数据源 '<name>' 已存在，使用 --overwrite 覆盖` | 1 |

密码通道:仅 `--password` argv / URL 内嵌,**无 stdin 支持**(实测确认)。

## 遗留问题

1. `docs/specs/07-websocket-protocol.md` 概述段「import_metadata(一键导元数据,
   仅 DuckDB)」为 X35 之前的陈旧描述,本次未顺带修(范围纪律)。
2. 密码短暂可见于子进程 argv(同机进程列表)。如未来要收紧,正确路径是给 govio
   CLI 增加 stdin 密码通道(如 `--password -`),而非恢复 map 侧 wrapper。
3. CLI 工具环境缺 psycopg2 驱动时 postgres URL 测试报「No module named
   'psycopg2'」(落 other 分类)——旧 wrapper 路径同样存在,属 govio 环境依赖问题,
   与本改动无关。
4. 本机 uv 镜像(aliyun/tsinghua)同步 0.9.3 有延迟,`ensureGovioCli` 自动升级在
   镜像未同步时拿不到 0.9.3;官方 PyPI 已有。镜像滞后属基础设施常态,未做特殊处理。
