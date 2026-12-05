/**
 * l5-commands · 通用命令（移动 / 删除；规范 §6.1 多选共用位移、§10.0 删除范围）
 *
 * 命令 = **纯函数**：`apply(project) → project`（第 4.4 节）。不改入参、不碰 store、
 * 不读 DOM；没有可改的东西时**返回同一个对象**，让 store 判成"无变化"、不落历史。
 *
 * ── 为什么手写（规则 2）──────────────────────────────────────────
 * 没有可复用的库：这是"按要素类别平移 / 删除"的领域语义（道路要连手柄一起搬、
 * 区域要连 pieces / holes 一起搬、POI 只动锚点）。immutable 库只解决复制，
 * 解决不了"手柄是绝对坐标"这条。全部是纯算术，测试成本低。
 *
 * ── 边界 ────────────────────────────────────────────────────────
 * - E-3 只做**要素级**移动与删除；节点拖动的 `moveNodes` 是同一批的补充（选区可以是子级）。
 * - 删除**不做**引用清理：D12 明确"`attach` 引用的路被删除后不算错，按无 attach 处理"；
 *   `spans` / `styleRanges` 随要素一起消失。
 * - 锁定要素不参与移动（规范 §6.4），但**可以删除**（Shift+Del，§10.0）。
 */

/** 节点 stride（第 4.6 节） */
const STRIDE = 7

/* ============================================================
 * 平移原语
 * ============================================================ */

function shiftPoints(points, dx, dy) {
  if (!Array.isArray(points) || points.length < STRIDE) return points
  const out = points.slice()
  for (let i = 0; i + STRIDE <= out.length; i += STRIDE) {
    out[i] += dx
    out[i + 1] += dy
    // 手柄是**绝对坐标**，必须一起搬，否则形状会变
    out[i + 3] += dx
    out[i + 4] += dy
    out[i + 5] += dx
    out[i + 6] += dy
  }
  return out
}

function shiftRingList(rings, dx, dy) {
  if (!Array.isArray(rings)) return rings
  return rings.map((ring) => shiftPoints(ring, dx, dy))
}

function moveFeature(feature, kind, dx, dy) {
  if (!feature || feature.locked === true) return null
  if (kind === 'road' || kind === 'rail') {
    if (!Array.isArray(feature.points)) return null
    return { ...feature, points: shiftPoints(feature.points, dx, dy) }
  }
  if (kind === 'region') {
    return {
      ...feature,
      points: shiftPoints(feature.points, dx, dy),
      pieces: Array.isArray(feature.pieces) ? feature.pieces.map((piece) => shiftPoints(piece, dx, dy)) : feature.pieces,
      holes: Array.isArray(feature.holes) ? feature.holes.map((list) => shiftRingList(list, dx, dy)) : feature.holes,
    }
  }
  if (kind === 'poi' || kind === 'text' || kind === 'basemap') {
    return { ...feature, x: (Number(feature.x) || 0) + dx, y: (Number(feature.y) || 0) + dy }
  }
  return null
}

/* ============================================================
 * 移动要素
 * ============================================================ */

/**
 * 按要素 id 平移一批要素（多选共用同一个世界位移，规范 §6.1）。
 * 锁定要素自动跳过；没有命中 / 全部锁定时返回**入参本身**。
 *
 * @param {object} project
 * @param {Iterable<string>} ids
 * @param {number} dx 世界 km
 * @param {number} dy
 * @returns {object}
 */
export function moveFeatures(project, ids, dx, dy) {
  if (!project || (!dx && !dy)) return project
  const wanted = new Set(ids ?? [])
  if (!wanted.size) return project

  let changed = false
  const mapList = (list, kind) => {
    if (!Array.isArray(list)) return list
    let touched = false
    const next = list.map((feature) => {
      if (!feature || !wanted.has(feature.id)) return feature
      const moved = moveFeature(feature, kind, dx, dy)
      if (!moved) return feature
      touched = true
      return moved
    })
    if (touched) changed = true
    return touched ? next : list
  }

  const next = {
    ...project,
    roads: mapList(project.roads, 'road'),
    regions: mapList(project.regions, 'region'),
    rails: mapList(project.rails, 'rail'),
    pois: mapList(project.pois, 'poi'),
    texts: mapList(project.texts, 'text'),
    basemaps: mapList(project.basemaps, 'basemap'),
  }
  return changed ? next : project
}

/* ============================================================
 * 移动节点（子级拖动）
 * ============================================================ */

function blocksOf(region) {
  return [region?.points, ...(Array.isArray(region?.pieces) ? region.pieces : [])]
}

/** 某个节点条目指向的 stride-7 数组（区域要区分块 / 洞） */
function targetPointsOf(feature, kind, entry) {
  if (kind === 'road' || kind === 'rail') return feature.points
  if (kind === 'region') {
    const blocks = blocksOf(feature)
    const points = blocks[entry.ring]
    if (entry.hole === undefined || entry.hole === null) return points
    const holes = Array.isArray(feature.holes) ? feature.holes[entry.ring] : null
    return Array.isArray(holes) ? holes[entry.hole] : null
  }
  return null
}

function shiftNodeAt(points, index, dx, dy) {
  if (!Array.isArray(points) || !Number.isInteger(index)) return null
  const b = index * STRIDE
  if (b < 0 || b + STRIDE > points.length) return null
  const out = points.slice()
  out[b] += dx
  out[b + 1] += dy
  out[b + 3] += dx
  out[b + 4] += dy
  out[b + 5] += dx
  out[b + 6] += dy
  return out
}

function replacePoints(feature, kind, entry, nextPoints) {
  if (!nextPoints) return null
  if (kind === 'road' || kind === 'rail') return { ...feature, points: nextPoints }
  if (kind !== 'region') return null
  const next = { ...feature }
  if (entry.hole === undefined || entry.hole === null) {
    const pieces = Array.isArray(feature.pieces) ? feature.pieces.slice() : feature.pieces
    if (entry.ring === 0) next.points = nextPoints
    else if (Array.isArray(pieces)) pieces[entry.ring - 1] = nextPoints
    next.pieces = pieces
    return next
  }
  const holes = Array.isArray(feature.holes) ? feature.holes.slice() : []
  const list = Array.isArray(holes[entry.ring]) ? holes[entry.ring].slice() : []
  list[entry.hole] = nextPoints
  holes[entry.ring] = list
  next.holes = holes
  return next
}

/**
 * 平移选中的节点（子级拖动）。条目形状同 `l4-hit/selection` 的节点条目：
 * `{kind, id, node, ring?, hole?}`；共享节点组由调用方展开后一起传进来。
 *
 * 同一条路上的多个节点会**累积**到同一次替换（不会互相覆盖）。
 *
 * @param {object} project
 * @param {object[]} entries 节点条目（可含共享组）
 * @param {number} dx @param {number} dy
 * @returns {object}
 */
export function moveNodes(project, entries, dx, dy) {
  if (!project || (!dx && !dy) || !Array.isArray(entries) || !entries.length) return project

  /** id → {kind, updates:[entry]}（保持首次出现顺序；同节点重复列出只搬一次） */
  const byFeature = new Map()
  const seen = new Set()
  for (const entry of entries) {
    if (!entry || !entry.id || !Number.isInteger(entry.node)) continue
    const address = `${entry.kind}:${entry.id}:${entry.ring ?? ''}:${entry.hole ?? ''}:${entry.node}`
    if (seen.has(address)) continue
    seen.add(address)
    const key = `${entry.kind}:${entry.id}`
    let bucket = byFeature.get(key)
    if (!bucket) byFeature.set(key, (bucket = { kind: entry.kind, id: entry.id, updates: [] }))
    bucket.updates.push(entry)
  }
  if (!byFeature.size) return project

  const arrays = {
    road: project.roads,
    rail: project.rails,
    region: project.regions,
  }
  let changed = false
  const nextArrays = { ...arrays }

  for (const bucket of byFeature.values()) {
    // 注意：读 nextArrays 而不是 arrays —— 同一数组里多条要素要**累积**修改
    const list = nextArrays[bucket.kind]
    if (!Array.isArray(list)) continue
    const index = list.findIndex((feature) => feature && feature.id === bucket.id)
    if (index < 0) continue
    if (list[index].locked === true) continue

    let working = list[index]
    let touched = false
    for (const entry of bucket.updates) {
      const points = targetPointsOf(working, bucket.kind, entry)
      if (!Array.isArray(points)) continue
      const shifted = shiftNodeAt(points, entry.node, dx, dy)
      if (!shifted) continue
      const replaced = replacePoints(working, bucket.kind, entry, shifted)
      if (!replaced) continue
      working = replaced
      touched = true
    }
    if (!touched) continue

    const nextList = list.slice()
    nextList[index] = working
    nextArrays[bucket.kind] = nextList
    changed = true
  }

  if (!changed) return project
  return { ...project, roads: nextArrays.road, rails: nextArrays.rail, regions: nextArrays.region }
}

/* ============================================================
 * 移动线段（2026-12-04 验收：段拖动只搬这一段 + 它两端的点）
 * ============================================================ */

/**
 * 平移选中的**线段**：只有这一段（以及它的两个端点）走，相邻段被拉长/压短。
 *
 * 几何口径（B1 修订）：
 * - 节点位置：被选中段的两个端点都跟着走（`-` 连着左右两个 `。`）；
 * - 把手：把手是**段自己的**控制点 —— `节点 k` 的 `out` 属于段 `k`，`in` 属于段 `k-1`，
 *   所以只搬"属于被选段"的那一侧，另一侧不动 → 相邻段自然变成 `/` 和 `\`；
 * - 同一节点被两个相邻选中段共用时，位置只搬一次（位移相同）；
 * - 闭合路的最后一段是 `n-1 → 0`；
 * - **E-5**：地块的"环上的边"同一条口径（`kind:'region'` + `ring` / `hole`；环恒闭合）。
 *
 * @param {object} project
 * @param {Array<{id:string, segment:number, kind?:string, ring?:number, hole?:number|null}>} items
 * @param {number} dx @param {number} dy
 */
export function moveSegments(project, items, dx, dy) {
  if (!project || (!dx && !dy) || !Array.isArray(items) || !items.length) return project
  const roadItems = items.filter((item) => item && item.kind !== 'region')
  const regionItems = items.filter((item) => item && item.kind === 'region')
  let next = project
  if (roadItems.length) next = moveRoadSegments(next, roadItems, dx, dy)
  if (regionItems.length) next = moveRegionSegments(next, regionItems, dx, dy)
  return next
}

/** 一条路上的若干段（闭合路的最后一段是 `n-1 → 0`） */
function moveRoadSegments(project, items, dx, dy) {
  const byRoad = new Map()
  for (const item of items) {
    if (!item || !item.id || !Number.isInteger(item.segment)) continue
    if (!byRoad.has(item.id)) byRoad.set(item.id, new Set())
    byRoad.get(item.id).add(item.segment)
  }
  if (!byRoad.size) return project

  let changed = false
  const roads = (project.roads ?? []).map((road) => {
    if (!road || road.locked === true || !Array.isArray(road.points)) return road
    const wanted = byRoad.get(road.id)
    if (!wanted) return road
    const n = Math.floor(road.points.length / STRIDE)
    if (n < 2) return road
    const last = road.closed ? n - 1 : n - 2
    const segments = [...wanted].filter((s) => Number.isInteger(s) && s >= 0 && s <= last)
    if (!segments.length) return road
    const out = shiftRingSegments(road.points, segments, n, dx, dy)
    changed = true
    return { ...road, points: out }
  })
  return changed ? { ...project, roads } : project
}

/** 地块的环上若干段（环恒闭合，`seg` 与节点下标同域） */
function moveRegionSegments(project, items, dx, dy) {
  const byRing = new Map()
  for (const item of items) {
    if (!item || !item.id || !Number.isInteger(item.segment)) continue
    const key = `${item.id}|${item.ring ?? 0}|${item.hole ?? ''}`
    let bucket = byRing.get(key)
    if (!bucket) byRing.set(key, (bucket = { id: item.id, ring: item.ring ?? 0, hole: item.hole ?? null, segs: new Set() }))
    bucket.segs.add(item.segment)
  }
  if (!byRing.size) return project

  let changed = false
  const regions = (project.regions ?? []).map((region) => {
    if (!region || region.locked === true) return region
    let working = region
    for (const bucket of byRing.values()) {
      if (bucket.id !== region.id) continue
      const points = targetPointsOf(working, 'region', bucket)
      if (!Array.isArray(points)) continue
      const n = Math.floor(points.length / STRIDE)
      if (n < 3) continue
      const segments = [...bucket.segs].filter((s) => Number.isInteger(s) && s >= 0 && s < n)
      if (!segments.length) continue
      const moved = shiftRingSegments(points, segments, n, dx, dy)
      const replaced = replacePoints(working, 'region', bucket, moved)
      if (!replaced) continue
      working = replaced
      changed = true
    }
    return working
  })
  return changed ? { ...project, regions } : project
}

/**
 * 段位移的公共算术：被选段的两个端点走，只有"属于被选段"的那侧把手跟走。
 * @param {number[]} points stride 7
 * @param {number[]} segments 段下标（环 / 闭合路：`s → (s+1) % n`）
 * @param {number} n 节点数
 */
function shiftRingSegments(points, segments, n, dx, dy) {
  const picked = new Set(segments)
  const out = points.slice()
  const movedNodes = new Set()
  for (const s of picked) {
    movedNodes.add(s % n)
    movedNodes.add((s + 1) % n)
  }
  for (const k of movedNodes) {
    const b = k * STRIDE
    out[b] += dx
    out[b + 1] += dy
    if (picked.has((k - 1 + n) % n)) {
      out[b + 3] += dx
      out[b + 4] += dy
    }
    if (picked.has(k)) {
      out[b + 5] += dx
      out[b + 6] += dy
    }
  }
  return out
}

/**
 * @param {Array<{id:string, segment:number}>} items @param {number} dx @param {number} dy
 */
export function moveSegmentsCommand(items, dx, dy) {
  return {
    id: 'common.move-segments',
    label: `移动 ${items?.length ?? 0} 段`,
    apply: (project) => moveSegments(project, items, dx, dy),
  }
}

/* ============================================================
 * 删除
 * ============================================================ */

/**
 * 删除要素（§10.0 的 Shift+Del：整条要素，无视粒度）。
 * 不做引用清理（D12：attach 指向已删的路时按"无 attach"处理）。
 * @param {object} project @param {Iterable<string>} ids
 * @returns {object}
 */
export function deleteFeatures(project, ids) {
  const drop = new Set(ids ?? [])
  if (!project || !drop.size) return project
  let changed = false
  const filterList = (list) => {
    if (!Array.isArray(list)) return list
    const hit = list.some((feature) => feature && drop.has(feature.id))
    if (!hit) return list // 没命中就保留原数组（结构共享）
    changed = true
    return list.filter((feature) => !(feature && drop.has(feature.id)))
  }
  const next = {
    ...project,
    roads: filterList(project.roads),
    regions: filterList(project.regions),
    rails: filterList(project.rails),
    pois: filterList(project.pois),
    texts: filterList(project.texts),
    basemaps: filterList(project.basemaps),
  }
  return changed ? next : project
}

/* ============================================================
 * 命令对象（给 store.dispatch 用）
 * ============================================================ */

/**
 * @param {string[]} ids @param {number} dx @param {number} dy
 * @returns {{id:string, label:string, apply:(project:object)=>object}}
 */
export function moveFeaturesCommand(ids, dx, dy) {
  return { id: 'common.move', label: `移动 ${ids?.length ?? 0} 个要素`, apply: (project) => moveFeatures(project, ids, dx, dy) }
}

/**
 * @param {object[]} entries 节点条目 @param {number} dx @param {number} dy
 */
export function moveNodesCommand(entries, dx, dy) {
  return { id: 'common.move-nodes', label: `移动 ${entries?.length ?? 0} 个节点`, apply: (project) => moveNodes(project, entries, dx, dy) }
}

/**
 * @param {string[]} ids
 */
export function deleteFeaturesCommand(ids) {
  return { id: 'common.delete', label: `删除 ${ids?.length ?? 0} 个要素`, apply: (project) => deleteFeatures(project, ids) }
}
