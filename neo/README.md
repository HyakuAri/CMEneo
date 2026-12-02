# neo

架空地图矢量编辑器。

当前状态：**波次 0 已完成**；**波次 1 的 A 线 6/6、B 线 6/6 完成**（`l0-geom` 7 个 + `l0-model` / `l0-spatial` / `l0-history`，
**325 项测试全绿**，`l0-*` 合计 14/14 全齐）。
浏览器里能画出第一张图：`?fixture=004-roundabout&debug=1`，
全结构验收地图：先 `npm run lab`，再 `?fixture=road-lab&debug=1`。
业务功能（LOD、断面、命中、工具、UI）尚未开始 —— 见 `docs/PROGRESS.md`。

## 技术栈

| 项 | 选择 |
|---|---|
| 构建 | Vite |
| 语言 | 原生 ESM JavaScript（无 TypeScript） |
| UI | 手写 DOM（无框架） |
| 渲染 | Canvas 2D |
| 依赖 | `polygon-clipping`（面布尔，`l0-geom/polygon`）· `simplify-js`（简化，`l0-geom/simplify`）· `clipper-lib`（偏移，`l0-geom/offset`，尚无调用方）· `rbush`（空间索引，`l0-spatial`） |
| 测试 | vitest |
| **禁用** | fabric / three / d3 / pixi / 任何 UI 框架 |

## 跑起来

```bash
npm install
npm run dev
```

浏览器打开终端输出的地址（默认 `http://localhost:5273`）。

- `?debug=1` —— 控制台打印 + 左上角 HUD（fps / 帧耗时 / draw call 数 / 样本来源）
- `?fixture=003-crossroad` —— 切换黄金样本（001–005，见 `tests/fixtures/`）
- `?fixture=road-lab` —— 九宫格全结构验收地图（先 `npm run lab` 生成）
- `?scale=400&at=8.2,4.9` —— 固定缩放（px/km）并把世界点放到屏幕中央，用于按缩放级别验收
- 滚轮以光标为锚点缩放；窗口 resize 保留当前缩放与中心

浏览器控制台里 `window.__neo` 可拿到 `project` / `backend` / `getScene()` / `stats()`。

> 沙箱/受限环境里 npm 起不来时：`npm install --cache .npm-cache --ignore-scripts`
> （esbuild 的 postinstall 需要 spawn，被拒时用 `--ignore-scripts`；平台二进制由 optionalDependency 提供）

## 测试与生成

```bash
npm test              # vitest run，当前 325 项（19 个文件）
npm run build         # vite build
npm run lab           # road-lab：生成 + 34 条断言（27 PASS / 0 FAIL / 7 PENDING）
npm run fixtures      # 生成 006/007 规模样本（0.1 MB / 0.8 MB）
node --max-old-space-size=4096 tests/fixtures/generate.mjs --only=008   # 200 万节点（123 MB，2 s）
node tools/make-road-lab.mjs --stress=50   # 压力版：I 区 ×50，约 1 万条路
```

**进度表**：[`docs/PROGRESS.md`](docs/PROGRESS.md)（波次 × l 层，todolist 形式）
**决策记录**：[`docs/决策记录.md`](docs/决策记录.md) · **计划漏洞清单**：[`docs/审计-计划漏洞清单.md`](docs/审计-计划漏洞清单.md)

## 计划

**开工前必读**：[`docs/neo-开工交接文档.md`](docs/neo-开工交接文档.md)

它包含：

- 第 0 章 · 六条工作规则（最高优先级）
- 第 1 章 · 造什么、三条硬约束、五条禁止
- 第 2 章 · 旧工程哪些能搬、哪些是反例、哪些被判定放弃
- 第 3 章 · 目录与依赖方向
- 第 4 章 · 核心契约（`Project` / `View` / `Scene` / `Command` / `Tool` / `Profile`）
- 第 5 章 · 移植清单
- 第 6 章 · 功能验收
- 第 7 章 · 性能设计（LOD / 位图金字塔）
- 第 8 章 · 执行顺序（波次 0 从这里开始）
- 第 9 章 · 工作协议
- 第 10 章 · 15 个已知的坑

进度：[`docs/PROGRESS.md`](docs/PROGRESS.md) · 改动报告：[`docs/changes/`](docs/changes/)
架构考古：[`docs/OFMP-架构解剖与复活评估.md`](docs/OFMP-架构解剖与复活评估.md)

## 下一步

按交接文档 **第 8 章 · 波次 1**（五条线并行，范围以 `docs/PROGRESS.md` 为准）：

```
A 算法  l0-geom/*              ← ✅ 7/7 完成
B 数据  l0-model / l0-spatial / l0-history   ← ✅ 6/6 完成（含 grid）
C 派生  l1-*                   ← 下一步（只要 types + A 线）
D 后端  l3-backend/svg         ← 只要 types（假 Scene）
E 交互  l4-hit / l4-tools / l5-commands      ← D7：不提前
```

报告：[A 线](docs/changes/2026-12-01-波次1-A线.md) · [A 线收尾](docs/changes/2026-12-01-波次1-A线-收尾.md) ·
[B 线](docs/changes/2026-12-01-波次1-B线.md)。
下一步是 **C 线**：`l1-lod/levels.js`（`pxPerNode` 判据 + 滞回）→ `l1-profile/section.js`（band 1/1/2/4）
→ `l1-derive` → `l1-style` → `l1-layout`。

## 目录

```
neo/
├── index.html
├── package.json
├── vite.config.js
├── styles/app.css
├── tools/make-road-lab.mjs   ← 全结构验收地图生成器 + 34 条断言
├── src/
│   ├── main.js               ← 装配（载入 → 迁移 → 假 Scene → 后端）
│   ├── debug.js              ← 规则 4 的统一调试开关
│   ├── l0-geom/              ← 7 个：vector / view / bezier / polyline / simplify / polygon / offset
│   ├── l0-model/
│   │   ├── schema.js         ← Project 定义 + migrate()（对外入口）
│   │   ├── normalize.js      ← stride / 区间样式 / id / extent / crs
│   │   ├── elements.js       ← 8 类要素字段归一化（样式取自 catalog）
│   │   ├── nodes.js          ← 节点增删反转拆分合并 + spans 跟随（D5）
│   │   ├── ids.js            ← id 生成（计数器不复位，坑 15）
│   │   └── catalog.js        ← 类别目录 32 类（道路 / 铁路 / 用地）
│   ├── l0-spatial/
│   │   ├── index.js          ← 空间索引（rbush 包装，全图查询）
│   │   └── grid.js           ← 均匀网格（局部查询 + 增量维护）
│   ├── l0-history/snapshot.js← 撤销快照（结构共享，D6）
│   ├── l2-scene/
│   │   ├── types.js          ← 契约（纯 JSDoc，零运行时代码）
│   │   └── fake-build.js     ← 临时假 Scene（波次 2 由 build.js 取代）
│   └── l3-backend/canvas.js  ← Canvas 2D 后端
├── tests/
│   ├── unit/                 ← 19 个测试文件 / 325 项
│   └── fixtures/             ← 001–005 黄金样本 + generate.mjs + generated/（不进仓库）
└── docs/
    ├── neo-开工交接文档.md
    ├── HANDOFF.md            ← 新对话入口
    ├── PROGRESS.md           ← 范围与进度的唯一口径
    └── changes/              ← 规则 1 的改动报告（含截图）
```
