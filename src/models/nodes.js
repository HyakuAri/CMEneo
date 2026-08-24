/**
 * 节点数据结构：扁平数组 [x1,y1,z1, x2,y2,z2, ...]
 *
 * 坐标单位 km，精度 1m（统一保留 3 位小数，roundCoord 归一化）。
 * 扁平存储节省体积，符合「纯 JSON、无冗余键名」的存储原则。
 * z 为节点级 Z 轴值（第 6 步用于层级调整）。
 */

const STRIDE = 3

/** 坐标归一化到 1m 精度（km 保留 3 位小数），并消除负零 */
export function roundCoord(v) {
  const r = Math.round((v + Number.EPSILON) * 1000) / 1000
  return r === 0 ? 0 : r
}

export function nodeCount(nodes) {
  return Math.floor(nodes.length / STRIDE)
}

export function getNode(nodes, i) {
  return {
    x: nodes[i * STRIDE],
    y: nodes[i * STRIDE + 1],
    z: nodes[i * STRIDE + 2],
  }
}

export function setNode(nodes, i, node) {
  nodes[i * STRIDE] = roundCoord(node.x)
  nodes[i * STRIDE + 1] = roundCoord(node.y)
  nodes[i * STRIDE + 2] = roundCoord(node.z ?? 0)
}

export function pushNode(nodes, node) {
  nodes.push(roundCoord(node.x), roundCoord(node.y), roundCoord(node.z ?? 0))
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
