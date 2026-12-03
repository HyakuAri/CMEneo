/**
 * l4-hit · 命中（规范 §2 + §7 的几何判定，决策 D18）
 *
 * 纯函数、零 DOM：输入 `Project` + `View` + **屏幕 CSS px 坐标**，输出一个候选条目 + 统计。
 * 所有半径都在这里定死（§2.2 / 附录 B），调用方不许再各写一套。
 * 纯几何底座（坐标换算 / 凸盒子 / 环提取）在私有的 `./geometry.js`，本文件只放"业务判定"。
 *
 * ── 为什么手写（规则 2）──────────────────────────────────────────
 * 候选：`rbush`（已装）做包围盒查询、`bezier` 展平做折线距离。但命中不是"包围盒查询"：
 * 半径是**屏幕 px**、形状是**贝塞尔**、面要按 **evenodd** 扣洞 —— 这些必须在展平/求最近点之后
 * 自己判。`rbush` 解决的是"先筛掉一万条不相关的路"，那是 `l0-spatial` 在波次 2 的加速活；
 * 本文件先保证**判定本身逐条正确**（可完全单测）。
 *
 * ── 与库 / 现有模块的边界 ───────────────────────────────────────
 * - 几何：`l0-geom/bezier`（最近点 / 展平）、`l0-geom/polygon`（evenodd）、`l0-geom/polyline`（矩形裁剪）；
 * - 宽度：`l1-style/width` + `l1-profile/section`（D4 / D12），**这里不重算宽度公式**；
 * - 顺序：**不排序、不另写比较器**。顺序由调用方给（波次 2 的 `l2-scene/sort` / `Scene.items`），
 *   命中只按"绘制逆序"取最后一个命中的（铁律 1）。§2.1 的「图标/文字 → 线 → 面」是 paintClass
 *   分层（面 < casing < surface < 铁路 < 标注/图标）的**结果**，不是第二套比较器；
 *   `defaultDrawOrder()` 只是没有 Scene 时的兜底（区域 → 线 → 顶层）。
 *
 * ── 规则 4（可观测）────────────────────────────────────────────
 * 每次返回 `stats = {considered, skippedLocked, skippedHidden, skippedFiltered}`：
 * "锁了多少条、被过滤器挡掉多少条"是选择器行为唯一的量化证据（§13-3 / §13-4）。
 */

import { closestPoint, flatten } from '../l0-geom/bezier.js'
import { pointInRing, ringFromNodes } from '../l0-geom/polygon.js'
import { clipPolyline } from '../l0-geom/polyline.js'
import { screenToWorld, worldToScreen } from '../l0-geom/view.js'
import { parseId } from '../l0-model/ids.js'
import { getNode, nodeCount } from '../l0-model/nodes.js'
import { ID_PREFIX } from '../l0-model/normalize.js'
import { sectionOf } from '../l1-profile/section.js'
import { scaledSectionWidths, scaledWidth } from '../l1-style/width.js'
import {
  POI_BOX,
  TEXT_BOX_PAD,
  basemapCornersWorld,
  boxOverlapsBox,
  convexOverlap,
  normalizeRect,
  num,
  pointInBox,
  pointInConvex,
  poiCornersWorld,
  quant,
  rectCorners,
  regionFillBlock,
  regionRings,
  screenBBoxOf,
  textCornersWorld,
  toScreenPoints,
  worldBBoxOf,
} from './geometry.js'
import { featureEntry, formatAddress, nodeEntry, ringEntry, ringNodeEntry, segmentEntry } from './selection.js'

/** 命中半径（§2.2，一律 CSS px） */
export const HIT_RADIUS = Object.freeze({
  handle: 5,
  node: 6,
  /** 加在"半宽"上：细路也点得中 */
  line: 2,
  ringEdge: 6,
})

/** 可命中的要素类别（规范 §1 的地址表） */
export const HIT_KINDS = Object.freeze(['road', 'region', 'rail', 'poi', 'text', 'basemap'])

/** 子级命中类别 → 优先级（§2.1：手柄 → 节点 → 段 → 环边 → 面） */
const SUB_RANK = Object.freeze({ handle: 0, node: 1, segment: 2, ring: 3, area: 4 })

const ARRAY_BY_KIND = {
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

/* ============================================================
 * 要素索引 / 顺序 / 过滤器
 * ============================================================ */

/**
 * 由 id 推要素类别（`road_5` → `road`，`bm_1` → `basemap`）。
 * @param {string} id
 * @returns {string|null}
 */
export function kindOfId(id) {
  const parsed = parseId(id)
  return parsed ? KIND_BY_PREFIX[parsed.prefix] ?? null : null
}

function stableIdLess(a, b) {
  const pa = parseId(a)
  const pb = parseId(b)
  if (pa && pb && pa.prefix === pb.prefix && pa.n !== pb.n) return pa.n - pb.n
  const sa = String(a)
  const sb = String(b)
  return sa < sb ? -1 : sa > sb ? 1 : 0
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

function resolveOrder(project, options) {
  if (Array.isArray(options.order) && options.order.length) {
    return options.order.filter((id) => typeof id === 'string' && id.length > 0)
  }
  if (options.scene) return drawOrderFromScene(options.scene)
  return defaultDrawOrder(project)
}

/* ============================================================
 * 宽度与最近点（D4 / D12：不在这里重算公式）
 * ============================================================ */

/** 线命中半径 = 半宽 + 2 px；宽度走 `l1-style/width` */
function lineRadiusOf(rec, view) {
  const feature = rec.feature
  let half = 0
  if (rec.kind === 'road') {
    const { section } = sectionOf(feature)
    half = scaledSectionWidths(section, view).total / 2
  } else if (rec.kind === 'rail') {
    half = scaledWidth(feature?.style?.width, view) / 2
  }
  return half + HIT_RADIUS.line
}

function nearestOnPath(points, closed, view, pt) {
  if (!Array.isArray(points) || points.length < 14) return null
  return closestPoint(toScreenPoints(points, view), pt.x, pt.y, { closed: !!closed })
}

/* ============================================================
 * 闸门（锁定 / 隐藏 / 过滤器）
 * ============================================================ */

function emptyStats() {
  return { considered: 0, skippedLocked: 0, skippedHidden: 0, skippedFiltered: 0 }
}

function gate(rec, ctx) {
  const feature = rec.feature
  if (!passesFilters(ctx.filters, rec.kind, feature)) {
    ctx.stats.skippedFiltered += 1
    return false
  }
  if (feature.visible === false) {
    ctx.stats.skippedHidden += 1
    return false
  }
  if (feature.locked === true) {
    ctx.stats.skippedLocked += 1
    return false
  }
  return true
}

/* ============================================================
 * 要素级命中（§2.1 上排）
 * ============================================================ */

function featureHitGeometry(rec, view, pt, radius) {
  const feature = rec.feature
  if (rec.kind === 'road' || rec.kind === 'rail') {
    const near = nearestOnPath(feature.points, feature.closed, view, pt)
    if (!near) return null
    return near.dist <= radius ? { type: 'line', dist: near.dist } : null
  }
  if (rec.kind === 'region') {
    // 面只判"填充内"；环边 6px 是**子级**的事（§2.1 下排）
    return regionFillBlock(feature, view, pt) >= 0 ? { type: 'area', dist: 0 } : null
  }
  if (rec.kind === 'poi') {
    const corners = poiCornersWorld(feature, view).map((p) => worldToScreen(view, p.x, p.y))
    if (!pointInConvex(corners, pt)) return null
    const anchor = worldToScreen(view, num(feature.x), num(feature.y))
    return { type: 'icon', dist: Math.hypot(anchor.x - pt.x, anchor.y - pt.y) }
  }
  if (rec.kind === 'text') {
    const corners = textCornersWorld(feature, view).map((p) => worldToScreen(view, p.x, p.y))
    if (!pointInConvex(corners, pt)) return null
    const anchor = worldToScreen(view, num(feature.x), num(feature.y))
    return { type: 'text', dist: Math.hypot(anchor.x - pt.x, anchor.y - pt.y) }
  }
  if (rec.kind === 'basemap') {
    const corners = basemapCornersWorld(feature).map((p) => worldToScreen(view, p.x, p.y))
    return pointInConvex(corners, pt) ? { type: 'area', dist: 0 } : null
  }
  return null
}

function hitPadOf(rec, view, radius) {
  if (rec.kind === 'road' || rec.kind === 'rail') return radius
  if (rec.kind === 'poi') return Math.max(POI_BOX.width, POI_BOX.height)
  if (rec.kind === 'text') return TEXT_BOX_PAD + (Number(rec.feature?.size) > 0 ? Number(rec.feature.size) : 17)
  return 0
}

function hitFeatures(ctx) {
  const { index, order, view, pt, stats } = ctx
  let best = null
  for (let i = 0; i < order.length; i++) {
    const rec = index.get(order[i])
    if (!rec) continue
    // 线宽只算一次（D4 的换算带 alloc，别在 pad 与判据里各算一遍）
    const radius = lineRadiusOf(rec, view)
    if (!pointInBox(pt, screenBBoxOf(rec, view), hitPadOf(rec, view, radius))) continue
    stats.considered += 1
    if (!gate(rec, ctx)) continue
    const geometry = featureHitGeometry(rec, view, pt, radius)
    if (!geometry) continue
    // 铁律 1：后画的先中 —— 直接覆盖（顺序已由调用方给）
    best = {
      type: geometry.type,
      kind: rec.kind,
      feature: rec.feature,
      dist: geometry.dist,
      entry: featureEntry(rec.kind, rec.feature.id),
    }
  }
  return best ? publicHit(best) : null
}

/* ============================================================
 * 子级命中（§2.1 下排）
 * ============================================================ */

function handleNodeOf(selection, kind, id) {
  const entries = Array.isArray(selection?.entries) ? selection.entries : []
  if (entries.length !== 1) return -1
  const entry = entries[0]
  if (!entry || entry.type !== 'node' || entry.kind !== kind || entry.id !== id) return -1
  return Number.isInteger(entry.node) ? entry.node : -1
}

function nodeKeyOf(points, index) {
  const b = index * 7
  return `${quant(points[b])}|${quant(points[b + 1])}|${quant(points[b + 2])}`
}

function buildRoadNodeIndex(project) {
  const map = new Map()
  for (const road of Array.isArray(project?.roads) ? project.roads : []) {
    if (!road?.id || !Array.isArray(road.points)) continue
    const n = nodeCount(road.points)
    for (let i = 0; i < n; i++) {
      const key = nodeKeyOf(road.points, i)
      let list = map.get(key)
      if (!list) map.set(key, (list = []))
      list.push(nodeEntry('road', road.id, i))
    }
  }
  for (const list of map.values()) list.sort((a, b) => stableIdLess(a.id, b.id) || a.node - b.node)
  return map
}

/**
 * 共享节点组（§1）：同坐标同高度的全部 `road#n`，按稳定 id 升序。
 * 选区只存**最小的那个**做代表，组在命令层派生。
 * @param {object} project @param {string} roadId @param {number} nodeIndex
 * @returns {object[]}
 */
export function sharedNodeGroup(project, roadId, nodeIndex) {
  const road = (Array.isArray(project?.roads) ? project.roads : []).find((r) => r?.id === roadId)
  if (!road || !Array.isArray(road.points) || nodeIndex < 0 || nodeIndex >= nodeCount(road.points)) return []
  return buildRoadNodeIndex(project).get(nodeKeyOf(road.points, nodeIndex)) ?? []
}

function nodeGroupOf(ctx, roadId, nodeIndex) {
  if (!ctx.nodeIndex) ctx.nodeIndex = buildRoadNodeIndex(ctx.project)
  const road = (Array.isArray(ctx.project?.roads) ? ctx.project.roads : []).find((r) => r?.id === roadId)
  if (!road || !Array.isArray(road.points)) return []
  return ctx.nodeIndex.get(nodeKeyOf(road.points, nodeIndex)) ?? []
}

function hitSub(ctx) {
  const { index, order, view, pt, stats, selection } = ctx
  let best = null
  const consider = (cand, orderIndex) => {
    if (!cand) return
    cand.rank = SUB_RANK[cand.type] ?? 9
    cand.order = orderIndex
    if (
      !best ||
      cand.rank < best.rank ||
      (cand.rank === best.rank && (cand.order > best.order || (cand.order === best.order && cand.dist < best.dist)))
    ) {
      best = cand
    }
  }

  for (let oi = 0; oi < order.length; oi++) {
    const rec = index.get(order[oi])
    if (!rec) continue
    const radius = lineRadiusOf(rec, view)
    const pad = Math.max(hitPadOf(rec, view, radius), HIT_RADIUS.node)
    if (!pointInBox(pt, screenBBoxOf(rec, view), pad)) continue
    stats.considered += 1
    if (!gate(rec, ctx)) continue
    const feature = rec.feature

    if (rec.kind === 'road' || rec.kind === 'rail') {
      const points = feature.points
      if (!Array.isArray(points)) continue
      // ① 手柄：**只在该点被选中且只选中它一个时存在**（§6.5 / §13-4b）
      const handleNode = handleNodeOf(selection, rec.kind, feature.id)
      if (handleNode >= 0) {
        const node = getNode(points, handleNode)
        if (node) {
          for (const side of ['in', 'out']) {
            const hx = side === 'in' ? node.ix : node.ox
            const hy = side === 'in' ? node.iy : node.oy
            // 手柄 = 自身坐标 = 角点/直线端：数据上不存在，不参与命中
            if (Math.abs(hx - node.x) < 1e-9 && Math.abs(hy - node.y) < 1e-9) continue
            const h = worldToScreen(view, hx, hy)
            const dist = Math.hypot(h.x - pt.x, h.y - pt.y)
            if (dist <= HIT_RADIUS.handle) {
              consider(
                { type: 'handle', handle: side, dist, entry: nodeEntry(rec.kind, feature.id, handleNode), feature, kind: rec.kind },
                oi,
              )
            }
          }
        }
      }
      // ② 节点（6 px）
      const n = nodeCount(points)
      let nearestNode = null
      for (let i = 0; i < n; i++) {
        const s = worldToScreen(view, num(points[i * 7]), num(points[i * 7 + 1]))
        const dist = Math.hypot(s.x - pt.x, s.y - pt.y)
        if (dist <= HIT_RADIUS.node && (!nearestNode || dist < nearestNode.dist)) nearestNode = { node: i, dist }
      }
      if (nearestNode) {
        let entry = nodeEntry(rec.kind, feature.id, nearestNode.node)
        let group = null
        if (rec.kind === 'road') {
          group = nodeGroupOf(ctx, feature.id, nearestNode.node)
          if (group.length) entry = group[0]
        }
        consider({ type: 'node', dist: nearestNode.dist, entry, feature, kind: rec.kind, group }, oi)
      }
      // ③ 段（半宽 + 2 px）
      const near = nearestOnPath(points, feature.closed, view, pt)
      if (near && near.dist <= radius) {
        consider({ type: 'segment', dist: near.dist, entry: segmentEntry(rec.kind, feature.id, near.from), feature, kind: rec.kind }, oi)
      }
      continue
    }

    if (rec.kind === 'region') {
      for (const ring of regionRings(feature)) {
        const n = nodeCount(ring.points)
        for (let i = 0; i < n; i++) {
          const s = worldToScreen(view, num(ring.points[i * 7]), num(ring.points[i * 7 + 1]))
          const dist = Math.hypot(s.x - pt.x, s.y - pt.y)
          if (dist <= HIT_RADIUS.node) {
            consider(
              { type: 'node', dist, entry: ringNodeEntry('region', feature.id, ring.ring, i, ring.hole), feature, kind: 'region' },
              oi,
            )
          }
        }
        const near = nearestOnPath(ring.points, true, view, pt)
        if (near && near.dist <= HIT_RADIUS.ringEdge) {
          consider({ type: 'ring', dist: near.dist, entry: ringEntry('region', feature.id, ring.ring, ring.hole), feature, kind: 'region' }, oi)
        }
      }
      const block = regionFillBlock(feature, view, pt)
      if (block >= 0) consider({ type: 'area', dist: 0, entry: ringEntry('region', feature.id, block, null), feature, kind: 'region' }, oi)
    }
  }
  return best ? publicHit(best) : null
}

function publicHit(cand) {
  const hit = {
    type: cand.type,
    kind: cand.kind,
    feature: cand.feature,
    entry: cand.entry,
    dist: cand.dist,
    address: formatAddress(cand.entry),
  }
  if (cand.handle) hit.handle = cand.handle
  if (cand.group && cand.group.length > 1) hit.group = cand.group
  if (cand.entry.type === 'segment') hit.seg = cand.entry.seg
  if (cand.entry.type === 'node') hit.node = cand.entry.node
  if (cand.entry.ring !== undefined) hit.ring = cand.entry.ring
  if (cand.entry.hole !== undefined) hit.hole = cand.entry.hole
  return hit
}

/* ============================================================
 * 对外：点选
 * ============================================================ */

/**
 * 命中测试。
 *
 * @param {object} project
 * @param {object} view
 * @param {{x:number, y:number}} pt **屏幕 CSS px**
 * @param {{level?:'feature'|'sub', filters?:object, selection?:object,
 *          order?:string[], scene?:object, index?:Map}} [options]
 *   - `level`：`feature`（默认）或 `sub`（点/段/环/面）
 *   - `order`：要素 id 的绘制顺序（底 → 顶）；不给就用 `scene` / `defaultDrawOrder`
 *   - `selection`：子级的"手柄"需要知道"当前是否只选中了这一个点"（§13-4b）
 * @returns {{level:string, point:{x:number,y:number}, hit:object|null,
 *            stats:{considered:number, skippedLocked:number, skippedHidden:number, skippedFiltered:number}}}
 */
export function hitTest(project, view, pt, options = {}) {
  const level = options.level === 'sub' ? 'sub' : 'feature'
  const point = { x: num(pt?.x), y: num(pt?.y) }
  const stats = emptyStats()
  const ctx = {
    project,
    view,
    pt: point,
    index: options.index || indexProject(project),
    order: resolveOrder(project, options),
    filters: options.filters ?? null,
    selection: options.selection ?? null,
    stats,
    nodeIndex: null,
  }
  const hit = level === 'sub' ? hitSub(ctx) : hitFeatures(ctx)
  return { level, point, hit, stats }
}

/* ============================================================
 * 对外：框选（§7 的几何判定；上限与落库在 selection.js）
 * ============================================================ */

function featureHitsRect(rec, view, rect) {
  const feature = rec.feature
  if (rec.kind === 'road' || rec.kind === 'rail') {
    const flat = flatten(feature.points, { closed: !!feature.closed })
    return clipPolyline(flat, rect).length > 0
  }
  if (rec.kind === 'region') {
    const rings = regionRings(feature).map((ring) => ({ ...ring, pairs: ringFromNodes(ring.points) }))
    for (const ring of rings) {
      const poly = ring.pairs.map(([x, y]) => ({ x, y }))
      if (poly.length > 1) poly.push({ ...poly[0] })
      if (clipPolyline(poly, rect).length > 0) return true
    }
    // 边与矩形不相交时，还要判"矩形整个落在面里"
    for (const corner of rectCorners(rect)) {
      let inside = false
      for (const ring of rings) if (pointInRing(ring.pairs, corner.x, corner.y)) inside = !inside
      if (inside) return true
    }
    return false
  }
  if (rec.kind === 'poi') {
    return num(feature.x) >= rect.minX && num(feature.x) <= rect.maxX && num(feature.y) >= rect.minY && num(feature.y) <= rect.maxY
  }
  if (rec.kind === 'text') return convexOverlap(textCornersWorld(feature, view), rectCorners(rect))
  if (rec.kind === 'basemap') return convexOverlap(basemapCornersWorld(feature), rectCorners(rect))
  return false
}

/**
 * 框选几何判定：返回**要素级**候选（底 → 顶，已排除锁定 / 隐藏 / 被过滤）。
 * 上限（2000）与"粒度复位"在 `selection.js · settleBox`。
 *
 * @param {object} project @param {object} view
 * @param {{minX:number,minY:number,maxX:number,maxY:number}} rect **屏幕 CSS px**
 * @param {{filters?:object, order?:string[], scene?:object, index?:Map}} [options]
 * @returns {{candidates:object[], stats:object, rect:object|null}}
 */
export function boxTest(project, view, rect, options = {}) {
  const screenRect = normalizeRect(rect)
  const stats = emptyStats()
  const candidates = []
  if (!screenRect) return { candidates, stats, rect: null }
  const a = screenToWorld(view, screenRect.minX, screenRect.minY)
  const b = screenToWorld(view, screenRect.maxX, screenRect.maxY)
  const worldRect = { minX: Math.min(a.x, b.x), minY: Math.min(a.y, b.y), maxX: Math.max(a.x, b.x), maxY: Math.max(a.y, b.y) }
  const ctx = { filters: options.filters ?? null, stats }
  const index = options.index || indexProject(project)
  for (const id of resolveOrder(project, options)) {
    const rec = index.get(id)
    if (!rec) continue
    const bounds = worldBBoxOf(rec, view)
    if (!bounds || !boxOverlapsBox(bounds, worldRect)) continue
    stats.considered += 1
    if (!gate(rec, ctx)) continue
    if (!featureHitsRect(rec, view, worldRect)) continue
    candidates.push(featureEntry(rec.kind, rec.feature.id))
  }
  stats.matched = candidates.length
  return { candidates, stats, rect: worldRect }
}
