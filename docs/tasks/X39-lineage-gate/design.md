# X39 — 血缘闸门进 CI + 一次性 reconcile 入口（/reconcile 斜杠命令）

## 背景与动机

来源：X38 遗留 §14-11 与 §14-2。
- §14-11：`assertDirectEvidence` 闸门只在单测，绕过索引手搓边时 CI 不红（上一版 `edge-<sql>-<df>` 就是实例）。
- §14-2：#70 之前的历史 sidecar 无 `data.lineage`，遗留灰色手搓边无 `lineageKind`、占住 pair 让新推断边不再建。

目标：把「不传递/唯一命中/形状守卫」从单测提升为 CI 闸门，并给历史画布一个**显式的一次性补齐入口**
（默认不自动跑，避免旧画布突然长边）。交互入口经用户确认选 **斜杠命令 `/reconcile`**（2026-12-19，1:B）。

## 实证事实（改前取证）

1. `assertDirectEvidence(nodes, edges)`（lineage-index.ts:448）已存在：只查 `flow:'inferred'` 绿边，
   要求 target 的 refs 里存在键被 source 唯一提供；返回违规描述数组。declared 边不吃闸门。
2. `planFlowEdges(index, nodes, edges, newNodeId, {dismissed})` 已含全部守卫：自环丢弃、pair 去重
   （含既有绿边）、dismissed 跳过、成环丢弃（`reachable`）。逐节点调用即可补建缺失证据边。
3. `rebuildLineageIndex(nodes, edges)` 对无 `data.lineage` 的旧节点走 `ensureLineage` 从内容
   （dfName / manifest.sql / sourceRefs / sourceDf）重算键 → 旧画布可解析上游能补出绿边。
4. 旧手搓边（onConnect / 存量 sourceRefs 通路）只有 `lineageKind:'data'` 或无 data，**没有 flow 标记**；
   `inferredFlowEdge`/`declaredFlowEdge`（canvas-store.ts:50/60）产出的新边带 flow + evidence。
5. 斜杠命令体系：`built-in.ts` 注册 handler，`CommandContext.addSystemMessage` 为反馈通道；
   handler 可直接 `useCanvasStore.getState()` 调 store action（store 不反向依赖 commands，无环）。

## 方案与取舍

### 1. CI 闸门 `scripts/verify-lineage.ts`（新增，9 断言）
对真实画布夹具跑 `assertDirectEvidence`：F1 链（a→b→c）、F2 df→chart、F3 df→report、F4 sqlQuery→df、
五类混合画布 → 全部零违规。**内置负例自测**：注入 `df_a→df_c` 传递边必须被报违规（打印违规边），
保证闸门本身不会静默失效；另断言 declared 传递边不被误报。
**演示模式** `--demo-violation`：构造 df_a→df_c，打印违规边并以退出码 1 结束（验收「负例必红」可直接复现）。
夹具内联定义（与 tests/integration/lineage-index.test.ts 同款节点形状），不 import 测试文件避免 pulls vitest。

### 2. store action `reconcileFlowEdges`（纯函数 `reconcileLineageEdges` + 包装）
- **升级历史手搓绿边**：无 flow 标记的绿边，若 target 的 refs 有被 source 唯一提供的键（直接证据）→
  重建为 `inferredFlowEdge` 形状（样式/Handle/动画来自 APPEARANCE，与既有绿边一致）；无证据 → 原样保留
  （不删用户既有图）。已有 inferred/declared 标记的边**不改写**。
- **补建缺失证据边**：重建索引后逐节点跑 `planFlowEdges`（唯一命中/禁环/尊重 dismissed），
  跨节点按 pairKey 去重，`registerLineageEdge` 登记新边让后续禁环判断最新。
- **紫虚线零触碰**：`lineageKindOf==='semantic'` 的边在升级阶段直接返回原引用；补建只产绿边。
- **幂等**：升级后的边带 flow 标记不再被升级；补建的边已成 pair 不再被补 → 跑两次边集逐字一致。
- action 返回 `{added, upgraded}` 供命令反馈；无变化时不 set（避免无谓渲染）。

### 3. `/reconcile` 斜杠命令（built-in.ts）
handler 调 `useCanvasStore.getState().reconcileFlowEdges()`，经 `ctx.addSystemMessage` 反馈
「新增 N 条证据边，升级 M 条历史手搓边」/「已是最新」。注册为 builtin，无参数。

### 4. package.json
新增 `verify:lineage`，接入 verify 链（verify:semantic-lineage 之后）。

### 被否决方案
- **reconcile 自动在水合时跑**：违背「默认不自动跑，避免旧画布突然长边」的产品口径。否决，显式 /reconcile。
- **升级时删除无证据历史边**：违背「不删除用户既有图」。否决，无证据保持不动。
- **工具栏按钮入口**：用户已选斜杠命令（改动面最小、不动 UI 布局）。
- **verify-lineage import 集成测试夹具**：会 pulls vitest 进 verify 脚本。否决，内联同款形状夹具。

## 验证

- `verify:lineage` 9 断言全绿；`--demo-violation` 退出码 1 + 打印 `edge a->c: 无直接证据（疑为传递边）`。
- 新增 7 例 reconcile vitest（lineage-store.test.ts）：补建+幂等、旧边升级形状、无证据保留、
  dismissed 不复活、成环丢弃、Chart/Report 标记不改写、紫虚线零回归。
- 门槛：build / lint / verify 全绿；脚本 887 → **896**（+9）；integration 41·576 → **41·583**（+7）；
  UI 14·118 不变；verify:semantic-lineage 54 逐字不变（紫虚线零回归）。

## 遗留问题

- `/reconcile` 的反馈走 `CommandContext.addSystemMessage`，当前 ChatInput 实现为 visual-only no-op
  （与 /clear-canvas 同款）；画布边变化本身即反馈。若后续要可见消息条，需 ChatInput 侧补实现（不在本期）。
- reconcile 只补/升级边，不回写节点 `unresolved`（与 refreshLineageState 不同）；旧画布补齐后若需
  unresolved 诊断刷新，属后续增强。
- 升级改边 id（`edge-a-b`→`e-a-b`）：边以 source/target 被消费，id 变更无下游引用风险；已验证幂等。