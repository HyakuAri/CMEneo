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
/** 地块草稿按住 `Alt`（差集）时的"将被减掉"色 */
const CUT_COLOR = '#E5484D'
const CUT_SOFT = 'rgba(229,72,77,0.55)'
/** E5-B8 / D45：地块"加"的草稿色 = 绿（红=减、绿=加，预览色就是操作承诺） */
const ADD_COLOR = '#2E7D32'
const ADD_SOFT = 'rgba(46,125,50,0.55)'
/** 框选"待选"色（松手前）：与吸附标记同色系，避免和已选中的蓝混淆 */
const PENDING_COLOR = '#FF8A00'
const PENDING_SOFT = 'rgba(255,138,0,0.45)'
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
    // E-5：地块的环带手柄 → `bezier`（否则高亮只描弦，曲线地块会"跑偏"）
    return deco(key, 'area', { type: 'bezier', points: feature.points, closed: true, subpaths }, {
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

/**
 * 子级条目 → 一个 DrawItem。
 * `tone = 'pending'` 时换成"待选"色（框选拖动中），key 也带 `pending:` 前缀，
 * 这样"待选"和"已选中"能同时画在同一帧里（F 检验时一眼分开）。
 */
function subDecoration(project, entry, view, tone = 'select') {
  const feature = findFeature(project, entry.kind, entry.id)
  if (!feature) return null
  const scale = view.scale > 0 ? view.scale : 1
  const address = `${entry.kind}:${entry.id}`
  const pending = tone === 'pending'
  const prefix = pending ? 'deco:pending:' : 'deco:'
  const strong = pending ? PENDING_COLOR : SELECT_COLOR
  const soft = pending ? PENDING_SOFT : SELECT_SOFT

  if (entry.type === 'node') {
    const points = entry.kind === 'region' ? ringPointsOf(feature, entry.ring, entry.hole) : feature.points
    const node = nodeOf(points, entry.node)
    if (!node) return null
    const radius = (pending ? 4 : 5) / scale
    return deco(`${prefix}${address}@node${entry.node}`, 'area', {
      type: 'polygon',
      points: circles(node.x, node.y, radius, 12),
      closed: true,
    }, { fill: pending ? 'none' : strong, stroke: pending ? strong : WHITE, width: 1.5 })
  }

  if (entry.type === 'segment') {
    // E-5：地块的"边"是**环上的边**（`@k{ring}[h]s{seg}`），要按环取节点
    const ringPoints = entry.kind === 'region' ? ringPointsOf(feature, entry.ring, entry.hole) : feature.points
    const points = segmentPoints(ringPoints, entry.seg)
    if (!points) return null
    const ringKey = entry.kind === 'region' ? `@k${entry.ring}${entry.hole === undefined || entry.hole === null ? '' : `h${entry.hole}`}` : ''
    return deco(`${prefix}${address}${ringKey}@s${entry.seg}`, 'casing', {
      type: 'bezier',
      points,
      closed: false,
    }, { stroke: soft, width: pending ? 5 : 7, opacity: 0.9, dash: pending ? [5, 3] : null })
  }

  if (entry.type === 'ring') {
    const points = ringPointsOf(feature, entry.ring, entry.hole)
    if (!Array.isArray(points)) return null
    return deco(`${prefix}${address}@k${entry.ring}h${entry.hole ?? ''}`, 'area', {
      type: 'bezier',
      points,
      closed: true,
    }, { fill: 'none', stroke: strong, width: 3 })
  }
  return null
}

/**
 * 框选拖动中的"待选"高亮（2026-12-04 验收：待选用另一个颜色，松手才变蓝）。
 * @param {object} project @param {object[]} entries 候选（线段 / 点）
 * @param {object} view
 * @returns {object[]}
 */
export function pendingDecorations(project, entries, view) {
  const out = []
  for (const entry of Array.isArray(entries) ? entries : []) {
    if (!entry || !entry.id) continue
    const item = subDecoration(project, entry, view, 'pending')
    if (item) out.push(item)
  }
  return out
}

/** 要素级选中一条路 / 铁路 → 把它**所有的段和点**都画出来（不是只描一条线） */
function roadFeatureDecorations(project, entry, view) {
  const feature = findFeature(project, entry.kind, entry.id)
  if (!feature || !Array.isArray(feature.points)) return []
  const scale = view.scale > 0 ? view.scale : 1
  const n = nodeCount(feature.points)
  const out = []
  const segCount = feature.closed ? n : n - 1
  for (let s = 0; s < segCount; s++) {
    const points = segmentPoints(feature.points, s)
    if (!points) continue
    out.push(
      deco(`deco:${entry.kind}:${entry.id}@s${s}`, 'casing', {
        type: 'bezier',
        points,
        closed: false,
      }, { stroke: SELECT_SOFT, width: 6, opacity: 0.9 }),
    )
  }
  for (let i = 0; i < n; i++) {
    const node = getNode(feature.points, i)
    if (!node) continue
    out.push(
      deco(`deco:${entry.kind}:${entry.id}@node${i}`, 'area', {
        type: 'polygon',
        points: circles(node.x, node.y, 3.5 / scale, 10),
        closed: true,
      }, { fill: SELECT_COLOR, stroke: WHITE, width: 1 }),
    )
  }
  return out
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
    // 选中整条路（要素级）→ 把它的**所有段 + 所有点**都画出来（2026-12-04 验收）
    if (entry.kind === 'road' || entry.kind === 'rail') {
      out.push(...roadFeatureDecorations(project || {}, entry, view))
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

function drawNodeHandles(out, node, scale, key) {
  const sides = [
    { side: 'in', x: node.ix, y: node.iy },
    { side: 'out', x: node.ox, y: node.oy },
  ]
  for (const handle of sides) {
    const dist = Math.hypot(handle.x - node.x, handle.y - node.y) * scale
    if (dist < 0.5) continue // 角点：手柄 = 点自身，数据上不存在
    out.push(
      deco(`deco:handle:${key}:${handle.side}`, 'casing', {
        type: 'bezier',
        points: [node.x, node.y, 0, node.x, node.y, node.x, node.y, handle.x, handle.y, 0, handle.x, handle.y, handle.x, handle.y],
        closed: false,
      }, { stroke: '#7AB8FF', width: 1.2, opacity: 0.9 }),
      deco(`deco:handle-dot:${key}:${handle.side}`, 'area', {
        type: 'polygon',
        points: circles(handle.x, handle.y, 4 / scale, 12),
        closed: true,
      }, { fill: WHITE, stroke: SELECT_COLOR, width: 1.5 }),
    )
  }
}

/**
 * 选中节点的手柄（5 px 圆 + 连接线）。手柄 = 自身坐标（角点）时不画。
 *
 * A7：**子级里选中多个节点 → 把所有选中点的把手都画出来，但不可拖**
 * （命中层 `l4-hit/index.js` 只在"单选一个点"时开放手柄命中 —— 画 ≠ 可编辑）。
 * @param {object} project @param {object} selection @param {object} view
 * @returns {object[]}
 */
export function handleDecorations(project, selection, view) {
  if (!project || !selection || selection.level !== 'sub') return []
  const entries = (selection.entries ?? []).filter((entry) => entry && entry.type === 'node')
  if (!entries.length) return []
  const scale = view.scale > 0 ? view.scale : 1
  const out = []
  for (const entry of entries) {
    const feature = featureOf(project, entry)
    if (!feature) continue
    const points = pointsOfEntry(feature, entry)
    const node = getNode(points, entry.node)
    if (!node) continue
    // E-5：key 必须带环 / 洞，否则不同环上的同号角会互相覆盖（只亮一个）
    const ringKey = entry.ring === undefined ? '' : `@k${entry.ring}${entry.hole === undefined || entry.hole === null ? '' : `h${entry.hole}`}`
    drawNodeHandles(out, node, scale, `${entry.kind}:${entry.id}${ringKey}:${entry.node}`)
  }
  return out
}

/* ============================================================
 * 吸附标记（B4：悬停即显示）
 * ============================================================ */

/**
 * 吸附标记：圆环 + 十字。`target` 是 `l4-tools/snap.js` 的输出。
 * @param {{x:number,y:number,type:string}} target @param {object} view
 * @param {{ghost?:boolean}} [options] `ghost` = 悬停预览（半透明）
 */
export function snapDecoration(target, view, options = {}) {
  if (!target) return []
  const scale = view.scale > 0 ? view.scale : 1
  const radius = (target.type === 'node' ? 9 : 7) / scale
  const color = target.type === 'start' ? '#2F80ED' : '#FF8A00'
  const opacity = options.ghost ? 0.65 : 1
  const arm = 12 / scale
  const out = [
    deco('deco:snap', 'area', {
      type: 'polygon',
      points: circles(target.x, target.y, radius, 20),
      closed: true,
    }, { fill: 'none', stroke: color, width: 2, opacity }),
  ]
  out.push(
    deco('deco:snap-x', 'casing', {
      type: 'bezier',
      points: [target.x - arm, target.y, 0, target.x - arm, target.y, target.x - arm, target.y, target.x + arm, target.y, 0, target.x + arm, target.y, target.x + arm, target.y],
      closed: false,
    }, { stroke: color, width: 1, opacity: opacity * 0.8, dash: [3, 3] }),
    deco('deco:snap-y', 'casing', {
      type: 'bezier',
      points: [target.x, target.y - arm, 0, target.x, target.y - arm, target.x, target.y - arm, target.x, target.y + arm, 0, target.x, target.y + arm, target.x, target.y + arm],
      closed: false,
    }, { stroke: color, width: 1, opacity: opacity * 0.8, dash: [3, 3] }),
  )
  return out
}

/**
 * 虚拟节点标记（§6.8 悬停才显示）：菱形 + 外圈，与真实节点（实心圆）区分。
 * @param {{x:number,y:number}} point @param {object} view
 */
export function virtualDecoration(point, view) {
  if (!point) return []
  const scale = view.scale > 0 ? view.scale : 1
  const r = 6 / scale
  const diamond = []
  for (const [dx, dy] of [[0, -1], [1, 0], [0, 1], [-1, 0]]) {
    const x = point.x + dx * r
    const y = point.y + dy * r
    diamond.push(x, y, 0, x, y, x, y)
  }
  return [
    deco('deco:virtual', 'area', { type: 'polygon', points: diamond, closed: true }, {
      fill: 'rgba(255,138,0,0.25)',
      stroke: '#FF8A00',
      width: 1.8,
    }),
  ]
}

/* ============================================================
 * 钢笔草稿 / 吸附标记 / 圆模式预览
 * ============================================================ */

/**
 * 24 条 15° 射线（`Ctrl` = 方向固定时的可视化）。
 *
 * 两处共用：
 * - **钢笔**：从"下一段的出发点"（最后一个草稿点 / 正在拉的点）发出；
 * - **选择工具拖节点**（2026-12-04）：从**上一个点**发出 —— 让"上一个点 → 被拖的点"这段成为放射线。
 *
 * 离光标方向最近的一条**高亮**；只画装饰，不写数据。
 * @param {{origin:{x:number,y:number}, length:number, highlightAngle?:number|null}|null} rays
 * @param {object} view
 */
export function rayFanDecorations(rays, view) {
  const items = []
  if (!rays?.origin || !Number.isFinite(rays.length) || rays.length <= 0) return items
  const { origin, length } = rays
  const highlight = Number.isFinite(rays.highlightAngle) ? rays.highlightAngle : null
  for (let i = 0; i < 24; i++) {
    const angle = (i * Math.PI) / 12
    const x = origin.x + Math.cos(angle) * length
    const y = origin.y + Math.sin(angle) * length
    const on =
      highlight !== null &&
      Math.abs(Math.atan2(Math.sin(angle - highlight), Math.cos(angle - highlight))) < Math.PI / 24
    items.push(
      deco(
        `deco:ray:${i}`,
        'casing',
        {
          type: 'bezier',
          points: [
            origin.x, origin.y, 0, origin.x, origin.y, origin.x, origin.y,
            x, y, 0, x, y, x, y,
          ],
          closed: false,
        },
        on
          ? { stroke: '#FF8A00', width: 1.8, opacity: 0.95 }
          : { stroke: 'rgba(255,138,0,0.55)', width: 1, opacity: 0.85, dash: [4, 6] },
      ),
    )
  }
  return items
}

/**
 * 草稿装饰。`draft` 由 `pen.js` / `region.js` 提供：
 * ```
 * { points: stride7[], activeHandleIndex?:number, cursor:{x,y}|null, snap:{x,y,kind:'node'|'segment'|'start'}|null,
 *   circle:{center:{x,y}, radius, startAngle, sweep, valid:boolean}|null,
 *   rays?:{origin:{x,y}, length:number, highlightAngle:number|null}|null,
 *   // E-5 地块专用（道路不传，行为不变）：
 *   closeRing?: boolean,            // 画"隐含的闭合段"（虚线，回到起点）
 *   fill?: {color:string, opacity:number}|null, // 草稿填色预览
 *   tone?: 'select'|'add'|'cut' }    // `cut` = 按住 Alt 时"将被减掉"的红；`add` = 地块默认的绿
 * ```
 * @param {object} draft @param {object} view
 */
export function draftDecorations(draft, view) {
  const items = []
  const points = Array.isArray(draft?.points) ? draft.points : []
  if (!points.length && !draft?.snap && !draft?.circle) return items
  const scale = view.scale > 0 ? view.scale : 1
  // C7（2026-12-04 验收修订）：圆模式只隐藏**还没落库的那一段**（光标橡皮筋），
  // 已经画出来的草稿（含之前画过的弧）必须照常显示 —— 否则按住 R 就把之前的画作全"擦掉"了。
  const hidePath = draft.hideDraftPath === true
  const tone = draft.tone === 'cut' ? CUT_COLOR : draft.tone === 'add' ? ADD_COLOR : SELECT_COLOR
  const toneSoft = draft.tone === 'cut' ? CUT_SOFT : draft.tone === 'add' ? ADD_SOFT : SELECT_SOFT

  // B-4 诊断：Ctrl 按住时的 24 条 15° 射线（画在草稿路径**下面**）
  items.push(...rayFanDecorations(draft?.rays, view))

  // 地块：先把"这块地长什么样"填出来（Alt 时是红 = 将被减掉）
  if (draft.fill && nodeCount(points) >= 3) {
    items.push(
      deco('deco:draft-fill', 'area', {
        type: 'polygon',
        points: points.slice(0, nodeCount(points) * 7),
        closed: true,
      }, { fill: draft.fill.color, stroke: 'none', width: 0, opacity: draft.fill.opacity ?? 0.25 }),
    )
  }

  const path = draft.cursor && !hidePath ? [...points, ...nodeFrom(draft.cursor)] : points
  if (nodeCount(path) >= 2) {
    items.push(
      deco('deco:draft', 'casing', { type: 'bezier', points: path, closed: false }, {
        stroke: tone,
        width: 7,
        opacity: 0.55,
      }),
    )
  }

  // 地块恒闭合：把"收尾时会补的这条段"先画出来（虚线，最后一点 → 起点）
  if (draft.closeRing && nodeCount(points) >= 3) {
    const first = getNode(points, 0)
    const last = getNode(points, nodeCount(points) - 1)
    items.push(
      deco('deco:draft-close', 'casing', {
        type: 'bezier',
        points: [
          last.x, last.y, 0, last.ox, last.oy, last.ox, last.oy,
          first.x, first.y, 0, first.ix, first.iy, first.ix, first.iy,
        ],
        closed: false,
      }, { stroke: toneSoft, width: 4, dash: [6, 4], opacity: 0.9 }),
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

  if (!hidePath && Number.isInteger(draft.activeHandleIndex)) {
    const node = getNode(points, draft.activeHandleIndex)
    if (node) drawNodeHandles(items, node, scale, `draft:${draft.activeHandleIndex}`)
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
