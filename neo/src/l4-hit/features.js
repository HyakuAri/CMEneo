/**
 * l4-hit · 要素索引 / 绘制顺序 / 过滤器（**私有**，`index.js` 转出）
 *
 * 为什么单独一个文件：命中的业务判定（点/段/环/面）已经很长，而这几件事是**与几何无关**的
 * 数据准备：id → 要素的索引、绘制顺序（铁律 1 的输入）、过滤器闸门。拆开后 `index.js` 守住 600 行。
 *
 * 顺序口径（铁律 1）：**不排序、不另写比较器**。`drawOrderFromScene` 只按 `Scene.items` 的
 * 数组顺序提要素（同一个要素多个 item 取最后出现的位置）；`defaultDrawOrder` 只是没有 Scene 时的兜底。
 */

import { parseId } from '../l0-model/ids.js'
import { ID_PREFIX } from '../l0-model/normalize.js'
import { num } from './geometry.js'

/** 可命中的要素类别（规范 §1 的地址表） */
export const HIT_KINDS = Object.freeze(['road', 'region', 'rail', 'poi', 'text', 'basemap'])

export const ARRAY_BY_KIND = {
  road: 'roads',
  region: 'regions',
  rail: 'rails',
  poi: 'pois',
  text: 'texts',
  basemap: 'basemaps',
}

const KIND_BY_PREFIX = {
  [ID_PREFIX.roads]: 'road',
  [ID_PREFIX.regions]: 'region',
  [ID_PREFIX.rails]: 'rail',
  [ID_PREFIX.pois]: 'poi',
  [ID_PREFIX.texts]: 'text',
  [ID_PREFIX.basemaps]: 'basemap',
}

/**
 * 由 id 推要素类别（`road_5` → `road`，`bm_1` → `basemap`）。
 * 只用于"没有 Scene 顺序时"的兜底；命中主路径不依赖 id 形状。
 * @param {string} id
 * @returns {string|null}
 */
export function kindOfId(id) {
  const parsed = parseId(id)
  return parsed ? KIND_BY_PREFIX[parsed.prefix] ?? null : null
}

/* ============================================================
 * 过滤器（§2.4 / D18.5：让类型"透明"，不是"变空"）
 * ============================================================ */

/**
 * 过滤器状态。二级：`类` + `道路等级子项`（`roadCategories`）。`true` = 可命中，缺省全开。
 * @param {{kinds?:object, roadCategories?:string[]|Set<string>, road?:boolean, region?:boolean}} [overrides]
 */
export function createFilters(overrides = {}) {
  const kinds = { road: true, region: true, rail: true, poi: true, text: true, basemap: true }
  const source = overrides.kinds ?? overrides
  for (const kind of HIT_KINDS) {
    if (typeof source[kind] === 'boolean') kinds[kind] = source[kind]
  }
  const cats = overrides.roadCategories ?? source.roadCategories ?? null
  return { kinds, roadCategories: cats ? new Set(cats) : null }
}

/**
 * @param {object} filters @param {string} kind @param {object} feature
 * @returns {boolean} `false` = 被过滤（对指针透明）
 */
export function passesFilters(filters, kind, feature) {
  if (!filters) return true
  if (filters.kinds && filters.kinds[kind] === false) return false
  if (kind === 'road' && filters.roadCategories) return filters.roadCategories.has(feature?.category)
  return true
}

/* ============================================================
 * 绘制顺序（铁律 1）
 * ============================================================ */

/** DrawItem.key 的合法前缀（第 4.3 节） */
const KEY_PREFIXES = new Set(['casing', 'surface', 'area', 'label', 'icon', 'image', 'text'])

function featureIdFromKey(key) {
  if (typeof key !== 'string') return null
  const parts = key.split(':')
  if (parts.length < 2 || !KEY_PREFIXES.has(parts[0])) return null
  // **不能靠 id 形状推类别**：旧存档 / 导入数据的 id 可能是 `road_ring` 这种没有数字后缀的
  return parts[1] || null
}

/**
 * 从 `Scene.items`（已按 z 升序排好）提要素顺序（底 → 顶）。
 * 同一个要素有多个 item（casing / surface / label）时，取**最后**出现的位置。
 * @param {{items?:Array<{key?:string}>}} scene
 * @returns {string[]}
 */
export function drawOrderFromScene(scene) {
  const pos = new Map()
  const items = Array.isArray(scene?.items) ? scene.items : []
  for (let i = 0; i < items.length; i++) {
    const id = featureIdFromKey(items[i]?.key)
    if (id) pos.set(id, i)
  }
  return [...pos.entries()].sort((a, b) => a[1] - b[1]).map((entry) => entry[0])
}

function averageZ(points) {
  if (!Array.isArray(points)) return 0
  let sum = 0
  let n = 0
  for (let i = 2; i < points.length; i += 7) {
    sum += num(points[i])
    n += 1
  }
  return n ? sum / n : 0
}

/**
 * 没有 Scene 时的兜底顺序（底 → 顶）：区域 → 铁路/道路（按 level、z、数组序）→ POI/文字/底图。
 * 与 paintClass 分层同向；**权威顺序仍以 `Scene.items` 为准**。
 * @param {object} project
 * @returns {string[]}
 */
export function defaultDrawOrder(project) {
  const areas = []
  const lines = []
  const tops = []
  for (const region of Array.isArray(project?.regions) ? project.regions : []) {
    if (region?.id) areas.push(region.id)
  }
  ;(Array.isArray(project?.rails) ? project.rails : []).forEach((rail, i) => {
    if (rail?.id) lines.push({ id: rail.id, level: 0, z: num(rail.z), seq: i })
  })
  ;(Array.isArray(project?.roads) ? project.roads : []).forEach((road, i) => {
    if (road?.id) lines.push({ id: road.id, level: num(road.level), z: averageZ(road.points), seq: i })
  })
  lines.sort((a, b) => a.level - b.level || a.z - b.z || a.seq - b.seq)
  for (const array of ['pois', 'texts', 'basemaps']) {
    for (const feature of Array.isArray(project?.[array]) ? project[array] : []) {
      if (feature?.id) tops.push(feature.id)
    }
  }
  return [...areas, ...lines.map((line) => line.id), ...tops]
}

/**
 * 建 id → {kind, feature} 索引（一次命中只建一次，可复用）。
 * @param {object} project
 * @returns {Map<string, {kind:string, feature:object}>}
 */
export function indexProject(project) {
  const index = new Map()
  for (const kind of HIT_KINDS) {
    const list = project?.[ARRAY_BY_KIND[kind]]
    if (!Array.isArray(list)) continue
    for (const feature of list) {
      if (!feature || typeof feature.id !== 'string' || !feature.id) continue
      if (!index.has(feature.id)) index.set(feature.id, { kind, feature })
    }
  }
  return index
}

export function resolveOrder(project, options) {
  if (Array.isArray(options.order) && options.order.length) {
    return options.order.filter((id) => typeof id === 'string' && id.length > 0)
  }
  if (options.scene) return drawOrderFromScene(options.scene)
  return defaultDrawOrder(project)
}
