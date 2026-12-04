/**
 * l0-model · 要素字段归一化（schema.js 的内部依赖，同模块拆分文件）
 *
 * 一类要素一个函数，只做"补字段 / 迁移旧字段 / 量化"，不判业务合法性之外的语义
 * （断面展开、样式解析、标注布局都不在这里）。
 *
 * 与 schema.js 的分工：schema.js 管顶层流程与版本；这里管 `Road/Region/Rail/Poi/Text/Style/Basemap`
 * 的字段。拆开是为了守住单文件 ≤600 行（第 1.3 节禁止 5）。
 */

import { roundCoord } from '../l0-geom/vector.js'
import {
  STRIDE,
  allNodeZZero,
  bool,
  cleanStyleRanges,
  darken,
  isHexColor,
  isObj,
  migratePoints,
  nameOf,
  nodeCount,
  normalizeAttach,
  normalizeLanes,
  num,
  str,
  styleRangesFromNodeStyles,
  syncNodeZ,
} from './normalize.js'

import {
  DEFAULT_ROAD_CATEGORY,
  LAND_USE_PRESETS,
  RAIL_PRESETS,
  REGION_BASE_TYPES,
  REGION_TYPES,
  regionSpec as catalogRegionSpec,
  roadCategory,
} from './catalog.js'

/** 道路结构缺省（权威目录在 `l0-model/catalog.js`；这里只是查表结果的别名） */
const ROAD_DEFAULTS = roadCategory(DEFAULT_ROAD_CATEGORY)

/** 区域基础类型（第 2.4 节 C4：类型级共享 Z，无逐块 Z） */
export { REGION_TYPES }

/** 基础类型规格（catalog 是唯一权威） */
const REGION_TYPE_SPEC = REGION_BASE_TYPES

/** 特殊用地预设（catalog 是唯一权威） */
const LAND_USE_SPEC = LAND_USE_PRESETS

/** 铁路样式（catalog 是唯一权威） */
const RAIL_SPEC = RAIL_PRESETS

/** POI 颜色兜底（图标组色由 catalog 提供；这里只保证不是非法颜色） */
const POI_DEFAULT_COLOR = '#8A94A6'

/* ── 道路（第 4.1 / 4.9 节）───────────────────────────────── */

export function migrateRoad(road, isLegacy, stats) {
  const style = isObj(road.style) ? { ...road.style } : {}

  // ① 样式：旧平铺字段 -> style{}
  if (style.width == null) style.width = num(road.width, ROAD_DEFAULTS.width)
  if (style.fill == null) style.fill = str(road.fill ?? road.color, ROAD_DEFAULTS.fill)
  if (style.stroke == null) style.stroke = str(road.stroke ?? road.outlineColor, ROAD_DEFAULTS.stroke)
  style.width = num(style.width, ROAD_DEFAULTS.width)
  style.fill = str(style.fill, ROAD_DEFAULTS.fill)
  style.stroke = str(style.stroke, ROAD_DEFAULTS.stroke)
  // 决策 D12：`step` = 每多一条车道的增量。缺省与 width 等宽 → 总数 = count × width（旧数据口径）
  const step = num(style.step, NaN)
  style.step = Number.isFinite(step) && step > 0 ? step : style.width

  // ② 类别：旧 preset 就是类别（第 4.9.1 节：重命名）
  road.category = str(road.category ?? road.preset, ROAD_DEFAULTS.category) || ROAD_DEFAULTS.category
  road.style = style
  delete road.width
  delete road.fill
  delete road.stroke
  delete road.color
  delete road.outlineColor
  delete road.preset
  delete road.styleId

  // ③ 几何
  road.points = migratePoints(road.points, stats)
  road.closed = bool(road.closed, false)
  road.z = num(road.z, 0)
  const n = nodeCount(road.points)
  if (n < 2) stats.count('roadDegenerate')

  // ④ 节点级样式 -> 区间样式（第 2.4.5 节）
  if (Array.isArray(road.styleRanges)) {
    road.styleRanges = cleanStyleRanges(road.styleRanges)
  } else if (Array.isArray(road.nodeStyles) && road.nodeStyles.length) {
    road.styleRanges = styleRangesFromNodeStyles(road.nodeStyles, n, road.closed)
    stats.count('nodeStylesMigrated')
  } else {
    road.styleRanges = []
  }
  delete road.nodeStyles

  // ⑤ 结构（桥/隧/地面 + level；第 6.5 节）
  road.structure = ['ground', 'bridge', 'tunnel'].includes(road.structure) ? road.structure : 'ground'
  const level = num(road.level, NaN)
  road.level =
    level === -1 || level === 0 || level === 1
      ? level
      : road.structure === 'bridge'
        ? 1
        : road.structure === 'tunnel'
          ? -1
          : 0
  road.spans = Array.isArray(road.spans)
    ? road.spans
        .filter((s) => isObj(s) && Number.isFinite(num(s.from, NaN)))
        .map((s) => ({
          from: Math.trunc(num(s.from, 0)),
          to: Math.trunc(num(s.to, num(s.from, 0))),
          kind: ['bridge', 'tunnel', 'ground'].includes(s.kind) ? s.kind : 'ground',
          level: num(s.level, road.level),
        }))
    : []

  // ⑥ v1 兜底：旧"道路级 Z 编辑"只写 road.z、节点 z 仍是 0 —— 同步一次，
  //    让旧存档的整条抬升（含负 Z）立即生效（C2：段级 Z = 起点节点 z）
  if (isLegacy && road.z !== 0 && allNodeZZero(road.points)) {
    syncNodeZ(road.points, road.z)
    stats.count('legacyNodeZSynced')
  }

  // ⑦ 车道（决策 D12）
  //    v3 的 `profile` 直接丢弃：它存的是**物理米**，而 D4 起 `style.width` 是**参考 px**，
  //    两套语义不可换算（3.5 m 车道在 20% 缩放下只有 0.7 px，硬转会成发丝）。不静默丢，记数。
  if (isObj(road.profile)) stats.count('profileDropped')
  delete road.profile
  //    缺省 = 一条车道、不分离、无隔离带 → 总宽 = style.width，
  //    与 D12 之前的一条带子**像素一致**（12.7「视觉足迹不丢」）。
  //    ⚠ 这里**不用** `defaultLanes(category)`：那是"新建道路"的缺省，
  //    用在旧数据上会把总宽再乘一遍车道数，整张图立刻变胖。
  const lanes = normalizeLanes(road.lanes, { width: style.width, stats })
  road.lanes = { count: lanes.count, divided: lanes.divided, separator: lanes.separator }
  if (road.lanes.divided) stats.count('dividedRoads')
  if (road.lanes.separator > 0) stats.count('separatorRoads')
  road.attach = normalizeAttach(road.attach)

  // ⑧ 现状字段
  road.oneway = ['no', 'yes', '-1'].includes(road.oneway) ? road.oneway : 'no'
  road.drivingSide = road.drivingSide === 'left' ? 'left' : 'right'
  road.properties = isObj(road.properties) ? road.properties : {}
  road.visible = road.visible !== false
  road.locked = road.locked === true
  road.name = nameOf(road.name)
  road.nameCustom = typeof road.nameCustom === 'boolean' ? road.nameCustom : !!road.name
}

/* ── 区域（第 4.1 节 / 第 6.4 节洞是一等环）─────────────── */

/** 用地预设解析：catalog 的 `regionSpec` 是唯一权威（特殊预设 → 基础类型 → land） */
const regionSpec = catalogRegionSpec

function normalizeHoleRings(hs) {
  if (!Array.isArray(hs)) return []
  return hs.map((h) => migratePoints(h)).filter((h) => nodeCount(h) >= 3)
}

export function migrateRegion(region, stats) {
  const spec = regionSpec(str(region.preset), str(region.type))
  if (spec.id !== str(region.preset)) stats.count('regionPresetFixed')

  region.type = spec.baseType
  region.preset = spec.id
  region.z = roundCoord(spec.z)
  region.typeIndex = spec.typeIndex
  region.points = migratePoints(region.points, stats)
  if (nodeCount(region.points) < 3) stats.count('regionDegenerate')
  // 类型级共享 Z：节点 z 一律写类型 z（C4：无逐块 Z）
  syncNodeZ(region.points, region.z)

  region.fill = isHexColor(region.fill) ? region.fill : spec.fill
  region.stroke = isHexColor(region.stroke) ? region.stroke : darken(region.fill)
  region.opacity = Math.min(1, Math.max(0, num(region.opacity, 1)))
  region.closed = true
  region.visible = region.visible !== false
  region.locked = region.locked === true
  region.name = nameOf(region.name)

  // 多块（合并后的区域）：每块独立量化 + 写类型 z；空块剔除
  region.pieces = Array.isArray(region.pieces)
    ? region.pieces.map((p) => migratePoints(p, stats)).filter((p) => nodeCount(p) >= 3)
    : []
  for (const piece of region.pieces) syncNodeZ(piece, region.z)
  if (!region.pieces.length) delete region.pieces

  // 洞：与 [points, ...pieces] 对齐（第 6.4 节）
  const pieceCount = 1 + (region.pieces?.length ?? 0)
  const aligned = Array.isArray(region.holes) && region.holes.length > 0 && Array.isArray(region.holes[0])
  const rawList = !Array.isArray(region.holes)
    ? []
    : aligned
      ? region.holes.map(normalizeHoleRings)
      : [normalizeHoleRings(region.holes)]
  while (rawList.length < pieceCount) rawList.push([])
  const kept = rawList.slice(0, pieceCount)
  for (const hs of kept) for (const hole of hs) syncNodeZ(hole, region.z)
  if (kept.some((hs) => hs.length)) region.holes = kept
  else delete region.holes
}

/* ── 铁路（第 4.1 节 / 第 6.7 节）─────────────────────────── */

export function migrateRail(rail, stats) {
  const preset = ['rail', 'metro', 'air'].includes(rail.preset) ? rail.preset : 'rail'
  if (preset !== rail.preset) stats.count('railPresetFixed')
  const spec = RAIL_SPEC[preset]

  const style = isObj(rail.style) ? { ...rail.style } : {}
  style.width = num(style.width ?? rail.width, spec.width)
  style.fill = str(style.fill ?? rail.fill, spec.fill)
  style.stroke = str(style.stroke ?? rail.stroke, spec.stroke)
  if (style.dash === undefined) {
    const legacyDashed = rail.dashed === true
    style.dash = Array.isArray(rail.dash) ? rail.dash : legacyDashed ? (spec.dash ?? [12, 8]) : spec.dash
  }

  rail.preset = preset
  rail.style = style
  delete rail.width
  delete rail.fill
  delete rail.stroke
  delete rail.dashed
  delete rail.dashArray

  rail.points = migratePoints(rail.points, stats)
  rail.closed = bool(rail.closed, false)
  rail.z = num(rail.z, 0)
  if (nodeCount(rail.points) < 2) stats.count('railDegenerate')
  // 铁路逐条 Z：节点 z 与 rail.z 同步（第 4.1 节）
  syncNodeZ(rail.points, rail.z)

  rail.visible = rail.visible !== false
  rail.locked = rail.locked === true
  rail.name = nameOf(rail.name)
}

/* ── POI（第 4.1 节）─────────────────────────────────────── */

export function migratePoiIcons(project, stats, poiIconIds) {
  project.poiIcons = project.poiIcons.filter((c) => typeof c.svg === 'string' && c.svg.trim())
  for (const c of project.poiIcons) {
    c.name = nameOf(c.name) || '图标'
    c.svg = String(c.svg)
  }
  // id 在此先定：pois 里的 `custom:<id>` 引用要能查到。只在本数组内去重
  // （跨要素类型共用 id 由 schema.js 的全局 seen 处理，且不会改这里的 id）。
  let max = 0
  for (const c of project.poiIcons) {
    const m = /_(\d+)$/.exec(str(c.id))
    if (m) max = Math.max(max, Number(m[1]))
  }
  const localSeen = new Set()
  for (const c of project.poiIcons) {
    const id = str(c.id)
    if (!id || localSeen.has(id)) {
      max += 1
      c.id = `picon_${max}`
      stats.count('idFixed')
    }
    localSeen.add(c.id)
  }
  for (const c of project.poiIcons) poiIconIds.add(c.id)
}

export function migratePoi(poi, project, poiIconIds, stats) {
  poi.x = roundCoord(num(poi.x, 0))
  poi.y = roundCoord(num(poi.y, 0))

  let icon = str(poi.icon)
  if (!icon) {
    icon = 'default'
  } else if (icon.startsWith('custom:')) {
    if (!poiIconIds.has(icon.slice(7))) {
      icon = 'default'
      stats.count('poiIconFallback')
    }
  } else if (/<svg/i.test(icon)) {
    // 更旧的格式：icon 直接存 SVG 源码 -> 迁移成 poiIcons 引用（编号续号，不复位）
    let max = 0
    for (const c of project.poiIcons) {
      const m = /_(\d+)$/.exec(c.id)
      if (m) max = Math.max(max, Number(m[1]))
    }
    const id = `picon_${max + 1}`
    project.poiIcons.push({ id, name: nameOf(poi.label) || '图标', svg: icon })
    poiIconIds.add(id)
    icon = `custom:${id}`
    stats.count('poiInlineSvgMigrated')
  }
  poi.icon = icon

  const label = nameOf(poi.label)
  const customName = icon.startsWith('custom:')
    ? nameOf(project.poiIcons.find((c) => c.id === icon.slice(7))?.name)
    : ''
  poi.label = label || customName || '标记'
  poi.labelCustom = typeof poi.labelCustom === 'boolean' ? poi.labelCustom : !!label
  poi.color = isHexColor(poi.color) ? poi.color : POI_DEFAULT_COLOR
  poi.fixed = poi.fixed === true
  poi.visible = poi.visible !== false
  poi.locked = poi.locked === true
}

/* ── 文字注记 / 样式 / 底图 ───────────────────────────────── */

/** @returns {boolean} 是否保留（空文字注记剔除，无法渲染且没有语义） */
export function migrateText(t, stats) {
  const text = typeof t.text === 'string' ? t.text.trim() : ''
  if (!text) {
    stats.count('emptyTextDropped')
    return false
  }
  t.x = roundCoord(num(t.x, 0))
  t.y = roundCoord(num(t.y, 0))
  t.text = text
  t.size = num(t.size, 28) > 0 ? num(t.size, 28) : 28
  t.color = isHexColor(t.color) ? t.color : '#3C4658'
  t.stroke = typeof t.stroke === 'string' ? t.stroke : '#FFFFFF'
  t.rotation = num(t.rotation, 0)
  t.align = ['left', 'center', 'right'].includes(t.align) ? t.align : 'center'
  t.visible = t.visible !== false
  t.locked = t.locked === true
  return true
}

export function migrateStyle(style, stats) {
  style.name = nameOf(style.name) || '自定义样式'
  style.category = str(style.category ?? style.preset, ROAD_DEFAULTS.category)
  style.width = num(style.width, ROAD_DEFAULTS.width)
  style.fill = isHexColor(style.fill) ? style.fill : ROAD_DEFAULTS.fill
  style.stroke = isHexColor(style.stroke) ? style.stroke : ROAD_DEFAULTS.stroke
  style.builtin = false
  delete style.preset
  stats.count('styles')
}

export function migrateBasemap(bm, stats) {
  bm.src = str(bm.src)
  bm.originalName = str(bm.originalName) || '底图'
  bm.x = roundCoord(num(bm.x, 0))
  bm.y = roundCoord(num(bm.y, 0))
  bm.worldWidth = Math.max(0, num(bm.worldWidth, 0))
  bm.worldHeight = Math.max(0, num(bm.worldHeight, 0))
  bm.rotation = num(bm.rotation, 0)
  bm.visible = bm.visible !== false
  bm.opacity = Math.min(1, Math.max(0.05, num(bm.opacity, 1)))
  stats.count('basemaps')
}

/* ── 路口连接（v5，D14 / D20）────────────────────────────── */

/**
 * 归一化一条路口连接记录；成员少于 2 个视为脏数据剔除（`return false`）。
 * `t` 钳到 [0,1]；`inserted` 必须指向一个成员节点（否则 heal 无从下手）。
 * @param {object} junction
 * @param {object} stats
 * @returns {boolean} 是否保留
 */
export function migrateJunction(junction, stats) {
  const rawMembers = Array.isArray(junction.members) ? junction.members : []
  const members = []
  const seen = new Set()
  for (const m of rawMembers) {
    if (!isObj(m)) continue
    const road = str(m.road)
    if (!road || !Number.isInteger(m.node) || m.node < 0) continue
    const key = `${road}:${m.node}`
    if (seen.has(key)) continue
    seen.add(key)
    members.push({ road, node: m.node })
  }

  const inserted = []
  for (const item of Array.isArray(junction.inserted) ? junction.inserted : []) {
    if (!isObj(item)) continue
    const road = str(item.road)
    if (!road || !Number.isInteger(item.node) || item.node < 0) continue
    if (!members.some((m) => m.road === road && m.node === item.node)) continue
    inserted.push({ road, node: item.node, t: Math.min(1, Math.max(0, num(item.t, 0))) })
  }

  junction.id = str(junction.id)
  junction.level = Math.max(-1, Math.min(1, Math.round(num(junction.level, 0))))
  junction.members = members
  junction.inserted = inserted
  if (members.length < 2) {
    stats.count('emptyJunction')
    return false
  }
  stats.count('junctions')
  return true
}

/* ── 实体化插入点（v6，D22）────────────────────────────────── */

/**
 * 归一化一条 pin（`X` 实体化出来的单条节点记录，D22）。
 * 形状 `{road, node, t}`；`road` 必须存在、`node` 必须是整数、`t` 钳到 [0,1]。
 * pin 不参与渲染 / 命中 / E-7 heal，只是"这个点是 X 插出来的"的 provenance。
 * @param {object} pin
 * @param {object} project
 * @param {object} stats
 * @returns {boolean} 是否保留
 */
export function migratePin(pin, project, stats) {
  const road = str(pin.road)
  if (!road || !Number.isInteger(pin.node) || pin.node < 0) {
    stats.count('badPins')
    return false
  }
  const exists = Array.isArray(project?.roads) && project.roads.some((item) => isObj(item) && item.id === road)
  if (!exists) {
    stats.count('danglingPins')
    return false
  }
  pin.road = road
  pin.t = Math.min(1, Math.max(0, num(pin.t, 0)))
  stats.count('pins')
  return true
}
