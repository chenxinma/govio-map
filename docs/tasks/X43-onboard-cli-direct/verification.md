# X43 verification

环境:Windows / Git Bash,govio-cli 0.9.3(uv tool,PyPI 官方源;镜像未同步期从
`--default-index https://pypi.org/simple` 安装,用户本机已完成)。

## 门槛(全绿)

```bash
npm run build   # tsc -b + vite build + compile:server,零错误
npm run lint    # 0 errors(1 个既有 warning:react-hooks/incompatible-library,与本改动无关)
npm run verify  # EXIT=0
```

verify 关键输出(2026-12-23 本分支全跑):

| 脚本 | 结果 | 基线对比 |
|---|---|---|
| verify-onboarding | 67/67 | 67 → 67(H 段 4 断言删除,B/C/E 段重写净增 4) |
| verify-secrets-isolation | 148/148 | 149 → 148(E 段重写净 -1,含新增结构性护栏) |
| verify:integration (vitest) | 41 文件 / 593 例全过 | 不变 |
| verify:ui (vitest) | 14 文件 / 118 例全过 | 不变 |
| 其余脚本(manifest/rerun/audit/export/source-table/semantic-lineage/caliber-conflict/cwd/prompt-injection/lineage) | 全过 | 逐项不变 |

verify 全跑后 `git status --porcelain` 干净(仅本任务改动文件)。

## 真实 CLI 端到端冒烟(tsx 直调新 testDatasource)

```text
success-path: {"ok":true,"data":{"latencyMs":1363}}          # duckdb:///D:/Work/gov-io/data/sales.duckdb(三斜杠入口自动纠正)
fail-path:    {"ok":false,"error":"❌ 连不上: duckdb 路径不存在: ...","errorKind":"other","hint":"连接失败，请检查 URL 格式与数据库服务状态"}
invalid-url:  {"ok":false,"error":"❌ 连不上: 连接 URL 不合法: notaurl（...）","errorKind":"invalid_args","hint":"URL 需包含协议前缀，..."}
```

## 0.9.3 CLI 行为实测(实现依据,详见 design.md 样本表)

- `--test-datasource` 成功 stdout ✅ / exit 0;失败 stderr ❌ / exit 1(流分离实测)
- 校验文案:「URL 不含用户信息(@)」「URL 中已包含密码」「连接 URL 不合法」「需同时提供 --url」
- add 链路:添加成功 → 同名冲突(--overwrite 提示)→ 删除成功(临时数据源 tmp_probe_x42,已清理)
- 密码通道:仅 `--password` argv / URL 内嵌,无 stdin 支持(方案 A 决策前提)
