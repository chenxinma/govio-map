# X44 依赖版本升级 — 方案与取舍

## 背景与目标

用户经 `ncu` 扫描 `package.json` 提出升级依赖并检查兼容性风险（2026-12-26）。
目标：依赖树整体升到当期最新、运行时行为不变、每波可独立归因与回退，
且不因 typescript-eslint 的 peer 限制卡住 TypeScript 7 的采用。

## 分波方案（6 个独立 commit，同一个 PR）

| 波次 | 内容 | 风险/改动面 |
|---|---|---|
| W1 | 27 个 patch/minor（react 19.3.1、vite 8.4.6、vitest 5.1.2、eslint 10.17、typescript-eslint 8.77、tailwind 4.3.5、zustand 5.1.1、lucide-react 1.96、typebox 1.4.12、fflate 0.8.4 等） | 低；仅 fflate `UnzipFileInfo` 需要补 `mtime`/`attrs` |
| W2 | `@xyflow/react` 12.12 → 13.1 | changeset `applyTo`（`applyNodeChanges/applyEdgeChanges` 移除）、`fitView` padding 单位变化、CSS `@layer xyflow` |
| W3 | `@tanstack/react-table` 8.21 → 9.3 | `useTable` + `tableFeatures` 显式特性集、`sortingFn`→`sortFn`、`table.getState()`→`table.state` |
| W4 | `pi-coding-agent` 1.4 → 1.12 + `pi-subagents` 0.81 → 0.91 | 我们使用的 API 签名零改动；上游 Windows 路径大小写修复导致 X7 旧 bug 复现断言需改写 |
| W5 | `jsdom` 27.2 → 31.3 | 仅测试环境；engines 已满足（Node 24.16 / CI Node 24） |
| W6 | TypeScript 7.1.2 双别名并行 | `typescript` 别名到 `@typescript/typescript6@^6.0.2`，`@typescript/native` 别名到 `typescript@^7.1.2`；删 `overrides.typescript` |

每波独立提交并跑 `npm run build && npm run lint && npm run verify`，
断言数保持 907 / 41·593 / 14·118 零回归，便于定位回归来源。

## 关键取舍

1. **TypeScript 7 不直装 `typescript@7.1.2`，改双别名并行**
   - `typescript-eslint@8.77.0` 最新 peer 仍是 `typescript >=4.8.4 <6.1.0`，
     直接装 TS 7 会 `npm ci` ERESOLVE 且 ESLint 在 `ts.Extension.Cjs` 崩溃；
     TS 7.1 的编译器 API 是新的（旧 API 不再提供），typescript-eslint 的 TS 7.1
     原生后端（`projectService.EXPERIMENTAL_backend: 'tsgo'` / `tsrs`）仍为 experimental
     （#10940 已关闭、#13457 仍 OPEN、#13407 仍有 checker 方法不可用）。
   - 官方 side-by-side 方案（TypeScript 7.0 公告）：`typescript` 保持 TS 6 API
     （`@typescript/typescript6` 兼容包，bin 为 `tsc6`），TS 7 另起别名提供 `tsc`。
   - 本仓 eslint 配置仅用 `tseslint.configs.recommended`（非 type-aware、无 projectService），
     不需要 TS 7 原生 lint 后端，只需 TS 6 API。
   - `overrides.typescript` 原本把 TS 钉到 `~6.0.3`；切换别名后删除，锁文件内
     `@typescript/typescript6` 依赖 `@typescript/old = npm:typescript@^6` 解析到 6.0.3。

2. **react-table 显式 `tableFeatures` 而非 `stockFeatures`**
   - 只注册预览表实际用到的特性（列筛选/全局筛选/排序/分页 + 列宽/可见性）与
     三个 row model；`sortFns` 注册表提供 `text`/`alphanumeric`/`datetime` 供
     `sortFn: 'auto'` 解析（v9 起 `'auto'` 依赖已注册的 sortFns，否则仅开发态告警且退化为 basic）。
   - `sortUndefined: 'last'` 与 accessor 空值归一的 issue #63 逻辑保持不变。

3. **xyflow 13 的 `fitView` 边距**
   - v13 起无单位 `padding` 按像素解释：`0.15` 会变成 0.15px（近乎无留白），
     所以显式写 `'15%'` 保持原视觉。`index.css` 补 layer 顺序声明，
     使 Tailwind utilities 仍可覆盖 xyflow 默认样式。

4. **pi 上游修复后改写 verify:cwd 断言**
   - pi-coding-agent ≥ 1.5.0（#10488）在 win32 上对路径比较 case-fold，
     `SessionManager.continueRecent/list` 对大小写不符的 cwd 也能命中；
     原脚本两条「bug 复现」断言（断言上游 bug 存在）因此失败。
   - 断言改为锁定新上游语义（大小写不符也命中），X7 的 `applyCanonicalCwd` 保留为双保险
     （会话头/进程 cwd 仍以磁盘规范大小写为准），断言总数仍 13 项。

5. **pi-subagents 0.91 随 pi 一起升**
   - 0.91 工具面重写（9 个小工具 + `contact_supervisor`，移除 bundled skill 与
     `bg_wait`/`subagent_supervisor`/`subagents_enable`）。本仓库 prompt/配置无旧工具名引用，
     用临时 smoke 脚本验证 `DefaultResourceLoader` 加载扩展零报错、skills 列表干净。

## 遗留问题

1. `server/models-config.ts` 直接 import `@earendil-works/pi-ai`（`getSupportedThinkingLevels`），
   但 `package.json` 未声明该依赖（依赖 `pi-coding-agent` 的提升）；升级后解析为 1.12.0 且
   该导出仍在。建议后续显式声明直接依赖。
2. 四个 tsconfig 都没有显式 `strict`（依赖 TS 6/7 默认 `strict: true`）；建议后续显式写死，
   避免默认值随版本漂移。
3. typescript-eslint 的 TS 7.1 原生 lint 后端仍 experimental（#13457 未关、#13407 待修）；
   待稳定后可评估启用 type-aware linting 或去掉 TS 6 兼容包。
4. pi-subagents 0.91 已移除 bundled `pi-subagents` skill，`server/agent.ts` 的
   `skillsOverride` 中 `name === "pi-subagents"` 保留项成为 no-op（无害，可清理）。
5. 旧 `node_modules` 增量 `npm install` 不会刷新 `.bin/tsc` 链接（仍可能指向 TS6），
   升级后需 `rm -rf node_modules && npm ci`；已写入 `docs/release-v0.8.8.md`
   「升级前必读」显眼位置（PR #79 评审 I3）。
6. 未接纳项（按用户此前裁决/评估）：typescript 7 直接替换 peer 方案（不可行）、
   eslint `--legacy-peer-deps` 强制安装（不可行）。

## 评审跟进（PR #79，verdict 可合，0 低 + 4 信息）

- **I1 合并后真机视觉冒烟（待办）**：jsdom 断言只覆盖行为面，CSS/渲染层需真机点一遍——
  整理画布 `fitView` 边距（`'15%'`）、`.react-flow__*` 覆写样式（绿/紫边、Handle、动画）、
  小地图点击跳转（X30）、边拖拽/选中/删除（onNodesChange/onEdgesChange 新链路）、
  ShareView 只读渲染、预览表排序/筛选/翻页交互。
- **I2 双编译器权威口径（已采纳）**：发布门禁以 `tsc -b`（TS7.1.2 native）为准，
  eslint（TS6 API）仅承担规则面；跟踪 typescript-eslint #13457 落地后收敛回单编译器。
- **I3 干净安装注意事项（已采纳）**：已写入 release notes 顶部「⚠ 升级前必读」
  并保留在本文件遗留 5。
- **I4 jsdom 31 engines 收窄（已采纳提示）**：`^22.22.2 || ^24.15.0 || >=26.0.0`，
  只影响 devDependency 安装面（npx 消费者不受影响），已在 release notes 提示旧 Node 22.x 贡献者。
