# OFMP 架构解剖 与「复活 CitiesMapEditor」可行性评估

> 对象：OFMP v1.0.2（`_ref/ofmp-main/ofoa-OFMP-569f201`）
> 对照：`_已废弃`（CitiesMapEditor，Vite + fabric.js）
> 所有行号为实测，带 `文件:行号` 的结论均来自源码。

---

## 0 结论先行

1. **OFMP 不是"更漂亮的地图软件"，是另一种物种。** 它没有"地图对象"这个概念——画布上只有一棵 SVG DOM 树，要素靠复合键寻址。你的 fabric 方案是"每个要素一个对象"，这是**两套互斥的范式**。
2. **"复活"技术上完全可行，而且比预期便宜。** 你的 18,152 行里，**约 15,000 行与 fabric 无关**，可原样搬；真正要重写的是 **7 个渲染器（1,800 行）加手柄绘制（~400 行）**。
3. **不建议照搬 OFMP 架构。** 它是为"渲染一万条路还不卡"设计的，代价是牺牲对象可寻址性。你需要的是**借它的渲染范式，不借它的代码**。
4. **你的项目是"用户判定不合格 + 一个阻断级启动 bug"而停的，不是技术走不通。** `待修复问题.md:13-32` 记 U0：`Cannot access 'selectTool' before initialization`。

---

## 1 规模基线

| 项 | OFMP | CitiesMapEditor |
|---|---|---|
| 源文件 | 386 个 js | 57 个 js |
| 源码行 | **93,995** | **18,152** |
| 依赖 | three 0.180 / geotiff / pdfjs-dist / proj4 / polygon-clipping / fflate | fabric 7.4 / polygon-clipping |
| 构建工具 | **无**（纯 ESM，`npm start` 直接跑） | Vite 8 |
| UI 框架 | **无**（手写 DOM，`createElement` 310 处） | **无**（手写 DOM，13 个 ui 文件） |
| 2D 渲染 | **手写 SVG 字符串** + DOM 复用 | fabric **Canvas 2D** 对象图 |
| 3D | **three.js**（星球模式） | 无 |
| 要素类别 | **349 个** | ~17 个 |
| 工具 | **47 个**（文档化） | 7 个 Tool 类 |
| 测试 | Electron 端到端脚本 ~60 个 | vitest 20 文件 / 213 个 it |

规模比 **5.2 倍**，功能密度比远大于 5 倍（因为他把"工具"做成了声明式，你把工具做成了类）。

### 模块行数对照

| 层 | OFMP | 你的 |
|---|---|---|
| 数据模型 | model 39 文件 **9,550** | models 11 文件 **1,157** |
| 几何 | geometry 69 文件 **14,992** | utils 3 文件 **417** |
| 智能道路 | smart-roads 32 文件 **5,201** | 无 |
| 渲染 | render 38 文件 **6,002** | core 渲染器 **~1,800** |
| UI | ui 63 文件 **16,655** | ui 13 文件 **2,774** |
| 交互编排 | app.js **9,849** | main.js **1,731** |
| 3D / 星球 | planet 36 文件 **9,683** | 无 |
| 建筑生成 | building **7,260** + 数据 | 无 |
| 填充 / 散布 | fill 5,829 + scatter 3,502 | 无 |
| 地名 | name_generator 1,902 | 无 |

**几何是最大断层：36 倍。** 这不是"多写了点函数"，是"有没有专业几何内核"的区别。

---

## 2 OFMP 的六层架构

### 2.1 外壳与 UI

- `index.html` 216 行、**91 个 `id`**，其中 **25 个容器**。三栏布局：`aside.layers` / `main`（`#tools` + `#viewport`）/ `aside.inspector`。
- 画布是 SVG，5 个分层 `<g>`（`index.html:105-115`）：`sceneUnderlay / mapBackground / referenceScene / scene / overlay / engineeringOverlay`。
- **输入面只有一个透明矩形** `#cameraInput`（`index.html:107`，`pointer-events="visible"` + `visibility="hidden"`），`scene`/`overlay` 全部 `pointer-events:none`（`desktop.css:372-375`）。
- 只两个真抽象：`showForm()` 声明式表单工厂（`form.js:8`）、`updateMarkup()` 整串 memo 短路（`retained-markup.js:3`）。
- CSS 11 文件 5,632 行，**`studio.css` 1,532 行是死文件**。

### 2.2 状态与历史

- `state/` 只有 1,586 行，且**没有** viewport / selection / tool / undo 栈——它们全是 `app.js` 顶层 `let`。
- 撤销**不是命令模式**：`edit(fn,label)` 包裹（`app.js:864`）→ 全量紧凑 JSON 快照进栈 → 撤销时才做 diff（`history-transition.js:121`）。
- 一次拖拽 = 一条命令（`pointerup` 才 push `drag.before`，`app.js:5132`）。
- 内存预算 256MB（`app.js:665`），历史栈持久化到桌面端。

### 2.3 数据模型

`createProject()`（`model/model.js:61-84`）顶层 11 个字段：

```
format / schemaVersion(5) / id / name / coordinateSystem{local|planet, m}
extent{width,height} / nodes / features / references / relations
styles / defaults / extensions
```

- `nodes` 是**全局共享坐标池** `{id:{x,y}}`，`features[].nodes` 只存 id 字符串。
- feature：`category / geometry(point|line|polygon) / nodes / holes / level / structure(ground|bridge|tunnel|elevated) / style / styleRanges / display / label / tags / properties / spans / attachment / extensions`。
- `extensions` 实际用了 **50 个键**，最重的三个：`smartRoad`（剖面）、`smartPart`（成员绑定）、`lineOverlaps`（压盖关系）。
- **269 行 catalog 定义 349 个类别**（设施 139 / 用地 65 / 建筑 30 / 路网 28 / 特殊线条 26 / 水系 17 / 交通路线 14 / 标记 12）。

### 2.4 几何内核（14,992 行）

按职责分三类：

**编辑期操作**（改模型）：`connect-paths` 接路径、`road-connections` 交叉口构造、`side-roads` 由主路偏移生支路、`smooth-line` 螺旋-圆弧-螺旋平滑、`simplify`、`area-operations` 面布尔、`bridges` 结构跨段、`node-edit`、`object-edit`。

**铁路工程（`alignment/` 28 文件）**：
- `fit.js` **85KB**（线形拟合）、`station-layout.js` **42KB**（站场）、`platform.js` **38KB**（站台）、`route-plan.js` 21KB、`turnout.js` 18KB + `turnout-plan.js` 17KB（道岔）。
- `engineering-connector.js` 42KB / `engineering-quick.js` 41KB / `engineering-route.js` 40KB：**Gauss-Legendre 积分求欧拉缓和曲线**。

**渲染期几何**：`paint-order`、`node-window`（BVH 裁剪）、`road-overlap-regions`、`surface-pick`、`structure-grade`、`rings`、`water-surfaces`。

**空间索引两套**：`FeatureSpatialIndex`（静态 AABB BVH，叶子 ≤8）+ `BoundsIndex`/`DynamicBoundsIndex`（打包 BVH + 多层哈希网格覆盖层）。

### 2.5 渲染管线（6,002 行）

一次渲染 `drawing(project, options)`（`render.js:648`）→ `drawProject`（657）→ 返回**片段字符串**（不是完整 `<svg>`）：

```
源瓦片切片 → 智能道路派生 → 布局索引(标签/箭头)
→ 超长路径窗截 → 结构拆分(pieces:171) → 排序(preparedPaintOrder:839)
→ 路径串(pathData:97 → strokePath:325) → casing/surface
→ 分组(roadGroupKey:905) → mask/defs(945-975) → 拼接(1185)
```

**三套正交的"层"**：

| 层 | 取值 | 位置 |
|---|---|---|
| `paintClass` 平面 | bottom 0 / above-images 1 / land 2 / water 3 / entity 4 / administrative 6 / below-icons 7 / marker 8 / top 9 | `paint-order.js:24-40` |
| `structureRank` | tunnel -1 / ground 0 / bridge·elevated 1 | `paint-order.js:19-20` |
| `level` | 只在同结构带内排序 | `paint-order.js:18` |

主排序键是 5 元组 `[band, 铁路前景, structureRank, level, 建筑优先]`（`paint-order.js:87-100`）。

**描边**：casing 是独立 paint plane（`render.js:372`），宽度 `edge = min(edgePx, max(0.25, 屏宽×0.18)) / scale`（`road-width.js`）。地面层 casing 用 `<mask>` 挖空所有地面路面（`render.js:940-949`），只在跨组时启用（`fuseGround`，935-936）。

**路口三层处理**：
1. 同 level：全部 casing → 全部 surface + mask 融合
2. 跨 level：`roadFootprint`（描边膨胀成面，`road-overlap-regions.js:44`）→ `polygonClipping.intersection` → **精确重叠区域**挖掩膜（`structured-road-occlusion.js:16`）
3. 端点：`joinedRoadEnds`（`junction-terminals.js:89`）动态把进入别路内部的端帽改成 `butt`

**缩放/平移**：几何全部在 world 坐标烘焙进 `d`，屏幕映射只有根节点 `viewBox` + CSS `translate3d/scale`（`app.js:1188,1207`）。**预渲染 1.7 倍窗口**（`scene-window.js:25`，buffer 0.35），只有视口接近边缘 5% 才重建。

**增量复用**：`sceneKey` 命中即跳过（`app.js:1909`）→ `updateRetainedScene` 按 item key 比对 markup，只重解析变化的片段（`retained-scene.js:92-133`）→ 拖拽时用 `data-id` 复合键原地替换（`drag-scene.js:22`）。

### 2.6 平台层

**planet（9,683 行）—— three.js 的真实用途**

`globe.js:33` `SphereGeometry(1,192,128)`，顶点按扁率重投到椭球面；`MeshBasicMaterial`（`:83`，**无光照**）；`PerspectiveCamera(40)` 固定在锚点上方 `2.6/zoom` 并 lookAt（`:422-432`）；拖拽改 `group.rotation`（`:158-165`）→ **真三维球体 + 真透视相机轨道**，但**没有按 DEM 起伏的网格**，全库无 `DirectionalLight/AmbientLight/ExtrudeGeometry`。

- `raster-renderer.js`：`PlaneGeometry(2,2)` 全屏四边形 + 片元着色器，按源/目标投影重采样栅格（`:13-40, 385-398`，`DataTexture:231`）。
- 坐标：经纬度存整数 `lonlat-e8`（`atlas.js:132`，`QUANTUM=1e8`）；局部米工程按 box+scale 物化（`atlas.js:579`）；proj4 只做两件事——aeqd 局部地面系（`ground-transform.js:15`）和 GeoTIFF 的 EPSG/UTM（`geotiff.js:8-39`）。

**结论：3D 只承担"全球球面预览 + 栅格重投影"，2D 编辑完全不碰 three。**

**building（7,260 行）—— 不是业务代码，也不是参数化建模**

- 其中 `src/building/src/vendor/clipper.js` 是 **Angus Johnson Clipper 6.4.2** 裁剪库。
- 生成器在 `ofmp-generator.mjs`（3,123 行，`extractRoadFaces:664`、`rankTemplates:1834`、`placeTemplate:2477`）；`generator.mjs`（4,311 行）是**离线建库脚本**。
- `data/*.ogb.br` 是 brotli 压缩的 **OGB v2 二进制真实 OSM 街区模板库**（japan 5,562 模板/86,698 栋、north-america 6,001/79,952、europe 1,570/15,771、china 3,661/12,780…）。

**结论：是"真实 OSM 街区造型库 + 结构匹配搬运"，不是程序化体量生成。**

**fill（5,829 行）—— 给路网自动切地块**

`parcels.js:1` 从 `ofmp-generator.mjs` 引入 `extractRoadFaces` → 路网围合面 → `localRegions` 在凹角开通道并按"宽度² vs 两侧面积"溶解（`local-regions.js:303-320`）→ `buildingTarget` 扣水域/建筑群/既有建筑、只留 ≥9 m²（`targets.js:6-39`）→ 匹配模板落建筑 → `postMatch` 微移/旋转消除压路（`post-match.js:31-45`，走 native BVH）→ 重复则重掷。

**scatter（3,502 行）—— 统计式散布**

数据来自 6 城市 OSM 样本（berlin/london/new-york/paris/shanghai/tokyo）。树：6,290 观测、最小间距 ≈4.1 m，沿路按曝光长度泊松步进 + 最小间距拒绝（`outdoors.js:166-213`）。信号灯/横道靠交叉口拓扑确定性判定。公交站只挂在 trunk/primary/secondary/tertiary 上。**没有路灯**（`scatter-kinds.json` 44 类里也没有）。

**import（1,240 行）**

- **PDF：只用 pdfjs-dist 整页渲染成 PNG 底图，不抽矢量**（`pdf-import.js:14-24`）。
- SVG：惰性 XML + 白名单消毒后，用真实 DOM 的 `getCTM` 采样成折线（`import.js:186-230`），每段成 `svg_path` 要素；`<text>` 单独成 `svg_text`。
- 位图/PDF/GeoTIFF 都是可配准的 reference 底图，不是要素。

**geometry-native**

≈186 KB Emscripten 模块，导出 `clip_paths / offset_paths / bvh_* / simplify_chain / railway_optimize / station_* / template_boundary_score / facility_ray_depth / path_window_*`。**有完整 C++ 源码**（`native/{geometry,spatial,railway,station,simplify,placement,editor}.cpp` + CMakeLists），有 JS 回退和 `OFMP_GEOMETRY_JS=1` 开关。原因：填充时布尔裁剪/BVH/模板打分要跑上千次。

**name_generator（1,902 行）**

数据：GeoNames（CC BY 4.0）中日行政区/村镇/城区街坊 + TGAZ 历史地名（只补首字）+ OSM 城区街坊。算法：按国别/类别统计字级位置权重，抽 1 字前缀 + 1 字后缀拼二/三字，真实名黑名单 + 叠字校验，近期权重衰减 0.68。拉丁 6 风格用字符级 n-gram 模型。

---

## 3 功能全清单

`docs/MAP-TOOLS.md` 列出 **47 条**，按能力归类：

| 类 | 条目 |
|---|---|
| 视图 | 平移缩放、适合画布、网格、测量、坐标显示 |
| 选择 | 单击/追加/框选/全选、搜索图层、搜索对象 |
| 绘制 | 绘制、继续绘制、吸附、正交定向、插入节点、删除节点 |
| 路径编辑 | 合并连接、断开、反转、简化节点、平滑线形、面布尔、绘制孔洞 |
| 结构 | 桥梁/隧道/地面区段、升高降低线路、复合道路与辅路 |
| 道路专项 | 接入道、渠化道、环岛、**生成复线** |
| 铁路专项 | **生成道岔**、绘制站台、真实铁路线形拟合 |
| 变换 | 自由变换、移动、移动到、缩放、旋转、错切、翻转、裁剪图片 |
| 生成 | **填充用地**、**生成建筑**（5 种方式）、**散布设施** |
| 命名 | 名称输入、**地名生成器**、地名库、行政关系、绘制行政区划 |
| 样式 | 图层样式、类别样式（带 zoom 规则）、线型 |
| 数据 | 导入素材、导出图片与存档（含线描 SVG）、地形导入导出、**星球截取与区域编辑** |
| 质量 | 地图检查（自动定位 + 修复）、历史记录、**版本快照** |

**你完全没有的 12 项**：智能填充、建筑生成、设施散布、铁路线形拟合、道岔、站台、复线、渠化道、地名生成、星球模式、地形导入、地图检查。

---

## 4 对照矩阵

| 能力 | 你的实现 | OFMP | 差距性质 |
|---|---|---|---|
| 道路绘制 | 钢笔 + 贝塞尔手柄（7 数/节点） | 折线（2 数/节点）+ 平滑工具 | **表达力你强**，节点更贵 |
| 共享节点 | 交点插**同坐标两个节点**（`roadGeometry.js:133`） | **同 id 被 N 条 feature 引用** | 一个是视觉重合，一个是结构共享 |
| 路口融合 | 全局 round cap + z 排序 | 端帽动态压制 + 精确重叠区求交 | 差一个几何阶段 |
| 描边 | 两 stroke 宽度差 = 4px/scale | casing plane + mask，edge 钳 [0.25px, 18%] | 差参数钳制 + mask |
| 缩放 | 每帧重建，/scale 重算宽度 | viewBox + CSS transform，预渲染 1.7× | **范式差异** |
| 层级 | 8 元组排序键（`Renderer.js:235`） | paintClass(9) × structure(3) × level | 你更细，他更"平面化" |
| 方向 | 无 | `properties.oneway` + 箭头 | 缺字段 |
| 分向车道 | 无 | 1 中线 + 剖面 → 派生 band → 按需物化 | 缺整套模型 |
| 匝道 | 无 | `motorway_link` 等 5 个类别 + level 1 | 缺类别体系 |
| 面布尔 | 有（`regionBoolean.js` 472 行） | 有（`area-operations.js`） | 持平 |
| 孔洞 | 有（`holes` + evenodd） | 有（`holes` 一等环） | 持平 |
| 撤销 | 快照（`mapStore.js` 497 行） | 快照 + diff | 持平 |
| 导出 | PNG/SVG/GeoJSON | PNG/SVG/线描 SVG/项目 | 你缺"线描 SVG" |
| 填充/建筑 | 无 | 5,829 + 7,260 行 | 缺一整代能力 |
| 3D | 无 | three.js 球体 | 缺一个视图 |
| 类别 | ~17 | 349 | 缺目录体系 |
| 测试 | 213 个 it | ~60 个 Electron e2e | 各有侧重 |

---

## 5 三处架构级差异

### 5.1 渲染范式：对象图 vs 字符串 + 复合键

| | fabric | OFMP |
|---|---|---|
| 单位 | 一个要素 = N 个 fabric 对象 | 一个要素 = 若干 `<path>` 字符串片段 |
| 变换 | 每对象 `left/top/scaleX/angle` | 全部烘焙进 `d`，只有根 `viewBox` |
| 包围盒 | 每对象存 | 不存，现算 BVH（`node-window.js`） |
| 事件 | canvas 级 + 对象级 | **只有 1 个透明矩形**，命中靠几何（`hitFeature:3781`） |
| 排序 | `canvas._objects` 二分插入（`Renderer.js:161`） | 字符串拼接顺序 = 排序结果 |
| 增量 | 改对象属性 → 重绘 | `sceneKey` + item 级 markup 比对 + DOM 复用 |
| 内存 | 上万物件对象 | 一棵 DOM 树 + 4MB 缓存 |

**代价**：OFMP 必须自己实现"对象寻址"——`data-id / data-casing / data-label / data-direction` 四类属性当锚点（`drag-scene.js:2`），`renderObjectId()` 从 extensions 反查（`render.js:91`）。**渲染单位 ≠ 数据单位**。

**收益**：缩放手感、万级要素性能、线宽像素级控制、导出即所见。

### 5.2 几何：417 行 vs 14,992 行

你的 `utils/geometry.js` 235 行 + `core/roadGeometry.js` 148 行 = 383 行，覆盖贝塞尔采样、点到线段、DP 简化。

OFMP 有：欧拉缓和曲线数值积分、道岔号半径表、站场股道布置、鱼腹式站台、线形拟合（85KB）、平行偏移、路口拓扑构造、面布尔、BVH 索引、节点窗口裁剪。

**这不是量的差距，是"有没有把几何当独立学科"的差距。** 你的每一次"路口扭曲""匝道接不上"都是这个断层的下游症状。

### 5.3 数据语义：色块 vs 带方向的物理条带

你的 road：`{id, points[7n], width, fill, stroke, z, closed, preset, nodeStyles}`。
所有字段是**几何**或**外观**。没有一个字段说"这条路能往哪走"。

OFMP 的 road：`{category:'motorway_link', level:1, structure:'bridge', properties:{oneway:'yes', driving_side:'right'}, extensions:{smartPart:{parent,band,offset}}}`。

**匝道不是画出来的，是声明出来的。** 方向不是渲染出来的，是属性 + 箭头。

---

## 6 复活可行性

### 6.1 可复用资产（实测）

| 资产 | 行数 | 判定 | 依据 |
|---|---|---|---|
| `models/` 全部 | 1,157 | **零改动** | 纯数据/预设 |
| `utils/` 全部 | 417 | **零改动** | 纯数学 |
| `store/` 全部 | 1,161 | **零改动** | 纯状态 |
| `core/regionBoolean` | 472 | **零改动** | 纯 polygon-clipping |
| `core/labelLayout` | 613 | **零改动** | 纯布局 |
| `core/roadGeometry` | 148 | **零改动** | 纯几何 |
| `core/exportPlan` | 148 | **零改动** | 纯计算 |
| `ui/` 13 文件 | 2,774 | **零改动** | 全不 import fabric |
| `main.js` | 1,731 | 重接线 | 无 fabric import，纯注入 |
| `core/Camera` | 176 | 可搬 | 纯变换 |
| `core/Renderer` | 251 | 抽逻辑 | 排序/裁剪可抽纯模块 |

**合计约 6,900 行可直接复用**（models 1,157 + utils 417 + store 1,161 + ui 2,774 + 四个纯 core 1,381），另有 `main.js` 1,731 行需按新架构重接线、`core/Renderer.js` 251 行的排序/裁剪逻辑可抽成纯模块。

### 6.2 必须重写的部分（实测）

| 部分 | 行数 | 说明 |
|---|---|---|
| 7 个 Renderer | **~1,800** | `RoadRenderer` 525 / `PoiRenderer` 354 / `RegionRenderer` 304 / `RailRenderer` 326 / `LabelRenderer` 176 / `GridRenderer` 179 / `exportScene` 388 |
| 工具里的手柄绘制 | **~400** | 见下方修正 |

**重要修正**：先前判断"tools 7,600 行全重写"是粗判，实测不成立。

证据（grep 全库）：
- `SelectTool.js` **3,070 行**，import fabric 的只有 **1 行**：`import { Path, Circle, Rect } from 'fabric'`（`:20`）。
- 全文件 fabric API 出现 **14 处**，全是 `renderer.setHighlight(...)` 和 `canvas.add(marker)`。
- 命中逻辑在 `_hitTest:796`，调 `nearestOnRoad` / `nearestOnCurve` —— **纯几何，与 fabric 无关**。
- `PenTool` 8 个图形构造、`RailTool` 7 个、`DraftPolygonTool` 6 个 —— 都是画预览和手柄。

结论：**工具层的几何与交互逻辑可留，只需重写"手柄/标记的画法"（fabric Path → SVG 片段），约 400 行。**

### 6.3 三条路线

**路线 A：就地补语义（保留 fabric）**
加 `category` / `oneway` / `level` / `structure` 字段，加端帽决策、箭头渲染、类别目录。
- 工作量：**800–1,500 行**
- 收益：匝道/方向能画了，数据能导 `.ofmp`
- 不解决：缩放浮点感、万级要素性能、路口跨层露边

**路线 B：换渲染范式（fabric Canvas → SVG 字符串 + DOM 复用）**
保留全部 models/store/ui/几何，重写 7 个渲染器 + 手柄绘制。
- 工作量：**2,200–3,000 行新代码**，复用 ~15,000 行
- 收益：缩放手感、路口干净、性能数量级提升、可导出线描 SVG
- 风险：需要自己实现"对象寻址"协议（`data-id` 复合键 + item 级缓存）

**路线 C：整体移植到 OFMP 架构**
重写 7,600 行，还要补几何内核。
- 工作量：**1.5–2 万行**
- 判定：**不现实**，等于重写 OFMP

### 6.4 我的建议

**走 B，分四步，不要一次动。**

1. **先修 U0**（`selectTool` TDZ），让应用能打开——这是所有工作的前提，`待修复问题.md:13-32`。
2. **抽渲染接口**：定义 `renderScene(project, view) → {prefix, items:[{key, markup}]}`，把现有 7 个 Renderer 的输出从"fabric 对象"改成"字符串片段"。**这是唯一必须学的 OFMP 设计**（`retained-scene.js` 的 item key 复用）。
3. **补语义**：`category`（先做 5 个 link 类）+ `properties.oneway` + `level`/`structure`。做完这一步，匝道和方向就有了。
4. **补几何**：只做三件——端帽压制（`junction-terminals` 的逻辑，~150 行）、道路重叠区求交（`road-overlap-regions`，~120 行 + 你已有的 polygon-clipping）、偏移路径（~80 行）。这一套做完，路口扭曲会消失。

**不要做的事**：
- 不要引入 three.js。OFMP 的 three 只在星球模式，2D 编辑用不到。
- 不要重写 `models/`、`store/`、`ui/`——它们已经比 OFMP 的对应部分更贴合你的需求。
- 不要试图复刻 smart-roads 的剖面系统。它是 5,201 行，且依赖整套 band/materialize 机制。

---

## 7 附录：关键文件索引

| 主题 | 文件 | 行 |
|---|---|---|
| 排序规则 | `src/editor/geometry/paint-order.js` | 全 110 |
| 描边/mask | `src/editor/render/render.js` | 372-426, 900-960 |
| 边宽钳制 | `src/editor/render/road-width.js` | `roadEdgeWidth` / `casingEdgeWidthPx` |
| 端帽压制 | `src/editor/render/junction-terminals.js` | 89-144 |
| 重叠区求交 | `src/editor/geometry/road-overlap-regions.js` | 44-75 |
| 桥隧遮挡 | `src/editor/render/structured-road-occlusion.js` | 16-70 |
| 预渲染窗口 | `src/editor/render/scene-window.js` | 25-41 |
| DOM 复用 | `src/editor/render/retained-scene.js` | 92-175 |
| 拖拽补丁 | `src/editor/render/drag-scene.js` | 1-76 |
| 剖面派生 | `src/smart-roads/geometry/cross-section.js` | 17-43 |
| 侧路生成 | `src/editor/geometry/side-roads.js` | 10-56 |
| 类别目录 | `src/editor/model/catalog.js` | 349 项 |
| 工具手册 | `docs/MAP-TOOLS.md` | 47 条 |
