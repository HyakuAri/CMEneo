/**
 * 节点数据结构：扁平数组 [x1,y1,z1,ix1,iy1,ox1,oy1, x2,y2,z2,ix2,iy2,ox2,oy2, ...]
 *
 * 每个节点 7 个数值：坐标 (x,y,z) + 入向手柄 (ix,iy) + 出向手柄 (ox,oy)。
 *   入向手柄 = 上一节点到本节点段的三次贝塞尔第 2 控制点
 *   出向手柄 = 本节点到下一节点段的三次贝塞尔第 1 控制点
 *   手柄与节点自身坐标相同 表示该侧为直线（拐点锐角，corner 点）
 *   拖动创建时为平滑点：出向 = 拖动点，入向 = 关于节点的镜像（PS 风格，两端出手柄）
 * 段渲染规则（SVG C 命令）：两侧手柄都在自身坐标 -> 直线 L；否则 C ox,ix,next。
 *
 * 存储精度：1mm（roundCoord 6 位小数）。若量化到 1m，5000x 缩放下 1m = 100px，
 * 线条会出现明显台阶失真；1mm = 0.1px 不可见，保证高倍缩放平滑。
 * 显示精度：状态栏自适应（最小 1m）。
 * 兼容迁移：normalizePoints 支持 stride 3（旧）/ stride 5（旧）数据。
 */

export const STRIDE = 7

/** 坐标归一化到 1mm 精度（km 保留 6 位小数），并消除负零 */
export function roundCoord(v) {
  const r = Math.round((v + Number.EPSILON) * 1e6) / 1e6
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
    ix: nodes[k + 3],
    iy: nodes[k + 4],
    ox: nodes[k + 5],
    oy: nodes[k + 6],
  }
}

export function setNode(nodes, i, node) {
  const k = i * STRIDE
  nodes[k] = roundCoord(node.x)
  nodes[k + 1] = roundCoord(node.y)
  nodes[k + 2] = roundCoord(node.z ?? 0)
  nodes[k + 3] = roundCoord(node.ix ?? node.x)
  nodes[k + 4] = roundCoord(node.iy ?? node.y)
  nodes[k + 5] = roundCoord(node.ox ?? node.x)
  nodes[k + 6] = roundCoord(node.oy ?? node.y)
}

export function pushNode(nodes, node) {
  nodes.push(
    roundCoord(node.x),
    roundCoord(node.y),
    roundCoord(node.z ?? 0),
    roundCoord(node.ix ?? node.x),
    roundCoord(node.iy ?? node.y),
    roundCoord(node.ox ?? node.x),
    roundCoord(node.oy ?? node.y)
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

/** 角点（corner）：两侧手柄均等于自身坐标，两侧段均为直线 */
export function isCorner(node) {
  return (
    node.ix === node.x && node.iy === node.y && node.ox === node.x && node.oy === node.y
  )
}

/** 出向是否为曲线（有出向手柄） */
export function hasOutgoing(node) {
  return node.ox !== node.x || node.oy !== node.y
}

/** 入向是否为曲线（有入向手柄） */
export function hasIncoming(node) {
  return node.ix !== node.x || node.iy !== node.y
}

/**
 * 删除节点：
 *   端点 -> 缩短（返回新数组）；中间节点或剩余不足 2 节点 -> 整条删除。
 * 返回 { action: 'none' | 'shorten' | 'remove', points? }
 */
export function deleteNode(points, index) {
  const n = nodeCount(points)
  if (index < 0 || index >= n) return { action: 'none' }
  if (n <= 2) return { action: 'remove' }
  if (index === 0 || index === n - 1) {
    const out = points.slice()
    out.splice(index * STRIDE, STRIDE)
    return { action: 'shorten', points: out }
  }
  return { action: 'remove' }
}

/**
 * 移除一个顶点（折线去拐点）：端点 -> 缩短；中间节点 -> 移除并直连相邻节点。
 * 返回 { action: 'none' | 'shorten' | 'vertex', points? }
 */
export function removeVertex(points, index) {
  const n = nodeCount(points)
  if (index < 0 || index >= n) return { action: 'none' }
  if (n <= 2) return { action: 'remove' }
  if (index === 0 || index === n - 1) {
    const out = points.slice()
    out.splice(index * STRIDE, STRIDE)
    return { action: 'shorten', points: out }
  }
  const out = points.slice()
  out.splice(index * STRIDE, STRIDE) // 移除节点 i
  // 相邻节点改为角点（直连）
  const pk = (index - 1) * STRIDE
  out[pk + 5] = roundCoord(out[pk]) // 前节点的出向手柄 = 自身
  out[pk + 6] = roundCoord(out[pk + 1])
  const nk = index * STRIDE
  out[nk + 3] = roundCoord(out[nk]) // 后节点的入向手柄 = 自身
  out[nk + 4] = roundCoord(out[nk + 1])
  return { action: 'vertex', points: out }
}

/** 在指定节点下标处插入一个节点（7 值），返回新数组 */
export function insertNode(points, index, node) {
  const out = points.slice()
  out.splice(
    index * STRIDE,
    0,
    roundCoord(node.x),
    roundCoord(node.y),
    roundCoord(node.z ?? 0),
    roundCoord(node.ix ?? node.x),
    roundCoord(node.iy ?? node.y),
    roundCoord(node.ox ?? node.x),
    roundCoord(node.oy ?? node.y)
  )
  return out
}

/**
 * 归一化节点数组：
 *   stride 7 -> 逐值归整到 1mm；
 *   stride 5 旧数据（x,y,z,hx,hy 单出向手柄）-> 入向=自身坐标，出向=旧手柄；
 *   stride 3 旧数据 -> 全部手柄 = 节点坐标（直线段）；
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
        roundCoord(points[i + 4] ?? points[i + 1]),
        roundCoord(points[i + 5] ?? points[i]),
        roundCoord(points[i + 6] ?? points[i + 1])
      )
    }
  } else if (points.length % 5 === 0) {
    for (let i = 0; i < points.length; i += 5) {
      out.push(
        roundCoord(points[i]),
        roundCoord(points[i + 1]),
        roundCoord(points[i + 2] ?? 0),
        roundCoord(points[i]), // 入向 = 自身坐标
        roundCoord(points[i + 1]),
        roundCoord(points[i + 3] ?? points[i]), // 出向 = 旧手柄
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
        roundCoord(points[i + 1]),
        roundCoord(points[i]),
        roundCoord(points[i + 1])
      )
    }
  }
  return out
}
