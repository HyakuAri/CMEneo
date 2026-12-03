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
import { arcToBezier } from '../l0-geom/arc.js'
import { getNode, nodeCount } from '../l0-model/nodes.js'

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

/* ============================================================
 * 节点编辑：手柄（只画"子级 + 单选一个点"，§6.5）
 * ============================================================ */

const nodeFrom = (p) => [p.x, p.y, 0, p.x, p.y, p.x, p.y]

function singleNodeEntry(selection) {
  if (!selection || selection.level !== 'sub') return null
  const entries = Array.isArray(selection.entries) ? selection.entries : []
  if (entries.length !== 1) return null
  const entry = entries[0]
  return entry && entry.type === 'node' ? entry : null
}

function featureOf(project, entry) {
  const arrays = { road: project?.roads, region: project?.regions, rail: project?.rails }
  return (arrays[entry.kind] ?? []).find((feature) => feature && feature.id === entry.id) ?? null
}

function pointsOfEntry(feature, entry) {
  if (entry.kind === 'region') {
    if (entry.hole === undefined || entry.hole === null) {
      return entry.ring === 0 ? feature.points : feature.pieces?.[entry.ring - 1]
    }
    return feature.holes?.[entry.ring]?.[entry.hole]
  }
  return feature.points
}

/**
 * 选中单个节点时的两个手柄（5 px 圆 + 连接线）。手柄 = 自身坐标（角点）时不画。
 * @param {object} project @param {object} selection @param {object} view
 * @returns {object[]}
 */
export function handleDecorations(project, selection, view) {
  const entry = singleNodeEntry(selection)
  if (!entry || !project) return []
  const feature = featureOf(project, entry)
  if (!feature) return []
  const points = pointsOfEntry(feature, entry)
  const node = getNode(points, entry.node)
  if (!node) return []
  const scale = view.scale > 0 ? view.scale : 1
  const out = []
  const sides = [
    { side: 'in', x: node.ix, y: node.iy },
    { side: 'out', x: node.ox, y: node.oy },
  ]
  for (const handle of sides) {
    const dist = Math.hypot(handle.x - node.x, handle.y - node.y) * scale
    if (dist < 0.5) continue // 角点：手柄 = 点自身，数据上不存在
    out.push(
      deco(`deco:handle:${entry.kind}:${entry.id}:${entry.node}:${handle.side}`, 'casing', {
        type: 'bezier',
        points: [node.x, node.y, 0, node.x, node.y, node.x, node.y, handle.x, handle.y, 0, handle.x, handle.y, handle.x, handle.y],
        closed: false,
      }, { stroke: '#7AB8FF', width: 1.2, opacity: 0.9 }),
      deco(`deco:handle-dot:${entry.kind}:${entry.id}:${entry.node}:${handle.side}`, 'area', {
        type: 'polygon',
        points: circles(handle.x, handle.y, 4 / scale, 12),
        closed: true,
      }, { fill: WHITE, stroke: SELECT_COLOR, width: 1.5 }),
    )
  }
  return out
}

/* ============================================================
 * 钢笔草稿 / 吸附标记 / 圆模式预览
 * ============================================================ */

/**
 * 草稿装饰。`draft` 由 `pen.js` 提供：
 * ```
 * { points: stride7[], cursor:{x,y}|null, snap:{x,y,kind:'node'|'segment'|'start'}|null,
 *   circle:{center:{x,y}, radius, startAngle, sweep, valid:boolean}|null }
 * ```
 * @param {object} draft @param {object} view
 */
export function draftDecorations(draft, view) {
  const items = []
  const points = Array.isArray(draft?.points) ? draft.points : []
  if (!points.length) return items
  const scale = view.scale > 0 ? view.scale : 1

  const path = draft.cursor ? [...points, ...nodeFrom(draft.cursor)] : points
  if (nodeCount(path) >= 2) {
    items.push(
      deco('deco:draft', 'casing', { type: 'bezier', points: path, closed: false }, {
        stroke: SELECT_COLOR,
        width: 7,
        opacity: 0.55,
      }),
    )
  }

  for (let i = 0; i < nodeCount(points); i++) {
    const node = getNode(points, i)
    items.push(
      deco(`deco:draft-point:${i}`, 'area', {
        type: 'polygon',
        points: circles(node.x, node.y, 4 / scale, 12),
        closed: true,
      }, { fill: WHITE, stroke: SELECT_COLOR, width: 1.5 }),
    )
  }

  if (draft.snap) {
    const size = 9 / scale
    items.push(
      deco('deco:snap', 'area', {
        type: 'polygon',
        points: circles(draft.snap.x, draft.snap.y, size, 16),
        closed: true,
      }, { fill: 'none', stroke: '#FF8A00', width: 2 }),
    )
  }

  if (draft.circle) {
    const circle = draft.circle
    const color = circle.valid === false ? '#E5484D' : SELECT_COLOR
    items.push(
      deco('deco:circle-hint', 'area', {
        type: 'polygon',
        points: circles(circle.center.x, circle.center.y, circle.radius, 48),
        closed: true,
      }, { fill: 'none', stroke: '#B9BEC4', width: 0.8, dash: [4, 4] }),
    )
    if (Number.isFinite(circle.startAngle) && Number.isFinite(circle.sweep) && Math.abs(circle.sweep) > 1e-6) {
      const arc = arcToBezier(circle.center, circle.radius, circle.startAngle, circle.startAngle + circle.sweep)
      if (arc.length >= 2 * 7) {
        items.push(
          deco('deco:circle-arc', 'casing', { type: 'bezier', points: arc, closed: false }, {
            stroke: color,
            width: 8,
            opacity: 0.55,
          }),
        )
      }
    }
    const start = {
      x: circle.center.x + Math.cos(circle.startAngle) * circle.radius,
      y: circle.center.y + Math.sin(circle.startAngle) * circle.radius,
    }
    items.push(
      deco('deco:circle-radius', 'casing', {
        type: 'bezier',
        points: [circle.center.x, circle.center.y, 0, circle.center.x, circle.center.y, circle.center.x, circle.center.y, start.x, start.y, 0, start.x, start.y, start.x, start.y],
        closed: false,
      }, { stroke: color, width: 1, dash: [3, 3] }),
    )
  }
  return items
}
