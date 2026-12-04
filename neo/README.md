# CMEneo · 架空地图矢量编辑器（半成品）

一个从零重写的架空地图**矢量**编辑器：一条路 = 中线 + 车道 + 隔离带，支持贝塞尔、圆模式画弧、
同 level 的**虚拟节点**（交点派生）、`X`/`Z` 实体化、撤销/重做、命中/选择/拖动。

> **状态：半成品，功能未完成。**
> 波次 0（地基）+ 波次 1 的 A/B/C/D 线 + E 线的 E-1…E-4.2 已实现；
> 12-03 验收打回的交互缺陷已修完两轮（单测 847、CDP 端到端 43 项全绿），**待第三轮人工验收**；
> 剩余口径问题见文末「已知问题 / 求助」。**E-5（区域）与波次 2（建场景合流）尚未开始。**

![选择 / 子级 / 拖动 / 右键菜单](docs/changes/images/e4-1-select.png)

## 跑起来

```bash
npm install
npm run dev
```

打开终端里输出的地址（默认 `http://localhost:5273`）。

| URL | 作用 |
|---|---|
| `/?fixture=004-roundabout&debug=1` | 环岛 + 4 接入；`debug=1` 开 HUD |
| `/?fixture=003-crossroad` | 十字路口（共享节点） |
| `/?fixture=006-dense-1k` | 100 路 / 1000 节点 |
| `/?fixture=road-lab` | 九宫格全结构验收地图（仓库已带生成物；改代码后可 `npm run lab` 重生成） |
| `/?scale=400&at=8.2,4.9` | 固定缩放（px/km）并把世界点放到屏幕中央 |

浏览器控制台：

```js
__neo.project            // 当前 Project（存档格式）
__neo.getScene()         // 上一次绘制的 Scene
__neo.tools.list()       // ['select','pen']
__neo.store.getState()   // selection / filters / snap / canUndo ...
__neo.store.storeStats() // 历史步数、dispatch 计数
```

## 测试与生成

```bash
npm test                 # vitest：当前 819 passed / 46 files
npm run lab              # road-lab 生成 + 断言（35 PASS / 0 FAIL / 2 PENDING）
npm run build            # vite build（63 modules / ~165 kB）
npm run fixtures         # 生成 006/007 规模样本（008 太大，仓库不带）
node --max-old-space-size=4096 tests/fixtures/generate.mjs --only=008   # 200 万节点（123 MB）
node tools/e2e-e4-1.mjs  # CDP 真浏览器端到端（需先起 dev server；17 PASS / 0 FAIL）
```

> 受限环境：`npm install --cache .npm-cache --ignore-scripts`；vitest 若 `spawn EPERM`，
> 用 `npx vitest run tests/unit/xxx.test.js` 单文件跑。

## 已知问题 / 求助

**活跃 bug 只有 4 条，见 [`docs/活跃Bug清单.md`](docs/活跃Bug清单.md)**（唯一入口，状态以它为准）：

| # | 一句话 | 定位起点 |
|---|---|---|
| B-1 | 自动吸附选错目标（节点无条件压过更近的线段；预览与落点两套坐标） | `src/l4-tools/snap.js` · `src/l4-tools/pen.js` |
| B-2 | 吸附开关是"按一次切一次"，应为**按住**；且关掉后圆画到 360° 仍会自动闭合 | `src/l4-tools/pen.js` · `src/l6-ui/input.js` · `src/l4-tools/pen-arc.js` |
| B-3 | 右键「简化」删的是整条路里"某个点"，不是右键指着的那个点 | `src/l4-tools/node-edit.js` |
| B-4 | 钢笔按住 Ctrl 的 15° 只约束了手柄，落点/预览不是放射直线 | `src/l4-tools/pen.js` |

**已取消**（用户 2026-12-04 明示不再修）：P4 近路口、点/整路选择优先级。
**已修**：12-03 验收打回的 31 项 + 第二轮/第三轮返修（B1 段拖动、C7 圆模式、C8 简化、框选），
证据见 [`docs/changes/2026-12-04-E线-E4.2-验收修复.md`](docs/changes/2026-12-04-E线-E4.2-验收修复.md)。

**调试**：工具栏「调试」/ `F2` / `?debug=1` —— 画布上标 `road_1#n2`、`s{i}`、`J{i}`，
右侧面板给命中/吸附的目标与距离、事件流；`__neo.debug()` 导出 JSON。见 **D26**。

## 架构（五条线 + 依赖方向）

```
l6-ui → l5-store → l5-commands
  ↓        ↓           ↓
l4-tools → l4-hit    l2-scene
  ↓                    ↓
l3-backend ←───────────┘
  ↓
l1-* → l0-*（l0-geom 是叶子：零 import）
```

| 层 | 目录 | 管什么 |
|---|---|---|
| 地基 | `src/l0-geom` `l0-model` `l0-spatial` `l0-history` | 坐标/相机/贝塞尔/折线/简化/面布尔/偏移；Project 定义与迁移、节点原语、id、类别；rbush / 网格；撤销快照 |
| 派生 | `src/l1-*` | LOD 选级 / 车道断面 / 端帽 / 跨层重叠 / 样式解析 / 宽度 / 文字与路名 |
| 场景 | `src/l2-scene` | 契约 `types.js`（JSDoc）+ **临时** `fake-build.js`（波次 2 由 `build.js` 取代） |
| 后端 | `src/l3-backend` | Canvas 2D、SVG、位图金字塔、逐字 textPath |
| 交互 | `src/l4-hit` `l4-tools` `l5-commands` `l5-store` `l6-ui` | 命中/选择、工具、命令、状态中心、临时 UI |

关键数据口径（改代码前必读）：

- **一条路 = 中线 + `lanes{count,divided,separator}` + `style.width`**（第一条车道宽）+ `style.step`；
  分离路渲染成两段独立道路（2 casing + 2 surface），中缝透明（决策 **D12**）。
- **路名 = 沿可见 run 按 360 px 重采样 + 重复**（**D13**）。
- **路口 provenance = `Project.junctions` + 存档 v5**（**D14/D20**）；视觉交叉不落盘。
- **`Project.pins` + 存档 v6**：`X` 实体化出来的单点（**D22**）；`Z` 用 `t` 反算原段、重新切一次比对。
- 契约在 `src/l2-scene/types.js`，**不许改既有条目**；新增要走决策。

## 文档索引

| 文档 | 内容 |
|---|---|
| [`docs/HANDOFF.md`](docs/HANDOFF.md) | 新对话/新人入口：现在在哪、下一步、严禁事项、编码坑 |
| [`docs/操作层规范.md`](docs/操作层规范.md) | 选择/拖动/框选/精细/修路/圆弧的**行为契约**（E 线的实现依据） |
| [`docs/决策记录.md`](docs/决策记录.md) | D1–D23，只追加不改旧条 |
| [`docs/PROGRESS.md`](docs/PROGRESS.md) | 波次 × 层 的进度与每批实测数字 |
| [`docs/changes/`](docs/changes/) | 每批的最终报告（含截图） |
| [`docs/changes/2026-12-03-E线-E4.1-验收反馈.md`](docs/changes/2026-12-03-E线-E4.1-验收反馈.md) | **最该先看的**：19/31 通过、每条根因与 E-4.2 排序 |

## 贡献约定（沿用自项目规则）

1. **先文档后代码**：行为先写进 `操作层规范.md` / 决策，再写实现；规范没写的交互 = 没有这个功能。
2. 单文件 **≤600 行**；文件头写清「为什么手写 / 与库的边界 / 可观测数据」。
3. 不引新依赖（白名单：`polygon-clipping` / `simplify-js` / `clipper-lib` / `rbush` / `fflate`）。
4. 层级只准往下 import；同一线子模块可互引。
5. **改文件不要用 PowerShell 的 `Get-Content | Set-Content`**（会把中文写坏）；用编辑器/写文件工具。
6. 每条新行为至少配一条测试；E 线交互还要一条 `tools/e2e-e4-1.mjs` 的真浏览器用例。

## 目录

```
├── index.html
├── package.json / package-lock.json
├── vite.config.js / vitest.config.js
├── styles/app.css
├── src/
│   ├── main.js                 ← 装配（载入 → 迁移 → fake-build → canvas）
│   ├── debug.js
│   ├── l0-geom/                ← 7 个
│   ├── l0-model/               ← schema / normalize / elements / nodes / ids / catalog
│   ├── l0-spatial/             ← index / grid
│   ├── l0-history/snapshot.js
│   ├── l1-lod / l1-profile / l1-derive / l1-style / l1-layout
│   ├── l2-scene/               ← types.js（契约）+ fake-build.js（临时）
│   ├── l3-backend/             ← canvas / text-path / svg / bitmap
│   ├── l4-hit/                 ← index / selection / features / address / geometry / virtual
│   ├── l4-tools/               ← select(+move/drag/actions) / pen(+arc/draft) / node-edit / box-select / snap / decorate
│   ├── l5-commands/            ← common / road / road-draft / road-nodes / road-delete / ranges / junction / pins / virtual
│   ├── l5-store/index.js
│   └── l6-ui/                  ← bus / toolbar / statusbar / input / menu
├── tests/
│   ├── unit/                   ← 46 个文件 / 819 项
│   └── fixtures/               ← 001–005 手写样本 + 006/007/road-lab 生成物 + generate.mjs
├── tools/                      ← 出图自检页 + road-lab 生成器 + e2e-e4-1.mjs
└── docs/                       ← 交接 / 规范 / 决策 / 进度 / 每批报告
```

> 本仓库根目录 = 原工作区的 `neo/` 目录；文档里出现的 `neo/...` 路径即本仓库根下的同一位置。

## 许可

未指定许可证（如需开源请先加 `LICENSE`）。
