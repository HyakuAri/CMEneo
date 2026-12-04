/**
 * l4-tools · 圆模式的几何（从 `pen.js` 拆出，守住单文件 ≤600 行）
 *
 * 纯函数：草稿端点 + 鼠标世界坐标 → 圆心 / 半径 / 起点角 / 扫角。
 * `pen.js` 只负责"什么时候进入圆模式、什么时候锁圆、落弧后怎么接草稿"。
 *
 * 口径（规范 §9.2 / §9.3）：
 * - 切线看**上一段的 `in` 把手**（`P_n − in_n`），退化才回退到前后点弦，没有上一段 → `(1,0)`；
 * - `R = |鼠标到切线的垂直高度|`，圆心在鼠标那一侧（`h` 带符号）；
 * - 锁定后只改扫角；`Ctrl` 按 15° 取整；扫角 ≥355° 钳到 360°。
 */

import { getNode, nodeCount } from '../l0-model/nodes.js'

export const TAU = Math.PI * 2
export const CLOSE_DEG = (355 * Math.PI) / 180
export const ANGLE_STEP = Math.PI / 12

export function normalizeAngle(v) {
  const d = v % TAU
  return d < 0 ? d + TAU : d
}

export function roundTo(step, value) {
  return Math.round(value / step) * step
}

/**
 * 草稿当前末端的切线（单位向量）。
 * @param {number[]} points stride-7 节点数组
 */
export function tangentOfDraft(points) {
  const n = nodeCount(points)
  if (n < 2) return { x: 1, y: 0 }
  const node = getNode(points, n - 1)
  if (!node) return { x: 1, y: 0 }
  const inLen = Math.hypot(node.ix - node.x, node.iy - node.y)
  if (inLen > 1e-9) return { x: (node.x - node.ix) / inLen, y: (node.y - node.iy) / inLen }
  const prev = getNode(points, n - 2)
  if (!prev) return { x: 1, y: 0 }
  const dx = node.x - prev.x
  const dy = node.y - prev.y
  const len = Math.hypot(dx, dy)
  return len > 1e-9 ? { x: dx / len, y: dy / len } : { x: 1, y: 0 }
}

/**
 * 由鼠标位置算圆弧（不锁）。
 * @param {number[]} points 草稿节点数组
 * @param {{x:number,y:number}} mouseWorld
 * @param {number} halfWidthKm 当前道路半宽（判定 `R` 是否够大）
 * @returns {null|{center:object, radius:number, startAngle:number, sweep:number, sign:number, valid:boolean, locked:boolean}}
 */
export function computeCircle(points, mouseWorld, halfWidthKm) {
  const n = nodeCount(points)
  if (n < 1) return null
  const pn = getNode(points, n - 1)
  if (!pn) return null
  const t = tangentOfDraft(points)
  const normal = { x: -t.y, y: t.x }
  const h = (mouseWorld.x - pn.x) * normal.x + (mouseWorld.y - pn.y) * normal.y
  const radius = Math.abs(h)
  if (!(radius > 0)) return null
  const center = { x: pn.x + normal.x * h, y: pn.y + normal.y * h }
  const startAngle = Math.atan2(pn.y - center.y, pn.x - center.x)
  const endAngle = Math.atan2(mouseWorld.y - center.y, mouseWorld.x - center.x)
  const forward = normalizeAngle(endAngle - startAngle)
  const sign = h >= 0 ? 1 : -1
  let sweep = sign > 0 ? forward : forward - TAU
  if (Math.abs(sweep) < 1e-9) sweep = sign * 1e-6
  return {
    center,
    radius,
    startAngle,
    sweep,
    sign,
    valid: radius >= halfWidthKm,
    locked: false,
  }
}

/**
 * 锁定后只改扫角（`Ctrl` 15° 取整；≥355° 钳 360°）。
 * @param {object} arc
 * @param {{x:number,y:number}} mouseWorld
 * @param {{ctrl?:boolean}} modifiers
 * @param {number} halfWidthKm
 * @param {{clampClose?:boolean}} [options] `clampClose === false` → **不做 355°→360° 近似**
 *   （B-2：吸附按住 Tab 关掉时，用户画到 356° 就该是 356°，不能偷偷闭合）
 */
export function updateLockedSweep(arc, mouseWorld, modifiers, halfWidthKm, options = {}) {
  if (!arc?.locked) return arc
  const endAngle = Math.atan2(mouseWorld.y - arc.center.y, mouseWorld.x - arc.center.x)
  const forward = normalizeAngle(endAngle - arc.startAngle)
  let sweep = arc.sign > 0 ? forward : forward - TAU
  if (Math.abs(sweep) < 1e-9) sweep = arc.sign * 1e-6
  if (modifiers.ctrl) sweep = roundTo(ANGLE_STEP, sweep)
  if (Math.abs(sweep) < 1e-6) sweep = arc.sign * 1e-6
  if (options.clampClose !== false && Math.abs(sweep) >= CLOSE_DEG) sweep = arc.sign * TAU
  return { ...arc, sweep, valid: arc.radius >= halfWidthKm }
}
