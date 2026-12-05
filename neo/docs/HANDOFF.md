# 交接入口（新对话从这里开始）

> 一句话启动：**「读 neo/docs/HANDOFF.md，做 E 线」**
>
> **本文件只写"现在是什么、下一步做什么"**（约 3 分钟读完）。过程、数字、截图、验收反馈
> **全在 `docs/changes/`**，这里最多给一行链接。每次收尾**只改「现在在哪」与「下一步」两节**，
> 其它节只在规则真的变了时才动 —— 见 `决策记录.md` **D37.3**。

## 第 0 条 · 先有可观测，再谈修 bug（前置条件）

任何"这里不对"的判断，必须能落到**看得见的编号与数字**上：哪条要素、第几段、第几个点、吸到了谁、差几 px。
做不到就先把调试做出来，再动手改。`?debug=1` 打开后必须同时满足：

1. 画布标出：每条路的 `id / level / 节点数 / 是否闭合`、每个点 `#i`、每段 `s{i}`、junction `J{i}`、pin `P{i}`；
2. 右侧面板列出：`selection` 完整地址、`hover`（类型 + 地址 + px）、`snap`（类型 + 地址 + `t` + px）、草稿状态、每条路的节点/段/level、junction/pin 引用；
3. 事件流能复现"刚才那一下"（pointerdown / keydown / 工具的命中与吸附决策）；
4. `window.__neo.debug()` 一次导出上面全部内容（JSON）。

> 实现与缺口见 [`changes/2026-12-04-E线-调试可见性.md`](changes/2026-12-04-E线-调试可见性.md)（D26）。

## 现在在哪

波次 0 完成；波次 1 的 **A 6/6 · B 6/6 · C 10/10 · D 2/2** 完成。
**E 线**：E-1 / E-2 / E-3 / E-4（含 E-4.1、E-4.2 四轮返修，口径 D24–D34）**全部完工**；
**E-5 地块功能完工**（E-5.0–E-5.3 + 收尾 + 调试信息，D35/D36/D38）；
**第 2 轮验收 12 条里已关闭 9 条**：组 0（B2 / B9 / B8 预览口径）、
组 1（B1 / B3 / B4 / B5 + B10 的曲线口径：**画面 / 命中 / 布尔同一套展平曲线**，`l0-geom/region-curve.js`）、
组 2（**B12 + B10 的合法化**：`l0-geom/region-legal.js` 检测 + 按需 clipper 拆块，
挂载在装配层 `l5-commands/region-settle.js`，细节见 [`changes/2026-12-05-E线-E5-组2-合法化.md`](changes/2026-12-05-E线-E5-组2-合法化.md) / **D49**）。
剩 **B7 / B11（组 3）** 与 **B6（用户"等下"）**、B8 的伴随项（D40 记一次口径）。
测试 **55 文件 / 1060 项**；CDP：`e2e-e4-1` **52/52**、`e2e-e5-region` **50/50**；
build 87 modules / **277.85 kB** + clipper 按需 chunk 99.91 kB（clipper 不在主包）。

## 下一步（从这里开始）

1. **组 3 · 交互补全**（口径已定）：
   - **B7** 拆分 = **两个独立 Region**（原 id/名给"含原主环起点"那块；新块新 id；
     洞/副块按代表点归属；不连续 / 全选拒绝；`Ctrl+Z` 一步）；
   - **B11** 删点反转：新段会反向/打结时**钳制**两侧手柄（判据：控制多边形自交或切线掉头）
     —— **同时改 D36** 的口径说明；拉直了要在状态栏说明一句；
   - **B6** 用户说"等下"，保持 6 px；
   - B 线遗留：**B8 的伴随项**按 D40 的三选一在文档里记一次口径（合法化已给出**确定结果**：
     副块互叠 → 一块 + 一个洞）。
2. **波次 2 合流**：`l2-scene` 的 `build` + `cull` / `sort` / `decorate` + 接线（把 A/B/C/D/E 接起来）。
3. **E-6**：`l4-tools/{rail,poi,text,measure}` + `l6-ui/panels`；**E-7**：连接/断开 + heal（D14）。

> **E-5.4（长任务进度与取消）已挂起**，归 `UI设定.md` 的第三档（D37.2）。
> 收尾与调试信息的数字见 [`changes/2026-12-05-E线-E5-地块.md`](changes/2026-12-05-E线-E5-地块.md) 第 8 节、
> [`changes/2026-12-04-E线-调试可见性.md`](changes/2026-12-04-E线-调试可见性.md)。

## 五条线各管什么（范围以 `PROGRESS.md` 为准）

| 线 | 目录 | 管什么 | 状态 |
|---|---|---|---|
| A 算法 | `l0-geom/` | 坐标 / 相机 / 贝塞尔 / 折线 / 简化 / 面布尔 / 偏移 | ✅ 7/7 |
| B 数据 | `l0-model/` `l0-spatial/` `l0-history/` | 节点增删反转 / id / 目录 / 空间索引 / 撤销快照 | ✅ 6/6 |
| C 派生 | `l1-*` | LOD / 车道 / 端帽 / 重叠 / 样式 / 宽度 / 文字 | ✅ 10/10 |
| D 后端 | `l3-backend/` | canvas / 线描 SVG / 位图金字塔 | ✅ 3/3 |
| E 交互 | `l4-hit` `l4-tools` `l5-commands` `l5-store` `l6-ui` | 命中 / 工具 / 命令 / 状态 / 界面（**D7：不提前**） | ✅ E-1…E-5（E-5.4 挂起） |

## 开工前必读（按顺序）

1. `neo/docs/PROGRESS.md` —— 进度表（**范围以它为准**）
2. `neo/docs/决策记录.md` —— 只追加、不改旧条；**动代码前至少扫一眼你要碰的那条 D**
   （D12 车道 / D13 路名 / D14 路口拓扑 / D15 路口渲染 / D16 SVG 文字 / D17 SVG 范围 / D18 选择操作 /
   D19 圆与道路砍项 / D20 路口 provenance / D21–D23 E-4.1 / D24–D34 验收返修 / **D35 地块 v7** / **D36 简化** /
   **D37 工程约定** / **D38 E-5 收尾**）
3. `neo/docs/审计-计划漏洞清单.md` —— 只剩 C3，已由 D35 结案
4. `neo/src/l2-scene/types.js` —— 契约；**改既有条目要先说一声**（D37 未涉及；Region 已按 v7 改过）
5. `neo/src/l0-geom/vector.js`、`l0-model/nodes.js` —— 风格样板（文件头写「为什么手写 / 与库的边界 / 可观测数据」）

## 严禁

- 不动 `l0-geom/vector.js`、`main.js`、`l2-scene/types.js` 的**既有条目**（改契约要先说；`types.js` 的 Region 已授权改过一版）
- 不碰 `_已废弃/`、`_ref/`
- **同线子模块可以互引，不许引上层**（`l0-*` 不引 `l1+`，`l1-*` 不引 `l2+`）
- **单文件 ≤600 行；600–700 允许例外**，但必须能说清"拆了更难维护"（共用一套状态机 / 几何口径），写在文件头；
  **绝不出现上千行的杂糅文件**。现状（保留不拆，文件头已写明理由，**D37.1 / D49**）：
  `l4-tools/region.js` **693**、`road.js` **687**、`select.js` **682**、`assumed-decorate.js` 637、
  `l0-geom/region-legal.js` **625**、`polygon.js` 628、`node-edit.js` 623、`main.js` **616**。
  ⚠ **`region.js` 距 700 只剩 7 行** —— 下次动它之前，先把"两个收尾模式 + 闸门"抽成
  `region-finish.js`（草稿状态机留在原文件）；`road.js` 距 700 只剩 13 行（下标搬运抽 `remap.js`）。
  `node-edit` / `select` 也别再直接加：地块/环的拾取放 `node-edit-region.js`，手势状态机才动 `select.js`。
- 不引新依赖（白名单：`polygon-clipping` / `simplify-js` / `clipper-lib` / `rbush` / `fflate`；前四个已装）
- **改源码/文档不要用 PowerShell 的 `Get-Content | Set-Content`**：PS 5.1 按 GBK 读、写 BOM；
  pwsh 7 也不安全（2026-12-03 写坏 HANDOFF，2026-12-05 写坏 `tools/e2e-e5-region.mjs`，都只能整份重写）。
  **一律用编辑器的写文件工具**
- **不要往交接文档里堆历史**（D37.3）：过程写 `docs/changes/`，交接只留现在与下一步

## 临时件命名（假定依赖）

- "为了替代尚未实现的依赖"而临时存在的文件，**文件名带 `assumed`**，文件头三行写清：假定什么 / 谁来替换 / 替换时删掉。
- 已存在的 `l2-scene/fake-build.js` 是约定之前的历史件，**保留原名**（文件头已声明"波次 2 由 build.js 取代"）。
- `l4-tools/assumed-decorate.js` 同理：波次 2 由 `l2-scene/decorate.js` 取代（**638 行**，替换时一起拆）。

## 硬件与数据

```bash
cd neo
npm install --cache .npm-cache --ignore-scripts    # 沙箱环境需要这两个参数
npm test                                            # 当前应 1060 passed（只改了哪个模块就跑哪个文件，1–2 s）
npm run lab                                         # 生成 road-lab（gitignore 里，换机器要跑）
npm run build                                       # 当前 87 modules / 277.85 kB + clipper 按需 chunk 99.91 kB、无警告
npm run dev -- --port 5273 --strictPort             # e2e / 手验要用
node tools/e2e-e4-1.mjs                             # CDP 52 PASS / 0 FAIL（另开终端，先起 dev server）
node tools/e2e-e5-region.mjs                        # CDP 50 PASS / 0 FAIL（地块 + 节点编辑 + 地块调试 + 合法化）
```

> 测试配置在独立的 `vitest.config.js`（`pool: threads` + `preserveSymlinks`），**不要**塞进 `vite.config.js`。
> 本机 `npm test` 需要 esbuild 起子进程，`workspace-write` 沙箱下会 `spawn EPERM` → 用 `danger-full-access`，
> 或直接跑 `npx vitest run tests/unit/xxx.test.js`。

## 验收

- `npm test` 全绿（当前 1060）
- `node tools/make-road-lab.mjs` 0 FAIL（35 PASS / 2 PENDING）
- `node tools/e2e-e4-1.mjs` 52/0、`node tools/e2e-e5-region.mjs` 50/0（都要 dev server）
- 单文件 ≤600（例外 ≤700 且写明理由）；文件头写清「为什么手写 / 与库的边界 / 规则 4 的可观测数据」
- **人工验收才是终审**：自动化只证明"数据对不对"，证不了"看不看得见 / 顺不顺手"。
  **每条新行为至少配一条走真实 DOM 的端到端**（E-4.2 起）

**每批收尾**：`PROGRESS.md` 打 `[x]` + 实际日期 → `docs/changes/` 写**一份**报告（同一主题合并）→
只改本文件「现在在哪」「下一步」两节。

## 拿不准就停

- 要改 `决策记录.md` 的旧条目（只许追加）；`types.js` 的既有条目**要先说一声**
- 要引新依赖、要碰当前批次以外的文件（**包括 `tools/*`**）
- 同一个问题改了 3 次还是不对（规则 3）
