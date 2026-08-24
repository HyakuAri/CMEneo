/**
 * 相交检测：z 一致的道路交叉自动设为路口
 *
 *  - 对道路对（同 z）逐段求交；曲线段先采样为折线再求交，交点经
 *    nearestOnCurve 细化到真实参数 t；
 *  - 交点已靠近任一道路现有节点（0.5m 内视为共享/端点）则跳过；
 *  - 应用时两条路都插入共享节点（splitRoadAt，贝塞尔 de Casteljau 细分，
 *    插值后曲线形状不变）。
 */

import { segmentInfos, splitRoadAt } from './roadGeometry.js'
import { segmentIntersection, nearestOnCurve } from '../utils/geometry.js'
import { nodeList } from '../models/nodes.js'

const EPS = 0.0005 // 0.5m 共享判定
const SAMPLES = 16

function nearExistingNode(points, x, y) {
  for (const n of nodeList(points)) {
    if (Math.hypot(n.x - x, n.y - y) < EPS) return true
  }
  return false
}

/** 检查该节点是否与其他道路的节点重合（共享路口）。由调用方传入全部道路。 */
export function isSharedIntersection(roads, roadId, index) {
  const road = roads.find((r) => r.id === roadId)
  if (!road) return false
  const n = nodeList(road.points)[index]
  if (!n) return false
  for (const other of roads) {
    if (other.id === roadId) continue
    if (nearExistingNode(other.points, n.x, n.y)) return true
  }
  return false
}

/** 两条路（同 z）的段-段相交（含闭合段） */
function pairIntersections(pointsA, pointsB, closedA, closedB) {
  const infosA = segmentInfos(pointsA, closedA)
  const infosB = segmentInfos(pointsB, closedB)
  const hits = []
  for (const ia of infosA) {
    const pa = ia.straight ? [ia.aPt, ia.bPt] : sampleSeg(ia, SAMPLES)
    for (const ib of infosB) {
      const pb = ib.straight ? [ib.aPt, ib.bPt] : sampleSeg(ib, SAMPLES)
      for (let i = 0; i < pa.length - 1; i++) {
        for (let j = 0; j < pb.length - 1; j++) {
          const x = segmentIntersection(pa[i], pa[i + 1], pb[j], pb[j + 1])
          if (!x) continue
          const tA = ia.straight
            ? x.t
            : nearestOnCurve(ia.aPt, ia.c1, ia.c2, ia.bPt, x.x, x.y, SAMPLES).t
          const tB = ib.straight
            ? x.u
            : nearestOnCurve(ib.aPt, ib.c1, ib.c2, ib.bPt, x.x, x.y, SAMPLES).t
          hits.push({ segA: ia.segIndex, tA, segB: ib.segIndex, tB, x: x.x, y: x.y })
        }
      }
    }
  }
  return hits
}

function sampleSeg(info, n) {
  const out = []
  for (let i = 0; i <= n; i++) {
    const t = i / n
    const mt = 1 - t
    const a = mt * mt * mt
    const b = 3 * mt * mt * t
    const c = 3 * mt * t * t
    const d = t * t * t
    out.push({
      x: a * info.aPt.x + b * info.c1.x + c * info.c2.x + d * info.bPt.x,
      y: a * info.aPt.y + b * info.c1.y + c * info.c2.y + d * info.bPt.y,
    })
  }
  return out
}

/** 近邻交点去重（1m 合并） */
function dedupe(list) {
  const seen = new Map()
  for (const c of list) {
    const key = `${Math.round(c.x * 1000)},${Math.round(c.y * 1000)}`
    if (!seen.has(key)) seen.set(key, c)
  }
  return [...seen.values()]
}

/**
 * 自动添加路口：返回是否发生了插入。
 * 直接修改传入 roads 的 points；调用方负责重新渲染（不触发 store 事件，避免循环）。
 */
export function applyIntersections(roads) {
  if (roads.length < 2) return false
  const candidates = []
  for (let i = 0; i < roads.length; i++) {
    for (let j = i + 1; j < roads.length; j++) {
      const A = roads[i]
      const B = roads[j]
      if (A.z !== B.z) continue // z 不一致视为立交/上下层，不设路口
      const hits = pairIntersections(A.points, B.points, A.closed, B.closed)
      for (const h of hits) {
        if (nearExistingNode(A.points, h.x, h.y) || nearExistingNode(B.points, h.x, h.y)) {
          continue // 已在节点处（共享/端点）
        }
        candidates.push({ roadA: A, roadB: B, segA: h.segA, tA: h.tA, segB: h.segB, tB: h.tB, x: h.x, y: h.y })
      }
    }
  }
  const merged = dedupe(candidates)
  if (!merged.length) return false

  // 按道路分组应用：每条路各自按「段倒序、参数倒序」分裂，
  // 同段多次分裂时对后续参数按已分裂参数缩放（t' = t / tPrev），
  // 避免过期索引/参数导致节点插到错误位置（此前同段多交点会错误连线）。
  const byRoad = new Map()
  for (const c of merged) {
    for (const [road, seg, t] of [
      [c.roadA, c.segA, c.tA],
      [c.roadB, c.segB, c.tB],
    ]) {
      if (!byRoad.has(road.id)) byRoad.set(road.id, { road, inserts: [] })
      byRoad.get(road.id).inserts.push({ seg, t, x: c.x, y: c.y })
    }
  }
  for (const { road, inserts } of byRoad.values()) {
    inserts.sort((a, b) => b.seg - a.seg || b.t - a.t)
    let last = null
    for (const ins of inserts) {
      let t = ins.t
      if (last && last.seg === ins.seg) t = ins.t / last.t // 同段第二次分裂：左段参数缩放
      road.points = splitRoadAt(road.points, ins.seg, t, ins.x, ins.y, road.closed)
      last = { seg: ins.seg, t: ins.t }
    }
  }
  return true
}
