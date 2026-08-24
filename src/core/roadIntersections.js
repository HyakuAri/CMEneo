/**
 * 共享路口判定（保留，供右键删除保护）
 *
 * 注意：自动交点添加功能已取消（用户决定：双击线段插值替代）。
 * 共享节点目前仅由「吸附支路」产生（钢笔吸附时向目标路插入共享节点）。
 */

import { nodeList } from '../models/nodes.js'

const EPS = 0.0005 // 0.5m 共享判定

/** 检查该节点是否与其他道路的节点重合（共享路口）。由调用方传入全部道路。 */
export function isSharedIntersection(roads, roadId, index) {
  const road = roads.find((r) => r.id === roadId)
  if (!road) return false
  const n = nodeList(road.points)[index]
  if (!n) return false
  for (const other of roads) {
    if (other.id === roadId) continue
    for (const m of nodeList(other.points)) {
      if (Math.hypot(m.x - n.x, m.y - n.y) < EPS) return true
    }
  }
  return false
}
