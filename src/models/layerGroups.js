/**
 * 图层自动归类（第 19 步）
 *
 * 问题：地图可能有上万个对象，**绝不能**平铺成上万行 DOM。
 * 方案：按"用户能理解的类别"自动归类成 **十几到几十个组**（数量级恒定），
 *   面板默认只显示组行；展开某组才按需（并虚拟化）渲染该组成员。
 *
 * 归类规则（不给用户加任何手工负担）：
 *   道路 -> 按**等级**（快速路/主路/次级/支路/未分级）
 *   区域 -> 按**用地/基础类型**（陆地/绿地/水域/学校/商场/医院…）
 *   铁路 -> 按**预设**（铁路/地铁/航线）
 *   POI  -> 按**用户确认的 8 组配色**（公共交通/办公社区/…/自定义）
 *   文字 -> 单组
 *
 * 纯函数模块：不碰 DOM、不碰 fabric，可在 node 下直接单测。
 */

import { ROAD_PRESETS } from './roadPresets.js'
import { RAIL_PRESETS, RAIL_PRESET_ORDER } from './railPresets.js'
import { REGION_PRESETS, REGION_PRESET_ORDER, resolveRegionPreset } from './landUsePresets.js'
import { POI_GROUP_META, getPoiGroupId } from './poiPresets.js'

/** 分组 id：`{kind}:{cat}`（与 layerPrefs 的存储键一致） */
export const groupId = (kind, cat) => `${kind}:${cat}`

/** 各类的显示名（面板分组标题） */
export const KIND_LABELS = {
  region: '区域',
  road: '道路',
  rail: '铁路',
  poi: 'POI 标记',
  text: '文字',
}

/** 各类的展示顺序（区域沉底 -> 文字在最上，与渲染层级直觉一致） */
export const KIND_ORDER = ['region', 'road', 'rail', 'text', 'poi']

/**
 * 按地图数据构建分组树。
 * @param {object} map 地图数据（normalizeMap 后）
 * @returns {Array<{kind, cat, id, label, color, ids: string[]}>} 分组列表（空组不返回）
 */
export function buildLayerGroups(map) {
  const groups = []
  const push = (kind, cat, label, color, ids) => {
    if (!ids.length) return
    groups.push({ kind, cat, id: groupId(kind, cat), label, color, ids })
  }

  // ---- 区域：按预设（基础类型 + 特殊用地），顺序稳定 ----
  const byRegion = new Map()
  for (const r of map.regions || []) {
    const spec = resolveRegionPreset(r.preset, r.type)
    if (!byRegion.has(spec.id)) byRegion.set(spec.id, [])
    byRegion.get(spec.id).push(r.id)
  }
  for (const presetId of REGION_PRESET_ORDER) {
    const spec = REGION_PRESETS[presetId]
    push('region', presetId, spec.label, spec.fill, byRegion.get(presetId) || [])
  }
  // 未知预设（理论不可达，防御）
  for (const [cat, ids] of byRegion) {
    if (!REGION_PRESETS[cat]) push('region', cat, cat, '#CCCCCC', ids)
  }

  // ---- 道路：按等级 ----
  const byRoad = new Map()
  for (const r of map.roads || []) {
    const cat = ROAD_PRESETS[r.preset] ? r.preset : 'other'
    if (!byRoad.has(cat)) byRoad.set(cat, [])
    byRoad.get(cat).push(r.id)
  }
  for (const cat of [...Object.keys(ROAD_PRESETS), 'other']) {
    const label = cat === 'other' ? '未分级' : ROAD_PRESETS[cat].label
    const color = cat === 'other' ? '#C9CDD6' : ROAD_PRESETS[cat].fill
    push('road', cat, label, color, byRoad.get(cat) || [])
  }

  // ---- 铁路：按预设 ----
  const byRail = new Map()
  for (const r of map.rails || []) {
    const cat = RAIL_PRESETS[r.preset] ? r.preset : 'other'
    if (!byRail.has(cat)) byRail.set(cat, [])
    byRail.get(cat).push(r.id)
  }
  for (const cat of [...RAIL_PRESET_ORDER, 'other']) {
    const label = cat === 'other' ? '未分类' : RAIL_PRESETS[cat].label
    const color = cat === 'other' ? '#C9CDD6' : RAIL_PRESETS[cat].fill
    push('rail', cat, label, color, byRail.get(cat) || [])
  }

  // ---- POI：按用户确认的 8 组配色（顺序 = POI_COLOR_GROUPS 声明顺序 + 其它） ----
  const byPoi = new Map()
  for (const p of map.pois || []) {
    const cat = getPoiGroupId(p.icon)
    if (!byPoi.has(cat)) byPoi.set(cat, [])
    byPoi.get(cat).push(p.id)
  }
  for (const cat of groupOrderOfPoi()) {
    const meta = POI_GROUP_META[cat] || { label: cat, color: '#C9CDD6' }
    push('poi', cat, meta.label, meta.color, byPoi.get(cat) || [])
  }

  // ---- 文字：单组 ----
  push(
    'text',
    'all',
    '文字注记',
    '#3C4658',
    (map.texts || []).map((t) => t.id)
  )

  return groups
}

/** POI 分组顺序：内置 8 组按声明序 + 兜底 other */
function groupOrderOfPoi() {
  const order = Object.keys(POI_GROUP_META).filter((k) => k !== 'other')
  return [...order, 'other']
}

/** 分组统计（面板头部用）：对象总数 / 组数 / 被隐藏的组数 */
export function summarizeGroups(groups, isHidden = () => false) {
  let total = 0
  let hiddenGroups = 0
  for (const g of groups) {
    total += g.ids.length
    if (isHidden(g.kind, g.cat)) hiddenGroups++
  }
  return { total, groups: groups.length, hiddenGroups }
}
