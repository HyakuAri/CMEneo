/**
 * 应用内剪贴板：复制/剪切/粘贴（第 13 步）
 *
 * id 纪律（用户确认）：粘贴/切出的克隆必须全新 id（id 相同会造成选择/渲染错乱），
 * 仅保留参数（几何/样式/z/标签/图标等）。共享节点（坐标重合）随整体偏移保持重合——
 * 克隆道路一起偏移后仍共享（坐标重合语义保留，非 id 关联）。
 *
 * v1 仅应用内剪贴板（无系统剪贴板权限/焦点依赖）。
 */
import { nodeCount, roundCoord, STRIDE } from '../models/nodes.js'

let clipboard = null // { roads: [], regions: [], rails: [], pois: [] }（深克隆）

export function hasClipboard() {
  return clipboard != null
}

export function getClipboard() {
  return clipboard
}

export function clearClipboard() {
  clipboard = null
}

/** 是否有可复制/剪切的选择（轻量判断，供按钮禁用态） */
export function hasSelection(selectTool) {
  return !!(
    (selectTool?.multiRoads && selectTool.multiRoads.size > 0) ||
    (selectTool?.multiSegs && selectTool.multiSegs.size > 0) ||
    selectTool?.selectedId ||
    (selectTool?.multiPois && selectTool.multiPois.size > 0) ||
    selectTool?.poiSel?.id ||
    selectTool?.regionSel?.id ||
    selectTool?.railSel?.id
  )
}

function cloneObjArr(arr, deepPoints) {
  return arr.map((o) => {
    const c = { ...o }
    if (deepPoints && Array.isArray(o.points)) c.points = o.points.slice()
    if (deepPoints && Array.isArray(o.nodeStyles)) {
      c.nodeStyles = o.nodeStyles.map((s) => (s && typeof s === 'object' ? { ...s } : null))
    }
    return c
  })
}

/**
 * 收集当前选择（节点/线段级选择复制整条路；多选/单选/混合集均可）。
 * ★ 多选线段（框选产物）：复制其所属的全部道路（与"线段级选择复制整条路"语义一致——
 *   修复"多条线路框选后复制只复制 id 最小的一条"）。
 * 返回深克隆或 null（空选择）。
 */
export function collectSelection(selectTool, store) {
  const out = { roads: [], regions: [], rails: [], pois: [] }
  if (selectTool.multiSegs && selectTool.multiSegs.size > 0) {
    // 多选线段 -> 所属整条路
    for (const rid of selectTool.multiSegs.keys()) {
      const r = store.getRoad(rid)
      if (r) out.roads.push(r)
    }
  } else if (selectTool.multiRoads && selectTool.multiRoads.size > 0) {
    for (const id of selectTool.multiRoads) {
      const r = store.getRoad(id)
      if (r) out.roads.push(r)
    }
  } else if (selectTool.selectedId) {
    const r = store.getRoad(selectTool.selectedId)
    if (r) out.roads.push(r)
  }
  if (selectTool.regionSel && selectTool.regionSel.id) {
    const r = store.getRegion(selectTool.regionSel.id)
    if (r) out.regions.push(r)
  }
  if (selectTool.railSel && selectTool.railSel.id) {
    const r = store.getRail(selectTool.railSel.id)
    if (r) out.rails.push(r)
  }
  if (selectTool.multiPois && selectTool.multiPois.size > 0) {
    for (const id of selectTool.multiPois) {
      const p = store.getPoi(id)
      if (p) out.pois.push(p)
    }
  } else if (selectTool.poiSel && selectTool.poiSel.id) {
    const p = store.getPoi(selectTool.poiSel.id)
    if (p) out.pois.push(p)
  }
  if (!out.roads.length && !out.regions.length && !out.rails.length && !out.pois.length) return null
  return {
    roads: cloneObjArr(out.roads, true),
    regions: cloneObjArr(out.regions, true),
    rails: cloneObjArr(out.rails, true),
    pois: cloneObjArr(out.pois, false),
  }
}

/** 复制到内部剪贴板；返回收集结果或 null */
export function copySelection(selectTool, store) {
  const c = collectSelection(selectTool, store)
  if (c) clipboard = c
  return c
}

/**
 * 剪切 = 复制 + 删除同类对象（混合集全删，语义明确）。
 * 事务由调用方（main.js）包裹。
 */
export function cutSelection(selectTool, store) {
  const c = copySelection(selectTool, store)
  if (!c) return null
  for (const r of c.roads) store.removeRoad(r.id)
  for (const r of c.regions) store.removeRegion(r.id)
  for (const r of c.rails) store.removeRail(r.id)
  for (const p of c.pois) store.removePoi(p.id)
  return c
}

/** 区域的全部块（第 21 步：合并后的区域可能含多块） */
function regionPiecesOf(r) {
  const out = [r.points]
  if (Array.isArray(r.pieces)) for (const p of r.pieces) if (Array.isArray(p) && p.length >= 21) out.push(p)
  return out
}

/** 与块对齐的洞环（第 22 步）：holes[0] = 主块的洞；兼容平铺形态 */
function regionHolesOf(r) {
  const raw = Array.isArray(r.holes) ? r.holes : []
  const aligned = raw.length > 0 && Array.isArray(raw[0])
  const n = regionPiecesOf(r).length
  const out = []
  for (let i = 0; i < n; i++) {
    const entry = aligned ? raw[i] : i === 0 ? raw : []
    if (!Array.isArray(entry)) {
      out.push([])
      continue
    }
    if (entry.length && typeof entry[0] === 'number') out.push([entry])
    else out.push(entry.filter((h) => Array.isArray(h) && h.length >= 21))
  }
  return out
}

function translatePoints(pts, ox, oy) {
  const n = nodeCount(pts)
  const out = pts.slice()
  for (let i = 0; i < n; i++) {
    const k = i * STRIDE
    out[k] = roundCoord(out[k] + ox)
    out[k + 1] = roundCoord(out[k + 1] + oy)
    out[k + 3] = roundCoord(out[k + 3] + ox)
    out[k + 4] = roundCoord(out[k + 4] + oy)
    out[k + 5] = roundCoord(out[k + 5] + ox)
    out[k + 6] = roundCoord(out[k + 6] + oy)
  }
  return out
}

/**
 * 粘贴：克隆全部换新 id（store.nextId），参数原样保留，整体平移到目标点（鼠标位置）。
 * 平移基准 = 剪贴板内容包围盒中心 -> 目标点（单个 POI 即尖端落在鼠标处；单条路中心落在鼠标处）。
 * 事务由调用方（main.js）包裹；返回 { roads, regions, rails, pois }（新对象数组，供选中高亮）。
 */
export function pasteClipboard(store, camera, target = null) {
  if (!clipboard) return null
  // 源包围盒中心
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  const acc = (x, y) => {
    if (x < minX) minX = x
    if (y < minY) minY = y
    if (x > maxX) maxX = x
    if (y > maxY) maxY = y
  }
  for (const r of clipboard.roads) {
    const n = nodeCount(r.points)
    for (let i = 0; i < n; i++) acc(r.points[i * STRIDE], r.points[i * STRIDE + 1])
  }
  for (const r of clipboard.regions) {
    // 多块区域（第 21 步）：所有块都要参与包围盒（否则粘贴位置会偏）
    for (const raw of regionPiecesOf(r)) {
      const n = nodeCount(raw)
      for (let i = 0; i < n; i++) acc(raw[i * STRIDE], raw[i * STRIDE + 1])
    }
  }
  for (const r of clipboard.rails) {
    const n = nodeCount(r.points)
    for (let i = 0; i < n; i++) acc(r.points[i * STRIDE], r.points[i * STRIDE + 1])
  }
  for (const p of clipboard.pois) acc(p.x, p.y)
  let dx = 60 / camera.scale
  let dy = 60 / camera.scale
  if (Number.isFinite(minX) && Number.isFinite(maxX) && target) {
    // 内容中心 -> 鼠标目标点
    const cx = (minX + maxX) / 2
    const cy = (minY + maxY) / 2
    dx = target.x - cx
    dy = target.y - cy
  }
  const results = { roads: [], regions: [], rails: [], pois: [] }
  for (const r of clipboard.roads) {
    const { id: _oldId, ...rest } = r
    const nr = store.addRoad({
      ...rest,
      points: translatePoints(r.points, dx, dy),
      nodeStyles: r.nodeStyles
        ? r.nodeStyles.map((s) => (s && typeof s === 'object' ? { ...s } : null))
        : [],
    })
    results.roads.push(nr)
  }
  for (const r of clipboard.regions) {
    const { id: _oldId, ...rest } = r
    // 多块区域：每块一起平移（保持合并后的形状）；洞（第 22 步）一起平移
    const pieces = regionPiecesOf(r)
    const holes = regionHolesOf(r)
    const nextHoles = holes.map((hs) => hs.map((h) => translatePoints(h, dx, dy)))
    const nr = store.addRegion({
      ...rest,
      points: translatePoints(pieces[0], dx, dy),
      pieces: pieces.slice(1).map((p) => translatePoints(p, dx, dy)),
      holes: nextHoles,
    })
    results.regions.push(nr)
  }
  for (const r of clipboard.rails) {
    const { id: _oldId, ...rest } = r
    const nr = store.addRail({ ...rest, points: translatePoints(r.points, dx, dy) })
    results.rails.push(nr)
  }
  for (const p of clipboard.pois) {
    const { id: _oldId, ...rest } = p
    const np = store.addPoi({ ...rest, x: roundCoord(p.x + dx), y: roundCoord(p.y + dy) })
    results.pois.push(np)
  }
  return results
}
