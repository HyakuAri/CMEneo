# 进度表

> **怎么看**：一个「波次」= 交接文档第 8 章的一个阶段；每行末尾的 `l` = 这件事落在哪个层（代码目录）。
> 勾选状态只有三种：`- [x]` 完成（写完成日期）/ `- [ ]` 未开始 / `- [~]` 进行中。
> **当前结论：波次 0 完成；波次 1 的 A 线 6/6、B 线 6/6 完成（2026-12-01，`l0-*` 合计 14/14 全齐）；
> C 线 3/10 完成（2026-12-02：决策 D12 落地 —— 车道模型 / 绘制规格 / D4 宽度）；D / E 线未开始。**
> 报告：[A 线](changes/2026-12-01-波次1-A线.md) · [A 线收尾](changes/2026-12-01-波次1-A线-收尾.md) · [B 线](changes/2026-12-01-波次1-B线.md)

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

## 波次 1 · 五条线并行 — 进行中（A 线 6/6、B 线 6/6、C 线 3/10；D–E 未开始）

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

- [ ] `l1-lod/levels.js` LOD 分级（pxPerNode 判据 + ±20% 滞回，坑 1） · l1-lod
- [ ] `l1-lod/pick.js` 选级 · l1-lod
- [x] `l1-profile/lanes.js` **车道参数解析**（`lanes` 校验 / 逐分量钳制 / 告警码 / `suggestLanes` / `classifyTransition`，107 行） · **l1-profile** · 2026-12-02
- [x] `l1-profile/section.js` **绘制规格**（`expandSection` / `sectionOf` / `attachOffset` / `sectionSteps` 变宽分段 / `shiftPath`，219 行） · **l1-profile** · 2026-12-02
- [ ] `l1-derive/caps.js` 端帽压制（坑 7） · l1-derive
- [ ] `l1-derive/overlap.js` 重叠区求交（坑 9） · l1-derive
- [ ] `l1-style/resolve.js` 样式解析（styleRanges / 选中态） · l1-style
- [x] `l1-style/width.js` **宽度与 edge 钳制**（决策 D4：`w × (缩放/0.2)^0.5` 钳 0.6–64 px；`scaledSectionWidths` **逐分量**折算，137 行） · **l1-style** · 2026-12-02
- [ ] `l1-layout/text.js` 文字测量与碰撞 · l1-layout
- [ ] `l1-layout/road-label.js` 路名（textPath 22.5°，整条弧长中点） · l1-layout

**C 线前 3 项验收数字（2026-12-02）**

| 指标 | 实测 | 门槛 |
|---|---|---|
| 单元测试 | **407 passed / 23 files**（原 328 + 新增 79） | 全绿 |
| 新增测试 | lanes 25 / section 29 / width 20 / polyline-offset 11（另 4 条并进 catalog、road-lab） | 每文件独立可跑 |
| 单文件行数 | lanes 148 / section 268 / width 135 / polyline 398（+offsetPolyline） | ≤600 |
| road-lab 断言 | 34 → **37 条：PASS 32 / FAIL 0 / PENDING 5**（A casing、E 车道由真实实现接管） | 0 FAIL |
| 极端用例 | `sep=1e6` → 夹到 `cwL+cwR`；`width=1e-9` → 0.6 px；`width=1e9` → 64 px；`divided+count=1` → 强制 2 | 不崩、不 NaN、不撕裂 |

### D 后端线 · `l3-backend`

- [ ] `svg.js` 线描 SVG 导出（路径串生成、按图层分组，见 B4） · l3-backend
- [ ] `bitmap.js` 位图金字塔（L4 预渲染 2048²） · l3-backend

### E 交互线 · `l4-*` / `l5-*` / `l6-ui`（**决策 D7：不提前，按原顺序**）

- [ ] `l4-hit/index.js` 命中（手柄 > 线 > 节点 > 孤立节点；面/洞；6 px） · l4-hit
- [ ] `l4-tools/index.js` 工具注册与切换（单事件，各工具自清） · l4-tools
- [ ] `l4-tools/select.js` **选择工具**（单击 / Shift 追加 / 三级选中 / 再点选段 / Alt 共享路口 / 长按抽屉） · l4-tools
- [ ] `l4-tools/box-select.js` 框选（4 px 阈值优先于命中，坑 5） · l4-tools
- [ ] `l4-tools/pen.js` 钢笔（角点/平滑点/橡皮筋/吸附/续绘/合并/闭合） · l4-tools
- [ ] `l4-tools/node-edit.js` 节点编辑（手柄拖动、双击切点型、右键删点） · l4-tools
- [ ] `l4-tools/region.js` 区域（新建/增添/擦除/洞） · l4-tools
- [ ] `l4-tools/rail.js` 铁路 · l4-tools
- [ ] `l4-tools/poi.js` POI · l4-tools
- [ ] `l4-tools/text.js` 文字注记 · l4-tools
- [ ] `l4-tools/measure.js` 测量 · l4-tools
- [ ] `l5-commands/index.js` 命令总线（纯函数换新对象） · l5-commands
- [ ] `l5-commands/common.js` 通用命令（移动/删除/层级） · l5-commands
- [ ] `l5-commands/road.js` 道路命令（拆分/合并/反转/简化/平滑/断面应用） · l5-commands
- [ ] `l5-commands/region.js` 区域命令（布尔/洞/多块） · l5-commands
- [ ] `l5-commands/rail.js` 铁路命令 · l5-commands
- [ ] `l5-store/index.js` 状态中心 + 撤销（决策 D6）+ 自动保存（500 ms 防抖） · l5-store
- [ ] `l6-ui/bus.js` 事件总线 · l6-ui
- [ ] `l6-ui/toolbar.js` 工具栏 · l6-ui
- [ ] `l6-ui/panels/` 图层面板（自动分类 ≤40 行 DOM）+ 属性 + 样式 · l6-ui
- [ ] `l6-ui/dialogs/` 导出/校准/确认对话 · l6-ui

---

## 波次 2 · 合流 — 未开始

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
- [ ] 道路专项：接入道、渠化道、环岛、生成复线 · l4-tools/l5-commands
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
| `l1-lod` | levels / pick | — | 0/2 |
| `l1-profile` | lanes / section | `lanes.js` + `section.js` | **2/2** |
| `l1-derive` | caps / overlap | — | 0/2 |
| `l1-style` | resolve / width | `width.js` | 1/2 |
| `l1-layout` | text / road-label | — | 0/2 |
| `l2-scene` | types / build / sort / cull / decorate | `types.js`（+ 临时 `fake-build.js`） | 1/5 |
| `l3-backend` | canvas / svg / bitmap | `canvas.js` | 1/3 |
| `l4-hit` | index | — | 0/1 |
| `l4-tools` | index + 9 个工具 | — | 0/10 |
| `l5-commands` | index + road / region / rail / common | — | 0/5 |
| `l5-store` | index | — | 0/1 |
| `l6-ui` | bus / panels / dialogs / toolbar | — | 0/4 |

**l0 合计 14/14 个文件全齐**（`l0-geom` 7/7、`l0-model` 4/4、`l0-spatial` 2/2、`l0-history` 1/1）。

---

# 已知缺口（不是 bug）

- `l2-scene/fake-build.js` 是临时件：不裁剪、不选 LOD、不展开断面、不做端帽压制与重叠求交（波次 2 删除）
- `l0-geom` 的 6 个文件（bezier / polyline / simplify / view / polygon / offset）与 B 线的 6 个文件**还没有任何模块 import**：
  `l1-*` / `l2-scene` / `l4-hit` / `l5-*` 要等波次 2 接线（弧长要按 revision 缓存；`offset.js` 带 clipper-lib，
  接线时用动态 import 控体积）
- `l0-geom/view.js` 与 `main.js` 里 30 行的临时 `fitView` 暂时并存（波次 2 把 `main.js` 换成 view.js 后删掉临时件）
- 5 条 road-lab 断言 PENDING：等 `l0-geom/simplify`（**实现已就绪，但断言接线留到波次 2**）、`l1-derive/caps`、`l1-derive/overlap`、`l5-commands`
  （2026-12-02：A 区 casing 宽、E 区车道组合已由 `l1-style/width` + `l1-profile/section` 的真实实现接管，从 PENDING 转 PASS）
- `road-lab-zones.mjs` 的 `profileTotalWidth()` **已删除**（D12：总宽由 `count × width + separator` 派生，`section.js` 是唯一算法）
- 仓库里 `neo/` 尚未 git 提交
