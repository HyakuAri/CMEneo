/**
 * 道路拆分（第 13 步：Del 片段删除/断点删除）
 *
 * 纯函数，不触碰 store/画布：
 *   - splitRoadBySegments：删除指定段，保留段按最大连续 Run 划分片段（开环线性 / 闭环循环）；
 *   - breakRoadAtNode：删除节点及其两条相邻段（断点拆分）；端点节点走缩短；
 *   - sliceNodeStyles：按片段节点下标序列切片节点级样式。
 *
 * id 纪律：拆分产物由调用方（SelectTool）用 store.nextId('road') 赋全新 id，
 * 原道路 id 退役（removeRoad）——本模块不涉及 id。
 *
 * 语义要点（用户确认）：
 *   - 段级 Del：三段路删中间段 -> 左右两段成为两条新路（原段两端点各自留在片段中）；
 *   - 节点级 Del（中间点）：该节点及相邻两段被删除，道路断开（剩余片段 <2 节点丢弃）；
 *   - 片段恒为开环（closed=false）；节点值（坐标/双手柄/z）逐值保留。
 */
import { nodeCount, roundCoord, STRIDE } from './nodes.js'

/**
 * 按段删除拆分道路。
 * @param {number[]} points 扁平节点数组（stride 7）
 * @param {boolean} closed 原道路是否闭合（闭环段序 0..n-1，段 n-1 连接末点->首点）
 * @param {number[]} deleteSegs 要删除的段下标集合
 * @returns {{ fragments: Array<{points: number[], nodeIdx: number[]}> }} 片段（closed=false；
 *          nodeIdx = 片段在原道路中的节点下标序列，供节点级样式切片）
 */
export function splitRoadBySegments(points, closed = false, deleteSegs = []) {
  const n = nodeCount(points)
  if (n < 2) return { fragments: [] }
  const del = new Set(deleteSegs)
  const m = closed ? n : n - 1 // 段数
  if (m <= 0) return { fragments: [] }
  const segKept = []
  for (let i = 0; i < m; i++) segKept.push(!del.has(i))
  if (segKept.every((k) => !k)) return { fragments: [] } // 全删 -> 无片段

  // 保留段的最大连续 Run（开环线性 / 闭环循环）
  const runs = []
  if (closed) {
    const start = segKept.findIndex((k) => k)
    let cur = null
    for (let step = 0; step < m; step++) {
      const i = (start + step) % m
      if (segKept[i]) {
        if (cur === null) cur = [i, i]
        else cur[1] = i
      } else if (cur) {
        runs.push(cur)
        cur = null
      }
    }
    if (cur) runs.push(cur)
    // ★ 闭环 wrap 邻接合并：末 Run 的终点与首 Run 的起点在环上相邻（跨数组边界）时
    //   它们属于同一条连续路径——合并为一个 Run（如四边形删一段：剩余三段应连成一条开环，
    //   而不是 [0,1] 与 [3] 两段）
    if (runs.length > 1 && (runs[runs.length - 1][1] + 1) % m === runs[0][0]) {
      runs[0][0] = runs[runs.length - 1][0]
      runs.pop()
    }
  } else {
    let cur = null
    for (let i = 0; i < m; i++) {
      if (segKept[i]) {
        if (cur === null) cur = [i, i]
        else cur[1] = i
      } else if (cur) {
        runs.push(cur)
        cur = null
      }
    }
    if (cur) runs.push(cur)
  }

  const fragments = []
  for (const [a, b] of runs) {
    // 闭环 Run 覆盖整圈（未删任何段）-> 保持闭环形态
    if (closed && (b - a + m) % m === m - 1 && segKept.every((k) => k)) {
      const idxs = rangeIndices(0, n - 1)
      fragments.push({ points: extractRange(points, idxs), nodeIdx: idxs, closed: true })
      continue
    }
    // 片段节点序列：首段起点 .. 末段终点
    let idxs
    if (closed) {
      idxs = []
      for (let i = a; ; i = (i + 1) % m) {
        idxs.push(i)
        if (i === b) break
      }
      idxs.push((b + 1) % n)
    } else {
      idxs = rangeIndices(a, b + 1)
    }
    if (idxs.length < 2) continue
    fragments.push({ points: extractRange(points, idxs), nodeIdx: idxs, closed: false })
  }
  return { fragments }
}

/** 节点相邻的两条段下标（断点删除用）：开环中间节点 -> [k-1, k]；闭环任意节点 -> [(k-1+n)%n, k] */
export function segmentsAroundNode(n, closed, nodeIndex) {
  if (closed) {
    return [(nodeIndex - 1 + n) % n, nodeIndex]
  }
  return [nodeIndex - 1, nodeIndex]
}

/**
 * 断点删除：移除节点 nodeIndex 及其两条相邻段，道路断开。
 * 端点节点（开环 0 / n-1）-> 缩短（与 deleteNode 语义一致，返回 shorten）。
 * @returns {{ action: 'none'|'shorten'|'remove'|'break', points?, fragments? }}
 */
export function breakRoadAtNode(points, closed = false, nodeIndex) {
  const n = nodeCount(points)
  if (nodeIndex < 0 || nodeIndex >= n) return { action: 'none' }
  if (n < 2) return { action: 'remove' }
  if (closed) {
    // 闭环内每个节点都有两条相邻段
    const [segA, segB] = segmentsAroundNode(n, true, nodeIndex)
    return { action: 'break', fragments: splitRoadBySegments(points, true, [segA, segB]).fragments }
  }
  if (nodeIndex === 0 || nodeIndex === n - 1) {
    const out = points.slice()
    out.splice(nodeIndex * STRIDE, STRIDE)
    return { action: 'shorten', points: out }
  }
  // 中间节点：删除节点及相邻两段（段 nodeIndex-1 与段 nodeIndex）
  return {
    action: 'break',
    fragments: splitRoadBySegments(points, false, [nodeIndex - 1, nodeIndex]).fragments,
  }
}

/** 节点级样式按片段节点下标序列切片（缺失补 null） */
export function sliceNodeStyles(nodeStyles, idxs) {
  if (!Array.isArray(nodeStyles)) return idxs.map(() => null)
  return idxs.map((i) => (nodeStyles[i] && typeof nodeStyles[i] === 'object' ? { ...nodeStyles[i] } : null))
}

function rangeIndices(from, toInclusive) {
  const out = []
  for (let i = from; i <= toInclusive; i++) out.push(i)
  return out
}

/** 按下标序列提取节点 7 值 */
function extractRange(points, idxs) {
  const out = []
  for (const idx of idxs) {
    const k = idx * STRIDE
    out.push(
      roundCoord(points[k]),
      roundCoord(points[k + 1]),
      roundCoord(points[k + 2]),
      roundCoord(points[k + 3]),
      roundCoord(points[k + 4]),
      roundCoord(points[k + 5]),
      roundCoord(points[k + 6])
    )
  }
  return out
}
