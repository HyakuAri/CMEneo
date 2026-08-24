/**
 * 节点数据结构：扁平数组 [x1,y1,z1,hx1,hy1, x2,y2,z2,hx2,hy2, ...]
 *
 * 每个节点 5 个数值：坐标 (x,y,z) + 出向贝塞尔手柄 (hx,hy)。
 * 手柄 = 该节点到下一节点段的二次贝塞尔控制点（SVG 的 Q 命令）；
 * 手柄与节点自身坐标相同 表示直线段（无曲线、拐点锐角）。
 * 坐标单位 km，精度 1m（roundCoord 统一 3 位小数）。
 * 兼容旧版 stride 3 数据：normalizePoints 自动迁移。
 */

export const STRIDE = 5

/** 坐标归一化到 1m 精度（km 保留 3 位小数），并消除负零 */
export function roundCoord(v) {
  const r = Math.round((v + Number.EPSILON) * 1000) / 1000
  return r === 0 ? 0 : r
}

export function nodeCount(nodes) {
  return Math.floor(nodes.length / STRIDE)
}

export function getNode(nodes, i) {
  const k = i * STRIDE
  return {
    x: nodes[k],
    y: nodes[k + 1],
    z: nodes[k + 2],
    hx: nodes[k + 3],
    hy: nodes[k + 4],
  }
}

export function setNode(nodes, i, node) {
  const k = i * STRIDE
  nodes[k] = roundCoord(node.x)
  nodes[k + 1] = roundCoord(node.y)
  nodes[k + 2] = roundCoord(node.z ?? 0)
  nodes[k + 3] = roundCoord(node.hx ?? node.x)
  nodes[k + 4] = roundCoord(node.hy ?? node.y)
}

export function pushNode(nodes, node) {
  nodes.push(
    roundCoord(node.x),
    roundCoord(node.y),
    roundCoord(node.z ?? 0),
    roundCoord(node.hx ?? node.x),
    roundCoord(node.hy ?? node.y)
  )
}

/** 世界包围盒 {x1,y1,x2,y2}，空节点返回 null（供视口裁剪使用） */
export function computeBounds(nodes) {
  const n = nodeCount(nodes)
  if (n === 0) return null
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (let i = 0; i < n; i++) {
    const x = nodes[i * STRIDE]
    const y = nodes[i * STRIDE + 1]
    if (x < minX) minX = x
    if (y < minY) minY = y
    if (x > maxX) maxX = x
    if (y > maxY) maxY = y
  }
  return { x1: minX, y1: minY, x2: maxX, y2: maxY }
}

/** 转换为对象数组（便于遍历/序列化展示） */
export function nodeList(nodes) {
  const n = nodeCount(nodes)
  const list = new Array(n)
  for (let i = 0; i < n; i++) list[i] = getNode(nodes, i)
  return list
}

/** 该节点的出向段是否为直线（手柄 = 自身坐标） */
export function isStraight(node) {
  return node.hx === node.x && node.hy === node.y
}

/**
 * 归一化节点数组：
 *   stride 5 数据 -> 逐值归整到 1m；
 *   stride 3 旧数据 -> 迁移为 stride 5（手柄 = 节点坐标，直线段）；
 *   其他形态 -> 返回空数组。
 */
export function normalizePoints(points) {
  if (!Array.isArray(points)) return []
  const out = []
  if (points.length % STRIDE === 0) {
    for (let i = 0; i < points.length; i += STRIDE) {
      out.push(
        roundCoord(points[i]),
        roundCoord(points[i + 1]),
        roundCoord(points[i + 2] ?? 0),
        roundCoord(points[i + 3] ?? points[i]),
        roundCoord(points[i + 4] ?? points[i + 1])
      )
    }
  } else if (points.length % 3 === 0) {
    for (let i = 0; i < points.length; i += 3) {
      out.push(
        roundCoord(points[i]),
        roundCoord(points[i + 1]),
        roundCoord(points[i + 2] ?? 0),
        roundCoord(points[i]),
        roundCoord(points[i + 1])
      )
    }
  }
  return out
}
