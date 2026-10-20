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

/** 坐标归一化到 1mm 精度（km 保留 6 位小数），并消除负零；非有限数（NaN/Infinity）归零防御 */
export function roundCoord(v) {
  if (!Number.isFinite(v)) return 0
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
 * 移除一个顶点（右键删点）：端点 -> 缩短；中间节点 -> 移除该节点，
 * 相邻节点的贝塞尔手柄保留（两侧段用保留的手柄渲染曲线，形状大体保持，
 * 不丢失两端贝塞尔数据）。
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
  out.splice(index * STRIDE, STRIDE) // 移除节点 i，相邻节点手柄原样保留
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
 * 反转路径：节点倒序，每节点双手柄角色互换（入向 <-> 出向）。
 * 几何形状完全不变（仅遍历方向翻转）；坐标与 z 逐值保留。
 * 供钢笔"从起点端点续绘"使用：把选中端点翻转为末节点后统一走追加逻辑。
 */
export function reversePoints(points) {
  const n = nodeCount(points)
  const out = new Array(n * STRIDE)
  for (let i = 0; i < n; i++) {
    const src = (n - 1 - i) * STRIDE
    const dst = i * STRIDE
    out[dst] = roundCoord(points[src])
    out[dst + 1] = roundCoord(points[src + 1])
    out[dst + 2] = roundCoord(points[src + 2])
    out[dst + 3] = roundCoord(points[src + 5]) // 新入向 = 旧出向
    out[dst + 4] = roundCoord(points[src + 6])
    out[dst + 5] = roundCoord(points[src + 3]) // 新出向 = 旧入向
    out[dst + 6] = roundCoord(points[src + 4])
  }
  return out
}

/** 反转节点级样式数组（与 reversePoints 配套，样式随节点走） */
export function reverseNodeStyles(styles) {
  if (!Array.isArray(styles)) return []
  return styles.slice().reverse()
}

/** 归一化节点级样式数组：与节点数对齐，元素为 null 或 { fill?, stroke?, width? } */
export function normalizeNodeStyles(styles, n) {
  const out = Array.isArray(styles) ? styles.slice(0, n) : []
  while (out.length < n) out.push(null)
  return out
}

/** 在节点下标处插入 null 样式（与 insertNode/splitRoadAt 配套）；n = 插入前节点数 */
export function insertNodeStyleAt(styles, index, n) {
  const out = normalizeNodeStyles(styles, n)
  out.splice(index, 0, null)
  return out
}

/** 删除节点下标处的样式（与删点配套）；n = 删除前节点数 */
export function deleteNodeStyleAt(styles, index, n) {
  const out = normalizeNodeStyles(styles, n)
  out.splice(index, 1)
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
      // 防御：过滤非有限坐标节点（历史 bug 可能写入 NaN 假节点）
      if (!Number.isFinite(points[i]) || !Number.isFinite(points[i + 1])) continue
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
