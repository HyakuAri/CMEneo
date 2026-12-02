/**
 * neo · 契约层（波次 0 冻结；只写 JSDoc，无运行时代码）
 *
 * 本文件是全工程**唯一的跨层数据契约**。任何模块都不得在别处定义跨层数据结构，
 * 也不得私自扩展字段；要改契约先改这里，并在 `docs/changes/` 留报告。
 *
 * ── 单位与坐标 ────────────────────────────────────────────────
 * - 世界坐标单位是 **km**（1 世界单位 = 1 km），精度 1e-6 km = 1 mm。
 * - 世界 y 轴**向下**（与屏幕同向），因此 View 变换里不需要翻转 y。
 * - 屏幕坐标单位是 **CSS px**（不是设备像素）；`View.dpr` 负责乘到 canvas 上。
 * - 变换公式：`screen = (world - base) * scale + offset`，见 {@link View}。
 * - 100% 缩放 = 1000 px/km（`BASE_SCALE`），见第 4 章与附录 B。
 *
 * ── 节点数组（stride 7，第 4.6 节）────────────────────────────
 * ```
 * points = [x1,y1,z1,ix1,iy1,ox1,oy1,  x2,y2,z2,ix2,iy2,ox2,oy2, ...]
 * ```
 * | 字段 | 含义 |
 * |---|---|
 * | `x, y` | 坐标（km） |
 * | `z` | 节点级高度（km）；**段级 Z = 段起点节点的 z**，负值有效 |
 * | `ix, iy` | 入向手柄 = 上一段三次贝塞尔的第 2 控制点 |
 * | `ox, oy` | 出向手柄 = 下一段三次贝塞尔的第 1 控制点 |
 * 手柄 == 自身坐标 表示该侧为直线；两侧都是自身坐标 → 该段用 `L`，否则用 `C`。
 *
 * ── 版本 ──────────────────────────────────────────────────────
 * | version | 内容 | 说明 |
 * |---|---|---|
 * | 1 | 旧工程存档 | `preset/width/fill/stroke` 平铺、`nodeStyles`、stride 3/5 |
 * | 2 | neo 第一版 | `category` + `style{}` + `styleRanges[]` + `nameCustom` |
 * | 3 | neo 断面版 | v2 + `profile` + `spans`（第 4.7 / 4.8 节） |
 *
 * 第 4.1 节的 typedef 写的是 `version: 2`，而第 4.8 节的完整示例是 `"version": 3`；
 * 本文档以 4.8 的示例为准（它带 profile/spans，是唯一可照着写样本的完整示例），
 * 并保留 v2 作为可载入的中间版本，见 `l0-model/schema.js` 的 `migrate()`。
 *
 * ── 分层（只准往下 import）────────────────────────────────────
 * ```
 * l6-ui → l5-store → l5-commands
 *   ↓        ↓           ↓
 * l4-tools → l4-hit    l2-scene
 *   ↓                    ↓
 * l3-backend ←───────────┘
 *   ↓
 * l1-* → l0-*（l0-geom 是叶子：零 import，可被任何 l0 子域依赖）
 * ```
 * 每个模块只通过 `Project` / `View` / `Scene` / `DrawItem` / `Command` 与外界通信。
 * `src/debug.js` 是零依赖的基础设施叶子，任何层可 import。
 */

/* ============================================================
 * Project —— 存档格式（唯一落盘真值）
 * ============================================================ */

/**
 * 地图存档根对象。
 * @typedef {Object} Project
 * @property {number} version               当前为 3，见文件头版本表
 * @property {Crs} crs
 * @property {Extent} extent                地图范围（km）
 * @property {Road[]} roads
 * @property {Region[]} regions
 * @property {Rail[]} rails
 * @property {Poi[]} pois
 * @property {TextNote[]} texts             纯净文字注记（独立实体，不是标签）
 * @property {Style[]} styles               用户自定义样式（内置预设样式不存盘）
 * @property {Basemap[]} basemaps
 * @property {PoiIcon[]} poiIcons           用户导入的 POI 图标（SVG 源码）
 * @property {ProjectMeta} meta
 */

/**
 * 坐标参考：本地平面坐标，不做投影。
 * @typedef {Object} Crs
 * @property {'local'} type
 * @property {number} scale                 每 1 世界单位 = X km（默认 1）
 */

/**
 * 地图范围（km）。用于"适合画布"与网格尺度；数据可越界。
 * @typedef {Object} Extent
 * @property {number} width
 * @property {number} height
 */

/**
 * @typedef {Object} ProjectMeta
 * @property {string} name
 * @property {number} created               epoch ms；由 store 在保存时写入（schema 不造默认时间）
 * @property {number} modified
 */

/**
 * 道路。**普通路 = `profile: null`；断面路 = `profile` 为对象**（第 4.7 节）。
 * @typedef {Object} Road
 * @property {string} id
 * @property {number[]} points              stride 7 节点数组（见文件头）
 * @property {boolean} closed
 * @property {number} z                     道路级 Z（节点 z 优先；v1 迁移用）
 * @property {string} category              道路类别（快速路/主路/次级/支路…，目录见 l0-model/catalog）
 * @property {Profile|null} profile         断面声明；null = 普通路（**默认**，不自动升级）
 * @property {{width:number, fill:string, stroke:string}} style
 * @property {StyleRange[]} styleRanges     区间样式覆盖（取代旧的 nodeStyles）
 * @property {Span[]} spans                 结构区段（桥/隧/地面 + level）
 * @property {-1|0|1} level                 平面层次（-1 地下 / 0 地面 / 1 高架）
 * @property {'ground'|'bridge'|'tunnel'} structure
 * @property {'no'|'yes'|'-1'} oneway       断面路忽略此字段（方向由 band.direction 决定）
 * @property {'right'|'left'} drivingSide
 * @property {Object} properties            自由扩展字段（不参与渲染）
 * @property {boolean} visible
 * @property {boolean} locked
 * @property {string} name
 * @property {boolean} nameCustom           用户是否编辑过名称（决定是否显示路名）
 */

/**
 * 区间样式覆盖。**段**指 `i -> i+1` 这一段；闭合路的最后一段是 `n-1 -> 0`。
 * `from`/`to` 都是**段起点节点下标**，闭区间。
 * @typedef {Object} StyleRange
 * @property {number} from
 * @property {number} to
 * @property {{fill?:string, stroke?:string, width?:number}} style
 */

/**
 * 结构区段（第 6.5 节）。`from`/`to` 是节点下标，闭区间。
 * @typedef {Object} Span
 * @property {number} from
 * @property {number} to
 * @property {'bridge'|'tunnel'|'ground'} kind
 * @property {-1|0|1} level
 */

/**
 * 区域（面）。Z 是**类型级共享值**，不可逐块调；
 * 洞与块对齐：`holes[0]` 属于 `points`，`holes[i]` 属于 `pieces[i-1]`（第 6.4 节，洞是一等环）。
 * @typedef {Object} Region
 * @property {string} id
 * @property {'land'|'green'|'water'} type
 * @property {string} preset                生效预设 id（基础类型或特殊用地；`preset === type` 表示基础类型）
 * @property {number} z                     类型级 Z（land -3 < green -2 < water -1 < 道路 0）
 * @property {number} typeIndex             zoneRank：同 z 时的稳定次序
 * @property {number[]} points              主块，stride 7
 * @property {number[][]} pieces            副块（多块区域），每项 stride 7
 * @property {number[][][]} holes           洞环，与 `[points, ...pieces]` 对齐
 * @property {string} fill
 * @property {string} stroke                常态不描边（第 2.4 节 E6），仅选中时另画强调边框
 * @property {number} opacity
 * @property {true} closed                  区域恒闭合
 * @property {boolean} visible
 * @property {boolean} locked
 * @property {string} name
 */

/**
 * 铁路 / 地铁 / 航线。
 * @typedef {Object} Rail
 * @property {string} id
 * @property {number[]} points              stride 7
 * @property {boolean} closed
 * @property {number} z                     逐条可调；节点 z 与它同步
 * @property {'rail'|'metro'|'air'} preset
 * @property {{width:number, fill:string, stroke:string, dash:number[]|null}} style
 * @property {boolean} visible
 * @property {boolean} locked
 * @property {string} name
 */

/**
 * POI。`x,y` 是**图标尖端锚点**（水滴尖 = 点击点）。
 * @typedef {Object} Poi
 * @property {string} id
 * @property {number} x
 * @property {number} y
 * @property {string} icon                  内置图标 id 或 `custom:<poiIconId>`
 * @property {string} label                 显示文本（缺省 = 图标默认名）
 * @property {boolean} labelCustom          用户是否编辑过标签
 * @property {string} color                 图标色（缺省取图标组色）
 * @property {boolean} fixed                不随缩放变化（任何缩放保持尺寸、不被隐藏）
 * @property {boolean} visible
 * @property {boolean} locked
 */

/**
 * 纯净文字注记（行政区划名等）。与路名/面名自动标注无关：这是用户画的独立实体。
 * @typedef {Object} TextNote
 * @property {string} id
 * @property {number} x
 * @property {number} y
 * @property {string} text
 * @property {number} size                  屏幕字号（CSS px）
 * @property {string} color
 * @property {string} stroke                白描边色（paint-order 先 stroke 后 fill）
 * @property {number} rotation              度
 * @property {'left'|'center'|'right'} align
 * @property {boolean} visible
 * @property {boolean} locked
 */

/**
 * 用户自定义道路样式（第 6.9 节）。内置预设样式不存盘，见 l0-model/catalog。
 * @typedef {Object} Style
 * @property {string} id
 * @property {string} name
 * @property {string} category              样式对应的道路类别
 * @property {number} width
 * @property {string} fill
 * @property {string} stroke
 * @property {boolean} builtin
 */

/**
 * 底图（第 11 步语义：原图不压缩，src = 原始 dataURL）。
 * @typedef {Object} Basemap
 * @property {string} id
 * @property {string} src
 * @property {string} originalName
 * @property {number} x                     左上角世界坐标
 * @property {number} y
 * @property {number} worldWidth            km；纵横比由原图保持
 * @property {number} worldHeight
 * @property {number} rotation              度，绕图片中心
 * @property {boolean} visible
 * @property {number} opacity
 */

/**
 * 用户导入的 POI 图标。
 * @typedef {Object} PoiIcon
 * @property {string} id
 * @property {string} name
 * @property {string} svg                   SVG 源码字符串
 */

/* ============================================================
 * Profile —— 断面声明（第 4.7 节，工程地基）
 * ============================================================ */

/**
 * 断面声明。存**用户语义**（车道数 × 车道宽），不存展开后的左右宽度；
 * 展开规则见第 4.7.3 节，由 `l1-profile` 在运行时算，**不存盘**。
 * 只对 `smartRoadAllowed(category)` 为真的类别启用；小路保持 `profile: null`。
 * @typedef {Object} Profile
 * @property {'oneway'|'undivided'|'divided'} mode
 * @property {number} carriagewayWidth      单车道宽（m）
 * @property {number} lanesPerDirection     单向车道数
 * @property {number} medianWidth           中央分隔带（m），仅 divided 生效
 * @property {{left:ProfileSide, right:ProfileSide}} sides
 * @property {{left:boolean, right:boolean, width:number}} sidewalk
 * @property {{left:boolean, right:boolean, width:number}} cycle
 */

/**
 * 断面里的一侧（辅路）。
 * @typedef {Object} ProfileSide
 * @property {boolean} enabled
 * @property {number} width                 辅路宽度（m）
 * @property {number} gap                   与主路外缘的净距（m）
 * @property {string} type                  辅路的 category
 */

/**
 * 展开后的一条物理条带（**运行时产物，不存盘**）。
 * @typedef {Object} Band
 * @property {string} key                   'median'|'forward'|'backward'|'side_L'|'side_R'|'sidewalk_L'|…
 * @property {number} offset                相对中线的偏移（m，正 = drivingSide 的右手侧）
 * @property {number} width                 m
 * @property {'yes'|'-1'} direction         该带的车行方向（oneway 箭头用）
 * @property {'carriageway'|'median'|'side'|'sidewalk'|'cycle'} role
 */

/* ============================================================
 * View / Scene / DrawItem —— 渲染输入（第 4.2 / 4.3 节）
 * ============================================================ */

/**
 * 视图变换：`screen = (world - base) * scale + offset`。
 * `base` 是渲染基准点：平移时只改 offset；大坐标高缩放下用 rebase 把中间值拉回小量级
 * （数学见 `_已废弃/src/core/Camera.js`，接口不变，别重写）。
 * @typedef {Object} View
 * @property {number} scale                 px per km（100% = 1000）
 * @property {number} baseX                 渲染基准点（世界坐标）
 * @property {number} baseY
 * @property {number} offsetX               base 在屏幕上的位置（CSS px）
 * @property {number} offsetY
 * @property {number} width                 视口宽（CSS px）
 * @property {number} height
 * @property {number} dpr                   设备像素比
 */

/**
 * 一次渲染的完整输入。三条强制保证：
 * 1. 纯函数产物（同输入必得同输出，可哈希）
 * 2. 只含可见项（视口外含 1.7× 边距外**不进入** items）
 * 3. 已排序（后端按数组顺序画，**不得重排、不得裁剪、不得解析样式**）
 * @typedef {Object} Scene
 * @property {View} view
 * @property {number} zoom                  = view.scale / 1000
 * @property {number} lodLevel              0..4
 * @property {string} key                   内容哈希（缓存键）
 * @property {DrawItem[]} items             已排序、已裁剪、样式已解析
 * @property {DrawItem[]} decorations       叠加层（选择框/手柄/草稿），画在 items 之上
 * @property {SceneImage[]} images          本帧用到的位图（底图、自定义图标）
 */

/**
 * @typedef {Object} SceneImage
 * @property {string} id
 * @property {string} src
 * @property {number[]} transform           图像像素空间 -> 世界坐标 的仿射矩阵 `[a,b,c,d,e,f]`
 */

/**
 * 一个绘制单元。`key` 是稳定的身份串，形如
 * `casing:road_5:0` / `surface:road_5:forward` / `area:region_2:0` / `label:road_5` / `icon:poi_3`。
 * @typedef {Object} DrawItem
 * @property {string} key
 * @property {'casing'|'surface'|'area'|'text'|'icon'|'image'} kind
 * @property {number[]} z                   排序键分量（字典序升序绘制）；后端只读不比较，items 已排好
 * @property {DrawItemGeometry} geometry
 * @property {DrawItemStyle} style
 * @property {string} [text]                仅 kind='text'：要绘制的字符串
 * @property {string} [imageId]             仅 kind='icon'/'image'：引用 Scene.images 里的 id
 * @property {number[]} [transform]         世界坐标仿射矩阵 `[a,b,c,d,e,f]`；
 *                                          text 只取旋转分量 `atan2(b, a)`（位置/字号另算）
 */

/**
 * 绘制几何。
 * `points` 一律 stride 7：`polyline` 忽略手柄；`bezier` 用手柄生成 C 曲线；
 * `polygon` 闭合填充；`point` 只取前两个数（icon/text 的锚点）。
 * @typedef {Object} DrawItemGeometry
 * @property {'polyline'|'polygon'|'bezier'|'point'} type
 * @property {number[]} points
 * @property {boolean} closed
 * @property {number[][]} [subpaths]        附加子环（洞 / 多块）。与 points 一起按 evenodd 填充。
 *                                          第 4.3 节只写了单环，而第 4.1 节的 Region 有 holes/pieces，
 *                                          故在冻结时补上这一个可选字段（见 docs/changes 报告）。
 */

/**
 * 已解析的样式。所有像素语义字段都是 **CSS px**，后端负责按 `View.scale` 折算成世界单位。
 * @typedef {Object} DrawItemStyle
 * @property {string} fill                  CSS 颜色；'none' = 不填充
 * @property {string} stroke                CSS 颜色；'none' = 不描边
 * @property {number} width                 CSS px；kind='text' 时是白描边宽度
 * @property {number[]|null} dash           CSS px 段长；null = 实线
 * @property {number} opacity               0..1
 * @property {'butt'|'round'|'square'} lineCap
 * @property {'round'|'miter'|'bevel'} lineJoin
 * @property {number} fontSize              CSS px（仅 text）
 * @property {string} fontFamily            仅 text
 * @property {'left'|'center'|'right'} [textAlign]  仅 text，缺省 'center'
 */

/* ============================================================
 * Command / Tool —— 交互层与数据层的唯一通道（第 4.4 / 4.5 节）
 * ============================================================ */

/**
 * 命令：**纯函数**，接收旧 Project，返回新 Project（不做 in-place 修改）。
 * 工具不得直接改 project，必须 dispatch 命令（第 1.3 节禁止 4）。
 * @typedef {Object} Command
 * @property {string} id
 * @property {string} label
 * @property {(project: Project) => Project} apply
 */

/**
 * @typedef {Object} Tool
 * @property {string} id
 * @property {(ctx: ToolCtx) => void} activate
 * @property {(ctx: ToolCtx) => void} deactivate
 * @property {(ctx: ToolCtx, pt: WorldPoint, ev: PointerEvent) => void} [onPointerDown]
 * @property {(ctx: ToolCtx, pt: WorldPoint, ev: PointerEvent) => void} [onPointerMove]
 * @property {(ctx: ToolCtx, pt: WorldPoint, ev: PointerEvent) => void} [onPointerUp]
 * @property {(ctx: ToolCtx, ev: KeyboardEvent) => void} [onKeyDown]
 * @property {(ctx: ToolCtx) => DrawItem[]} [overlay]
 */

/**
 * @typedef {Object} ToolCtx
 * @property {Project} project              只读
 * @property {View} view                    只读
 * @property {Selection} selection
 * @property {(cmd: Command) => void} dispatch
 * @property {() => void} requestRedraw
 */

/**
 * 选择状态。`ids` 是要素级选中，`nodes` 是节点级选中（`"road_5#3"` 形式）。
 * @typedef {Object} Selection
 * @property {string[]} ids
 * @property {Set<string>} nodes
 */

/**
 * 世界坐标点（km）。
 * @typedef {Object} WorldPoint
 * @property {number} x
 * @property {number} y
 */

export {}
