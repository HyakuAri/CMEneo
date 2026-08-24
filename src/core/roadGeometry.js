/**
 * 道路几何：节点数组 -> 折线/段信息/细分插点
 * 供命中检测、吸附、插值、相交检测共用。
 * 曲线段通过 de Casteljau 细分，插值后曲线形状保持不变。
 */

import { nodeList, nodeCount, isCorner, roundCoord, insertNode, STRIDE } from '../models/nodes.js'
import { sampleCubic, cubicSplit, nearestOnCurve, projectPointToSegment } from '../utils/geometry.js'

/** 段信息：{ segIndex, a, b, straight, aPt, bPt, c1, c2 } */
export function segmentInfos(points) {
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
  return infos
}

/** 道路节点 -> 世界坐标折线（曲线段按 samples 采样，直线段取端点） */
export function nodesToPolyline(points, samples = 16) {
  const out = []
  const infos = segmentInfos(points)
  if (!infos.length) return out
  for (const info of infos) {
    if (info.straight) {
      out.push(info.aPt)
    } else {
      const seg = sampleCubic(info.aPt, info.c1, info.c2, info.bPt, samples)
      out.push(...seg.slice(0, -1))
    }
  }
  const last = nodeList(points)[nodeCount(points) - 1]
  out.push({ x: last.x, y: last.y })
  return out
}

/** 道路曲线上离点最近：返回 {segIndex, t, x, y, dist}（曲线段用真实 t） */
export function nearestOnRoad(points, px, py, samples = 16) {
  const infos = segmentInfos(points)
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
 * 直线段：插入角点（直线形状不变）；曲线段：de Casteljau 细分，
 * 更新相邻节点手柄（a.out = 左段控制点1，b.in = 右段控制点2），曲线形状不变。
 */
export function splitRoadAt(points, segIndex, t, x, y) {
  const infos = segmentInfos(points)
  const info = infos[segIndex]
  if (!info) return points
  if (info.straight) {
    return insertNode(points, segIndex + 1, { x, y, z: info.a.z })
  }
  const tC = Math.min(0.999, Math.max(0.001, t))
  const { left, right } = cubicSplit(info.aPt, info.c1, info.c2, info.bPt, tC)
  const M = right[0]
  const out = points.slice()
  const aIdx = segIndex * STRIDE
  const bIdx = (segIndex + 1) * STRIDE
  out[aIdx + 5] = roundCoord(left[1].x) // a 出向 = 左段控制点1
  out[aIdx + 6] = roundCoord(left[1].y)
  out[bIdx + 3] = roundCoord(right[2].x) // b 入向 = 右段控制点2
  out[bIdx + 4] = roundCoord(right[2].y)
  return insertNode(out, segIndex + 1, {
    x: M.x,
    y: M.y,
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
