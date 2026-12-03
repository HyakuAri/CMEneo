/**
 * l4-hit · 几何底座（`index.js` 的私有件，**不对外**）
 *
 * 为什么单独一个文件：命中（点选 / 框选）与要素形状判定共用同一批
 * "屏幕 CSS px ↔ 世界 km"的换算、凸多边形判定、环提取；全塞进 `index.js` 会超过
 * HANDOFF 的 600 行硬上限。拆出来后 `index.js` 只剩"顺序 + 闸门 + 命中/框选的业务判定"。
 * **规范 §0.6 的 22 个文件边界不变**：本文件没有对外 API，也不被 l4-hit 之外的模块 import。
 *
 * 与库的边界：只用 `l0-geom` 的既有原语（包围盒 / 环转换 / 坐标变换），不重写几何算法。
 * 单位约定：`*World*` 返回 km，`*Screen*` / 以 `Screen` 开头的接收 CSS px。
 */

import { boundsOfPath } from '../l0-geom/bezier.js'
import { pointInRing, ringFromNodes } from '../l0-geom/polygon.js'
import { worldToScreen } from '../l0-geom/view.js'
import { nodeCount } from '../l0-model/nodes.js'

/** 图标 / 文字的包围盒（§2.1「盒内含」）。POI 锚点 = 水滴尖端，盒子向上长 */
export const POI_BOX = Object.freeze({ width: 20, height: 24 })

/** 文字行高（估算；命中层不引 DOM 字体度量） */
export const TEXT_LINE_HEIGHT = 1.2

/** 文字包围盒的额外外扩（px）：贴着字边也点得中 */
export const TEXT_BOX_PAD = 2

/** 非有限数归零（防御脏数据；与 l0-geom 的 `roundCoord` 同口径） */
export function num(v) {
  return Number.isFinite(v) ? v : 0
}

/** 坐标量化到 1e-6 km（共享节点判定口径，规范 §1） */
export function quant(v) {
  return Math.round(num(v) * 1e6) / 1e6
}

/* ============================================================
 * 坐标 / 包围盒
 * ============================================================ */

/** stride 7 节点数组 → 屏幕空间节点数组（手柄一起变换；x 是 0/3/5，y 是 1/4/6） */
export function toScreenPoints(points, view) {
  const n = nodeCount(points)
  const out = new Array(n * 7)
  for (let i = 0; i < n; i++) {
    const b = i * 7
    for (let k = 0; k < 7; k++) {
      if (k === 2) {
        out[b + 2] = num(points[b + 2])
        continue
      }
      const isX = k === 0 || k === 3 || k === 5
      out[b + k] = (num(points[b + k]) - (isX ? view.baseX : view.baseY)) * view.scale + (isX ? view.offsetX : view.offsetY)
    }
  }
  return out
}

export function bboxToScreen(bounds, view) {
  if (!bounds) return null
  const x1 = (bounds.minX - view.baseX) * view.scale + view.offsetX
  const x2 = (bounds.maxX - view.baseX) * view.scale + view.offsetX
  const y1 = (bounds.minY - view.baseY) * view.scale + view.offsetY
  const y2 = (bounds.maxY - view.baseY) * view.scale + view.offsetY
  return { minX: Math.min(x1, x2), minY: Math.min(y1, y2), maxX: Math.max(x1, x2), maxY: Math.max(y1, y2) }
}

export function mergeBounds(a, b) {
  if (!a) return b
  if (!b) return a
  return { minX: Math.min(a.minX, b.minX), minY: Math.min(a.minY, b.minY), maxX: Math.max(a.maxX, b.maxX), maxY: Math.max(a.maxY, b.maxY) }
}

export function pointInBox(pt, box, pad = 0) {
  return !!box && pt.x >= box.minX - pad && pt.x <= box.maxX + pad && pt.y >= box.minY - pad && pt.y <= box.maxY + pad
}

export function boxOverlapsBox(a, b) {
  return a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY
}

export function boundsOfCorners(corners) {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const p of corners) {
    if (p.x < minX) minX = p.x
    if (p.y < minY) minY = p.y
    if (p.x > maxX) maxX = p.x
    if (p.y > maxY) maxY = p.y
  }
  return minX === Infinity ? null : { minX, minY, maxX, maxY }
}

/* ============================================================
 * 凸多边形（图标 / 文字 / 底图的盒子）
 * ============================================================ */

export function cornersOfOBB(cx, cy, halfW, halfH, rotation) {
  const cos = Math.cos(rotation)
  const sin = Math.sin(rotation)
  const locals = [
    [-halfW, -halfH],
    [halfW, -halfH],
    [halfW, halfH],
    [-halfW, halfH],
  ]
  return locals.map(([lx, ly]) => ({ x: cx + lx * cos - ly * sin, y: cy + lx * sin + ly * cos }))
}

/** 凸多边形内（含边界）；点顺序任意，靠"叉积不换号"判定 */
export function pointInConvex(corners, pt) {
  let pos = 0
  let neg = 0
  for (let i = 0; i < corners.length; i++) {
    const a = corners[i]
    const b = corners[(i + 1) % corners.length]
    const cross = (b.x - a.x) * (pt.y - a.y) - (b.y - a.y) * (pt.x - a.x)
    if (cross > 1e-9) pos += 1
    else if (cross < -1e-9) neg += 1
  }
  return pos === 0 || neg === 0
}

/** 两个凸多边形是否相交（分离轴） */
export function convexOverlap(a, b) {
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i]
      const q = poly[(i + 1) % poly.length]
      const ax = { x: -(q.y - p.y), y: q.x - p.x }
      let aMin = Infinity
      let aMax = -Infinity
      let bMin = Infinity
      let bMax = -Infinity
      for (const v of a) {
        const s = v.x * ax.x + v.y * ax.y
        if (s < aMin) aMin = s
        if (s > aMax) aMax = s
      }
      for (const v of b) {
        const s = v.x * ax.x + v.y * ax.y
        if (s < bMin) bMin = s
        if (s > bMax) bMax = s
      }
      if (aMax < bMin || bMax < aMin) return false
    }
  }
  return true
}

export function rectCorners(rect) {
  return [
    { x: rect.minX, y: rect.minY },
    { x: rect.maxX, y: rect.minY },
    { x: rect.maxX, y: rect.maxY },
    { x: rect.minX, y: rect.maxY },
  ]
}

/** 框（屏幕 px）→ 归一化矩形；`x1..y2` 与 `minX..maxY` 两种写法都收 */
export function normalizeRect(rect) {
  if (!rect) return null
  const x1 = Number.isFinite(rect.minX) ? rect.minX : rect.x1
  const y1 = Number.isFinite(rect.minY) ? rect.minY : rect.y1
  const x2 = Number.isFinite(rect.maxX) ? rect.maxX : rect.x2
  const y2 = Number.isFinite(rect.maxY) ? rect.maxY : rect.y2
  if (![x1, y1, x2, y2].every(Number.isFinite)) return null
  return { minX: Math.min(x1, x2), minY: Math.min(y1, y2), maxX: Math.max(x1, x2), maxY: Math.max(y1, y2) }
}

/* ============================================================
 * 要素形状
 * ============================================================ */

/**
 * 区域的所有环：块外环 + 该块的洞。
 * `ring` = 块下标（0 = 主块，n = pieces[n-1]）；`hole` = `holes[ring]` 的 0 基下标。
 * @param {object} region
 * @returns {Array<{ring:number, hole:number|null, points:number[]}>}
 */
export function regionRings(region) {
  const out = []
  const blocks = [region?.points, ...(Array.isArray(region?.pieces) ? region.pieces : [])]
  for (let ring = 0; ring < blocks.length; ring++) {
    const points = blocks[ring]
    if (!Array.isArray(points) || points.length < 7) continue
    out.push({ ring, hole: null, points })
    const holes = Array.isArray(region?.holes) ? region.holes[ring] : null
    if (Array.isArray(holes)) {
      holes.forEach((holePoints, hole) => {
        if (Array.isArray(holePoints) && holePoints.length >= 7) out.push({ ring, hole, points: holePoints })
      })
    }
  }
  return out
}

function textWidthOf(text, size) {
  let width = 0
  for (const ch of Array.from(String(text ?? ''))) {
    width += /[\u2E80-\uFFFF]/.test(ch) ? size : size * 0.55
  }
  return width
}

function textLocalBox(note) {
  const size = Number(note?.size) > 0 ? Number(note.size) : 17
  const width = textWidthOf(note?.text, size)
  const height = size * TEXT_LINE_HEIGHT
  const align = note?.align === 'left' || note?.align === 'right' ? note.align : 'center'
  const left = align === 'left' ? 0 : align === 'right' ? -width : -width / 2
  return { left, top: -height / 2, width, height }
}

/** 文字盒子（世界 km）。字号是屏幕 px，按 `view.scale` 折成 km；旋转绕锚点 */
export function textCornersWorld(note, view) {
  const box = textLocalBox(note)
  const s = view.scale > 0 ? 1 / view.scale : 0
  const rad = (num(note?.rotation) * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  const ax = num(note?.x)
  const ay = num(note?.y)
  const locals = [
    [box.left, box.top],
    [box.left + box.width, box.top],
    [box.left + box.width, box.top + box.height],
    [box.left, box.top + box.height],
  ]
  return locals.map(([lx, ly]) => ({ x: ax + (lx * cos - ly * sin) * s, y: ay + (lx * sin + ly * cos) * s }))
}

/** POI 盒子（世界 km）：锚点是水滴尖，盒子在它上方 */
export function poiCornersWorld(poi, view) {
  const s = view.scale > 0 ? 1 / view.scale : 0
  const halfW = (POI_BOX.width * s) / 2
  const halfH = (POI_BOX.height * s) / 2
  return cornersOfOBB(num(poi?.x), num(poi?.y) - halfH, halfW, halfH, 0)
}

/** 底图四角四边形（世界 km），绕图片中心旋转 */
export function basemapCornersWorld(basemap) {
  const halfW = num(basemap?.worldWidth) / 2
  const halfH = num(basemap?.worldHeight) / 2
  return cornersOfOBB(num(basemap?.x) + halfW, num(basemap?.y) + halfH, halfW, halfH, (num(basemap?.rotation) * Math.PI) / 180)
}

/** 要素的世界包围盒（容差 / 粗筛用；贝塞尔取控制点凸包，是保守上界） */
export function worldBBoxOf(rec, view) {
  const feature = rec.feature
  if (rec.kind === 'road' || rec.kind === 'rail') return boundsOfPath(feature.points, !!feature.closed)
  if (rec.kind === 'region') {
    let bounds = null
    for (const ring of regionRings(feature)) {
      bounds = mergeBounds(bounds, boundsOfCorners(ringFromNodes(ring.points).map(([x, y]) => ({ x, y }))))
    }
    return bounds
  }
  if (rec.kind === 'poi') return boundsOfCorners(poiCornersWorld(feature, view))
  if (rec.kind === 'text') return boundsOfCorners(textCornersWorld(feature, view))
  if (rec.kind === 'basemap') return boundsOfCorners(basemapCornersWorld(feature))
  return null
}

export function screenBBoxOf(rec, view) {
  return bboxToScreen(worldBBoxOf(rec, view), view)
}

/* ============================================================
 * 面：evenodd（洞内不算）
 * ============================================================ */

function screenRing(points, view) {
  const n = nodeCount(points)
  const ring = new Array(n)
  for (let i = 0; i < n; i++) {
    const s = worldToScreen(view, num(points[i * 7]), num(points[i * 7 + 1]))
    ring[i] = [s.x, s.y]
  }
  return ring
}

/**
 * 点在面的填充里吗？返回**块下标**（`-1` = 不在填充区）。
 * evenodd：洞内、以及两块重叠处都不算（规范 §2.1 / §14.3）。
 */
export function regionFillBlock(region, view, pt) {
  let inside = false
  let block = -1
  for (const ring of regionRings(region)) {
    if (!pointInRing(screenRing(ring.points, view), pt.x, pt.y)) continue
    inside = !inside
    if (ring.hole === null) block = ring.ring
  }
  return inside ? block : -1
}
