# 进度表

> **怎么看**：一个「波次」= 交接文档第 8 章的一个阶段；每行末尾的 `l` = 这件事落在哪个层（代码目录）。
> 勾选只有三种：`- [x]` 完成（写完成日期）/ `- [ ]` 未开始 / `- [~]` 进行中。
>
> **当前结论（2026-12-05）**：波次 0 完成；A 6/6 · B 6/6 · C 10/10 · D 2/2 完成；
> **E 线 E-1…E-4.2 全部完工**（含四轮返修，口径 D24–D34）；
> **E-5 地块功能完工**（E-5.0–E-5.3 + 收尾 + 调试信息；存档 v7，D35 / D36 / D38），
> 第 2 轮验收的 12 条里**前 9 条已关闭**（组 0 / 组 1 / 组 2 完工，见「E-5 修复批」）。
> **下一步**：① **组 3**（B7 拆分两块独立 Region / B11 删点钳制手柄 + 改 D36；B6 用户说"等下"；
> B8 的伴随项按 D40 记一次口径）② 波次 2 合流（`build` + `cull` / `sort` / `decorate` + 接线）③ E-6。
> E-5.4（长任务）**挂起**，归 UI 第三档（D37.2）。
>
> **每批的过程与数字都在 `docs/changes/`，本文件只留范围与勾选**（D37.3）。

图例：`l0` 地基（几何/数据/空间/历史）· `l1` 派生（LOD/断面/端帽/宽度/标注）· `l2` 场景 · `l3` 画布后端 · `l4` 工具与命中 · `l5` 命令与状态 · `l6` 界面

---

## 波次 0 · 地基（3–5 天）— ✅ 全部完成

### 骨架与契约

- [x] 目录骨架 + `package.json` + `vite.config.js` + `styles/app.css` · 装配 · 2026-12-01
- [x] `src/debug.js` 统一调试开关（`?debug=1` / `localStorage.neoDebug`）+ 统计器 · 基础设施 · 2026-12-01
- [x] `src/l2-scene/types.js` 契约冻结（Project / View / Scene / DrawItem / Command / Tool，纯 JSDoc） · **l2** · 2026-12-01
  - 2026-12-02 决策 D12：`Profile` / `Band` / `ProfileSide` 删除，新增 `Lanes` / `RoadAttach` / `AttachEnd`
- [x] `src/l0-model/schema.js` + `normalize.js` + `elements.js`：`createEmptyProject` / `validate` / `migrate`（v1/v2→v3）/ `projectStats` · **l0-model** · 2026-12-01
- [x] `src/l0-geom/vector.js`：1mm 量化、向量、包围盒、单位换算、比例尺刻度 · **l0-geom** · 2026-12-01
- [x] `src/l3-backend/canvas.js`：Scene → Canvas 2D，draw call / 帧耗时 / fps · **l3-backend** · 2026-12-01
- [x] `src/l2-scene/fake-build.js` 临时假 Scene（波次 2 由 `build.js` 取代） · l2 · 2026-12-01
- [x] `src/main.js` 装配（载入 → 迁移 → 假 Scene → 后端；滚轮缩放；`?fixture` / `?scale` / `?at`；HUD） · 装配 · 2026-12-01

### 黄金样本（8 个）

- [x] `001-empty.json` 空地图 · fixtures · 2026-12-01
- [x] `002-single-road.json` 一条三点直线 · fixtures · 2026-12-01
- [x] `003-crossroad.json` 十字路口共享节点 · fixtures · 2026-12-01
- [x] `004-roundabout.json` 环岛 + 4 接入 · fixtures · 2026-12-01
- [x] `005-bridge-over-road.json` 桥跨地面路 · fixtures · 2026-12-01
- [x] `006-dense-1k.json` 100 路 / 1,000 节点（生成，0.1 MB） · fixtures · 2026-12-01
- [x] `007-dense-10k.json` 1,000 路 / 10,000 节点（生成，0.8 MB） · fixtures · 2026-12-01
- [x] `008-full-2m.json` 40,000 路 / **2,000,000 节点**（生成，123 MB，2.0 s） · fixtures · 2026-12-01

### road-lab 全结构验收地图（第 8 章"必做，优先级高于 8 个样本"）

- [x] `tools/road-lab-zones.mjs` 九宫格数据（A 直线 / B 曲线 / C 弧线 / D 交汇 / E 断面 / F 立交 / G 分支 / H 端点 / I 混合） · tools · 2026-12-01
- [x] `tools/make-road-lab.mjs` 34 条断言 + CLI（`npm run lab`、`--stress=50`） · tools · 2026-12-01
- [x] 断言跑通：**27 PASS / 0 FAIL / 7 PENDING**（PENDING 全部依赖波次 1） · tools · 2026-12-01
- [x] F 区跨层覆盖（桥整条盖住地面路，含描边）+ G 区匝道配色跟随主路 · l2 · 2026-12-01

### 决策与文档（波次 0 的附属产物）

- [x] `docs/决策记录.md` D1–D7（版本号 / band 口径 / 放弃真圆弧 / 宽度模型 / 段级 level / 撤销 / 选择工具优先） · docs · 2026-12-01
- [x] `docs/审计-计划漏洞清单.md` 16 条（A1–A5 / B1–B6 / C1–C5） · docs · 2026-12-01
- [x] `docs/changes/` 三份改动报告 + 截图 · docs · 2026-12-01
- [x] 交接文档冲突段落就地加注「⚠ 决策 Dx」（4.7.2 / 4.7.3 / 6.5.1 / 2.4.6 ➕1 / 8 章 C·E 区） · docs · 2026-12-01

### 波次 0 验收数字（2026-12-01）

| 指标 | 实测 | 门槛 |
|---|---|---|
| 单元测试 | **124 passed / 7 files / 2.0 s** | 全绿 |
| `vite build` | 11 modules / 27.9 kB（gzip 10.6 kB） | 无警告 |
| road-lab 断言 | 27 PASS / 0 FAIL / 7 PENDING | 0 FAIL |
| 10,000 节点载入 | build 5.2 ms + migrate 8.8 ms | 第 11.2 节：10 万节点 ≤2 s |
| **200 万节点载入** | read 0.28 s + parse 0.77 s + migrate 0.29 s = **1.34 s**，堆 **367 MB** | 第 1.2 节：200 万可载入 |
| 2000 条路的绘制单元 | 4,000 个（假 ctx 17 ms） | 真实 fps 待波次 2 |

---

## 波次 1 · 五条线并行 — 进行中（A 线 6/6、B 线 6/6、C 线 10/10、D 线 2/2；E 线 E-1…E-5 完工）

> **口径以本文件为准**（用户 2026-12-01 明确：`HANDOFF.md` 可能有错）。A 线 = 下面 6 项，已全部完成。

开工条件：`types.js` 已冻结 ✅；各线之间无依赖。

**五条线各管什么、各自依赖谁**（B 线 ≠ “数据 + 派生”，C 线只管 `l1-*`）：

| 线 | 目录 / 模块 | 管什么 | 开工条件 |
|---|---|---|---|
| **A 算法** | `l0-geom/*`（7 文件） | 纯几何：坐标 / 相机 / 贝塞尔 / 折线 / 简化 / 面布尔 / 偏移 | 无依赖 |
| **B 数据** | `l0-model/`（`nodes` / `ids` / `catalog`）+ `l0-spatial/`（`bvh` / `grid`）+ `l0-history/`（`snapshot`） | **数据的读写与索引**：节点增删反转（含 spans 实时跟随）、id 生成、类别目录、空间索引、撤销快照。**不派生任何绘制用数据** | 只要 A 线（`splitAt`；`rbush` 包装） |
| **C 派生** | `l1-lod/` `l1-profile/` `l1-derive/` `l1-style/` `l1-layout/` | 从 `Project` 派生**绘制用**数据：LOD 分级、车道展开、端帽、重叠、样式解析、宽度、文字排布 | 只要 `types.js` + A 线（展平/简化/弧长） |
| **D 后端** | `l3-backend/svg` / `bitmap` | 输出：线描 SVG、位图金字塔 | 只要 `types`（假 Scene） |
| **E 交互** | `l4-hit` / `l4-tools` / `l5-commands` / `l5-store` / `l6-ui` | 命中、工具、命令、状态、界面（**按 D7：不提前**） | 只要 `types`（假 Scene）+ A 线（最近点） |

> 所以「B 和 C 是不是同一条线」的答案是**不是**：B 是**数据层**（改数据、查数据），C 是**派生层**（读数据、算绘制）。
> 依赖方向也是 `C → A`、`B → A`，B 与 C 之间**没有依赖**（C 只认 `Project` 与 `types`），所以两条线可以并行。

### A 算法线 · `l0-geom` ✅ 6/6

- [x] `view.js` 相机（世界↔屏幕、以光标缩放、rebase、视野包围盒、适配包围盒、resize 保中心；数学照旧 `Camera.js`，277 行） · **l0-geom** · 2026-12-01
- [x] `bezier.js` 贝塞尔（段几何 599 行：段取用 / 求值 / de Casteljau 分割 / 弧长 / 最近点 / 展平 / 包围盒） · **l0-geom** · 2026-12-01
- [x] `polyline.js` 折线（长度 / 采样 / 包围盒 / 最近点 / Liang-Barsky 多 run 裁剪，279 行） · **l0-geom** · 2026-12-01
- [x] `simplify.js` 折线简化（**用 simplify-js 包装**，不手写 DP；+ 闭合环 / stride 7 保 z / 分块防炸栈，168 行） · **l0-geom** · 2026-12-01
- [x] `offset.js` 偏移（**用 clipper-lib 包装**：闭合环外扩/内缩 + 开放路径描边成路面多边形，224 行；目前无调用方，接线时建议动态 import 控体积） · **l0-geom** · 2026-12-01
- [x] `polygon.js` 面布尔（**用 polygon-clipping 默认导入**，坑 13）+ **块/洞对齐（审计 C3 的候选实现，决策 D9 暂缓、等区域命令开工再定）**，440 行 · **l0-geom** · 2026-12-01

**A 线验收数字（2026-12-01）**

| 指标 | 实测 | 门槛 |
|---|---|---|
| 单元测试 | **252 passed / 13 files**（原 124 + 新增 128） | 全绿 |
| 新增测试 | bezier 32 / polyline 22 / simplify 15 / view 20 / polygon 22 / offset 17 | 每文件独立可跑 |
| 单文件行数 | view 277 / bezier 599 / polyline 279 / simplify 168 / polygon 440 / offset 224 | ≤600 |
| 弧长相对误差（4 类曲线，对照 100 万段弦长） | 1.9e-12 – 1.1e-8 | ≤ 1mm（坐标精度） |
| 展平实测偏差 / 容差 | 0.31 – 0.74 倍（保守） | ≤1 |
| 2000 节点路：弧长 / 弧长中点 / 最近点 / 包围盒 | 7.6 / 7.2 / 6.7 / 1.3 ms | 非每帧（需缓存） |
| 简化 20 万点（容差 10 m） | 99 点 / 51 ms；分块后 20 万点锯齿不炸栈 | 不崩 |
| 面布尔（2×2000 顶点圆并） | 31 ms，面积误差 <1e-5（对照解析值） | 命令级操作 |
| 描边路面（2000 节点缓弯路，半宽 5 m） | 5.9 ms，面积与 2×半宽×长度一致（差 0.000%） | 命令级/建场景 |
| 相机变换 | worldToScreen 0.02 µs / 以光标缩放 0.09 µs | 每帧可用 |
| `vite build` / road-lab | 11 modules 27.93 kB、无警告 / 27 PASS · 0 FAIL · 7 PENDING | 0 FAIL |

**新依赖**（都在 PROGRESS 的指定范围内）：`simplify-js@1.2.4`（BSD-2）· `clipper-lib@6.4.2`（Boost 许可）。
打包体积（esbuild --minify 量的）：`view.js` 2.5 kB / gzip 0.9；`polygon.js` 33.4 kB / gzip 11.2；
`offset.js` 129.7 kB / gzip 36.1（clipper-lib 占大头 —— 它目前没有调用方，接线时按需动态 import）。

### B 数据线 · `l0-model` / `l0-spatial` / `l0-history` ✅ 6/6

- [x] `nodes.js` 节点原语（读写 / 插入（de Casteljau 分割）/ 删除 / 反转 / 拆分 / 合并 + **spans 实时跟随**（D5，插入边界按 D11），389 行） · **l0-model** · 2026-12-01
- [x] `ids.js` id 生成（计数器**不复位**、O(1)、跳过已占用号，146 行） · **l0-model** · 2026-12-01
- [x] `catalog.js` 类别目录 **32 类**（14 道路 / 3 铁路 / 3 基础用地 / 12 特殊用地；`elements.js` 改为调用它，150 行） · **l0-model** · 2026-12-01
- [x] `spatial/index.js` 空间索引（**rbush 包装**：批量载入 / 矩形与点查询 / 增删 / 候选去重，191 行） · **l0-spatial** · 2026-12-01
- [x] `spatial/grid.js` 均匀网格（**局部查询 + 增量维护**：点/矩形查询、同 id 更新、oversized 兜底，228 行） · **l0-spatial** · 2026-12-01
- [x] `history/snapshot.js` 结构共享快照（撤销/重做、100 步 + 256 MB 上限，185 行） · **l0-history** · 2026-12-01
- [x] **D10 · B1**：`normalizeCrs` 强制 `scale = 1`（1 行 + 1 条 `schema.test.js` 断言） · l0-model · 2026-12-01

**B 线验收数字（2026-12-01）**

| 指标 | 实测 | 门槛 |
|---|---|---|
| 单元测试 | **325 passed / 19 files**（A 线 252 + B 线新增 73） | 全绿 |
| 新增测试 | nodes 20 / ids 10 / catalog 10 / spatial 10 / grid 12 / snapshot 10 + schema 1 | 每文件独立可跑 |
| 单文件行数 | nodes 389 / catalog 150 / ids 146 / spatial 191 / grid 228 / snapshot 185 | ≤600 |
| rbush 建索引（road-lab 201 条） | **190 µs**；矩形查询 **1.6 µs** | 命中 ≤1 ms |
| 网格（默认 100 m 格，201 条 → 3160 格） | 建网格 **1.15 ms**；点查询 **0.29 µs**；0.2 km 局部矩形 **0.75 µs**；全图矩形 167 µs（**全图用 rbush**） | 局部查询 |
| 节点操作（2000 节点路） | 插入 66 µs / 精确插入 58 µs / 删除 37 µs / 反转 55 µs | 命令级 |
| id 生成 | **0.3 µs/次**（10 万次 25 ms） | 交互级 |
| 撤销快照（1 万节点工程） | push 118 µs；100 步后 undo+redo 各 50 步 **0.45 ms** | 交互级 |
| 快照内存估算 | 1 万节点 ≈ 0.56 MB/步，100 步 ≈ 56 MB（保守上界） | ≤256 MB |
| `vite build` / road-lab | 18 modules / 30.03 kB（gzip 11.38）、无警告 / 27 PASS · 0 FAIL · 7 PENDING | 0 FAIL |

### C 派生线 · `l1-*`

> **⚠ 2026-12-02 口径变更（决策 D12）**：C 线前两项从「`profile` 断面 / band 展开」改成
> 「`lanes` 车道参数 / 两条车行道的绘制规格」。D2 的 band 模型作废。

- [x] `l1-lod/levels.js` LOD 分级（pxPerNode 判据 + ±20% 滞回，坑 1；86 行） · **l1-lod** · 2026-12-02
- [x] `l1-lod/pick.js` 选级（跨帧滞回 + 路长缓存 + 场景级 = 多数路；112 行） · **l1-lod** · 2026-12-02
- [x] `l1-profile/lanes.js` **车道参数解析**（`lanes` 校验 / 逐分量钳制 / 告警码 / `suggestLanes` / `classifyTransition`，107 行） · **l1-profile** · 2026-12-02
- [x] `l1-profile/section.js` **绘制规格**（`expandSection` / `sectionOf` / `attachOffset` / `sectionSteps` 变宽分段 / `shiftPath`，219 行） · **l1-profile** · 2026-12-02
- [x] `l1-derive/caps.js` 端帽压制（坑 7：共享节点 → butt、断头 → round；132 行） · **l1-derive** · 2026-12-02
- [x] `l1-derive/overlap.js` 重叠区求交（坑 9：上层 casing ∩ 下层路面，`strokePath` + polygon-clipping；167 行） · **l1-derive** · 2026-12-02
- [x] `l1-style/resolve.js` 样式解析（styleRanges 后者优先 / lanes 部分覆盖 / selected 透传；167 行） · **l1-style** · 2026-12-02
- [x] `l1-style/width.js` **宽度与 edge 钳制**（决策 D4：`w × (缩放/0.2)^0.5` 钳 0.6–64 px；`scaledSectionWidths` **逐分量**折算，137 行） · **l1-style** · 2026-12-02
- [x] `l1-layout/text.js` 文字测量与碰撞（可注入测器 / 逐字步进 / 沿路足迹 + SAT；296 行） · **l1-layout** · 2026-12-02
- [x] `l1-layout/road-label.js` 路名（D13：沿可见段重采样 + 重复 / 中点兜底 / `labelRoadId`；396 行） · **l1-layout** · 2026-12-02

**C 线验收数字（2026-12-02，10/10）**

| 指标 | 实测 | 门槛 |
|---|---|---|
| 单元测试 | **510 passed / 30 files**（原 414 + 新增 96） | 全绿 |
| 新增测试 | text 19 / road-label 18 / caps 11 / overlap 9 / levels 13 / pick 10 / resolve 15（+ canvas textPath 1） | 每文件独立可跑 |
| 单文件行数 | text 296 / road-label 396 / caps 132 / overlap 183 / levels 86 / pick 112 / resolve 167 / text-path 138 / canvas 495 | ≤600 |
| road-lab 断言 | **35 PASS / 0 FAIL / 2 PENDING**（D 端帽、F 跨层求交由真实实现接管；剩 B simplify、H 合并命令） | 0 FAIL |
| 长路标签（D13） | 40 km @20%：3 个标签；整条路中点 20 km = 4000 px，在屏幕外仍每屏有名字 | 不依赖可见中点 |
| 跨层重叠（坑 9） | 桥∩地面 **3.20e-3 km²**、地面∩隧道 **3.60e-3 km²**（@20%，与解析值 0.08×0.04 / 0.06×0.06 一致） | 面积对得上 |
| 出图 | `docs/changes/images/d13-label-proof.png`（长路重复 / 40 km 远端 / 左向+折角+短路 / S 弯逐字） | 肉眼可验 |

**C 线复查（2026-12-02）**

- [x] `l1-derive/overlap.js` 粗筛余量从固定 0.05 km 改成**按各自半宽**（低缩放平行路漏判；新增 1 条测试） · l1-derive · 2026-12-02
- [x] `l1-layout/road-label.js` 补闭合环测试（1×1 km 环 @100%：多标签、key 不重复、几何不出环） · l1-layout · 2026-12-02

**C 线追加（D14 / D15，复查后记下，未实现）**

- [ ] `l1-derive/junction.js` 路口面（同 level 共享节点 / 四档取色 / 4 段层序；见 D15） · l1-derive
- [ ] 端帽按端拆 item（共享节点 butt、自由端 round；见 D15） · l2-scene/build（波次 2）
- [ ] 交叉不插点、连接插点 + provenance + heal（见 D14） · l5-commands（E 线）

### D 后端线 · `l3-backend` ✅ 2/2

- [x] `svg.js` 线描 SVG 导出（`sceneToSvg` / `createSvgBackend`；路径串生成、分组、evenodd 洞；文字 `<textPath>` 按 D16；导出范围 = 当前视口，见 D17） · **l3-backend** · 2026-12-03
- [x] `bitmap.js` 位图金字塔（`pyramidViews` / `createBitmapPyramid` / `pickLevel` / `blitLevel` / `drawPyramid`；L4 预渲染 2048²，D17 选级"只缩小不放大"） · **l3-backend** · 2026-12-03

**D 线验收数字（2026-12-03，2/2）**

| 指标 | 实测 | 门槛 |
|---|---|---|
| 单元测试 | **572 passed / 32 files**（原 510 + 新增 svg 39 / bitmap 23） | 全绿 |
| 单文件行数 | svg 538 / bitmap 267 | ≤600 |
| **几何项像素 diff**（同一 Scene，Canvas vs SVG） | 差异 137 / 154,000（0.089%），**超阈值(Δ>8) 0**，最大通道差 6（抗锯齿） | 超阈值 0 |
| 含文字整体 diff | 3,220 / 154,000（2.09%），全在字形边缘 | D16 允许 |
| SVG 产出 | 7 组 / 13 路径 / 3 段 textPath（11 字）/ **3.9 kB** / 2.1 ms | — |
| 位图金字塔 | 5 档 2048→128（2.79 M px ≈ 11 MB）；建塔 **103 ms**（build 35 + render 68） | — |
| 每帧主线程 | 矢量直绘 **12.63 ms**（4,162 item）vs 贴图 **0.010 ms** ≈ **1,260×** | — |
| road-lab / build | 35 PASS · 0 FAIL · 2 PENDING / 19 modules 39.45 kB、无警告（D 线未被 import，体积不变） | 0 FAIL |

出图：`tools/svg-proof.html` → `docs/changes/images/d-svg-proof.png`（两后端并排 + 像素 diff + 2× 放大 + 源码）；
`tools/bitmap-proof.html` → `docs/changes/images/d-bitmap-proof.png`（五档原始像素 + 选级表 + 跨缩放扫掠 + 每帧成本）。

### E 交互线 · `l4-*` / `l5-*` / `l6-ui`（**下一个对话从这里开始**）

> **⚠ 2026-12-03 已冻结操作层规范**：[`操作层规范.md`](操作层规范.md) + 决策 **D18**（选择/拖动/框选/精细/过滤器）、
> **D19**（圆模式 + 道路专项砍项）。E 线**照规范实现**，没有写到的交互 = 没有这个功能。
>
> **子批（按交付里程碑，不按目录顺序）**
>
> | 批 | 内容 | 里程碑 |
> |---|---|---|
> | E-1 | ✅ 选择纯函数：命中（`l4-hit/index.js` + 私有 `geometry.js`）+ 地址/运算/规范化（`l4-hit/selection.js`） | 可完全单测，无 UI（2026-12-03 完成） |
> | E-2 | ✅ `l5-store`：状态 + 事件 + 撤销（拖拽 = 一次事务）+ 过滤器状态 | 撤销能跑（2026-12-03 完成） |
> | E-3 | ✅ `l4-tools/select` + `l5-commands/common` + `l6-ui/{bus,toolbar,statusbar,input}` + `main.js` 接线 | **能选中、能拖、能撤销、能缩放**（2026-12-03 完成，CDP 端到端验证） |
> | E-4 | ✅ `l4-tools/pen`（吸附 + 圆模式）+ `node-edit` + `l5-commands/road`（拆分/合并/反转/简化）+ 契约 **v5 junctions**（D20） | **能画一条路、能改它的点和手柄**（2026-12-03 完成，CDP 端到端验证） |
> | E-4.1 | ✅ **全部完工**（2026-12-05 用户确认）：选择内置节点、段/区域平移、吸附、弧把手接管、360 独立、简化贝塞尔、虚拟节点（D21）、X/Z + `Project.pins` v6（D22）；初版验收 19/31 的缺口已由 E-4.2 四轮返修逐条关闭 | [清单](changes/2026-12-03-E线-E4.1-Bug清单与规范修订.md) / [实现报告](changes/2026-12-03-E线-E4.1-实现.md) / [验收反馈](changes/2026-12-03-E线-E4.1-验收反馈.md) |
> | E-4.2 | ✅ **四轮返修全部关闭**（D24–D34）：A2 / A5 / B4 / C1 / 闭合路 / P2–P5 / B1 段拖动 / C7 圆模式 / C8 简化 / B-3 删错点 / 拆分与合并保外观；活跃 bug **0 条** | CDP 52 PASS / 0 FAIL |
> | E-5 | ◐ **功能完工 + 修复批 9/12**：E-5.0–E-5.3 + 收尾（D36/D38）+ 地块调试信息已完成；第 2 轮验收（`E5-B1…B12`，见 [活跃Bug清单](活跃Bug清单.md)）**组 0 / 组 1 / 组 2 已关闭 9 条**（含 D46 命中口径、D47 曲线口径、**D48/D49 入口合法化**）；剩 B7 / B11（组 3）与 B6、B8 伴随项 | **能画地块、并入、`Alt` 挖洞、圆模式、改子级/点型/手柄；非法形状提交时自动拆块、洞反转的填充点得中**；拆分（两块独立 Region）与删点钳制手柄待组 3 |
> | E-6 | `l4-tools/{box-select,rail,poi,text,measure}` + `l6-ui/panels` | 功能齐 |
> | E-7 | 连接/断开 + heal（D14，依赖 provenance 形状）+ 收尾 | 修路的"接头"闭环 |
>
> **D14 / D20 / D21 / D22 / D23 已定**：`Project.junctions` + 存档 **v5**，形状 `{id, level, members[{road,node}], inserted[{road,node,t}]}`；
> 合并 id 沿用 **D19**（数字小的胜）。E-4 已按此实现（插点/拆分/合并/反转都同步下标）；E-7 的 heal 按 `inserted.t` 反算原曲线。
> E-4.1 的工具/拖动/弧/简化/虚拟节点口径见 **D21**，`X`/`Z` + `Project.pins` **v6** 见 **D22**，实现期六条口径见 **D23**。

**E-1 / E-2 / E-3 / E-4 / E-4.1 实测（2026-12-03）**

| 项 | 数字 |
|---|---|
| 测试 | 46 files / **819 passed**（E-1 59 · E-2 26 · E-3 47 · E-4 69；**E-4.1 +46**：node-edit +11（重写为 24）/ virtual +17（新）/ pins +9（新）/ pen +7 / road-commands +2） |
| 单文件行数（E-4.1 后） | 本轮最大 `l5-commands/road` 544 · `l4-tools/pen` 522 · `l4-tools/node-edit` 503（全库最大 `l0-geom/bezier` 599；无文件 >600） |
| 命中成本（`road-lab` 200 路 / 416 节点） | 要素级 **0.21 ms** · 子级 0.15 ms（+虚拟节点求交） · 框选全视口 0.16 ms |
| 命中成本（`007-dense-10k` 1000 路 / 10k 节点） | 要素级 **0.93 ms** · 子级 1.61 ms · 框选 1.19 ms |
| 事务 | 拖动中 N 次 `dispatch` → 历史 **1 步**；`undo` 一次回到拖动前（同一 `Project` 对象） |
| 过滤器粘住 | 关掉「区域」→ 写 `neo.filters.v1` → 新 store 读回同一状态（不进存档） |
| **E-3 端到端（CDP 真浏览器）** | 点选 `road_e` → 拖 40 px **0.525 km**（1 步历史）→ Ctrl+Z 回原地 → Ctrl 框选 **5 条** → 滚轮 76.1→109.1 px/km → Esc 清空；**0 报错** |
| **E-4 端到端（CDP 真浏览器）** | 钢笔 3 点 + Enter → 新路 **1 步**；第 3 点吸附到桥段 → 目标路插点 + junction；右键+Shift 插点 3→4 点；Ctrl+Z×2 回到 2 条路；**0 报错** |
| **E-4.1 端到端（CDP 真浏览器，`tools/e2e-e4-1.mjs`）** | **17 PASS / 0 FAIL**：工具表只有 select/pen → 点选/子级/拖节点（1 步）/Ctrl+Z → 右键菜单 3 项 + 添加节点（无零长段）→ 钢笔拖动出对称手柄 → 画交叉路、交点命中 `virtual` → `X` 写 pin → `Z` 精确还原；**0 未捕获异常** |
| build | 63 modules / **165.69 kB**（gzip 57.91；E-1/E-2 时 19 / 39.45 kB；E-3 44 / 98.12 kB；E-4 58 / 133.08 kB） |

> 命中是"逐条全量扫"的成本，按下/抬起可接受；**hover 高亮或 10 万要素**要先接 `l0-spatial` 预筛（波次 2），
> `hitTest` / `boxTest` 已留 `options.index` / `options.order` 口子。

- [x] `l4-hit/index.js` 命中（要素级：图标/文字 → 线 → 面 = 绘制逆序；子级：手柄 5 → 节点 6 → 段半宽+2 → 环边 6 → 面；evenodd 洞；锁定/隐藏/过滤器计数）+ 私有 `geometry.js` · l4-hit · 2026-12-03
- [x] `l4-hit/selection.js` 地址 `format/parse` + 四种集合运算 + 单击/框选结算 + 粒度升降 + 规范化 · l4-hit · 2026-12-03
- [x] `l4-tools/index.js` 工具注册与切换（只转发给当前工具；切换先 `deactivate` 自清；`list()` 给验收用） · l4-tools · 2026-12-03
- [x] `l4-tools/select.js` **选择工具**（4 px / 单击三档 / 再点进子级 / 拖动事务 / Shift 精细 / Ctrl 15° / 框选 / Esc 回滚） · l4-tools · 2026-12-03
- [x] `l4-tools/{select-move,select-drag,select-actions,snap}.js` 拖动计划 / 位移·吸附·合并·拆解 / `Delete`·`X`·`Z` / 共用吸附求值（E-4.1 拆分件） · l4-tools · 2026-12-03
- [x] `l4-tools/box-select.js` 框选（`Ctrl` 入口、4 px 优先级、上限 2000、粒度复位） · l4-tools · 2026-12-03
- [x] `l4-tools/assumed-decorate.js` 选中高亮 / 框选预览 / 多选手柄 / 吸附与虚拟节点标记（**临时**，波次 2 由 `l2-scene/decorate.js` 取代） · l4-tools · 2026-12-03
- [x] `l4-tools/{pen,pen-arc,pen-draft}.js` 钢笔（草稿栈 / 吸附 12px / 点击拖动出曲线 / 圆模式 R·Ctrl·360° / 续绘·合并·闭合 §9–§10；E-4.1 拆分件） · l4-tools · 2026-12-03
- [x] `l4-tools/node-edit.js` **选择工具内部控制器**（手柄 / 右键插删点·菜单 / `C`·`S` / 右键+左键切点型 §6.5–6.7；不再是独立工具） · l4-tools · 2026-12-03
- [x] `l4-tools/region.js` 地块工具（恒闭合 / 两个模式 / 画笔类型 / 圆模式 / 草稿栈）+ `l4-tools/draft-kernel.js`（与钢笔共用的绘制内核）+ `l4-tools/region-snap.js`（只吸本块环边） · l4-tools · 2026-12-05
- [x] 地块**子级**：地址"环上的边"（`@k0h1s3`）+ 命中产边与手柄 + 框选落子级 + `Del` 删点·删边（删完清选区）+ 拖角·拖边 · l4-hit/l4-tools/l5-commands · 2026-12-05
- [x] `l4-tools/node-edit.js` 的**地块分支**（右键插点 / 简化 / `S`·`C` / 拖手柄 / 右键+`Alt` 删角；几何拾取拆到 `l4-tools/node-edit-region.js`） · l4-tools · 2026-12-05
- [x] **地块的调试信息**（D26 增补）：画布上每个地块 / 每条环 / **每个角 / 每条边**（`#i`·`h0#i`·`k1#i` / `s{i}`·`h0s{i}`·`k1s{i}`）+ 面板「地块」段（每块 + 每条环节点数）+ `__neo.debug().regions[].rings`（环地址 / 逐点坐标 / 逐边地址）；顺带修掉"悬停命中永不生效" · l4-tools/l6-ui/l4-hit · 2026-12-05
- [~] **E-5 第 2 轮验收 11 条 + 追加 B12**（`E5-B1…B12`）—— 见 [验收反馈](changes/2026-12-05-E线-E5-验收反馈.md)：
      **组 0 / 组 1 / 组 2 已关闭 9 条**（B1 / B2 / B3 / B4 / B5 / B8 的预览口径 / B9 / B10 的曲线口径 + 合法化 / B12）；
      剩 **B7 / B11（组 3）** 与 **B6（用户"等下"）**、B8 的伴随项（D40 记一次口径） · l4-hit/l4-tools/l6-ui · 2026-12-05

#### E-5 修复批（11 条 + B12）· **顺序**（2026-12-05 定，口径见 **D45 / D48**）

> 口径已全部拍板：**不做 A（交点交互）**；非法形状**在提交时**合法化（检测 → 动态 `clipper-lib` 拆块 → 提示 + 可撤销）；
> **D48 追加**：合法化**挂到所有结构编辑提交**（拖角/拖边/拖手柄/删点/插点/点型/布尔/收尾），
> 且"洞反转出来的填充"在任何时候都必须**点得中**（B12，组 2.0 前置）。
> 按四组顺序做，每组做完跑一次全量验收（单测 + 两个 e2e + build）。

**组 0 · 纯 bug（先做，不动口径）—— ✅ 2026-12-05 完成（单测 1012、`e2e-e5-region` 38/0）**
- [x] `E5-B2` 光标/平移：`select.status()` 的 CSS 光标改名 `cursorCss`（屏幕点仍叫 `cursor` / `cursorScreen`）；`idleCursor()` 只认字符串；`pan` 在 `pointerup` 丢失时（window 捕获兜底 / `pointermove` 里 `buttons===0` 自愈 / 只有 1 或 0 号键才结束）· l6-ui/l4-tools · 2026-12-05
- [x] `E5-B9` 草稿闭合：点回起点（吸附 `start` 且 ≥3 点）→ `locked=true`、**不落重复点**、无橡皮筋、不再接受新点；右键 = 解锁（不再顺手删点）· l4-tools · 2026-12-05
- [x] `E5-B8` 模式：`Alt` 的 keydown/keyup 都同步 `lastModifiers` 并重画；**红 = 减（有目标时）、绿 = 加**（`#E5484D` / `#2E7D32`）；提交与预览同源 · l4-tools · 2026-12-05

**组 1 · 曲线口径（B1 / B3 / B4 / B5 / B10 的根）—— ✅ 2026-12-05 完成（单测 1024、`e2e-e5-region` 43/0、build 263.13 kB）**
- [x] 新模块 `l0-geom/region-curve.js`：`flattenCurvedRing`（逐段细分 + 每个采样点带 `{seg,t}` 溯源）/ `curveRegionSource` / `curveRingSource` / `mergeCurveSources` / `restoreCurveHandles`（**逐边**溯源 → de Casteljau 切出子曲线 → 新交点与老节点都保形）· l0-geom · 2026-12-05
      > 展平容差 = `CURVE_TOLERANCE` 1e-4 km（10 cm）；直线段只落端点、**手柄自指**（不把直线写成两个共线手柄）。
      > run 必须从"断开处"起扫（布尔输出的起点是任意的）—— 从任意点起扫会把同一条曲线劈成首尾两段、转角手柄被截短 1/4（实测抓到）。
- [x] 布尔改走曲线口径：`l5-commands/region.js · booleanRegion / booleanRegions` 用曲线源（目标 + 草稿一起溯源，草稿的曲线也能还原）；`l4-tools/region.js` 的并入/挖掉面积预览同源 · l5-commands/l4-tools · 2026-12-05
- [x] 命中改走曲线口径：`regionFillBlock` 在**屏幕空间**展平（0.25 px）、`featureHitsRect` 按世界展平（0.25/scale）；`polygon.js` 的弦版 `regionToGeometry / handleIndexFromRings / restoreHandles` 一并删除（不留两套口径）· l4-hit/l0-geom · 2026-12-05
- [x] **B1 的选定口径（D46）**：要素级"面内按展平曲线 + **环边 6px 也算命中**"，子级优先级 手柄 → 节点 → 边 → 面 · l4-hit · 2026-12-05
- [x] 验收：B4 鼓包点得中（真浏览器：曲线内/弦外/离边 25px 的点 → 选中）；B3 洞跨出主环后曲线右侧点得中；B5 删角后新段鼓包点得中；B10 面积守恒（`region_1` 交集包框：16.6204 → 16.6204，点数 4→4，`stats.curves=4`）· 2026-12-05

**组 2 · 合法化（B10 第二半 + B12 + "难以言状"形状）—— ✅ 2026-12-05 完成（单测 1060、`e2e-e5-region` 50/0、`e2e-e4-1` 52/0、build 277.85 kB + clipper 按需 chunk 99.91 kB）**

> **为什么做**：组 1 把"面"改成展平曲线后，画面（evenodd 贝塞尔）与命中/布尔同源；
> 但**非法形状**（自交 / 洞探出主环 / 副块穿越）仍然能落库 —— 拖洞拖成麻花时 outside 那段被 evenodd 填上，
> 既没有"合法块"的语义，也还点不中（B12）。组 2 把这类形状**在提交时**拆成合法块，并先补掉 B12。
> 口径落地与实测数字见 [`changes/2026-12-05-E线-E5-组2-合法化.md`](changes/2026-12-05-E线-E5-组2-合法化.md)、**D49**。

- [x] **组 2.0（前置）B12：洞反转出来的填充必须可选** —— `regionFillBlock` 同时记 `holeOwner`（包含该点的**洞**环所属块号）；`inside && block === -1` 时先取 `holeOwner`、没有才退到"离点最近的外环块号"（展平折线上的距离）· l4-hit · 2026-12-05
      单测：主环 + 探出的洞 → 探出段内部 `hitTest(...).hit` 是 `{type:'area', kind:'region'}`、`regionFillBlock` 返回 `0`（`@k0`）
- [x] **组 2.1** `l0-geom/region-legal.js`：`detectRegionIllegal(region)`（同步、零依赖）= 环自交（**展平曲线**上线段两两求交、跳过相邻段、命中早退）+ 洞越出所属块 / 洞×洞 + 副块穿越·重叠·圈洞；"块被盖住"按 **evenodd 层数**判 · l0-geom · 2026-12-05
- [x] **组 2.2** 同模块 `legalizeRegion(region)`（异步）：先按 D47 展平 → `Clipper.SimplifyPolygons(paths, pftEvenOdd)` → 扁平 `Paths` 按**嵌套层数**拼回 `MultiPolygon` → `geometryToParts` → `restoreCurveHandles` → 剔碎屑 → **面积接受判据**（扫描线 evenodd 面积差 ≤2%，超过就整块不动）；`await import('clipper-lib')` + 模块级缓存 · l0-geom · 2026-12-05
- [x] **组 2.3** 落库通道：`l5-commands/region.js · replaceRegionParts`（**同步纯函数、1 步**；没给的 `pieces`/`holes` 删掉）· l5-commands · 2026-12-05
- [x] **组 2.4** 挂载（D48 拍板 1）：`l5-commands/region-settle.js · withRegionSettle` 在**装配层**拦 `dispatch` / `commitTransaction`（逐个工具挂必然漏；事务中不拆块；期间项目又变了就重排，最多 3 次）；工具侧只保留**布尔前的闸门**（`region.js · repairGate`，放在算相交面积之前）+ 状态栏一句话提示 · l5-commands/l4-tools/l6-ui · 2026-12-05
- [x] **组 2.5 验收门**：蝴蝶结 → **2 块 3+3 点、面积 2.000 守恒、在交点相接**；洞探出主环 → 面积 11.99→12.00、缺口 + 真洞、探出段不丢；洞整体拖出去 → 副块 `k1`、面积 20 守恒；**拖手柄拖成自交** → 拆完 4 点仍有 4 个曲线手柄；`Ctrl+Z` 两次回到操作前；`e2e-e5-region` **+7 条**（含 B12 真浏览器点中、闸门）；体积：合法路径**没有 clipper 请求**、主包 277.85 kB（+14.72 kB 全是新代码）、clipper 单独 chunk 99.91 kB · 全部 · 2026-12-05

**组 3 · 交互补全（口径已定）**
- [ ] `E5-B7` 拆分：地块连续环边 → **两个独立 Region**（原 id/名给"含原主环起点"那块；新块新 id；洞/副块按代表点归属；不连续 / 全选拒绝；`Ctrl+Z` 一步）
- [ ] `E5-B11` 删点反转：新段会反向/打结时**钳制**两侧手柄（判据：控制多边形自交或切线掉头）—— **同时改 D36 的口径说明**
- [ ] `E5-B6`：用户说"等下"，保持 6 px

**验收门（每组都过）**：`npx vitest run` 全绿（当前 **1060**） · `e2e-e5-region` **50/0**（要覆盖 B2/B8/B9/B10/B12；B11/B7 等组 3 落地后再加）· `e2e-e4-1` **52/0** · `vite build` 主包不因 clipper 变大（合法路径不得出现 clipper chunk）

- [ ] **E-5.4** 长任务：布尔 / 简化 / 框选的进度与取消（状态栏内联 + `Esc`） · l4-tools/l6-ui · **挂起 → UI 第三档（D37.2）**
- [x] `l5-commands/region.js` 地块命令（新建 / 并入 / 差集 / 交集 / 多选布尔 / 删环 / 删点·删边 / 简化 / 插点 / 手柄 / 点型；同类型守卫、空结果删块、`holes` 对齐） · l5-commands · 2026-12-05
- [x] **存档 v7**：地块 JSON 只认 `type`（删 `preset/z/typeIndex/closed/stroke`）+ `migrate` 拒绝 v≤6 + 样本/测试/生成器全部升版 · l0-model · 2026-12-05
- [x] `l0-geom/polygon.js` 环编辑与手柄回溯（`removeRingPoints` / `handleIndexFromRings` / `restoreHandles`）· l0-geom · 2026-12-05
- [x] **地块简化按 D36 落地**：删 `simplifyRegionRing` / `simplifyKeptIndices`，菜单「简化」= `removeRegionPoints(id, target, [index])`（一次一个、不看误差）· l0-geom/l5-commands · 2026-12-05
- [x] **地块包围盒改成控制点凸包**（`worldBBoxOf`）：外凸手柄原先落在盒外 64px、粗筛 6px 抓不到（端到端抓到的真 bug） · l4-hit · 2026-12-05
- [x] **框选取消上限**（删 `BOX_SELECT_LIMIT` 与拒绝分支、`normalizeSelection` 改 Map 索引） · l4-hit/l4-tools · 2026-12-05
- [x] `l4-tools/region.js` 的子级**收尾**：`node-edit` 分支（插点 / 简化 / 点型 / 手柄 / 右键+`Alt` 删角）—— 见上面那条 · l4-tools + l4-hit · 2026-12-05
- [ ] `l4-tools/rail.js` 铁路 · l4-tools
- [ ] `l4-tools/poi.js` POI · l4-tools
- [ ] `l4-tools/text.js` 文字注记 · l4-tools
- [ ] `l4-tools/measure.js` 测量 · l4-tools
- [ ] `l5-commands/index.js` 命令总线（纯函数换新对象） · l5-commands
- [x] `l5-commands/common.js` 通用命令（移动要素 / 移动节点 / 删除；锁定跳过、结构共享） · l5-commands · 2026-12-03
- [x] `l5-commands/road.js` 道路命令（拆分 / 合并 / 反转 / 简化）；草稿提交拆到 `road-draft.js`（E-4.1） · l5-commands · 2026-12-03
- [x] `l5-commands/{ranges,junction,road-nodes,road-delete,pins,virtual,road-draft}.js` 区间映射（§10.6 唯一一份）/ junction 下标同步（D20）/ 点级编辑 / §10.0 连通分量删除 / pin 下标同步（D22）/ `X`·`Z` / 草稿落库 · l5-commands · 2026-12-03
- [x] `l5-commands/region.js` 的**子级编辑接线**（命令已有；工具层的边条目 + `Del` / 拖动已在 E-5.3 接上） · l5-commands · 2026-12-05
- [ ] `l5-commands/rail.js` 铁路命令 · l5-commands
- [x] `l5-store/index.js` 状态中心（`project` 唯一持有者，B6）+ 事务（拖拽 = 1 步）+ 撤销/重做 + 过滤器二级粘住 + 吸附开关；**自动保存 ❌** 按规范 §0.6 不在本批 · l5-store · 2026-12-03
- [x] `l6-ui/bus.js` 事件总线（`state` / `action` 两个临时频道） · l6-ui · 2026-12-03
- [x] `l6-ui/{shell,rail,optionsbar,dock,commands,icons}.js` 界面骨架（五区栅格 / 命令表 / SVG 图标 / 右栏分组；取代 `toolbar.js`） · l6-ui · 2026-12-05
- [x] `l6-ui/statusbar.js` 状态栏（选区摘要 / 吸附 / 拖动中 / 工具提示） · l6-ui · 2026-12-03
- [x] `l6-ui/input.js` 输入接线（指针 / 右键按下·抬起 / 键盘 / 空格·中键平移 / 悬停重画；滚轮留在 main） · l6-ui · 2026-12-03
- [x] `l6-ui/menu.js` 右键小菜单（添加节点 / 简化 / 反转；E-4.1 新增） · l6-ui · 2026-12-03
- [x] 契约 **v5 → v6**：`Project.junctions`（D20）+ **`Project.pins`（D22）** + `l0-geom/arc.js`（弧→贝塞尔，D19）+ `insertNodeAtT(closed)` · l0/l2 · 2026-12-03
- [x] **E-4.1 修订**（A1–A7 / B1–B4 / C1–C8 / D1–D7 / P1–P5；[实现报告](changes/2026-12-03-E线-E4.1-实现.md)） · l4-tools/l5-commands/l6-ui · 2026-12-03
- [x] **E-4.2 验收反馈修复**（A2 / A5 / B4 / C1 / 闭合路禁止续绘 / P2 / P3 / P4；B1/C7/C8 改口径；框选与选择层级另立规范）· l4-tools/l5-commands/l6-ui · 2026-12-04（前两轮，见[验收反馈](changes/2026-12-03-E线-E4.1-验收反馈.md)）
- [x] **E-4.2 第四轮：B-3 简化删错点**（D27：点定向删点 / 无点数下限 / 共点允许 / 仅拒 level；结构编辑后悬停快照失效）· l5-commands/l4-tools · 2026-12-04
- [x] `l4-hit/virtual.js` 同 level 交点派生（D21；大图预筛接 `l0-spatial` 留波次 2） · l4-hit · 2026-12-03
- [ ] `l6-ui/panels/` 图层面板（自动分类 ≤40 行 DOM）+ 属性 + 样式 · l6-ui
- [ ] `l6-ui/dialogs/` 导出/校准/确认对话 · l6-ui

---

## 波次 2 · 合流 — 未开始

> **只接线，不实现 D/E**（2026-12-03 用户确认）：D 线（svg/bitmap）与 E 线（命中/工具/命令/store/UI）
> 是独立模块，先各自做完并用手搭 Scene 测；波次 2 负责 `build/cull/sort/decorate` 与把 A/B/C/D/E 接起来。

- [ ] `l2-scene/build.js` 实装（先裁后建，坑 2） · l2-scene
- [ ] `l2-scene/cull.js` 视口裁剪（1.7× 预渲染窗口） · l2-scene
- [ ] `l2-scene/sort.js` 排序（层 > casing/surface > 段级 z > 等级；决策 D4/D5） · l2-scene
- [ ] `l2-scene/decorate.js` 装饰层（选择框/手柄/草稿）+ `group` 字段（SVG 分组用） · l2-scene
- [ ] 接 C 线：LOD + 断面 + 端帽 + 重叠进 Scene · l1→l2
- [ ] 接 D 线：`001–005` 跑通（像素级对照） · l2→l3
- [ ] 接 E 线：选中 / 画 / 改可用 · l4→l2

---

## 波次 3 · 功能填充（按第 6 章顺序）— 未开始

- [ ] 结构：桥/隧/地面区段、PageUp/PageDown 改节点 z（段级 Z 生效） · l5-commands/l4-tools
- [ ] 结构：断面道路（应用预设、分向 band、方向箭头、改左右行、降级） · l1-profile/l5-commands/l6-ui
- [x] ~~道路专项：接入道、渠化道、环岛、生成复线 · l4-tools/l5-commands~~ **❌ 取消（D19）**：
  接入道=钢笔吸附 / 渠化=区间样式 / 环岛=圆模式 360° / 复线=隔离带（铁路双线先手画） · 2026-12-03
- [ ] 铁路专项：rail/metro/air 三种样式、生成道岔、绘制站台 · l1-style/l4-tools
- [ ] 标注：路名（textPath）、面名、点名称、纯净文字注记、缩放门槛 · l1-layout
- [ ] 变换：自由变换、移动、缩放、旋转、错切、翻转、裁剪底图 · l5-commands/l4-tools
- [ ] 样式：样式库、快捷键 1–4、区间样式、图层/类别样式、zoom 规则 · l1-style/l5-store/l6-ui
- [ ] 数据：底图导入与两点校准、导出 PNG/JPG/SVG、导出存档、GeoJSON · l3-backend/l6-ui
- [ ] 质量：地图检查（孤立节点/零长段/自交/同层重叠）、撤销 ≥100 步、版本快照、自动保存 · l5-store/l0-history

---

## 波次 4 · 打磨 — 未开始

- [ ] 性能：200 万节点总览 ≥60 fps（LOD 4 + 位图金字塔） · l1-lod/l3-backend
- [ ] 性能：10 万节点中间缩放 ≥24 fps（每帧预算表） · l2-scene/l1-lod
- [ ] 位图金字塔重建（数据变化防抖 500 ms） · l3-backend
- [ ] SVG 导出完善（Inkscape 打开图层结构正确） · l3-backend
- [ ] UI 完善（右键菜单、快捷键、对话框） · l6-ui
- [ ] 覆盖率：`l0-*` ≥90%、`l1-*` ≥80%（第 11.4 节） · all

---

# l 层总览（按文件数）

| 层 | 文档要求的文件 | 已有 | 完成度 |
|---|---|---|---|
| `l0-geom` | vector / bezier / polyline / simplify / offset / polygon / view | 全部 7 个（vector / bezier / polyline / simplify / view / polygon / offset） | **7/7** |
| `l0-model` | schema / nodes / ids / catalog | 全部 4 个（schema + normalize / elements 拆分件、nodes、ids、catalog） | **4/4** |
| `l0-spatial` | bvh / grid | `index.js`（rbush 包装）+ `grid.js`（均匀网格） | **2/2** |
| `l0-history` | snapshot | `snapshot.js` | **1/1** |
| `l1-lod` | levels / pick | `levels.js` + `pick.js` | **2/2** |
| `l1-profile` | lanes / section | `lanes.js` + `section.js` | **2/2** |
| `l1-derive` | caps / overlap | `caps.js` + `overlap.js` | **2/2** |
| `l1-style` | resolve / width | `resolve.js` + `width.js` | **2/2** |
| `l1-layout` | text / road-label | `text.js` + `road-label.js` | **2/2** |
| `l2-scene` | types / build / sort / cull / decorate | `types.js`（+ 临时 `fake-build.js`） | 1/5 |
| `l3-backend` | canvas / svg / bitmap | `canvas.js` + `text-path.js`（D13 的逐字，拆分件）+ `svg.js` + `bitmap.js` | **3/3 + 1** |
| `l4-hit` | index | `index.js` + `selection.js` + `features.js` + `address.js` + `geometry.js` + **`virtual.js`（E-4.1）** | **6 个** |
| `l4-tools` | index + 9 个工具 | `index.js` + select（+ move/drag/actions 拆分件）+ pen（+ arc/draft 拆分件）+ node-edit（内部控制器 + `node-edit-region` 地块分支）+ box-select + snap + assumed-decorate + region（+ region-snap、draft-kernel）；**rail / poi / text / measure 未做** | **8 个 + 6 拆分件** |
| `l5-commands` | index + road / region / rail / common | `common` + `road` + `road-draft` + `road-nodes` + `road-delete` + `ranges` + `junction` + `pins` + `virtual` + `region`；**index / rail 未做** | **5/5 + 6** |
| `l5-store` | index | `index.js` | **1/1** |
| `l6-ui` | bus / panels / dialogs / toolbar | `bus` + `toolbar` + `statusbar` + `input` + `menu`；**panels / dialogs 未做** | **5 个** |

**l0 合计 14/14 个文件全齐**（`l0-geom` 7/7、`l0-model` 4/4、`l0-spatial` 2/2、`l0-history` 1/1）。

---

# 已知缺口（不是 bug）

- `l2-scene/fake-build.js` 是临时件：不裁剪、不选 LOD、不展开断面、不做端帽压制与重叠求交、不算路名（波次 2 删除）
- **D 线的 2 个模块还没有被任何模块 import**（`svg.js` / `bitmap.js`）：`main.js` 与未来的 `build` 都还没接线，
  接线放波次 2，导出对话框放波次 3（E-4.1 后 build 是 63 modules / 165.69 kB）。
- **SVG 不内嵌位图**（D17 · 17.3）：`SceneImage` 没有自然像素尺寸，`<image>` 必填 `width/height`；
  现在 `kind='image'` 计数 + 告警（`imagePending`）。要补得给 `SceneImage` 加字段（契约改动，波次 3）。
- **位图金字塔只做整图、没有分块（tiles）**：2048² 够 L4 总览；要"总览 + 局部更高分辨率"再按 tile 切。
  重建策略（500 ms 防抖 / 脏区）与 **L4 / 200 万节点验收**排波次 2 / 4（必须用真 build 的 LOD，不能拿 fake-build 当基准）。
- **C 线的 10 个模块还没有被建场景 import**：`caps` / `overlap` / `resolve` / `levels` / `pick` / `text` / `road-label`
  要等波次 2 的 `l2-scene/build` 接线（`tools/label-proof.html` 是目前唯一的端到端出图，它手工合并了道路项与标签项）
- `l0-geom` 的 6 个文件（bezier / polyline / simplify / view / polygon / offset）与 B 线的 6 个文件**还没有任何模块 import**：
  `l1-*` / `l2-scene` / `l4-hit` / `l5-*` 要等波次 2 接线（弧长要按 revision 缓存；`offset.js` 带 clipper-lib，
  接线时用动态 import 控体积 —— `overlap.js` 的静态 import 会在被 build 引入时把 clipper 带进主包）
- `l0-geom/view.js` 与 `main.js` 里 30 行的临时 `fitView` 暂时并存（波次 2 把 `main.js` 换成 view.js 后删掉临时件）
- 2 条 road-lab 断言 PENDING：B 区 `l0-geom/simplify`（**实现已就绪，但断言接线留到波次 2**）、H 区合并命令（`l5-commands`）
  （2026-12-02：A 区 casing 宽、D 区端帽、E 区车道组合、F 区跨层求交、G 区匝道端帽已由真实实现接管，全部转 PASS）
- `road-lab-zones.mjs` 的 `profileTotalWidth()` **已删除**（D12：总宽由 `count × width + separator` 派生，`section.js` 是唯一算法）
- **复查（2026-12-02）确认的两个规模缺口 + 一条已解决**：
  - `overlap` 只按整条路的 `level`，没按 `spans` 的段级 level（D5）；build 接线时按 span 切
  - `caps` 的节点索引是全量 Map（2M 节点 = 200 万键）；build 应只对可见路建索引
  - ~~`overlap` 引同层兄弟与「只 import 同目录」冲突~~ → 2026-12-03 规则已改：**同线子模块可互引，不许引上层**
- **E-4.1 留下的三条缺口**（不是 bug，按决策刻意不做）：
  - **E-7 heal 未做**：删 junction 成员只移除引用，不按 `inserted.t` 反算原曲线；`Z` 只精确还原**自己插的那个点**；
  - **虚拟节点求交逐对全量**（带光标/单路包围盒预筛）：10 万要素要接 `l0-spatial`（波次 2）；
  - ~~**区域未接 §10.0**：`region` 条目的 `Del` / 拆块 / 洞属 E-5~~ → **E-5 已接**（`Del` = 删点 / 删边 / `Alt+Del` 全删，D35.6）
- 本次改动**尚未 git 提交**（`git status` 里是 M / ??；提交时别漏 `docs/changes/images/*.png`、`tools/*.html` 与 `tools/e2e-e4-1.mjs`）
