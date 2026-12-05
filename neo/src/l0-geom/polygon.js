/**
 * l0-geom · 面布尔（**默认导入 `polygon-clipping`**）+ 块/洞对齐（审计 C3）
 *
 * ── 为什么用库（规则 2）────────────────────────────────────────
 * 多边形布尔是规则 2 明列的"必须用现成库"，且旧工程已验证 `polygon-clipping`。
 * 本模块只做库不做的事：
 * 1. **stride 7 ↔ `[[x,y],…]` 的转换**（环不存闭合重复点，节点带 z 与自指手柄）；
 * 2. **块/洞对齐**（审计 C3）：布尔输出是 `MultiPolygon`，而 `Project.region` 需要
 *    `points`（主块）+ `pieces`（副块）+ `holes`（与 `[points, ...pieces]` 对齐）。
 *    规则：**面积最大的块 = 主块，其余按面积降序**；洞按**包含关系**挂到所属块（取最小的包含块），
 *    每个块内的洞再按面积降序（结果可复现）。
 * 3. **脏数据防御**：输入环去重连续点、丢弃不足 3 个不同点的环、非有限坐标直接忽略；
 *    输出坐标量化到 1mm（`vector.roundCoord`），与存档精度一致。
 *
 * ── 口径边界（E-5 组 1 起）────────────────────────────────────
 * 本文件只认**节点弦**（`ringFromNodes` 只取 `[x,y]`，忽略手柄）。地块的**布尔与命中**
 * 一律走 `region-curve.js`（先按贝塞尔展平、布尔后再用 de Casteljau 还原手柄），
 * 这样"画面 / 命中 / 布尔"三处同口径（B1 / B3 / B4 / B5 / B10 的根因就在这里）。
 *
 * ── 坑（第 10 章）─────────────────────────────────────────────
 * - 坑 13：`polygon-clipping` 是 CJS，**必须默认导入**（`import polygonClipping from 'polygon-clipping'`），
 *   具名导入拿到的是 `undefined`。这里在文件顶部就锁定这一点，测试里有一条断言守着。
 * - `polygon-clipping` 要求环**首尾相等**（闭区间），且环至少 4 个点（3 个不同点 + 闭合点）。
 *   本项目存档里的环**不含**闭合重复点（`canvas.js` 用 `closePath()`），转换时补、转回时删。
 *
 * ── 环的绕向 ──────────────────────────────────────────────────
 * 世界 y 轴向下（与屏幕同向）。`ringArea()` 的符号沿用数学叉积：
 * **正值 = 屏幕上顺时针**。库与本模块都不要求输入绕向，但输出会保留库给的绕向。
 *
 * ── 规则 4（可观测）────────────────────────────────────────────
 * 纯函数；可观测数据 = `geometryInfo()`（块数 / 洞数 / 面积）与 `geometryToParts()` 的返回结构。
 * 实测（road-lab 区域 + 合成图形）见 `docs/changes/2026-12-01-波次1-A线-收尾.md`。
 */

import polygonClipping from 'polygon-clipping'
import { roundCoord } from './vector.js'

/** 节点数组步长（与 `l2-scene/types.js` 第 4.6 节一致） */
export const STRIDE = 7

/** 环上两点视为同一点的阈值（km）：1 µm；小于它视为重复点 */
const SAME_POINT_EPS = 1e-9

/**
 * @typedef {number[][]} Ring         // [[x,y], …]，首尾相等（polygon-clipping 的格式）
 * @typedef {Ring[]} Polygon          // [外环, …洞]
 * @typedef {Polygon[]} MultiPolygon
 */

/* ============================================================
 * 环转换
 * ============================================================ */

/**
 * 追加一个点（与上一点重合则跳过）。
 * @param {number[][]} ring @param {number} x @param {number} y
 * @returns {boolean} 是否真的加入
 */
function pushPoint(ring, x, y) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false
  const last = ring[ring.length - 1]
  if (last && Math.abs(last[0] - x) <= SAME_POINT_EPS && Math.abs(last[1] - y) <= SAME_POINT_EPS) return false
  ring.push([x, y])
  return true
}

/**
 * 规范化一个环（网格坐标）：去连续重复点、去首尾重复（补一个闭合点）、少于 3 个不同点返回 null。
 * @param {number[][]} raw
 * @returns {Ring|null}
 */
export function normalizeRing(raw) {
  if (!Array.isArray(raw)) return null
  const ring = []
  for (const p of raw) {
    if (!Array.isArray(p) || p.length < 2) continue
    pushPoint(ring, p[0], p[1])
  }
  // 输入若已闭合（首尾相等），去掉尾点后按"环"处理
  while (ring.length > 1) {
    const first = ring[0]
    const last = ring[ring.length - 1]
    if (Math.abs(first[0] - last[0]) <= SAME_POINT_EPS && Math.abs(first[1] - last[1]) <= SAME_POINT_EPS) ring.pop()
    else break
  }
  if (ring.length < 3) return null
  return [...ring, [ring[0][0], ring[0][1]]]
}

/**
 * 规范化一个 MultiPolygon：每个 polygon 的外环与洞逐个规范化，无效环丢弃。
 * 外环无效 → 整个 polygon 丢弃；洞无效 → 只丢该洞。
 * @param {MultiPolygon|Polygon} geometry
 * @returns {MultiPolygon}
 */
export function normalizeGeometry(geometry) {
  if (!Array.isArray(geometry)) return []
  const out = []
  for (const polygon of geometry) {
    if (!Array.isArray(polygon) || polygon.length === 0) continue
    const outer = normalizeRing(polygon[0])
    if (!outer) continue
    const holes = []
    for (let i = 1; i < polygon.length; i++) {
      const hole = normalizeRing(polygon[i])
      if (hole) holes.push(hole)
    }
    out.push([outer, ...holes])
  }
  return out
}

/**
 * stride 7 节点数组 → 环（**补闭合点**，去掉零长段）。
 * 少于 3 个不同点返回 `[]`。
 * @param {number[]} points
 * @param {number} [stride]
 * @returns {Ring}
 */
export function ringFromNodes(points, stride = STRIDE) {
  const n = Array.isArray(points) ? Math.floor(points.length / stride) : 0
  if (n < 3) return []
  const ring = []
  for (let i = 0; i < n; i++) pushPoint(ring, points[i * stride], points[i * stride + 1])
  const normalized = normalizeRing(ring)
  return normalized ?? []
}

/**
 * 环 → stride 7 节点数组（**不含闭合重复点**，手柄自指 = 角点），坐标量化到 1mm。
 * @param {Ring} ring
 * @param {number} [z] 节点高度（km）
 * @param {number} [stride]
 * @returns {number[]}
 */
export function ringToNodes(ring, z = 0, stride = STRIDE) {
  const normalized = normalizeRing(ring)
  if (!normalized) return []
  const vz = Number.isFinite(z) ? z : 0
  const nodes = []
  for (let i = 0; i < normalized.length - 1; i++) {
    const x = roundCoord(normalized[i][0])
    const y = roundCoord(normalized[i][1])
    const base = nodes.length
    nodes.length += stride
    nodes[base] = x
    nodes[base + 1] = y
    // 其余字段（z / ix,iy / ox,oy）全 0 再覆盖 z：手柄自指 = 角点
    for (let s = 2; s < stride; s++) nodes[base + s] = 0
    nodes[base + 2] = vz
    nodes[base + 3] = x
    nodes[base + 4] = y
    if (stride >= 7) {
      nodes[base + 5] = x
      nodes[base + 6] = y
    }
  }
  return nodes
}

/* ============================================================
 * 度量
 * ============================================================ */

/**
 * 环的有符号面积（鞋带公式）。世界 y 向下：**正值 = 屏幕上顺时针**。
 * 环不要求闭合（自动当成闭合）。
 * @param {Ring|number[][]} ring
 * @returns {number} km²
 */
export function ringArea(ring) {
  if (!Array.isArray(ring) || ring.length < 3) return 0
  let sum = 0
  const n = ring.length
  for (let i = 0; i < n; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % n]
    if (!Array.isArray(a) || !Array.isArray(b)) continue
    sum += a[0] * b[1] - b[0] * a[1]
  }
  return sum / 2
}

/**
 * 环在屏幕上是否是顺时针（世界 y 向下 + 叉积约定：正面积 = 顺时针）。
 * @param {Ring} ring
 * @returns {boolean}
 */
export function ringIsClockwise(ring) {
  return ringArea(ring) > 0
}

/**
 * 点到线段的距离平方（边界判定用）。
 * @returns {number}
 */
function sqDistToSegment(px, py, a, b) {
  const dx = b[0] - a[0]
  const dy = b[1] - a[1]
  const lenSq = dx * dx + dy * dy
  let t = lenSq === 0 ? 0 : ((px - a[0]) * dx + (py - a[1]) * dy) / lenSq
  t = t < 0 ? 0 : t > 1 ? 1 : t
  const qx = a[0] + t * dx
  const qy = a[1] + t * dy
  return (px - qx) ** 2 + (py - qy) ** 2
}

/**
 * 点是否在环内（射线法）。**在边界上算"在内"**（洞与块共用边时不会漏判）。
 * @param {Ring} ring
 * @param {number} x @param {number} y
 * @returns {boolean}
 */
export function pointInRing(ring, x, y) {
  if (!Array.isArray(ring) || ring.length < 4) return false
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false
  const eps2 = SAME_POINT_EPS * SAME_POINT_EPS
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[j]
    const b = ring[i]
    if (sqDistToSegment(x, y, a, b) <= eps2) return true
    const crosses = a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]
    if (crosses) inside = !inside
  }
  return inside
}

/**
 * 图形面积（km²）：Σ 外环面积 − Σ 洞面积（取绝对值后相加，绕向无关）。
 * @param {MultiPolygon} geometry
 * @returns {number}
 */
export function geometryArea(geometry) {
  const geom = normalizeGeometry(geometry)
  let area = 0
  for (const polygon of geom) {
    area += Math.abs(ringArea(polygon[0]))
    for (let i = 1; i < polygon.length; i++) area -= Math.abs(ringArea(polygon[i]))
  }
  return area
}

/**
 * 图形自述（规则 4 的可观测入口）：块数 / 洞数 / 面积。
 * @param {MultiPolygon} geometry
 * @returns {{polygons:number, holeRings:number, area:number}}
 */
export function geometryInfo(geometry) {
  const geom = normalizeGeometry(geometry)
  let holes = 0
  for (const polygon of geom) holes += polygon.length - 1
  return { polygons: geom.length, holeRings: holes, area: geometryArea(geom) }
}

/* ============================================================
 * 环编辑（E-5；规范 §5 / §14.2）
 *
 * **手柄回溯不在这里**：布尔之后"把曲线手柄保形还原"要按展平曲线逐边溯源，
 * 已独立到 `region-curve.js · restoreCurveHandles`（组 1 / B10；本文件只做节点弦的底座）。
 * ============================================================ */

/**
 * 删点原语（**环的版本**；删点 / 删边 / 简化全部归一到它）。
 *
 * 为什么不用 `l0-model/nodes.removeNode`：那条原语守的是"一条路至少 2 个节点"，
 * 而地块的环**不足 3 点就该整条消失**（规范 §5 / E-5 定稿"环 < 3 点 → 整条环消失"）。
 * 幸存节点的手柄**原样保留** —— 于是 `prev → next` 的新段是
 * `cubic(prev, prev.out, next.in, next)`，与删点（D27 / A7）同一条口径。
 * ⚠ 新段会"掉头 / 打结"时（E5-B11），钳制规则在组 3 落地并**同时改 D36 的口径说明**；
 * 在那之前这里保持"原样保留"（不要偷偷钳制）。
 *
 * @param {number[]} points stride 7 节点数组（环，**不存闭合重复点**）
 * @param {Iterable<number>} indices 要删的下标
 * @param {{stride?:number}} [options]
 * @returns {{points:number[], removed:number, collapsed:boolean, dropped:number[]}}
 *   `collapsed = true` 表示环已不足 3 点，`points` 为 `[]`（调用方负责"整条环消失"）
 */
export function removeRingPoints(points, indices, options = {}) {
  const stride = Number.isInteger(options.stride) && options.stride > 0 ? options.stride : STRIDE
  const n = Array.isArray(points) ? Math.floor(points.length / stride) : 0
  const drop = new Set()
  for (const index of indices ?? []) {
    if (Number.isInteger(index) && index >= 0 && index < n) drop.add(index)
  }
  if (!drop.size) return { points: Array.isArray(points) ? points.slice(0, n * stride) : [], removed: 0, collapsed: n < 3, dropped: [] }

  const out = []
  for (let i = 0; i < n; i++) {
    if (drop.has(i)) continue
    for (let s = 0; s < stride; s++) out.push(points[i * stride + s])
  }
  const keptCount = n - drop.size
  if (keptCount < 3) {
    return { points: [], removed: drop.size, collapsed: true, dropped: [...drop].sort((a, b) => a - b) }
  }
  return { points: out, removed: drop.size, collapsed: false, dropped: [...drop].sort((a, b) => a - b) }
}

/** 一个地块的全部环（主块 / 副块 / 全部洞）；布尔与命中都按环逐条处理 */
export function regionNodeRings(region, stride = STRIDE) {
  const rings = []
  if (Array.isArray(region?.points) && region.points.length >= 3 * stride) rings.push(region.points)
  for (const piece of Array.isArray(region?.pieces) ? region.pieces : []) {
    if (Array.isArray(piece) && piece.length >= 3 * stride) rings.push(piece)
  }
  for (const list of Array.isArray(region?.holes) ? region.holes : []) {
    for (const hole of Array.isArray(list) ? list : []) {
      if (Array.isArray(hole) && hole.length >= 3 * stride) rings.push(hole)
    }
  }
  return rings
}

/* ============================================================
 * 块 / 洞对齐（审计 C3）
 * ============================================================ */

/**
 * 环的代表点：取最长边的中点（避开共享顶点/落在边界上的情况；`region-legal.js` 也用它判包含）。
 * @param {Ring} ring
 * @returns {{x:number, y:number}}
 */
export function ringRepresentative(ring) {
  // 优先用"最长的边的中点"：它不会落在块的顶点上，包含判定最稳
  let best = { x: ring[0][0], y: ring[0][1] }
  let bestLen = -1
  for (let i = 0; i < ring.length - 1; i++) {
    const a = ring[i]
    const b = ring[i + 1]
    const len = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2
    if (len > bestLen) {
      bestLen = len
      best = { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2 }
    }
  }
  return best
}

/**
 * MultiPolygon → Region 的三个字段（审计 C3 的对齐规则）。
 *
 * - 主块 = 面积最大的外环；副块按面积降序；
 * - 每个洞挂到**包含它的最小面积的块**（用洞的代表点做包含判定）；
 * - 每个块内的洞按面积降序（结果可复现）。
 *
 * 返回的 `pieces` / `holes` 为空时**不出现**（与 `l0-model/elements.js` 的归一化一致），
 * 调用方直接把这三个字段写回 Region 即可。
 * 不在任何块内的洞（库的正常输出不会出现，只有脏输入才会）会被丢弃。
 * @param {MultiPolygon} geometry
 * @param {{z?:number, stride?:number}} [options]
 * @returns {{points:number[], pieces?:number[][], holes?:number[][][]}}
 */
export function geometryToParts(geometry, options = {}) {
  const stride = Number.isInteger(options.stride) && options.stride > 0 ? options.stride : STRIDE
  const z = Number.isFinite(options.z) ? options.z : 0
  const geom = normalizeGeometry(geometry)
  if (geom.length === 0) return { points: [] }

  // 1. 拆成"块 + 待分配的洞"
  const blocks = geometry.map((polygon) => ({
    outer: polygon[0],
    area: Math.abs(ringArea(polygon[0])),
    holes: [],
  }))
  const looseHoles = []
  for (const polygon of geom) {
    for (let i = 1; i < polygon.length; i++) looseHoles.push(polygon[i])
  }

  // 2. 块按面积降序（面积相同按坐标字典序，保证结果确定）
  blocks.sort((a, b) => b.area - a.area || a.outer[0][0] - b.outer[0][0] || a.outer[0][1] - b.outer[0][1])

  // 3. 洞挂到"包含它的最小块"
  for (const hole of looseHoles) {
    const rep = ringRepresentative(hole)
    let owner = null
    for (const block of blocks) {
      if (block.area <= 0) continue
      if (!pointInRing(block.outer, rep.x, rep.y)) continue
      if (!owner || block.area < owner.area) owner = block
    }
    if (owner) owner.holes.push({ ring: hole, area: Math.abs(ringArea(hole)) })
  }

  // 4. 每块的洞按面积降序
  for (const block of blocks) block.holes.sort((a, b) => b.area - a.area)

  // 5. 输出
  const mainNodes = ringToNodes(blocks[0].outer, z, stride)
  if (mainNodes.length === 0) return { points: [] }
  const pieces = []
  for (let i = 1; i < blocks.length; i++) {
    const nodes = ringToNodes(blocks[i].outer, z, stride)
    if (nodes.length) pieces.push(nodes)
  }
  const holeLists = []
  for (const block of blocks) {
    const rings = []
    for (const hole of block.holes) {
      const nodes = ringToNodes(hole.ring, z, stride)
      if (nodes.length) rings.push(nodes)
    }
    holeLists.push(rings)
  }
  // 主块没有节点时上面已返回；pieces 与 holeLists 一一对应（holeLists[0] 是主块的洞）
  const result = { points: mainNodes }
  if (pieces.length) result.pieces = pieces
  const anyHoles = holeLists.some((rings) => rings.length > 0)
  if (anyHoles) result.holes = holeLists
  return result
}

/* ============================================================
 * 布尔运算
 * ============================================================ */

/**
 * 深拷贝图形（避免把入参引用返回给调用方）。
 * @param {MultiPolygon} geometry
 * @returns {MultiPolygon}
 */
function cloneGeometry(geometry) {
  return normalizeGeometry(geometry).map((polygon) => polygon.map((ring) => ring.map((p) => [p[0], p[1]])))
}

/**
 * 合并（并集）。空图形视为单位元。
 * @param {...MultiPolygon} geometries
 * @returns {MultiPolygon}
 */
export function union(...geometries) {
  const geoms = geometries.map((g) => normalizeGeometry(g)).filter((g) => g.length > 0)
  if (geoms.length === 0) return []
  if (geoms.length === 1) return cloneGeometry(geoms[0])
  return polygonClipping.union(geoms[0], ...geoms.slice(1))
}

/**
 * 求交。任一为空 → 空。
 * @param {...MultiPolygon} geometries
 * @returns {MultiPolygon}
 */
export function intersection(...geometries) {
  const geoms = geometries.map((g) => normalizeGeometry(g))
  if (geoms.length === 0 || geoms.some((g) => g.length === 0)) return []
  if (geoms.length === 1) return cloneGeometry(geoms[0])
  return polygonClipping.intersection(geoms[0], ...geoms.slice(1))
}

/**
 * 差集（subject 减掉后面所有）。subject 为空 → 空；没有要减的 → 拷贝 subject。
 * @param {MultiPolygon} subject
 * @param {...MultiPolygon} clips
 * @returns {MultiPolygon}
 */
export function difference(subject, ...clips) {
  const sub = normalizeGeometry(subject)
  if (sub.length === 0) return []
  const rest = clips.map((g) => normalizeGeometry(g)).filter((g) => g.length > 0)
  if (rest.length === 0) return cloneGeometry(sub)
  return polygonClipping.difference(sub, ...rest)
}

/**
 * 对称差（异或）。
 * @param {...MultiPolygon} geometries
 * @returns {MultiPolygon}
 */
export function xor(...geometries) {
  const geoms = geometries.map((g) => normalizeGeometry(g)).filter((g) => g.length > 0)
  if (geoms.length === 0) return []
  if (geoms.length === 1) return cloneGeometry(geoms[0])
  return polygonClipping.xor(geoms[0], ...geoms.slice(1))
}
