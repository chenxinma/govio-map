# Govio Map v0.8.7 — 凭据通道 CLI 直调:python 注入退役 + govio-cli 0.9.3 随版

> 数据源「添加/测试连接」的后端通道从内嵌 python 源码注入(`python -c` + stdin JSON)
> 切换为 govio-cli ≥0.9.3 `onboard --add-datasource/--test-datasource` argv 直调——
> 全仓唯一 python 注入点退役,不再依赖 uv tool 安装布局;凭据纪律同步调整为
> 「GUI 表单 payload → 子进程 argv 直达,零日志 / 零 LLM 上下文」,并加防回潮结构护栏。
> 环境自检随版把 govio-cli 自动升到 ≥0.9.3(issue #76 的 `--memory` 空 store 守卫修复一并到位)。

## 变更

- **refactor(onboarding) PR #77(X43)**:凭据通道改 govio-cli ≥0.9.3 直调
  - 删除 `GOVIO_WRAPPER_SOURCE` 静态 python 源码、`resolveGovioPython`(uv tool 目录探测 +
    `uv run --from govio python` fallback)、`runGovioWrapper`(stdin JSON 驱动)——净减 126 行,
    错误文案与 CLI 单一事实源,密码仍由 govio `ConfigManager` 加密落盘
  - `addDatasource` → `onboard --add-datasource <name> --url ... [--password ...]
    [--connect-args k=v]... [--overwrite]`;`testDatasource` → `onboard --test-datasource`
    (只测不落盘,成功 exit 0,latencyMs 照常返回)
  - 错误处理对齐 0.9.3 实测文案:校验类失败(URL 不含用户信息 / 已含密码 / URL 不合法)
    先行判定为 `invalid_args` + 针对性修复指引,不再被关键词分类误判;其余按
    dns/host/port/auth/timeout/other 分类不变;Windows 盘符 URL 形态纠正保留
  - **凭据纪律调整**(用户确认):X34「凭据零 argv」放宽为「凭据只来自 GUI 表单 payload →
    子进程 argv,零日志/零 LLM 上下文」;`verify-secrets-isolation` E 段重写(149→148)
    并新增结构护栏(wrapper 机制标识零残留断言),`redactSecrets` 出口脱敏纪律不变

- **chore(installer)**:`MIN_GOVIO_CLI_VERSION` 0.9.1 → **0.9.3**
  - 首启环境自检对旧 CLI 环境自动升级;吸收 X42——govio-cli 0.9.2 移除
    `observe load --memory` 空 store fail-fast 双守卫(issue #76 根因,自包含 SQL
    空 store 可执行),随 0.9.3 一并到位

## 安装

```bash
npx govio-map@0.8.7
```

前置:Node.js(LTS)+ [uv](https://docs.astral.sh/uv/) + 任一 AI 供应商 API Key。
首次启动环境自检会把 govio-cli 自动升级到 ≥0.9.3(数据源添加/测试连接 CLI 直调所需)。

## 验证基线

合并态全量复跑:脚本断言 **907**(secrets-isolation 149→148,onboarding 67 持平,其余逐项不变)、
vitest integration **41 文件 · 593 例**、UI **14 文件 · 118 例**;build / lint / verify 全绿。
真实 CLI 端到端冒烟:duckdb 连通(latencyMs)/路径不存在/URL 不合法三路径 + add→同名冲突→remove 全链路。

## 已知取舍

- **密码短暂可见于子进程 argv**(同机进程列表可读):0.9.3 CLI 密码仅收 `--password`/URL 内嵌,
  无 stdin 通道;日志/LLM 上下文隔离不受影响。未来如需收紧,正确路径是给 govio CLI 增加
  stdin 密码通道(如 `--password -`),而非恢复 map 侧 wrapper(X43 design.md 遗留 2)。
- CLI 工具环境缺 psycopg2 时 postgres URL 测试报「No module named 'psycopg2'」(落 other 分类)——
  旧 wrapper 路径同样存在,属 govio 环境依赖,非本版本引入。
- uv 镜像(aliyun/tsinghua)对新版 govio 同步有延迟,自动升级在镜像未同步窗口可能拿不到 0.9.3;
  官方 PyPI 已发布,重跑环境自检即可。
