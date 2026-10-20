# 架空地图矢量编辑器（Cities Map Editor）

面向地图爱好者的在线矢量编辑工具，用于绘制架空地图的道路、河流、区域、铁路、标记（POI）。
类高德/百度地图的简约平面风格：纯色块、无 3D、无光影；无限画布（世界坐标）、节点级 Z 轴分层、
数据与渲染分离。

- 技术栈：Vite + 原生 JavaScript + Fabric.js（v7，矢量重绘）
- 存储格式：纯 JSON（扁平节点数组，无冗余键名）
- 部署：纯静态构建产物（`dist/`），可托管于任意静态站点

## 功能列表

| 类别 | 功能 |
|------|------|
| 绘制 | 钢笔绘制（直线 / PS 风格平滑点贝塞尔）、闭合、吸附支路、端点续绘 / 合并 / 闭合 |
| 编辑 | 节点 / 手柄 / 线段编辑、角点 ↔ 平滑切换、双击插值、右键删点、整体平移、Alt 分离共享节点 |
| 区域 | 单一「区域」分类共 8 种预设：基础三色（陆地 / 绿地 / 水域）+ 特殊用地 5 类（楼盘 `#E4EBF2` / 景区 `#FCF3EE` / 医院 `#FEEEEC` / 商场 `#F6ECF9` / 学校 `#EAF6FB`）；点卡片 = 设为绘制预设（画出来的就是选中的）；类型级共享 Z（无逐块 Z） |
| 工具抽屉 | 长按「区域」弹出抽屉：**区域增添**（画完与**同色相交**的区域自动合并成一块；新画的临时区域会被销毁，不留重复块）/ **区域删除**（**点击即删所选区域**，也可拖框批量删除；Ctrl+Z 可撤销） |
| 铁路 | 铁路（黑白相间）/ 地铁（单色实线）/ 航线（蓝色虚线），端点续绘 / 合并 / 闭合 |
| POI | 26 个内置 SVG 图标 + 自定义图标导入，水滴图钉（尖端 = 锚点），内联重命名，屏幕恒定尺寸 |
| 图层 | 右侧「图层」标签：**自动分类**（道路按等级 / 区域按用地 / 铁路按预设 / POI 按 8 组配色 / 文字单组）、**虚拟化列表**（上万对象也仅渲染几十行 DOM）、组级显隐 / 锁定、名称与 id 搜索、点击飞入定位；单对象可显隐 / 锁定（随存档） |
| 注记 | 道路名称：**锚点 = 画布内这段路可见部分的中间**（屏幕外忽略；可见不足 20px 才不显示；<5% 缩放只显示选中对象；字号 17px）；一条路一个名字（超长路才沿途多点）；同名且标签几乎重合才合并；默认**只显示已命名的路**（可切换）。文字注记：行政区划 / 地名（纯文字、拖动实时预览，可调字号 / 颜色 / 描边 / 旋转 / 对齐） |
| 样式 | 样式库（道路 / 铁路 / 区域 / POI 分类），自定义样式，快捷键 1/2/3/4 切换绘制样式 |
| Z 轴 | 节点 / 线段 / 道路级 Z（PageUp / PageDown），段级实际 Z 参与渲染排序（立交效果） |
| 选择 | 单选 / Shift 多选 / 框选（分类过滤抽屉），多选批量改样式 / 颜色 / 移动 / 删除 |
| 撤销 | 快照式事务撤销 / 重做（Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y），复制 / 剪切 / 粘贴（粘贴到鼠标处） |
| 底图 | 多底图导入 + 两点定距校准（含放大器）、选中调整大小 / 旋转 / 透明度、导出原图 |
| 背景 | 预设四色（透明 / 陆地 / 绿地 / 水域）+ 自定义 hex |
| 比例尺 | 实时比例尺条（1/2/5 nice 距离），地图单位可改（`crs.scale`） |
| 导出 | PNG 高清位图（当前视图 / 全部内容 × 1x / 2x / 4x；网格 / 背景 / 名称注记可各自开关）、SVG 矢量图、GeoJSON 数据 |
| 持久化 | localStorage 草稿自动保存、JSON 存档导入 / 导出 |
| 性能 | 视口裁剪、增量排序、命中空间哈希、低缩放 LOD 抽稀、重建 rAF 节流（10 万节点可用） |

## 快速开始

```bash
npm install        # 安装依赖
npm run dev        # 启动开发服务器（默认 http://localhost:5173）
npm run build      # 构建生产产物到 dist/
npm run preview    # 本地预览构建产物
npm test           # 运行全部测试（Vitest：单元测试 + 冒烟回归）
npm run test:perf  # 10 万节点性能压测（node 环境离屏全量构建）
```

首次启动无本地草稿时自动载入测试地图 `cities-map.json`，方便直接验收各功能。

## 快捷键

| 按键 | 功能 |
|------|------|
| `1` / `2` / `3` / `4` | 切换道路绘制样式（内置 4 预设） |
| `Enter` | 完成绘制（钢笔 / 区域 / 铁路） |
| `Esc` | 取消当前绘制 / 关闭弹窗 |
| `Backspace` | 删除上一个草稿节点 |
| `Delete` | 删除所选对象（段级 = 拆分道路，节点级 = 断开道路，端点 = 缩短） |
| `PageUp` / `PageDown` | 调整所选对象 Z 层级 |
| `Space`（按住） | 临时抓手平移（松开恢复原工具） |
| `Ctrl+Z` / `Ctrl+Shift+Z` / `Ctrl+Y` | 撤销 / 重做 |
| `Ctrl+C` / `Ctrl+X` / `Ctrl+V` | 复制 / 剪切 / 粘贴（粘贴到鼠标处） |
| `Ctrl+S` / `Ctrl+O` / `Ctrl+N` | 保存 / 打开 / 新建 |
| 双击 | 节点：角点 ↔ 平滑切换；线段：插值新点；POI：改名 |
| 右键 | 空白：取消创建；草稿点 / 节点：删除（共享节点受保护） |
| `Alt` + 拖动 | 共享节点分离、非对称手柄 |

完整说明见菜单「帮助 > 快捷键列表」。

## 存档格式（JSON）

```jsonc
{
  "version": 1,
  "crs": { "type": "local", "scale": 1 },          // 1 世界单位 = X km（比例尺换算）
  "background": "transparent",                      // transparent | land | green | water | #hex
  "roads":    [{ "id", "z", "preset", "styleId", "width", "fill", "stroke", "closed", "nodeStyles", "points" }],
  "regions":  [{ "id", "type": "land|green|water", "fill", "stroke", "opacity", "points" }],  // Z = 类型级共享
  "rails":    [{ "id", "z", "preset": "rail|metro|air", "width", "fill", "stroke", "dashed", "closed", "points" }],
  "pois":     [{ "id", "x", "y", "icon", "label", "color", "fixed" }],
  "styles":   [{ "id", "name", "preset", "width", "fill", "stroke" }],
  "basemaps": [{ "id", "src", "originalName", "x", "y", "worldWidth", "worldHeight", "rotation", "visible", "opacity" }],
  "poiIcons": [{ "id", "name", "svg" }]
}
```

- 节点为扁平数组 `[x, y, z, ix, iy, ox, oy, ...]`（stride 7）：`(ix, iy)` 入向手柄、`(ox, oy)` 出向手柄，
  手柄与节点坐标相同表示该侧直线；旧版 stride 3 / 5 存档载入自动迁移。
- 坐标单位 = 世界单位（默认 1 单位 = 1km，`crs.scale` 可改）；精度 1mm（6 位小数）。
- 旧字段（`color` → `fill`、`outlineColor` → `stroke`、单图 `basemap` → `basemaps`）载入时自动迁移。

## 导出说明

- **PNG**：文件菜单「导出 PNG…」→ 范围（当前视图 = 所见即所得 / 全部内容 = 内容包围盒 + 边距）、
  倍率（1x / 2x / 4x）、网格 / 背景（各自独立开/关）。弹窗内**实时预览**（缩略图 + 输出尺寸 / 体积 / 分块数 / 警告），
  预览与实际下载**同源同参数**（看到的即得到的）。
- **倍率语义 = 输出像素密度**：线宽、虚线间距、POI 水滴与字号、网格线宽随倍率**同步放大**，
  因此 `导出像素 = 编辑界面屏幕像素 × 倍率`——1x 与 4x 的画面比例完全一致，4x 只是更清晰
  （不会出现"倍率变大反而线更细/内容更小"）。网格与背景开关直接决定导出内容，取消勾选即不导出对应图层。
- **高精度不降倍**：单边超过 8192px 时自动**分块渲染再拼接**（每块外扩 2px 再裁回，消除接缝断线），
  突破浏览器单 canvas 上限（最高 32767px）；内存超 1.5GB 会弹窗确认，真实限制只有浏览器内存。
- **SVG**：「导出 SVG…」同范围选项，输出矢量（viewport 变换已烘焙进 viewBox，可被任意 SVG 查看器缩放无损）；
  矢量无像素密度语义，倍率不参与（导出时按 1x）。
- **GeoJSON**：「导出 GeoJSON」直接导出道路 / 区域 / 铁路 / POI 要素（线 / 面 / 点 + 属性）。
  坐标为世界单位（虚构本地坐标系，`crs` 注明 `urn:cities-map-editor:local`），不做经纬度换算。
- 低缩放大道路导出时与编辑界面一致走 LOD 抽稀（判断依据是**编辑缩放**，不受导出倍率影响）。

## 测试

```bash
npm test           # Vitest：tests/unit/*（导出/几何等纯函数）+ tests/smoke.suite.mjs（既有 1892 行冒烟回归）
npm run test:smoke # 单独运行 node 版冒烟（不依赖 Vitest）
npm run test:perf  # 10 万节点离屏全量构建压测（20% 逐段渲染 vs 0.5% LOD 抽稀 + 内存增量）
```

浏览器端性能基准：URL 加 `?bench=1` 后控制台 `window.__bench.generate100k()` / `measure()`。

跨浏览器人工验收：见 `docs/browser-checklist.md`（Chrome / Edge / Firefox；Safari 需 macOS 真机）。

## 项目结构

```
src/
  core/       渲染引擎：Camera、Renderer（fabric 封装 + 层级排序）、Road/Region/Rail/Poi/Grid 渲染器、
              BasemapLayer（DOM 底图层）、exportScene（离屏导出场景）、roadGeometry/roadIntersections
  models/     数据模型：mapData（create*）、nodes（扁平节点数组）、roadPresets/roadStyles/regionPresets/
              railPresets/poiPresets/scaleUtils/roadSplit（拆分语义）
  store/      MapStore（状态 + 撤销重做事务）、persistence（草稿/存档 + normalizeMap 迁移）、
              clipboard（复制剪切粘贴）、geoExport（GeoJSON）
  tools/      工具：PenTool（钢笔/吸附/续绘）、SelectTool（节点编辑/多选/框选/命中哈希）、
              RegionTool、RailTool、PoiTool
  ui/         界面：menubar、toolbar（含选择过滤抽屉）、propertyPanel、stylePanel（样式库）、
              statusbar、scalebar、zoom-control、basemapDialog、unitDialog、exportDialog
  utils/      geometry（贝塞尔/相交/多边形）、svgPath（SVG path 变换）、dragDelta（拖拽增量）
  dev/        bench.js（?bench=1 性能基准）
tests/
  smoke.mjs            既有冒烟（node:assert，1892 行）
  smoke.suite.mjs      Vitest 包装（纳入统一报告）
  unit/                单元测试（geoExport / exportScene）
  perf/                10 万节点压测脚本
  helpers/             DOM 桩（node 下实例化 fabric）
  iconFromBaidu/ svgFromRemixicon/  图标素材来源
docs/                  browser-checklist.md（跨浏览器验收清单）
```

## 设计原则（勿回归）

- **一切样式说话**：样式 = `{ 名称, id, 等级, 默认宽度, fill, stroke }`；应用 = 覆盖（整路全覆盖 /
  节点线段微调两种入口语义不同）；宽度可自由覆盖。
- **无描边 + 全局底层轮廓**：道路双层渲染（描边在路面之下），路口自然融合；全部对象 `objectCaching=false`
  矢量重绘，高缩放下零失真。
- **渲染分层**：排序键 `(worldZ, typeRank, groupKey, layerRank, gradeRank, roadOrder, segOrder)`——
  区域 < 网格 < 道路 < 铁路 < POI（后放置者在上）；底图 DOM 层覆盖全部（参考用途）。
- **单画布三层级**：区域 + 网格 + 道路/铁路/POI 同画布，网格不被区域遮挡也不压道路。
- 全项目不使用 emoji，图形一律内联 SVG。
