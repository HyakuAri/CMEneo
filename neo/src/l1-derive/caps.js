/**
 * l1-derive · 端帽压制（C 线 · 坑 7）
 *
 * 问题：`ctx.lineCap = 'round'` 是**整条路径两端**共用的。路口里的断头如果也画圆头，
 * 就多出一个半径 = 半个路宽的半圆，凸到路口里 —— 视觉上像"路穿过了路口"（坑 7）。
 *
 * 规则只有一条：**端点与别的道路的真共享节点重合 → butt（压掉）；否则 round（断头要有圆头）**。
 * - "真共享节点"= 坐标（含 z）完全相同。这是 D12 · 12.6 的定义，不是"看起来接上了"；
 * - 同一坐标但 z 不同（桥端跨在地面路上方）**不算连接**，照常 round；
 * - 闭合路没有端点（`closePath` 本来就不产生端帽），返回 `none`；
 * - 只管端帽，不管接头偏移（`attach` 是 D12 的绘制偏移，见 `l1-profile/section`）。
 *
 * ── 为什么只做判定、不直接改绘制 ─────────────────────────────
 * `DrawItem` 的 `lineCap` 是整条项的一个值（`types.js`），一条路两端要求不同时，
 * 只能由**建场景**把它拆成两段（或把圆头补成一个圆）。那是波次 2 `l2-scene/build` 的活；
 * 本模块输出"每条路两端各是什么帽"，建场景按它拆/补即可。
 *
 * ── 规则 4（可观测）──────────────────────────────────────────
 * `collectCaps()` 返回 `{byRoad, stats}`：`stats` 里 butt / round / none 各多少个端点，
 * 以及索引里有多少个共享节点 —— 端帽数量对不上时，先看这三个数。
 */

/** 端帽取值（与 Canvas `lineCap` 同名，另外多一个 `none` 表示闭合路无端点） */
export const CAP_ROUND = 'round'
export const CAP_BUTT = 'butt'
export const CAP_NONE = 'none'

/** 坐标量化精度：1e-6 km = 1 mm，与 `vector.roundCoord` 一致 */
const QUANT = 1e6

function q(v) {
  const n = Number(v)
  return Number.isFinite(n) ? Math.round(n * QUANT) / QUANT : 0
}

/**
 * 节点身份的键（坐标 + z）。
 * @param {number} x
 * @param {number} y
 * @param {number} z
 * @returns {string}
 */
export function nodeKey(x, y, z) {
  return `${q(x)},${q(y)},${q(z)}`
}

/**
 * 建"节点 → 有哪些路的节点在这"的索引（只收端点与所有节点，不做空间索引）。
 * 端帽只关心**端点**，但共享判定要拿端点去比**对方的所有节点**（T 型路口是对方中点）。
 * @param {{roads:Array}} project
 * @returns {Map<string, {x:number, y:number, z:number, roads:Set<string>}>}
 */
export function buildNodeIndex(project) {
  const index = new Map()
  const roads = Array.isArray(project?.roads) ? project.roads : []
  for (const road of roads) {
    if (!road || !Array.isArray(road.points)) continue
    const id = String(road.id ?? '')
    const n = Math.floor(road.points.length / 7)
    for (let i = 0; i < n; i++) {
      const k = i * 7
      const key = nodeKey(road.points[k], road.points[k + 1], road.points[k + 2])
      let rec = index.get(key)
      if (!rec) {
        rec = { x: road.points[k], y: road.points[k + 1], z: road.points[k + 2], roads: new Set() }
        index.set(key, rec)
      }
      rec.roads.add(id)
    }
  }
  return index
}

/**
 * 一条路的两个端点（闭合路 / 少于两个节点 → null）。
 * @param {object} road
 * @returns {{start:{x:number,y:number,z:number}, end:{x:number,y:number,z:number}}|null}
 */
export function roadEndpoints(road) {
  if (!road || road.closed || !Array.isArray(road.points)) return null
  const n = Math.floor(road.points.length / 7)
  if (n < 2) return null
  const k0 = 0
  const k1 = (n - 1) * 7
  return {
    start: { x: road.points[k0], y: road.points[k0 + 1], z: road.points[k0 + 2] },
    end: { x: road.points[k1], y: road.points[k1 + 1], z: road.points[k1 + 2] },
  }
}

/**
 * 端点是否被"别的路"占着（同坐标 + 同 z）。
 * 只比同一 id 自己不算 —— 一条 U 形路自己的两个端点重合不是路口。
 * @param {{x:number,y:number,z:number}} pt
 * @param {string} roadId
 * @param {Map} index
 * @returns {boolean}
 */
export function isSharedEndpoint(pt, roadId, index) {
  if (!pt || !index) return false
  const rec = index.get(nodeKey(pt.x, pt.y, pt.z))
  if (!rec) return false
  for (const id of rec.roads) if (id !== String(roadId)) return true
  return false
}

/**
 * 一条路两端的端帽。
 * @param {object} road
 * @param {Map} index `buildNodeIndex(project)`
 * @returns {{start:'round'|'butt'|'none', end:'round'|'butt'|'none', shared:{start:boolean,end:boolean}}}
 */
export function capsForRoad(road, index) {
  const ends = roadEndpoints(road)
  if (!ends) return { start: CAP_NONE, end: CAP_NONE, shared: { start: false, end: false } }
  const sharedStart = isSharedEndpoint(ends.start, road?.id, index)
  const sharedEnd = isSharedEndpoint(ends.end, road?.id, index)
  return {
    start: sharedStart ? CAP_BUTT : CAP_ROUND,
    end: sharedEnd ? CAP_BUTT : CAP_ROUND,
    shared: { start: sharedStart, end: sharedEnd },
  }
}

/**
 * 全工程的端帽计划。
 * @param {{roads:Array}} project
 * @returns {{byRoad: Map<string, {start:string,end:string,shared:object}>, stats:object}}
 */
export function collectCaps(project) {
  const index = buildNodeIndex(project)
  const byRoad = new Map()
  const stats = { roads: 0, butt: 0, round: 0, none: 0, sharedNodes: 0 }
  for (const [key, rec] of index) {
    if (rec.roads.size > 1) stats.sharedNodes += 1
    void key
  }
  const roads = Array.isArray(project?.roads) ? project.roads : []
  for (const road of roads) {
    if (!road || !road.id) continue
    const caps = capsForRoad(road, index)
    byRoad.set(String(road.id), caps)
    stats.roads += 1
    for (const end of ['start', 'end']) {
      if (caps[end] === CAP_BUTT) stats.butt += 1
      else if (caps[end] === CAP_ROUND) stats.round += 1
      else stats.none += 1
    }
  }
  return { byRoad, stats }
}
