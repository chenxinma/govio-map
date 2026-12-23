# X43 CHANGES

分支 `feat/onboard-cli-direct-093`,单次 commit。净变化约 +169/-295 行。

## server/onboarding.ts

- **删除** 整个 python 注入机制:`GOVIO_WRAPPER_SOURCE` 静态源码字符串、
  `GovioPython` 接口、`resolveGovioPython()`(uv tool 目录解析 + fallback)、
  `WrapperReply`/`WrapperRun` 类型、`runGovioWrapper()`(stdin JSON 驱动)
- **新增** `datasourceConnArgs(url, password?, connectArgs?)`:add/test 共用的
  凭据类 argv 组装(`--url` 过 `normalizeDatasourceUrl`、`--password` 按需、
  `--connect-args k=v` 重复)
- **重写** `addDatasource()`:`govio-cli onboard --add-datasource <name> ... [--overwrite]`
  直调;exit 0 成功;失败 stderr 800 字符截断 + `datasourceHint`
- **重写** `testDatasource()`:`govio-cli onboard --test-datasource ...` 直调;
  exit 0 成功(latencyMs Node 侧计时);失败先判 `VALIDATION_MARKERS`
  (不含用户信息/已包含密码/URL 不合法/需同时提供)→ `invalid_args` + hint,
  其余 `classifyDatasourceError` 分类
- **新增** `VALIDATION_MARKERS` 常量;`datasourceHint` 增加「URL 不合法」matcher
- 头注释「凭据纪律」段重写(argv 直调 + 零日志/零 LLM 上下文);
  `ExecOptions.input` 注释更新(通用能力,无生产调用方);importMetadata 注释
  「MIN 已抬 0.9.1」→ 0.9.3
- **删除** 不再使用的 imports:`existsSync`(node:fs)、`join`(node:path)

## server/govio-installer.ts

- `MIN_GOVIO_CLI_VERSION` `"0.9.1"` → `"0.9.3"`,注释注明 0.9.3 依据
  (`--test-datasource` 直调)与吸收 X42(0.9.2 诉求)

## server/ws-handler.ts

- 两处纪律注释更新:`onboarding_action` case 注释(stdin 管道 → CLI argv 直调)、
  `handleOnboardingAction` docstring(wrapper 已脱敏双保险 → 出口统一 redactSecrets)

## src/types/ws-protocol.ts

- `WSOnboardingAddDatasourceSchema`/`WSOnboardingTestDatasourceSchema` 的凭据通道
  注释、onboarding union description 更新(stdin 通道 → ≥0.9.3 CLI argv 直调)

## scripts/verify-onboarding.ts(67 → 67 断言)

- 删除 H 段(resolveGovioPython 解析/fallback,4 断言)及 fs/os/path imports
- `wrapperReply` helper → `cliFail(stderr)`(0.9.3 实测失败形态)
- B 段:overwrite 语义改断 `--overwrite` 旗标;新增 argv 全量映射断言
  (file/args/opts 逐字段);冲突/校验文案换 0.9.3 实测样本
- B2 段:URL 纠正断言从 wrapper stdin 载荷改为 argv `--url` 值
- C 段:「wrapper 无结构化回执」→「CLI 失败且零输出 → 可读兜底(连接失败)」
- E 段:分类出口样本换 CLI stderr 实测形态;新增校验类文案 2 断言
  (`--password` 字样不误落 auth、URL 不合法 → 协议前缀指引)

## scripts/verify-secrets-isolation.ts(149 → 148 断言)

- E 段整体重写:密码只经 stdin/argv 零明文 → CLI argv 映射精确 +
  stdin 通道零使用(`opts.input` undefined、无 `-c` 调用)+ `--overwrite` 语义 +
  无密码不带 `--password` + 错误回执 redactSecrets 脱敏 +
  **结构性护栏**(onboarding.ts 中 wrapper 机制标识零残留)
- fakeExec 去掉 `uv tool dir` 特判(wrapper 探测已退役)

## docs/specs/07-websocket-protocol.md

- 「凭据纪律」段更新为 X43 口径(CLI argv 直调,wrapper + stdin 退役)

## docs/task-plan.json

- 新增 X43 条目;X42 追加 history(被 X43 吸收);verificationBaseline 同步
  (secrets-isolation 149→148,scriptTotalWindows 908→907)
