/**
 * l4-tools · 吸附求值（规范 §6.2 / §10.8 / §10.9；E-4.1 把钢笔的私有实现提出来共用）
 *
 * 一支吸附求值器，三个调用方：
 * - 钢笔放点（B 段：节点 / 端点 / 线段 / 草稿起点）；
 * - 选择工具**悬停**（B4：不按键也画标记）；
 * - 选择工具**拖节点**（B3：端点/端点 → 合并，其余 → 让落点落在对方几何上 → 虚拟节点）。
 *
 * 输出统一成"屏幕 + 世界"两套坐标：命中半径是 CSS px（§2.2），落库是世界 km。
 * 优先级：草稿起点（可闭合）> 节点/端点 > 线段 —— 与 E-4 的钢笔一致，拖动复用同一口径。
 */

import { closestPoint } from '../l0-geom/bezier.js'
import { screenToWorld } from '../l0-geom/view.js'
import { nodeCount } from '../l0-model/nodes.js'

/** 吸附半径（§6.2 / 附录 B，CSS px） */
export const SNAP_RADIUS = 12

/** 节点优先半径：与 l4-hit 的节点命中半径同一口径（6px） */
export const NODE_SNAP_PRIORITY = 6

export function worldOfScreen(view, screen) {
  return screenToWorld(view, screen?.x ?? 0, screen?.y ?? 0)
}

export function screenOfWorld(view, p) {
  return { x: (p.x - view.baseX) * view.scale + view.offsetX, y: (p.y - view.baseY) * view.scale + view.offsetY }
}

/** stride-7 节点数组 → 屏幕坐标数组（保持 stride） */
export function toScreenPoints(points, view) {
  const n = nodeCount(points)
  const out = new Array(n * 7)
  for (let i = 0; i < n; i++) {
    const b = i * 7
    for (let k = 0; k < 7; k++) {
      if (k === 2) {
        out[b + 2] = points[b + 2]
        continue
      }
      const isX = k === 0 || k === 3 || k === 5
      out[b + k] = (points[b + k] - (isX ? view.baseX : view.baseY)) * view.scale + (isX ? view.offsetX : view.offsetY)
    }
  }
  return out
}

/** 这条路的节点是不是**端点**（闭合路没有端点） */
export function isEndpoint(road, node) {
  if (!road || road.closed) return false
  const n = nodeCount(road.points)
  return node === 0 || node === n - 1
}

/**
 * 屏幕点是否落在画布可见矩形内（2026-12-04 验收的硬约束）。
 *
 * 为什么：图一密，光标附近 12 px 里可能压着一堆视口外的候选（平移后仍在内存里），
 * 吸到看不见的东西 = 用户根本没法预判。规则：**只吸看得见的点**。
 * `view` 没有 `width/height`（老单测手搓的 view）时不过滤，保持向后兼容。
 */
export function isScreenVisible(view, p) {
  const w = Number(view?.width)
  const h = Number(view?.height)
  if (!(w > 0) || !(h > 0)) return true
  return p.x >= 0 && p.x <= w && p.y >= 0 && p.y <= h
}

/**
 * 求吸附目标。
 *
 * @param {object} project
 * @param {object} view
 * @param {{x:number, y:number}} screen CSS px
 * @param {{
 *   radius?: number,
 *   snap?: boolean,
 *   excludeRoads?: Set<string>|string[]|string|null,  // 拖动时排除被拖的路（不吸自己）
 *   draftStart?: {x:number, y:number}|null,           // 钢笔草稿起点（可闭合）
 *   allowRoad?: (road:object) => boolean,             // 过滤器 / 可见性
 *   nodesOnly?: boolean,                              // 只找节点/端点（拖动环线/内部点时用）
 * }} [options]
 * @returns {null|{type:'start'|'node'|'segment', road?:string, node?:number, segment?:number,
 *   t?:number, x:number, y:number, screen:{x:number,y:number}, dist:number, endpoint?:boolean}}
 */
export function findSnapTarget(project, view, screen, options = {}) {
  if (options.snap === false || !screen) return null
  const radius = Number.isFinite(options.radius) ? options.radius : SNAP_RADIUS
  const exclude = options.excludeRoads instanceof Set
    ? options.excludeRoads
    : new Set(options.excludeRoads ? [].concat(options.excludeRoads) : [])
  const allow = typeof options.allowRoad === 'function' ? options.allowRoad : () => true
  const roads = Array.isArray(project?.roads) ? project.roads : []

  // ① 草稿自己的起点 → 可闭合
  if (options.draftStart) {
    const s = screenOfWorld(view, options.draftStart)
    const dist = Math.hypot(s.x - screen.x, s.y - screen.y)
    if (dist <= radius && isScreenVisible(view, s)) {
      return { type: 'start', x: options.draftStart.x, y: options.draftStart.y, screen: s, dist }
    }
  }

  // ② 节点 / 端点（12 px 内取最近）
  let bestNode = null
  for (const road of roads) {
    if (!road || !road.id || !Array.isArray(road.points)) continue
    if (exclude.has(road.id)) continue
    if (road.visible === false || road.locked === true) continue
    if (!allow(road)) continue
    const n = nodeCount(road.points)
    for (let i = 0; i < n; i++) {
      const world = { x: road.points[i * 7], y: road.points[i * 7 + 1] }
      const s = screenOfWorld(view, world)
      if (!isScreenVisible(view, s)) continue
      const dist = Math.hypot(s.x - screen.x, s.y - screen.y)
      if (dist <= radius && (!bestNode || dist < bestNode.dist)) {
        bestNode = {
          type: 'node',
          road: road.id,
          node: i,
          x: world.x,
          y: world.y,
          screen: s,
          dist,
          endpoint: isEndpoint(road, i),
        }
      }
    }
  }
  // ③ 线段（屏幕坐标投影，再换回世界）
  let bestSegment = null
  for (const road of roads) {
    if (!road || !road.id || !Array.isArray(road.points)) continue
    if (exclude.has(road.id)) continue
    if (road.visible === false || road.locked === true) continue
    if (!allow(road)) continue
    if (nodeCount(road.points) < 2) continue
    const near = closestPoint(toScreenPoints(road.points, view), screen.x, screen.y, { closed: !!road.closed })
    if (!near || near.dist > radius) continue
    if (!isScreenVisible(view, near)) continue
    if (!bestSegment || near.dist < bestSegment.dist) {
      const world = worldOfScreen(view, near)
      bestSegment = {
        type: 'segment',
        road: road.id,
        segment: near.from,
        t: near.t,
        x: world.x,
        y: world.y,
        screen: screenOfWorld(view, world),
        dist: near.dist,
      }
    }
  }

  // ④ 节点 vs 线段：**6px 内节点优先**，其余按屏幕距离取近的（B-1，2026-12-04）
  // 旧实现"12px 内有节点就返回节点"，于是光标离线段 2px、离节点 9px 时吸到节点。
  // 6px = 节点命中半径（l4-hit 同一口径）：瞄准顶点时节点赢，只是路过线段时线段赢。
  if (options.nodesOnly === true) return bestNode
  if (bestNode && (bestNode.dist <= NODE_SNAP_PRIORITY || !bestSegment || bestNode.dist <= bestSegment.dist)) return bestNode
  return bestSegment
}
