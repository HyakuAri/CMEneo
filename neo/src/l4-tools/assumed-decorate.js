/**
 * l4-tools · 选中高亮 / 框选预览的**临时**装饰层
 * 假定：波次 2 的 `l2-scene/decorate.js` 还没写，而 E-3 必须"选中看得见、框选有预览"。
 * 替换：波次 2 由 `l2-scene/decorate.js`（Scene.decorations，含手柄/草稿/子级）接管。
 * 替换时：删掉本文件，`main.js` 改调 `decorate(...)`。
 *
 * 它只消费 `Project` + `Selection` + `View`，产出 `DrawItem[]`（契约见 `l2-scene/types.js`），
 * 因此不依赖 canvas / DOM，可以单测。像素语义沿用后端约定：几何是世界坐标（km），
 * `style.width` / 圆半径按 `view.scale` 折成世界单位。
 */

import { screenToWorld } from '../l0-geom/view.js'

const SELECT_COLOR = '#1B8DFF'
const SELECT_SOFT = 'rgba(27,141,255,0.45)'
const BOX_COLOR = '#2F80ED'
const BOX_FILL = 'rgba(47,128,237,0.08)'
const WHITE = '#FFFFFF'
const STRIDE = 7

function style(over) {
  return {
    fill: 'none',
    stroke: 'none',
    width: 0,
    dash: null,
    opacity: 1,
    lineCap: 'round',
    lineJoin: 'round',
    fontSize: 17,
    fontFamily: 'system-ui, sans-serif',
    ...over,
  }
}

function deco(key, kind, geometry, over) {
  return { key, kind, z: [1e6, 0, 0, 0, 0], geometry, style: style(over) }
}

function circles(cx, cy, radius, segments = 16) {
  const points = []
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2
    const x = cx + Math.cos(a) * radius
    const y = cy + Math.sin(a) * radius
    points.push(x, y, 0, x, y, x, y)
  }
  return points
}

function nodeOf(points, index) {
  const b = index * STRIDE
  if (!Array.isArray(points) || b < 0 || b + STRIDE > points.length) return null
  return { x: points[b], y: points[b + 1] }
}

function segmentPoints(points, seg) {
  const n = Math.floor(points.length / STRIDE)
  if (n < 2 || !Number.isInteger(seg) || seg < 0 || seg >= n) return null
  const to = (seg + 1) % n
  return [...points.slice(seg * STRIDE, seg * STRIDE + STRIDE), ...points.slice(to * STRIDE, to * STRIDE + STRIDE)]
}

function blocksOf(region) {
  return [region?.points, ...(Array.isArray(region?.pieces) ? region.pieces : [])]
}

function ringPointsOf(region, ring, hole) {
  const points = blocksOf(region)[ring]
  if (hole === undefined || hole === null) return points
  const holes = Array.isArray(region?.holes) ? region.holes[ring] : null
  return Array.isArray(holes) ? holes[hole] : null
}

function basemapQuad(basemap) {
  const w = Number(basemap?.worldWidth) || 0
  const h = Number(basemap?.worldHeight) || 0
  const cx = (Number(basemap?.x) || 0) + w / 2
  const cy = (Number(basemap?.y) || 0) + h / 2
  const rad = ((Number(basemap?.rotation) || 0) * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  const corners = [
    [-w / 2, -h / 2],
    [w / 2, -h / 2],
    [w / 2, h / 2],
    [-w / 2, h / 2],
  ]
  const points = []
  for (const [lx, ly] of corners) {
    const x = cx + lx * cos - ly * sin
    const y = cy + lx * sin + ly * cos
    points.push(x, y, 0, x, y, x, y)
  }
  return points
}

/* ============================================================
 * 要素级高亮
 * ============================================================ */

function featureDecoration(record) {
  const { kind, feature } = record
  const key = `deco:${kind}:${feature.id}`
  if (kind === 'road' || kind === 'rail') {
    return deco(key, 'casing', { type: 'bezier', points: feature.points, closed: !!feature.closed }, {
      stroke: SELECT_COLOR,
      width: 3.5,
      opacity: 0.9,
    })
  }
  if (kind === 'region') {
    const subpaths = []
    for (const piece of feature.pieces ?? []) subpaths.push(piece)
    for (const list of feature.holes ?? []) for (const hole of list ?? []) subpaths.push(hole)
    return deco(key, 'area', { type: 'polygon', points: feature.points, closed: true, subpaths }, {
      fill: 'none',
      stroke: SELECT_COLOR,
      width: 2.5,
      opacity: 0.95,
    })
  }
  if (kind === 'basemap') {
    return deco(key, 'area', { type: 'polygon', points: basemapQuad(feature), closed: true }, {
      fill: 'none',
      stroke: SELECT_COLOR,
      width: 2,
      dash: [8, 4],
    })
  }
  // POI / 文字走 `anchorDecoration`（锚点圆）
  return null
}

function anchorDecoration(entry, feature, view) {
  const radius = 9 / (view.scale > 0 ? view.scale : 1)
  const x = Number(feature.x) || 0
  const y = Number(feature.y) || 0
  return deco(`deco:${entry.kind}:${entry.id}`, 'area', {
    type: 'polygon',
    points: circles(x, y, radius),
    closed: true,
  }, { fill: 'rgba(27,141,255,0.12)', stroke: SELECT_COLOR, width: 1.5 })
}

/* ============================================================
 * 子级高亮（点 / 段 / 环）
 * ============================================================ */

function findFeature(project, kind, id) {
  const arrays = { road: project?.roads, region: project?.regions, rail: project?.rails, poi: project?.pois, text: project?.texts, basemap: project?.basemaps }
  const list = arrays[kind]
  if (!Array.isArray(list)) return null
  return list.find((feature) => feature && feature.id === id) || null
}

function subDecoration(project, entry, view) {
  const feature = findFeature(project, entry.kind, entry.id)
  if (!feature) return null
  const scale = view.scale > 0 ? view.scale : 1
  const address = `${entry.kind}:${entry.id}`

  if (entry.type === 'node') {
    const points = entry.kind === 'region' ? ringPointsOf(feature, entry.ring, entry.hole) : feature.points
    const node = nodeOf(points, entry.node)
    if (!node) return null
    const radius = 5 / scale
    return deco(`deco:${address}@node${entry.node}`, 'area', {
      type: 'polygon',
      points: circles(node.x, node.y, radius, 12),
      closed: true,
    }, { fill: SELECT_COLOR, stroke: WHITE, width: 1.5 })
  }

  if (entry.type === 'segment') {
    const points = segmentPoints(feature.points, entry.seg)
    if (!points) return null
    return deco(`deco:${address}@s${entry.seg}`, 'casing', {
      type: 'bezier',
      points,
      closed: false,
    }, { stroke: SELECT_SOFT, width: 7, opacity: 0.9 })
  }

  if (entry.type === 'ring') {
    const points = ringPointsOf(feature, entry.ring, entry.hole)
    if (!Array.isArray(points)) return null
    return deco(`deco:${address}@k${entry.ring}h${entry.hole ?? ''}`, 'area', {
      type: 'polygon',
      points,
      closed: true,
    }, { fill: 'none', stroke: SELECT_COLOR, width: 3 })
  }
  return null
}

/* ============================================================
 * 对外
 * ============================================================ */

/**
 * 选区 → 装饰层 DrawItem（要素级高亮 / 子级点段环）。
 * @param {object} project
 * @param {object} selection
 * @param {object} view
 * @returns {object[]}
 */
export function selectionDecorations(project, selection, view) {
  const out = []
  for (const entry of selection?.entries ?? []) {
    if (!entry || !entry.id) continue
    if (entry.type !== 'feature') {
      const item = subDecoration(project, entry, view)
      if (item) out.push(item)
      continue
    }
    const feature = findFeature(project || {}, entry.kind, entry.id)
    if (!feature) continue
    const item =
      entry.kind === 'poi' || entry.kind === 'text'
        ? anchorDecoration(entry, feature, view)
        : featureDecoration({ kind: entry.kind, feature })
    if (item) out.push(item)
  }
  return out
}

/**
 * 框选预览矩形（屏幕 px → 世界多边形）。
 * @param {{minX:number,minY:number,maxX:number,maxY:number}} rect
 * @param {object} view
 * @returns {object}
 */
export function boxDecoration(rect, view) {
  const a = screenToWorld(view, rect.minX, rect.minY)
  const b = screenToWorld(view, rect.maxX, rect.maxY)
  const points = []
  for (const [x, y] of [
    [a.x, a.y],
    [b.x, a.y],
    [b.x, b.y],
    [a.x, b.y],
  ]) {
    points.push(x, y, 0, x, y, x, y)
  }
  return deco('deco:box', 'area', { type: 'polygon', points, closed: true }, {
    fill: BOX_FILL,
    stroke: BOX_COLOR,
    width: 1,
    dash: [6, 4],
    opacity: 1,
  })
}
