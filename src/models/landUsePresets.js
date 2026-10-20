/**
 * 区域预设表（第 19 步）：基础类型 + 特殊用地
 *
 * 设计要点（用户确认）：
 *   - **基础类型**（陆地/绿地/水域）保持原语义：类型级共享 Z（-3/-2/-1）、常态无描边；
 *   - **特殊用地**（楼盘/景区/医院/商场/学校）用于"划片区"：多边形填色 + 指定浅色；
 *   - 用地**填充色由用户指定**（浅色底），图标沿用同名 POI 图标便于识别；
 *   - **不引入逐块 Z**（保持用户确认的类型级共享语义）：每种用地一个类型级 z，
 *     同类共享；同一 z 内用 typeIndex 做稳定次序（见 Renderer.compareLayerData 的 zoneRank）。
 *
 * 数据落库：region.preset（缺省 = region.type）。旧存档无 preset 时按 type 回退，
 * 因此 normalizeMap 只需 `preset || type` 即可，零迁移成本。
 */

import { REGION_TYPES, REGION_TYPE_ORDER, REGION_TYPE_Z, getRegionTypeZ, darken } from './regionPresets.js'
import { getPoiIcon } from './poiPresets.js'

/**
 * 特殊用地清单（用户指定，勿改）：
 *   id 与 POI 图标 id 对齐（便于图标复用），**填充色为用户指定的浅色**（不取 POI 组色
 *   —— 用地是大色块，用浅色底 + 同名图标，视觉与 POI 水滴协调但不抢眼）。
 *   楼盘 / 景区 / 医院 / 商场 / 学校 —— 仅这 5 种。
 * z：落在基础类型区间之内（-3 ~ -1），低于道路 z=0；typeIndex 为同 z 时的稳定次序。
 */
const LAND_USE_DEFS = [
  { id: 'community', label: '楼盘', icon: 'community', fill: '#E4EBF2' },
  { id: 'ancientTravelSpot', label: '景区', icon: 'ancientTravelSpot', fill: '#FCF3EE' },
  { id: 'hospital', label: '医院', icon: 'hospital', fill: '#FEEEEC' },
  { id: 'shopping', label: '商场', icon: 'shopping', fill: '#F6ECF9' },
  { id: 'school', label: '学校', icon: 'school', fill: '#EAF6FB' },
]

/** 特殊用地 z 基准：从 -2.9 起，每条 +0.05（保持低于绿地 -2 之上、高于陆地 -3 的层次感） */
const LAND_USE_Z_BASE = -2.9
const LAND_USE_Z_STEP = 0.05

/** 全部区域预设（基础 3 + 特殊用地 12） */
export const REGION_PRESETS = (() => {
  const out = {}
  REGION_TYPE_ORDER.forEach((id, i) => {
    const t = REGION_TYPES[id]
    out[id] = {
      id,
      label: t.label,
      fill: t.fill,
      stroke: darken(t.fill, 0.15),
      z: REGION_TYPE_Z[id],
      kind: 'base',
      typeIndex: i,
      poiIcon: null,
      baseType: id,
    }
  })
  LAND_USE_DEFS.forEach((d, i) => {
    const fill = d.fill // ★ 用户指定的浅色（不取 POI 组色：用地是大色块，浅底更协调）
    out[d.id] = {
      id: d.id,
      label: d.label,
      fill,
      stroke: darken(fill, 0.15),
      z: LAND_USE_Z_BASE + i * LAND_USE_Z_STEP,
      kind: 'landuse',
      typeIndex: REGION_TYPE_ORDER.length + i,
      poiIcon: d.icon,
      iconName: getPoiIcon(d.icon).name,
      baseType: 'land',
    }
  })
  return out
})()

/** 基础类型 id 列表（绘制面板第一组） */
export const BASE_PRESET_ORDER = [...REGION_TYPE_ORDER]

/** 特殊用地 id 列表（绘制面板第二组） */
export const LAND_USE_PRESET_ORDER = LAND_USE_DEFS.map((d) => d.id)

/** 全部预设 id（稳定展示顺序：基础在前、用地在后） */
export const REGION_PRESET_ORDER = [...BASE_PRESET_ORDER, ...LAND_USE_PRESET_ORDER]

/** 按 id 取预设；未知回退基础类型（再未知回退陆地） */
export function getRegionPreset(id) {
  return REGION_PRESETS[id] ?? REGION_PRESETS[REGION_TYPE_ORDER[0]]
}

/** 预设 z（供 mapData 创建区域时写入类型级 z） */
export function getRegionPresetZ(id) {
  return getRegionPreset(id).z
}

export function isLandUse(id) {
  return getRegionPreset(id).kind === 'landuse'
}

/** 预设对应的基础类型（区域 type 字段；旧存档/图层分组回退用） */
export function baseTypeOf(id) {
  return getRegionPreset(id).baseType
}

/** 预设的稳定类型序号（渲染层 zoneRank：同 z 时按此排序，保证地图风格稳定） */
export function regionZoneRank(id) {
  return getRegionPreset(id).typeIndex
}

/**
 * 解析区域的生效预设：优先 preset，缺省回退基础 type（旧存档兼容）。
 * @returns {{id,label,fill,stroke,z,kind,typeIndex,poiIcon}} 预设对象
 */
export function resolveRegionPreset(presetId, typeId) {
  if (presetId && REGION_PRESETS[presetId]) return REGION_PRESETS[presetId]
  if (typeId && REGION_PRESETS[typeId]) return REGION_PRESETS[typeId]
  return REGION_PRESETS[REGION_TYPE_ORDER[0]]
}

export { getRegionTypeZ }
