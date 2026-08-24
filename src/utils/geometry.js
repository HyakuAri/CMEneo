/**
 * 几何工具：屏幕空间命中检测等（纯函数）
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
