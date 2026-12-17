# X35 CHANGES — 文件清单

| 文件 | 变更 |
|---|---|
| `server/onboarding.ts` | `importMetadata` 重写：删除「仅 DuckDB」unsupported 门控；失败分类改为 schema（转述 CLI 可导入清单，先于 not_found 判）/ not_found / version（旧 CLI 文案 → 升级引导）/ connection（CLI 0.9.1 包装文案 → 测试连接指引）/ classifyDatasourceError 兜底（auth/host/port/timeout/dns）/ exec；注释与 JSDoc 同步（凭据由 CLI 进程内回填口径不变） |
| `server/govio-installer.ts` | `MIN_GOVIO_CLI_VERSION` `"0.8.1"` → `"0.9.1"`（环境自检/安装链路自动升级） |
| `src/components/DataSourcesModal.tsx` | 4 处：状态注释、按钮 title、导入面板文案（去「仅 DuckDB」，标注支持 duckdb/mysql/postgres/trino）、schemas placeholder（各类型惯用值说明）；默认值 `main` 与 `mode: "update"` 维持 |
| `src/components/OnboardingWizard.tsx` | 完成态 next-best-action 文案：「（DuckDB 数据源）」→「（支持全部已配置数据源类型）」 |
| `scripts/verify-onboarding.ts` | 头注释第 5 条改写；F 组由 6 断言改造为 10：删「非 DuckDB → unsupported」，增「旧 CLI → version + 升级引导」「mysql 源名同款 argv 映射（无类型门控）」「schema 错误 → schema 分类 + 原样转述清单（实测样本）」「连接失败 CLI 包装文案 → connection（实测样本）」，not_found 样本更新为 0.9.1 实测文案；verify:onboarding 63 → **67** |
| `docs/tasks/X35-import-metadata-all-sources/` | 三件套：design.md（方案/取舍/实测证据/遗留 4 项）、CHANGES.md、verification.md |

不在本 PR：前端类型探测、GUI mode 暴露、skills 版本对齐检测（见 design.md 遗留 2/3）。
