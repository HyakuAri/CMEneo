/**
 * 区域合并 / 轮廓擦除（第 21–22 步，用户需求）
 *
 * 用户语义（逐字确认）：
 *   - **区域**：画一块独立区域；
 *   - **区域增添**：新画的区域与**同色（同预设）且相交**的区域**合并成一个**；
 *   - **区域删除**：**用钢笔工具的像区域那样的按照这个轮廓删除轮廓内的**
 *     ——「让你新建一堆点在原来区域」：
 *     画一条轮廓线（画法与区域完全一样），把**已有区域落在这条轮廓内部的那部分切掉**，
 *     切割线处**在原来区域上生成新节点**（多边形被切开 -> 分成多块或出现豁口）。
 *
 * 几何内核：`polygon-clipping`（纯 JS：union / difference / intersection），
 * 输入输出都是 GeoJSON 风格 `MultiPolygon = [[[ [x,y], ... ], ...holes ], ...]`。
 *
 * ★ 贝塞尔手柄（第 22 步修复，用户："合并之后为什么贝塞尔的点消失了？"）：
 *   布尔运算只认折线，输出顶点与输入顶点**坐标完全相同**（polygon-clipping 保留输入顶点，
 *   只新增交点）。因此可以按坐标把输出顶点**回溯到原节点**并**原样搬回入向/出向手柄**——
 *   未被动过的曲线顶点（曲线的绝大部分）曲率完全保留，只有新生成的交点退化为角点。
 *   历史实现直接 `pushNode({x,y})`（手柄=自身）-> 合并一次曲线全被拉直。
 *
 * 数据侧：结果可能有多个外环 + 洞（轮廓整个落在区域内部时形成洞）。约定：
 *   - 第 0 块外环写回 `region.points`（保持既有单块编辑/拖动语义）；
 *   - 其余外环存 `region.pieces[]`；
 *   - 洞存 `region.holes[]`，**与 pieces 对齐**：`holes[0]` = 主块（points）的洞，
 *     `holes[i]` = `pieces[i-1]` 的洞，每项是洞环（扁平节点数组）的数组。
 *     （洞环从外环的**反方向**构造，配合填充规则 evenodd 镂空；见 RegionRenderer/geom。）
 */

// polygon-clipping 是 CJS 包：具名导出在 ESM 下拿不到，必须用 default 导入
// （否则 union/intersection 是 undefined，被 safeOp 吞掉 -> 表现为"从不合并"）
import pc from 'polygon-clipping'
import { nodeList, pushNode, normalizePoints, roundCoord, STRIDE } from '../models/nodes.js'

/** 世界坐标容差（约 0.1mm）：把合并结果量化，保持与编辑一致的精度 */
const EPS = 1e-7
/** 顶点回溯键精度：与 roundCoord（1mm）一致，足够区分真实顶点 */
const KEY_PREC = 1e6

// ---------------------------------------------------------------- 顶点回溯（手柄保留）

/** 顶点匹配容差（1mm 量化后的 1e-6 世界单位；吸收 polygon-clipping 的浮点噪声） */
const SNAP = 1e-6

function keyOf(x, y) {
  return `${Math.round(x * KEY_PREC)},${Math.round(y * KEY_PREC)}`
}

/** 在候选里按容差挑最近的节点（先用量化键缩小范围，再精确比对） */
function pickNode(map, x, y) {
  if (!map || !map.get) return null
  const cand = map.get(keyOf(x, y))
  if (!cand) return null
  const list = Array.isArray(cand) ? cand : [cand]
  let best = null
  let bestD = SNAP
  for (const n of list) {
    const d = Math.max(Math.abs(n.x - x), Math.abs(n.y - y))
    if (d <= bestD) {
      bestD = d
      best = n
    }
  }
  return best
}

/**
 * 建立顶点回溯表：同一坐标可能来自不同来源块（不同手柄），
 * 因此**每个量化键下存数组**，取值时按容差挑最近的（`pickNode`）。
 * @param {Array<Array>} nodeArrays 参与运算的全部扁平节点数组（原区域 + 新画轮廓）
 */
export function buildNodeLookup(nodeArrays) {
  const map = new Map()
  for (const arr of nodeArrays) {
    for (const n of nodeList(arr || [])) {
      const k = keyOf(n.x, n.y)
      const list = map.get(k)
      if (!list) map.set(k, [n])
      else list.push(n)
    }
  }
  return map
}

/** 环的有符号面积（逆时针 > 0，顺时针 < 0）——用于绕向比较 */
function ringSignedArea(coords) {
  let s = 0
  for (let i = 0; i < coords.length; i++) {
    const a = coords[i]
    const b = coords[(i + 1) % coords.length]
    s += a[0] * b[1] - b[0] * a[1]
  }
  return s / 2
}

/** 扁平节点数组的有符号面积 */

/**
 * 环形坐标数组 -> 扁平节点数组，**尽量保留原有贝塞尔手柄**。
 *
 * 顶点坐标命中来源多边形时原样搬回该节点的 (z, ix, iy, ox, oy)；未命中（布尔运算新生成的
 * 交点）退化为角点（手柄 = 自身），并继承 `zFallback`（供图层排序用）。
 *
 * ★★ 手柄方向（用户指出："合并补全的贝塞尔可能会发生手柄路径相反的 bug"）：
 *   手柄是**有向**的——`ox/oy` 是"从本节点走向下一个节点"的控制点，`ix/iy` 是"从上一个节点
 *   走到本节点"的控制点。而 polygon-clipping 可能把某个环**反向**输出（洞环、
 *   或几何上刚好绕向相反的那一块）。此时若原样搬手柄，`ox` 会指向前一个节点、
 *   `ix` 会指向后一个节点 —— 曲线扭成 S 形/打结，正是"手柄路径相反"。
 *
 *   处理（**绕向比较**，最简洁且无歧义）：
 *     比较输出环的绕向与该顶点所属来源块的绕向（有符号面积符号）。
 *       - 同号 → 手柄原样搬；
 *       - 异号 → **交换 in/out**（等价于把曲线反向遍历，形状不变）；
 *       - 绕向不可判定（环面积≈0 / 顶点不属于任何有效来源块 / 跨块绕向冲突）
 *         → **保守按同向处理**（原样搬手柄，不破坏形状）。
 */
export function ringToNodeArray(ring, sources, zFallback = 0) {
  const use = dedupeRing(ring)
  const isMap = sources instanceof Map
  const lookup = isMap ? sources : buildNodeLookup(sources || [])
  const pieceLists = isMap ? null : (sources || []).map((arr) => nodeList(arr || []))
  const pieceWindings = pieceLists ? pieceLists.map((pts) => Math.sign(ringSignedArea(pts.map((p) => [p.x, p.y])))) : null
  const ringWinding = Math.sign(ringSignedArea(use))
  /** 该顶点所属来源块的绕向集合（去重） */
  const ownerWindings = (x, y) => {
    if (!pieceLists) return null
    const set = new Set()
    for (let pi = 0; pi < pieceLists.length; pi++) {
      if (pieceWindings[pi] === 0) continue
      if (pieceLists[pi].some((p) => Math.abs(p.x - x) <= SNAP && Math.abs(p.y - y) <= SNAP)) {
        set.add(pieceWindings[pi])
      }
    }
    return set
  }
  const arr = []
  for (const [x, y] of use) {
    const src = pickNode(lookup, x, y)
    if (!src) {
      pushNode(arr, { x, y, z: zFallback })
      continue
    }
    // 绕向不可判定（环面积≈0 / 顶点不属于任何有效来源块 / 跨块绕向冲突）
    // -> **保守按同向处理**（原样搬手柄）：保守选择不会破坏曲线形状，
    //    而"多边形有明确绕向"是绝大多数情况，反向会被正确识别。
    const flip = decideFlip(x, y)
    if (flip) pushNode(arr, { x, y, z: src.z, ix: src.ox, iy: src.oy, ox: src.ix, oy: src.iy })
    else pushNode(arr, { x, y, z: src.z, ix: src.ix, iy: src.iy, ox: src.ox, oy: src.oy })
  }
  return normalizePoints(arr)

  /** 是否交换 in/out（true = 输出环与来源块绕向相反） */
  function decideFlip(x, y) {
    if (isMap || ringWinding === 0) return false
    const windings = ownerWindings(x, y)
    if (!windings || windings.size !== 1) return false
    return [...windings][0] !== ringWinding
  }
}


/** 去掉相邻重复点（含收尾重复点） */
function dedupeRing(ring) {
  const out = []
  for (const p of ring || []) {
    const prev = out[out.length - 1]
    if (prev && Math.abs(prev[0] - p[0]) < EPS && Math.abs(prev[1] - p[1]) < EPS) continue
    out.push([p[0], p[1]])
  }
  while (out.length > 1) {
    const first = out[0]
    const last = out[out.length - 1]
    if (Math.abs(first[0] - last[0]) < EPS && Math.abs(first[1] - last[1]) < EPS) out.pop()
    else break
  }
  return out
}

// ---------------------------------------------------------------- 数据 -> 几何

/** 单个区域（含 pieces）的全部扁平节点数组（不含洞：洞是镂空，几何运算时单独传入） */
export function regionPieces(region) {
  const out = [region.points]
  if (Array.isArray(region.pieces)) {
    for (const p of region.pieces) if (Array.isArray(p) && p.length >= 3 * STRIDE) out.push(p)
  }
  return out
}

/**
 * 区域的洞（与 pieces 对齐）：
 *   holes[0] = 主块（points）的洞环数组；holes[i] = pieces[i-1] 的洞环数组。
 * 兼容两种历史形态：对齐数组（新）与"平铺的洞环数组"（旧/手工数据）。
 */
export function regionHolesOf(region) {
  const raw = Array.isArray(region.holes) ? region.holes : []
  const aligned = raw.length > 0 && Array.isArray(raw[0])
  const pieces = regionPieces(region)
  return pieces.map((_, i) => {
    const entry = aligned ? raw[i] : i === 0 ? raw : []
    if (!Array.isArray(entry)) return []
    // 平铺形态：raw 直接是洞环数组（每项是数值数组）
    if (entry.length && typeof entry[0] === 'number') return [entry]
    return entry.filter((h) => Array.isArray(h) && h.length >= 3 * STRIDE)
  })
}

/** 单个区域（含 pieces + holes）-> MultiPolygon（世界坐标；每块 = [外环, ...洞环]） */
export function regionToMultiPolygon(region) {
  const holes = regionHolesOf(region)
  const polys = []
  regionPieces(region).forEach((raw, i) => {
    const pts = nodeList(raw)
    if (pts.length < 3) return
    const ring = pts.map((p) => [p.x, p.y])
    ring.push([ring[0][0], ring[0][1]]) // 闭环
    const poly = [ring]
    for (const hraw of holes[i] || []) {
      const hpts = nodeList(hraw)
      if (hpts.length < 3) continue
      const hring = hpts.map((p) => [p.x, p.y])
      hring.push([hring[0][0], hring[0][1]])
      poly.push(hring)
    }
    polys.push(poly)
  })
  return polys
}

/** 扁平节点数组（草稿/新画轮廓）-> MultiPolygon */
export function pointsToMultiPolygon(points) {
  const pts = nodeList(points)
  if (pts.length < 3) return []
  const ring = pts.map((p) => [p.x, p.y])
  ring.push([ring[0][0], ring[0][1]])
  return [[ring]]
}

/** MultiPolygon -> 扁平节点数组列表（**保留手柄**：需要回溯表） */
export function multiPolygonToPointArrays(mp, lookup, zFallback = 0) {
  const out = []
  for (const poly of mp || []) {
    for (const ring of poly || []) {
      const arr = ringToNodeArray(ring, lookup, zFallback)
      if (nodeList(arr).length >= 3) out.push(arr)
    }
  }
  return out
}

/**
 * MultiPolygon -> `{ outers, holes }`
 *   - outers：全部外环（每块一个，扁平节点数组）；
 *   - holes：与 outers **下标对齐**的洞环数组（`holes[i]` = 第 i 块的全部洞环）。
 *
 * 洞环原样保留 polygon-clipping 的绕向（相对外环为反方向），配合渲染的
 * evenodd 填充规则即可镂空（见 RegionRenderer）。
 */
export function multiPolygonToRings(mp, lookup, zFallback = 0) {
  const outers = []
  const holes = []
  for (const poly of mp || []) {
    if (!Array.isArray(poly) || !poly.length) continue
    const outer = ringToNodeArray(poly[0], lookup, zFallback)
    if (nodeList(outer).length < 3) continue
    const hs = []
    for (let i = 1; i < poly.length; i++) {
      const h = ringToNodeArray(poly[i], lookup, zFallback)
      if (nodeList(h).length >= 3) hs.push(h)
    }
    outers.push(outer)
    holes.push(hs)
  }
  return { outers, holes }
}

/** 两个区域是否"同色可合并"：同预设（preset 优先，旧档回退 type）+ 同填充色 */
export function sameKind(a, b) {
  const ka = a.preset ?? a.type
  const kb = b.preset ?? b.type
  if (ka !== kb) return false
  return (a.fill ?? null) === (b.fill ?? null)
}

// ---------------------------------------------------------------- 区域增添（合并）

/**
 * 把新画的区域并入已有区域（只合并**同预设且相交**的），**保留贝塞尔手柄**。
 * @param {object} map 地图数据（读 regions）
 * @param {Array} newPoints 新画的扁平节点数组
 * @param {object} spec 区域预设（{ id, fill, ... }）
 * @param {{excludeId?: string}} [opts]
 * @returns {{absorbId: string, mergedIds: string[], pieces: Array, holes: Array} | null}
 *   `pieces` = 全部外环；`holes` 与 pieces 对齐（见 multiPolygonToRings）。
 */
export function planRegionMerge(map, newPoints, spec, opts = {}) {
  const newMP = pointsToMultiPolygon(newPoints)
  if (!newMP.length) return null
  const hits = []
  for (const region of map.regions || []) {
    if (opts.excludeId && region.id === opts.excludeId) continue
    if (!sameKind(region, { preset: spec.id, fill: spec.fill })) continue
    const mp = regionToMultiPolygon(region)
    if (!mp.length) continue
    const inter = safeOp(() => pc.intersection(mp, newMP))
    if (inter && inter.length) hits.push({ region, mp })
  }
  if (!hits.length) return null
  // 目标 = 相交区域里**面积最大**的那个（合并成一块更自然）；其余相交区域一并吞掉
  let target = hits[0]
  let bestArea = areaOf(target.mp)
  for (const h of hits) {
    const a = areaOf(h.mp)
    if (a > bestArea) {
      bestArea = a
      target = h
    }
  }
  // 顶点回溯表：目标区域节点优先（其 z 与手柄为准），再是其它被吞区域，最后新画轮廓
  const sources = [...regionPieces(target.region)]
  for (const hole of regionHolesOf(target.region)) for (const h of hole) sources.push(h)
  for (const h of hits) {
    if (h === target) continue
    sources.push(...regionPieces(h.region))
    for (const hole of regionHolesOf(h.region)) for (const x of hole) sources.push(x)
  }
  sources.push(newPoints)
  const lookup = buildNodeLookup(sources)
  // 依次并集：目标 + 其它相交区域 + 新画多边形
  let acc = target.mp
  for (const h of hits) {
    if (h === target) continue
    acc = safeOp(() => pc.union(acc, h.mp)) || acc
  }
  acc = safeOp(() => pc.union(acc, newMP)) || acc
  const { outers, holes } = multiPolygonToRings(acc, lookup, target.region.z ?? 0)
  if (!outers.length) return null
  return {
    absorbId: target.region.id,
    mergedIds: hits.map((h) => h.region.id),
    pieces: outers,
    holes,
  }
}

// ---------------------------------------------------------------- 区域删除（轮廓擦除）

/**
 * 轮廓擦除：用所画轮廓**切掉与其相交的每个区域的轮廓内部分**。
 *
 * 对每个相交区域：`结果 = 区域 − 轮廓`（差集）。
 *   - 轮廓完整落在区域内部 -> 区域上出现一个**洞**（写入 `region.holes`，渲染按 evenodd 镂空）；
 *   - 轮廓从区域中间穿过 -> 区域被切成多块（多块 -> pieces）；
 *   - 轮廓盖住整个区域 -> 结果为空 -> 该区域整体删除；
 *   - 切割线处生成的顶点即"在原来区域上新建的节点"。
 *
 * ★ 手柄保留：输出顶点按坐标回溯到原区域节点，原样搬回贝塞尔手柄（见 ringToNodeArray）。
 *
 * @param {object} map 地图数据（读 regions）
 * @param {Array} outline 所画轮廓的扁平节点数组
 * @returns {{remove: string[], patches: Array<{id: string, points: Array, pieces: Array, holes: Array}>}}
 */
export function planRegionErase(map, outline) {
  const outlineMP = pointsToMultiPolygon(outline)
  const result = { remove: [], patches: [] }
  if (!outlineMP.length) return result
  for (const region of map.regions || []) {
    const mp = regionToMultiPolygon(region)
    if (!mp.length) continue
    const inter = safeOp(() => pc.intersection(mp, outlineMP))
    if (!inter || !inter.length) continue
    const diff = safeOp(() => pc.difference(mp, outlineMP))
    const lookup = buildNodeLookup(regionPieces(region).concat([outline]))
    const rings = diff && diff.length ? multiPolygonToRings(diff, lookup, region.z ?? 0) : { outers: [], holes: [] }
    const pieces = rings.outers
    if (!pieces.length) {
      result.remove.push(region.id)
      continue
    }
    // 差集结果与原区域完全一致（退化输入）：不做无意义写回
    if (
      pieces.length === 1 &&
      sameGeometry(pieces[0], region.points) &&
      holesEqual(rings.holes[0], regionHolesOf(region)[0])
    ) {
      continue
    }
    result.patches.push({ id: region.id, points: pieces[0], pieces: pieces.slice(1), holes: rings.holes })
  }
  return result
}

/** 洞环列表是否与既有洞一致（避免退化输入下的空写回） */
function holesEqual(a, b) {
  const ha = Array.isArray(a) ? a : []
  const hb = Array.isArray(b) ? b : []
  if (ha.length !== hb.length) return false
  for (let i = 0; i < ha.length; i++) if (!sameGeometry(ha[i], hb[i])) return false
  return true
}

/** 两个扁平节点数组几何是否相同（逐值比较，量化后） */
function sameGeometry(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (roundCoord(a[i]) !== roundCoord(b[i])) return false
  }
  return true
}

/**
 * 找出与所画多边形**相交**的全部区域（兼容旧调用点 / 单测）。
 * @returns {object[]} 相交的区域列表（世界坐标判定）
 */
export function findIntersectingRegions(map, points) {
  const mp = pointsToMultiPolygon(points)
  if (!mp.length) return []
  const out = []
  for (const region of map.regions || []) {
    if (region.visible === false) continue
    const rmp = regionToMultiPolygon(region)
    if (!rmp.length) continue
    const inter = safeOp(() => pc.intersection(rmp, mp))
    if (inter && inter.length) out.push(region)
  }
  return out
}

/**
 * 多边形面积（用于选"最大的那个作为合并目标"以及洞的校验）。
 *
 * 每块以**外环的绕向**为基准做符号归一化，因此洞环（相对外环反向）是**减项**：
 * 一个 10×10 外环带 4×4 洞 -> 100 − 16 = 84（而不是把洞也算成面积）。
 */
export function areaOf(mp) {
  let total = 0
  for (const poly of mp || []) {
    if (!Array.isArray(poly) || !poly.length) continue
    const outer = signedArea(poly[0])
    const sign = outer < 0 ? -1 : 1
    total += Math.abs(outer)
    for (let i = 1; i < poly.length; i++) {
      // 与外环同向的环相加、反向的环相减（洞）
      total += sign * signedArea(poly[i])
    }
  }
  return Math.abs(total)
}

/** 环的有符号面积（逆时针 > 0，顺时针 < 0） */
function signedArea(ring) {
  let s = 0
  for (let i = 0; i < ring.length - 1; i++) {
    s += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1]
  }
  return s / 2
}

/** polygon-clipping 在退化输入（重复点/自交）上可能抛错：吞掉并返回 null（不阻断编辑） */
function safeOp(fn) {
  try {
    return fn()
  } catch {
    return null
  }
}

/** 把合并结果写回数据（供 store 更新用）：返回 patch 对象 */
export function mergeResultPatch(pieces, holes) {
  if (!pieces || !pieces.length) return null
  const [first, ...rest] = pieces
  return { points: first, pieces: rest, holes: holes || rest.map(() => []) }
}
