# X41 — CHANGES

## 文件清单

| 文件 | 改动 | 摘要 |
|---|---|---|
| `server/extensions/govio-canvas.ts` | 修改（+11/-3） | ① `parseExploreArgs`：正则改 `--dataframes[=\s]+(.+)`，逐 token 拆分，遇 `-` 开头或含 `>\|&;` 的 token 即止（尾部 flag/重定向不入名单），每 token 再按逗号拆、过滤空串，全空返回 null。② `handleExploreResult`：移除 `if (!args) return;`，使无参时 `extractExploreSources` 降级可达。 |
| `tests/integration/govio-canvas-extension.test.ts` | 修改（+83） | 追加 describe「govio-canvas 扩展：explore sourceRefs（X41）」9 例：逗号/空白/等号三形态、尾部 `--output` 边界、尾部 `> file 2>&1` 边界、参数原样保留、无参降级去重、`success:false` 守卫、空结果守卫。 |
| `docs/tasks/X41-explore-refs/design.md` | 新增 | 方案与取舍（含移除 guard 的行为变化说明）+ 遗留问题。 |
| `docs/tasks/X41-explore-refs/CHANGES.md` | 新增 | 本文件。 |
| `docs/tasks/X41-explore-refs/verification.md` | 新增 | 验证命令与关键输出。 |

## 未改动（明确不碰）

- `extractExploreSources` 本体：一字未动（无参降级产出逻辑逐字一致）。
- `handleCompareResult` / `parseCompareArgs` 及其 guard：compare 无参无意义，保留。
- 任何 `scripts/verify-*.ts`：脚本断言 887 逐项不变。
- 前端 df 键归一化 / F3 匹配（X38 既有逻辑）：sourceRefs=参数名即命中，无需改。
- `AGENTS.md`：工作区既有未提交改动（路径修正），非本任务，不纳入 commit。