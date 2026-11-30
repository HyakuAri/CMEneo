/**
 * 道路几何：节点数组 -> 折线/段信息/细分插点
 * 供命中检测、吸附、插值、相交检测共用。
 * 曲线段通过 de Casteljau 细分，插值后曲线形状保持不变。
 */

import { nodeList, nodeCount, isCorner, roundCoord, insertNode, STRIDE } from '../models/nodes.js'
import { sampleCubic, cubicSplit, nearestOnCurve, projectPointToSegment } from '../utils/geometry.js'

/** 段信息：{ segIndex, a, b, straight, aPt, bPt, c1, c2 }；closed 时含闭合段（末点 -> 首点） */
export function segmentInfos(points, closed = false) {
  const nodes = nodeList(points)
  const infos = []
  for (let i = 0; i < nodes.length - 1; i++) {
    const a = nodes[i]
    const b = nodes[i + 1]
    infos.push({
      segIndex: i,
      a,
      b,
      straight: isCorner(a) && isCorner(b),
      aPt: { x: a.x, y: a.y },
      bPt: { x: b.x, y: b.y },
      c1: { x: a.ox, y: a.oy },
      c2: { x: b.ix, y: b.iy },
    })
  }
  if (closed && nodes.length >= 2) {
    const a = nodes[nodes.length - 1]
    const b = nodes[0]
    infos.push({
      segIndex: nodes.length - 1, // 虚拟闭合段
      a,
      b,
      straight: isCorner(a) && isCorner(b),
      aPt: { x: a.x, y: a.y },
      bPt: { x: b.x, y: b.y },
      c1: { x: a.ox, y: a.oy },
      c2: { x: b.ix, y: b.iy },
    })
  }
  return infos
}

/** 道路节点 -> 世界坐标折线（曲线段按 samples 采样，直线段取端点）；closed 含闭合边 */
export function nodesToPolyline(points, closed = false, samples = 16) {
  const out = []
  const infos = segmentInfos(points, closed)
  if (!infos.length) return out
  for (const info of infos) {
    if (info.straight) {
      out.push(info.aPt)
    } else {
      const seg = sampleCubic(info.aPt, info.c1, info.c2, info.bPt, samples)
      out.push(...seg.slice(0, -1))
    }
  }
  const lastPt = infos[infos.length - 1].bPt
  out.push({ x: lastPt.x, y: lastPt.y })
  return out
}

/** 道路曲线上离点最近：返回 {segIndex, t, x, y, dist}（曲线段用真实 t）；closed 含闭合段 */
export function nearestOnRoad(points, px, py, closed = false, samples = 16) {
  const infos = segmentInfos(points, closed)
  let best = null
  let bestD = Infinity
  for (const info of infos) {
    let res
    if (info.straight) {
      const r = projectPointToSegment(px, py, info.aPt, info.bPt)
      res = { t: r.t, x: r.x, y: r.y, dist: r.dist }
    } else {
      res = nearestOnCurve(info.aPt, info.c1, info.c2, info.bPt, px, py, samples)
    }
    if (res.dist < bestD) {
      bestD = res.dist
      best = { segIndex: info.segIndex, t: res.t, x: res.x, y: res.y, dist: res.dist }
    }
  }
  return best
}

/**
 * 在段 segIndex 的 t 处插值插入节点，返回新 points 数组。
 * 直线段：插入角点；曲线段：de Casteljau 细分（形状不变）。
 * closed 时 segIndex === 末节点下标 表示虚拟闭合段（在末尾追加节点，
 * 更新末点出向与首点入向，闭合形状不变）。
 */
export function splitRoadAt(points, segIndex, t, x, y, closed = false) {
  const n = nodeCount(points)
  if (n < 2) return points
  if (closed && segIndex === n - 1) {
    const info = segmentInfos(points, true).find((i) => i.segIndex === segIndex)
    if (!info) return points
    if (info.straight) {
      return insertNode(points, n, { x, y, z: info.a.z })
    }
    const tC = Math.min(0.999, Math.max(0.001, t))
    const { left, right } = cubicSplit(info.aPt, info.c1, info.c2, info.bPt, tC)
    const out = points.slice()
    const aIdx = (n - 1) * STRIDE
    const bIdx = 0
    out[aIdx + 5] = roundCoord(left[1].x)
    out[aIdx + 6] = roundCoord(left[1].y)
    out[bIdx + 3] = roundCoord(right[2].x)
    out[bIdx + 4] = roundCoord(right[2].y)
    return insertNode(out, n, {
      x: roundCoord(x),
      y: roundCoord(y),
      z: info.a.z,
      ix: left[2].x,
      iy: left[2].y,
      ox: right[1].x,
      oy: right[1].y,
    })
  }
  const infos = segmentInfos(points)
  const info = infos[segIndex]
  if (!info) return points
  if (info.straight) {
    return insertNode(points, segIndex + 1, { x, y, z: info.a.z })
  }
  const tC = Math.min(0.999, Math.max(0.001, t))
  const { left, right } = cubicSplit(info.aPt, info.c1, info.c2, info.bPt, tC)
  const out = points.slice()
  const aIdx = segIndex * STRIDE
  const bIdx = (segIndex + 1) * STRIDE
  out[aIdx + 5] = roundCoord(left[1].x)
  out[aIdx + 6] = roundCoord(left[1].y)
  out[bIdx + 3] = roundCoord(right[2].x)
  out[bIdx + 4] = roundCoord(right[2].y)
  // 节点位置用传入的 (x, y)：两条路的交点插入相同坐标 -> 共享节点完全重合
  return insertNode(out, segIndex + 1, {
    x: roundCoord(x),
    y: roundCoord(y),
    z: info.a.z,
    ix: left[2].x,
    iy: left[2].y,
    ox: right[1].x,
    oy: right[1].y,
  })
}

/** 两点是否重合（0.5m 内视为同一共享节点） */
export function samePoint(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y) < 0.0005
}
