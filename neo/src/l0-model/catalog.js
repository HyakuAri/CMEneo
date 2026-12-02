/**
 * l0-model · 类别目录（道路 / 铁路 / 用地预设的**唯一权威**）
 *
 * 这里只有数据与查表函数，没有任何渲染逻辑：
 * - 道路：14 个类别（`width` 是决策 D4 的**参考宽度**：20% 缩放下的 CSS px；`minZoom` 低于就不画）；
 * - 铁路：3 个预设（rail / metro / air）；
 * - 用地：3 个基础类型（land / green / water）+ 12 个特殊预设（楼盘 / 景区 / 医院 / 商场 / 学校 …）。
 *
 * ── 为什么手写目录而不是引库（规则 2）──────────────────────────
 * 这是**本项目的美术与语义数据**，没有可用的现成库；参考旧工程 4 个道路预设与 5 个用地预设
 * （第 5.1 节：`*Presets.js` → `catalog.js`），按第 2.4 节"别抄它的 349 个类别"的要求收敛到 30 出头。
 *
 * ── 与 `elements.js` 的关系 ──────────────────────────────────
 * `elements.js` 原先自带一份临时表（迁移缺字段的旧存档用），它现在**改为调用本模块**，
 * 两边不再各存一份数值。改颜色/宽度只改这里。
 *
 * ── 规则 4（可观测）──────────────────────────────────────────
 * `catalogStats()` 返回各类条目数，测试与调试 HUD 用。
 */

/** 道路缺省类别（旧工程次级路；也是未知类别的兜底） */
export const DEFAULT_ROAD_CATEGORY = 'secondary'

/**
 * 道路类别。
 * - `width`：决策 D4 的参考宽度（20% 缩放下的 CSS px），实际宽度按 `w × (缩放/0.2)^0.5` 钳制；
 * - `fill` / `stroke`：路面 / 描边色；
 * - `minZoom`：低于这个缩放不画（与 LOD 一起解决性能）；
 * - `smart`：是否允许断面（第 4.7.5 节：只对 motorway / trunk / primary / secondary / tertiary）。
 * @type {Array<{id:string, name:string, width:number, fill:string, stroke:string, minZoom:number, smart:boolean}>}
 */
export const ROAD_CATEGORIES = [
  { id: 'expressway', name: '快速路', width: 16, fill: '#F9D6A4', stroke: '#EFB577', minZoom: 0, smart: true },
  { id: 'trunk', name: '主干路', width: 14, fill: '#FBEDC0', stroke: '#F7CF91', minZoom: 0, smart: true },
  { id: 'primary', name: '次干路', width: 12, fill: '#FBEDC0', stroke: '#F7CF91', minZoom: 0.02, smart: true },
  { id: 'secondary', name: '支路', width: 8, fill: '#FFFFFF', stroke: '#BBC3BF', minZoom: 0.05, smart: true },
  { id: 'tertiary', name: '街巷', width: 6, fill: '#FFFFFF', stroke: '#C9CFCB', minZoom: 0.1, smart: true },
  { id: 'residential', name: '居住区路', width: 5, fill: '#FFFFFF', stroke: '#D3D8D4', minZoom: 0.15, smart: false },
  { id: 'living', name: '生活性道路', width: 4, fill: '#FFFFFF', stroke: '#D3D8D4', minZoom: 0.2, smart: false },
  { id: 'service', name: '内部道路', width: 3, fill: '#FFFFFF', stroke: '#DDE1DE', minZoom: 0.25, smart: false },
  { id: 'branch', name: '匝道', width: 4, fill: '#FFFFFF', stroke: '#BBC3BF', minZoom: 0.25, smart: false },
  { id: 'ramp', name: '接入道', width: 4, fill: '#FBEDC0', stroke: '#F7CF91', minZoom: 0.2, smart: false },
  { id: 'pedestrian', name: '步行道', width: 2, fill: '#F7F7F5', stroke: '#C9CFCB', minZoom: 0.4, smart: false },
  { id: 'cycleway', name: '非机动车道', width: 2, fill: '#EAF6FB', stroke: '#9FC3D6', minZoom: 0.4, smart: false },
  { id: 'track', name: '土路', width: 2, fill: '#FFFFFF', stroke: '#C9CFCB', minZoom: 0.5, smart: false },
  { id: 'steps', name: '阶梯', width: 2, fill: '#FFFFFF', stroke: '#B9BFBB', minZoom: 0.5, smart: false },
]

/** 道路类别索引（id → 条目） */
const ROAD_BY_ID = new Map(ROAD_CATEGORIES.map((c) => [c.id, c]))

/**
 * 铁路 / 地铁 / 航线预设（第 6.7 节：rail 6px 黑白相间 / metro 3px 单色 / air 8px 虚线）。
 * @type {Object<string, {id:string, name:string, width:number, fill:string, stroke:string, dash:number[]|null}>}
 */
export const RAIL_PRESETS = {
  rail: { id: 'rail', name: '铁路', width: 6, fill: '#FFFFFF', stroke: '#111111', dash: null },
  metro: { id: 'metro', name: '地铁', width: 3, fill: '#4A5F70', stroke: 'none', dash: null },
  air: { id: 'air', name: '航线', width: 8, fill: '#5B8DEF', stroke: 'none', dash: [12, 8] },
}

/**
 * 区域基础类型（第 2.4 节 C4：类型级共享 Z；z 越低越靠下）。
 * @type {Object<string, {id:string, name:string, fill:string, z:number, typeIndex:number}>}
 */
export const REGION_BASE_TYPES = {
  land: { id: 'land', name: '陆地', fill: '#F1F3F9', z: -3, typeIndex: 0 },
  green: { id: 'green', name: '绿地', fill: '#CAEEC7', z: -2, typeIndex: 1 },
  water: { id: 'water', name: '水域', fill: '#A1DAF3', z: -1, typeIndex: 2 },
}

/** 区域基础类型 id 列表（顺序即 typeIndex 顺序） */
export const REGION_TYPES = ['land', 'green', 'water']

/**
 * 特殊用地预设（旧工程 5 个 + 本项目补齐到 12 个）。
 * `z` 从 -2.9 起每条 +0.05：都在陆地（-3）之上、道路（0）之下；`typeIndex` 决定同 z 时的稳定次序。
 * 这些预设**属于 land 类型**（`baseType: 'land'`）。
 * @type {Object<string, {id:string, name:string, fill:string, z:number, typeIndex:number}>}
 */
export const LAND_USE_PRESETS = {
  community: { id: 'community', name: '楼盘', fill: '#E4EBF2', z: -2.9, typeIndex: 3 },
  ancientTravelSpot: { id: 'ancientTravelSpot', name: '景区', fill: '#FCF3EE', z: -2.85, typeIndex: 4 },
  hospital: { id: 'hospital', name: '医院', fill: '#FEEEEC', z: -2.8, typeIndex: 5 },
  shopping: { id: 'shopping', name: '商场', fill: '#F6ECF9', z: -2.75, typeIndex: 6 },
  school: { id: 'school', name: '学校', fill: '#EAF6FB', z: -2.7, typeIndex: 7 },
  industrial: { id: 'industrial', name: '工业', fill: '#EDEDEA', z: -2.65, typeIndex: 8 },
  airport: { id: 'airport', name: '机场', fill: '#E8EAF2', z: -2.6, typeIndex: 9 },
  park: { id: 'park', name: '公园', fill: '#DFF3DA', z: -2.55, typeIndex: 10 },
  scenic: { id: 'scenic', name: '风景区', fill: '#FCF3EE', z: -2.5, typeIndex: 11 },
  university: { id: 'university', name: '高校', fill: '#EEF3FB', z: -2.45, typeIndex: 12 },
  plaza: { id: 'plaza', name: '广场', fill: '#F2F2EF', z: -2.4, typeIndex: 13 },
  cemetery: { id: 'cemetery', name: '墓园', fill: '#E7EDE7', z: -2.35, typeIndex: 14 },
}

/**
 * 查道路类别（未知 id 回落到 `secondary`，并保持 id 原样？—— 不：回落到缺省条目，id 用缺省类别）。
 * @param {string} id
 * @returns {{id:string, name:string, width:number, fill:string, stroke:string, minZoom:number, smart:boolean}}
 */
export function roadCategory(id) {
  return ROAD_BY_ID.get(String(id)) ?? ROAD_BY_ID.get(DEFAULT_ROAD_CATEGORY)
}

/**
 * 查铁路预设（未知 id 回落 `rail`）。
 * @param {string} id
 * @returns {{id:string, name:string, width:number, fill:string, stroke:string, dash:number[]|null}}
 */
export function railPreset(id) {
  return RAIL_PRESETS[String(id)] ?? RAIL_PRESETS.rail
}

/**
 * 类别是否允许断面（第 4.7.5 节；`motorway` 是 `expressway` 的同义写法，两套都认）。
 * @param {string} category
 * @returns {boolean}
 */
export function smartRoadAllowed(category) {
  const id = String(category)
  if (id === 'motorway') return true
  return !!ROAD_BY_ID.get(id)?.smart
}

/**
 * 用地预设解析：先查特殊预设，再查基础类型；都没有则回落到 land。
 * 返回**归一后的完整规格**（旧存档缺 z / fill 时就是靠它补齐）。
 * @param {string} preset
 * @param {string} [type] 基础类型（land/green/water）
 * @returns {{id:string, name:string, fill:string, z:number, typeIndex:number, baseType:string}}
 */
export function regionSpec(preset, type) {
  const id = String(preset ?? '')
  const special = LAND_USE_PRESETS[id]
  if (special) return { ...special, baseType: 'land' }
  const base = REGION_BASE_TYPES[id] ?? REGION_BASE_TYPES[String(type ?? '')] ?? REGION_BASE_TYPES.land
  return { ...base, baseType: base.id }
}

/**
 * 目录规模（规则 4：调试 HUD / 测试用）。
 * @returns {{roads:number, rails:number, baseTypes:number, landUse:number, total:number}}
 */
export function catalogStats() {
  const roads = ROAD_CATEGORIES.length
  const rails = Object.keys(RAIL_PRESETS).length
  const baseTypes = REGION_TYPES.length
  const landUse = Object.keys(LAND_USE_PRESETS).length
  return { roads, rails, baseTypes, landUse, total: roads + rails + baseTypes + landUse }
}
