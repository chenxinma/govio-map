# X41 — explore 降级标签修正：`--dataframes` 参数优先透传为 report.sourceRefs

## 背景与动机

来源：X38 遗留 §14-5（`docs/tasks/X38-lineage-index/design.md`）。`observe explore` 产出的
correlation 报告靠 `sourceRefs` 的 label 与画布 `dfName` 全等匹配建 F3（df→report）边。
标签质量差 → 匹配不上 → 报告节点孤立。

## 实证事实（改前取证）

1. **逗号列表被当成单个标签**：`parseExploreArgs` 旧实现 `match[1].trim().split(/\s+/)` 只按空白拆分。
   `--dataframes a,b` → `["a,b"]`（一个标签），画布上没有叫 `a,b` 的 df → F3 零命中 → 孤立。
   这是「correlation 报告孤立」的直接根因（验收场景 `--dataframes a,b`）。
2. **贪婪捕获吞尾部 flag/重定向**：旧正则 `--dataframes\s+((?:\S+\s*)+)` 一路抓到命令末尾。
   `--dataframes a b --output x.json` → `["a","b","--output","x.json"]`；`... > relations.json 2>&1`
   同样把 `>`、`relations.json`、`2>&1` 当 df 名。多余标签污染 sourceRefs 与报告标题。
3. **降级分支是死代码**：`handleExploreResult` 顶部 `if (!args) return;`（f2ccdc7「null guard for
   consistency with sibling handlers」加入）使无 `--dataframes` 时直接返回、不建节点；三元
   `args ? params : extractExploreSources(parsed)` 的 else 支永不可达。而 scope/验收明确要求
   「仅在无参数时保留 extractExploreSources 降级」「不带参数：sourceRefs 仍由 extractExploreSources 产出」。
4. **CLI 形态**：`govio-cli observe explore --help` 为 argparse nargs（空白分隔）；SKILL 示例亦空白。
   但验收点名逗号形态 `a,b`，故两者都须支持。
5. **无既有 explore 断言**：`grep explore tests/ scripts/` 零命中，本任务新增覆盖不与旧断言冲突。

## 方案与取舍

改动收敛在服务端 `server/extensions/govio-canvas.ts` 两处：

### 1. `parseExploreArgs`：逗号/空白双分隔 + flag/重定向边界 + 等号形态

```ts
const match = cmd.match(/--dataframes[=\s]+(.+)/);
...
for (const token of match[1].trim().split(/\s+/)) {
  if (/^-/.test(token) || /[>|&;]/.test(token)) break;   // 下一个 flag 或 shell 操作符即止
  for (const part of token.split(",")) if (part) dataframes.push(part);
}
return dataframes.length > 0 ? { dataframes } : null;
```

- 逗号与空白都拆（`a,b` 与 `a b` 均 → `[a,b]`），顺序保持、值原样保留（不改写大小写/连字符，
  归一化交由前端 df 键处理，与 scope「参数值原样保留」一致）。
- 遇到 `-` 开头（`--output`/`-o`）或含 `>|&;`（`>`、`2>&1`、`|`）的 token 即停，尾部 flag/重定向不入名单。
  df 名不含这些 shell 元字符，边界判定安全。
- 支持 `--dataframes=a,b` 等号形态（与 `extractNamedArg` 的兄弟参数行为对齐）。
- 拆完全空 → 返回 null（交降级），不建空名单。

### 2. `handleExploreResult`：移除 `if (!args) return;`，让降级可达

移除后三元真正生效：有参数 → 参数名优先；无参数 → `extractExploreSources(parsed)` 从结果
`foreign_keys`/`column_similarities` 的 table 名去重产出。**`extractExploreSources` 本体一字未动**
（验收「无参数行为逐字一致」指其产出逻辑不变）。

**取舍说明（需评审知悉的行为变化）**：移除 guard 后，无 `--dataframes` 的 explore 从「不建节点」
变为「建 correlation 报告（sourceRefs 来自结果 table 名）」。这是 scope「保留降级」与验收
「不带参数：sourceRefs 仍由 extractExploreSources 产出」的必然要求——guard 存在时该验收无法被检验
（根本不产节点）。explore 与 compare 不同：explore 无参=「探查所有已加载 df」是有语义的模式，
产报告合理；compare 无 `--source/--target` 无意义，其 guard 保留不动。降级标签仍可能不等于画布
dfName（X38 §14-5 已知局限），那些报告可能仍拿不到边——属可接受的既有行为，不在本任务扩面。

### 被否决方案

- **只修逗号、保留 guard**：满足验收 1 但验收 2「sourceRefs 仍由 extractExploreSources 产出」无法成立
  （无参不产节点），且 scope「保留降级」落空。否决。
- **在 `extractExploreSources` 里做 dfName 归一化/猜测**：scope 明确「参数值原样保留、不猜测不改写」，
  归一化是前端 df 键职责。否决。
- **改 CLI 让其接受逗号**：超出服务端一处分支的范围，且 CLI 非本仓。否决。

## 验证

新增 9 例（`tests/integration/govio-canvas-extension.test.ts` 追加 describe「explore sourceRefs（X41）」）：
逗号/空白/等号三形态、尾部 flag 边界、尾部重定向边界、参数原样保留、无参降级、success:false 守卫、
空结果守卫。F3「画布同名 df 命中建边」由 X38 既有 lineage 匹配逻辑承接（本任务只保证 sourceRefs=参数名）。

门槛：build / lint / verify 全绿；integration 41·576 → 41·585（+9，文件数不变）；UI 14·118 不变；
脚本断言 887 逐项不变（未触碰任何 verify 脚本）。

## 遗留问题

- 无参降级标签仍取自 CLI 结果 table 名，未必等于画布 dfName → 那些 correlation 报告可能仍孤立
  （X38 §14-5 既有局限，本任务按 scope 保留降级、不扩面归一化）。
- 移除 guard 使无参 explore 开始产节点，属行为变化，已在「取舍说明」明示，待评审确认。