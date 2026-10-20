/**
 * 拖拽增量纯几何（第 13 步：贝塞尔拖拽不跟手 bug 回归防护）
 *
 * 由 SelectTool._applyDrag 复用；纯函数，smoke 可测。
 * 语义（与既有交互一致）：
 *   - road：整条路全部节点+双手柄同增量；
 *   - segment：该段两端点（含各自手柄）同增量（闭环末段环绕首点）；
 *   - node：该节点+双手柄同增量；alt=false 时共享节点伙伴一起动（shared: [{points, index}]）；
 *   - in/out：手柄按增量推进（等价于"手柄=鼠标绝对位置"——lastX 恒等于手柄自身位置）；
 *     alt=false 时对手柄关于节点镜像（增量反向），镜像关系保持（in+out = 2*node 不变）。
 * 返回是否发生位移。
 */
import { nodeCount, roundCoord, STRIDE } from '../models/nodes.js'

export function translateNode(pts, i, dx, dy) {
  const k = i * STRIDE
  pts[k] = roundCoord(pts[k] + dx)
  pts[k + 1] = roundCoord(pts[k + 1] + dy)
  pts[k + 3] = roundCoord(pts[k + 3] + dx)
  pts[k + 4] = roundCoord(pts[k + 4] + dy)
  pts[k + 5] = roundCoord(pts[k + 5] + dx)
  pts[k + 6] = roundCoord(pts[k + 6] + dy)
}

export function applyDragDelta(pts, type, index, dx, dy, alt = false, shared = []) {  if (dx === 0 && dy === 0) return false
  if (type === 'road') {
    for (let i = 0; i < nodeCount(pts); i++) translateNode(pts, i, dx, dy)
  } else if (type === 'segment') {
    const n = nodeCount(pts)
    const j = index + 1 >= n ? 0 : index + 1
    translateNode(pts, index, dx, dy)
    translateNode(pts, j, dx, dy)
  } else if (type === 'node') {
    translateNode(pts, index, dx, dy)
    if (!alt) {
      for (const o of shared) {
        if (o && Array.isArray(o.points)) translateNode(o.points, o.index, dx, dy)
      }
    }
  } else if (type === 'in' || type === 'out') {
    const k = index * STRIDE
    const inX = pts[k + 3]
    const inY = pts[k + 4]
    const outX = pts[k + 5]
    const outY = pts[k + 6]
    if (type === 'out') {
      pts[k + 5] = roundCoord(outX + dx)
      pts[k + 6] = roundCoord(outY + dy)
      if (!alt) {
        pts[k + 3] = roundCoord(inX - dx)
        pts[k + 4] = roundCoord(inY - dy)
      }
    } else {
      pts[k + 3] = roundCoord(inX + dx)
      pts[k + 4] = roundCoord(inY + dy)
      if (!alt) {
        pts[k + 5] = roundCoord(outX - dx)
        pts[k + 6] = roundCoord(outY - dy)
      }
    }
  } else {
    return false
  }
  return true
}

/**
 * 多选线段拖动的节点下标集合（★ 远古 bug 根因修复）：
 * 相邻段共享端点（段 i 终点 = 段 i+1 起点）若逐段平移会被计算两次 ->
 * 交汇点移动距离翻倍（"贝塞尔曲线不跟鼠标、往往移动距离更大"）。
 * 本函数去重：每个节点只出现一次（闭环 wrap 段 n-1 终点 = 0，与段 0 共享首点）。
 * @param {number} n 节点数
 * @param {boolean} closed
 * @param {Iterable<number>} segs 段下标集合
 * @returns {Set<number>} 去重后的节点下标集合
 */
export function segNodeIndices(n, closed, segs) {
  const set = new Set()
  for (const segIdx of segs) {
    set.add(segIdx)
    set.add(segIdx + 1 >= n ? 0 : segIdx + 1)
  }
  return set
}
