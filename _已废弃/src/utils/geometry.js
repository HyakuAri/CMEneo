/**
 * 几何工具：屏幕空间命中检测、贝塞尔曲线数学、线段相交等（纯函数）
 */

/** 点到线段的最短距离（屏幕像素坐标） */
export function pointToSegmentDistance(px, py, ax, ay, bx, by) {
  const dx = bx - ax
  const dy = by - ay
  const lenSq = dx * dx + dy * dy
  if (lenSq === 0) return Math.hypot(px - ax, py - ay)
  let t = ((px - ax) * dx + (py - ay) * dy) / lenSq
  t = Math.max(0, Math.min(1, t))
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy))
}

/** 点到折线的最短距离（pts 为 {x,y} 数组），少于 2 点返回 Infinity */
export function distToPolyline(px, py, pts) {
  let min = Infinity
  for (let i = 0; i < pts.length - 1; i++) {
    const d = pointToSegmentDistance(px, py, pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y)
    if (d < min) min = d
  }
  return min
}

// ---------- 贝塞尔曲线 ----------

export function lerp(a, b, t) {
  return a + (b - a) * t
}

/** 三次贝塞尔点（p0 起点，p1/p2 控制点，p3 终点） */
export function cubicPoint(p0, p1, p2, p3, t) {
  const mt = 1 - t
  const a = mt * mt * mt
  const b = 3 * mt * mt * t
  const c = 3 * mt * t * t
  const d = t * t * t
  return {
    x: a * p0.x + b * p1.x + c * p2.x + d * p3.x,
    y: a * p0.y + b * p1.y + c * p2.y + d * p3.y,
  }
}

/** 三次贝塞尔在 t 处细分（de Casteljau）：返回左右子段控制点与分点 */
export function cubicSplit(p0, p1, p2, p3, t) {
  const L0 = { x: lerp(p0.x, p1.x, t), y: lerp(p0.y, p1.y, t) }
  const L1 = { x: lerp(p1.x, p2.x, t), y: lerp(p1.y, p2.y, t) }
  const L2 = { x: lerp(p2.x, p3.x, t), y: lerp(p2.y, p3.y, t) }
  const M0 = { x: lerp(L0.x, L1.x, t), y: lerp(L0.y, L1.y, t) }
  const M1 = { x: lerp(L1.x, L2.x, t), y: lerp(L1.y, L2.y, t) }
  const P = { x: lerp(M0.x, M1.x, t), y: lerp(M0.y, M1.y, t) }
  return { left: [p0, L0, M0, P], right: [P, M1, L2, p3], point: P }
}

/** 三次贝塞尔采样为折线点集（n 段） */
export function sampleCubic(p0, p1, p2, p3, n = 16) {
  const pts = []
  for (let i = 0; i <= n; i++) pts.push(cubicPoint(p0, p1, p2, p3, i / n))
  return pts
}

/** 曲线上离点最近：粗采样 + 牛顿迭代细化，返回 {t, x, y, dist} */
export function nearestOnCurve(p0, p1, p2, p3, px, py, samples = 16) {
  let bestT = 0
  let bestD = Infinity
  for (let i = 0; i <= samples; i++) {
    const t = i / samples
    const p = cubicPoint(p0, p1, p2, p3, t)
    const d = Math.hypot(px - p.x, py - p.y)
    if (d < bestD) {
      bestD = d
      bestT = t
    }
  }
  // 牛顿迭代：投影方程 (B(t)-P)·B'(t) = 0
  let t = bestT
  for (let i = 0; i < 12; i++) {
    const B = cubicPoint(p0, p1, p2, p3, t)
    const D = cubicDeriv(p0, p1, p2, p3, t)
    const D2 = cubicDeriv2(p0, p1, p2, p3, t)
    const f = (B.x - px) * D.x + (B.y - py) * D.y
    const df = D.x * D.x + D.y * D.y + (B.x - px) * D2.x + (B.y - py) * D2.y
    if (Math.abs(df) < 1e-12) break
    const next = t - f / df
    if (next <= 0 || next >= 1) break
    if (Math.abs(next - t) < 1e-12) {
      t = next
      break
    }
    t = next
  }
  const p = cubicPoint(p0, p1, p2, p3, t)
  return { t, x: p.x, y: p.y, dist: Math.hypot(px - p.x, py - p.y) }
}

function cubicDeriv(p0, p1, p2, p3, t) {
  const mt = 1 - t
  return {
    x: 3 * mt * mt * (p1.x - p0.x) + 6 * mt * t * (p2.x - p1.x) + 3 * t * t * (p3.x - p2.x),
    y: 3 * mt * mt * (p1.y - p0.y) + 6 * mt * t * (p2.y - p1.y) + 3 * t * t * (p3.y - p2.y),
  }
}

function cubicDeriv2(p0, p1, p2, p3, t) {
  const mt = 1 - t
  return {
    x: 6 * mt * (p2.x - 2 * p1.x + p0.x) + 6 * t * (p3.x - 2 * p2.x + p1.x),
    y: 6 * mt * (p2.y - 2 * p1.y + p0.y) + 6 * t * (p3.y - 2 * p2.y + p1.y),
  }
}

/**
 * 道格拉斯-普克抽稀：返回保留点的下标数组（首尾恒保留）。
 * pts 为 {x, y} 数组；tol 为容差（世界单位）；少于 3 点原样返回。
 * 供 LOD 低缩放简化渲染使用（第 14 步）。
 */
export function douglasPeucker(pts, tol = 0) {
  if (!Array.isArray(pts) || pts.length < 3) return pts.map((_, i) => i)
  const keep = new Array(pts.length).fill(false)
  keep[0] = true
  keep[pts.length - 1] = true
  const simplify = (i0, i1) => {
    if (i1 <= i0 + 1) return
    let maxD = -1
    let maxI = -1
    const a = pts[i0]
    const b = pts[i1]
    const dx = b.x - a.x
    const dy = b.y - a.y
    const lenSq = dx * dx + dy * dy
    for (let i = i0 + 1; i < i1; i++) {
      const p = pts[i]
      let d
      if (lenSq === 0) {
        d = Math.hypot(p.x - a.x, p.y - a.y)
      } else {
        let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq
        t = Math.max(0, Math.min(1, t))
        d = Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy))
      }
      if (d > maxD) {
        maxD = d
        maxI = i
      }
    }
    if (maxD > tol && maxI > 0) {
      keep[maxI] = true
      simplify(i0, maxI)
      simplify(maxI, i1)
    }
  }
  simplify(0, pts.length - 1)
  const out = []
  for (let i = 0; i < pts.length; i++) if (keep[i]) out.push(i)
  return out
}

// ---------- 折线/相交 ----------

/** 点到线段的投影：返回 {t, x, y, dist} */
export function projectPointToSegment(px, py, a, b) {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const lenSq = dx * dx + dy * dy
  let t = lenSq ? ((px - a.x) * dx + (py - a.y) * dy) / lenSq : 0
  t = Math.max(0, Math.min(1, t))
  const x = a.x + t * dx
  const y = a.y + t * dy
  return { t, x, y, dist: Math.hypot(px - x, py - y) }
}

/** 折线最近点：返回 {index(段起点), t, x, y, dist} */
export function nearestOnPolyline(px, py, pts) {
  let best = null
  let bestD = Infinity
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i]
    const b = pts[i + 1]
    const dx = b.x - a.x
    const dy = b.y - a.y
    const lenSq = dx * dx + dy * dy
    let t = lenSq ? ((px - a.x) * dx + (py - a.y) * dy) / lenSq : 0
    t = Math.max(0, Math.min(1, t))
    const x = a.x + t * dx
    const y = a.y + t * dy
    const d = Math.hypot(px - x, py - y)
    if (d < bestD) {
      bestD = d
      best = { index: i, t, x, y, dist: d }
    }
  }
  return best
}

/** 直线段相交（a-b 与 c-d）：返回 {x,y,t,u} 或 null */
export function segmentIntersection(a, b, c, d) {
  const rx = b.x - a.x
  const ry = b.y - a.y
  const sx = d.x - c.x
  const sy = d.y - c.y
  const denom = rx * sy - ry * sx
  if (Math.abs(denom) < 1e-12) return null
  const qpx = c.x - a.x
  const qpy = c.y - a.y
  const t = (qpx * sy - qpy * sx) / denom
  const u = (qpx * ry - qpy * rx) / denom
  if (t < 0 || t > 1 || u < 0 || u > 1) return null
  return { x: a.x + t * rx, y: a.y + t * ry, t, u }
}

// ---------- 多边形 ----------

/**
 * 点是否在多边形内（射线法，支持凹多边形；边界上的点视为在内）。
 * pts 为 {x, y} 数组，少于 3 点返回 false。
 */
export function pointInPolygon(px, py, pts) {
  if (!Array.isArray(pts) || pts.length < 3) return false
  let inside = false
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i]
    const b = pts[j]
    // 点在边上（叉积 ≈ 0 且投影在段内）-> 视为在内
    const cross = (px - a.x) * (b.y - a.y) - (py - a.y) * (b.x - a.x)
    const dot = (px - a.x) * (b.x - a.x) + (py - a.y) * (b.y - a.y)
    const lenSq = (b.x - a.x) ** 2 + (b.y - a.y) ** 2
    if (Math.abs(cross) < 1e-12 && dot >= -1e-12 && dot <= lenSq + 1e-12) return true
    // 水平向右射线：边跨越射线所在水平线且交点在射线右侧
    const intersects =
      a.y > py !== b.y > py && px < ((b.x - a.x) * (py - a.y)) / (b.y - a.y) + a.x
    if (intersects) inside = !inside
  }
  return inside
}
