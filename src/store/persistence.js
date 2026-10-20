/**
 * 数据持久化（第 12 步先行实施，配合编辑功能）
 *
 *   - localStorage 草稿：每次变更后自动保存，启动时自动恢复
 *   - 导出/导入 JSON 存档文件
 */

import { normalizePoints, nodeCount, normalizeNodeStyles, STRIDE } from '../models/nodes.js'
import { REGION_TYPES, REGION_TYPE_Z, darken } from '../models/regionPresets.js'
import { resolveRegionPreset } from '../models/landUsePresets.js'
import { cleanName } from '../models/mapData.js'
import { RAIL_PRESETS } from '../models/railPresets.js'
import { POI_ICONS, getPoiIcon, getPoiIconColor } from '../models/poiPresets.js'
import { isHexColor } from '../models/scaleUtils.js'

const DRAFT_KEY = 'cities-map-editor:draft'

/** 校验存档结构，避免脏数据进入渲染层 */
export function validateMap(m) {
  return !!(
    m &&
    typeof m === 'object' &&
    m.version >= 1 &&
    Array.isArray(m.roads) &&
    Array.isArray(m.regions) &&
    Array.isArray(m.rails) &&
    Array.isArray(m.pois)
  )
}

export function saveDraft(map) {
  try {
    localStorage.setItem(DRAFT_KEY, JSON.stringify(map))
  } catch {
    /* 存储不可用（隐私模式等）时静默失败 */
  }
}

export function loadDraft() {
  try {
    const raw = localStorage.getItem(DRAFT_KEY)
    if (!raw) return null
    const m = JSON.parse(raw)
    return normalizeMap(m)
  } catch {
    return null
  }
}

/** 载入后统一迁移旧版节点数据（stride 3 -> 5）、旧样式字段（color -> fill），并校验结构 */
export function normalizeMap(m) {
  if (!validateMap(m)) return null
  if (!Array.isArray(m.styles)) m.styles = []
  if (!m.crs || typeof m.crs !== 'object' || !(Number(m.crs.scale) > 0)) {
    m.crs = { type: 'local', scale: 1 } // 单位缺省：1 世界单位 = 1km
  } else {
    m.crs.scale = Number(m.crs.scale)
  }
  if (typeof m.background !== 'string' || !m.background) m.background = 'transparent'
  // 底图（第 11 步，多图）：旧单图字段 basemap 迁移为 basemaps 数组；每项补默认字段
  if (!Array.isArray(m.basemaps)) {
    m.basemaps = m.basemap && typeof m.basemap === 'object' && m.basemap.src ? [m.basemap] : []
  }
  delete m.basemap
  for (const b of m.basemaps) {
    b.x = Number(b.x) || 0
    b.y = Number(b.y) || 0
    b.worldWidth = Number(b.worldWidth) || 0
    b.worldHeight = Number(b.worldHeight) || 0
    b.rotation = Number(b.rotation) || 0
    b.visible = b.visible !== false
    b.opacity = b.opacity == null ? 1 : Math.min(1, Math.max(0.05, Number(b.opacity) || 1))
  }
  // 对象 id 去重（修复历史 bug：setMap 曾清零 id 计数，载入后新对象复用 road_1… 与存档重复 id，
  // 引发"选择/移动命中记录里第一条同名路、依次偏移"的连环错误）——重复 id 重编为后续编号。
  const seenIds = new Set()
  const dedupeIds = (arr, prefix) => {
    let next = 0
    for (const o of arr || []) {
      const m = o && typeof o.id === 'string' ? /_(\d+)$/.exec(o.id) : null
      if (m) next = Math.max(next, Number(m[1]))
    }
    for (const o of arr || []) {
      if (!o || !o.id) continue
      if (seenIds.has(o.id)) {
        next += 1
        o.id = `${prefix}_${next}`
      }
      seenIds.add(o.id)
    }
  }
  dedupeIds(m.roads, 'road')
  dedupeIds(m.regions, 'region')
  dedupeIds(m.rails, 'rail')
  dedupeIds(m.pois, 'poi')
  dedupeIds(m.basemaps, 'bm')
  dedupeIds(m.poiIcons, 'picon')
  for (const r of m.roads) {
    // 旧样式字段迁移：color -> fill、outlineColor -> stroke
    if (r.fill == null && r.color != null) r.fill = r.color
    if (r.stroke == null && r.outlineColor != null) r.stroke = r.outlineColor
    delete r.color
    delete r.outlineColor
    r.points = normalizePoints(r.points)
    r.closed = !!r.closed
    r.nodeStyles = normalizeNodeStyles(r.nodeStyles, nodeCount(r.points))
    // 旧版 Z 数据迁移：旧"道路级 Z 编辑"只改 road.z 不改节点 z（节点 z 保持默认 0）。
    // 段级渲染排序按节点 z——若节点 z 全为 0 而 road.z 非 0，同步节点 z 为 road.z，
    // 使旧存档的整条路抬升（含负 Z）立即生效。
    const rz = r.z ?? 0
    if (rz !== 0) {
      const allZero = (() => {
        for (let k = 2; k < r.points.length; k += STRIDE) if (r.points[k] !== 0) return false
        return r.points.length > 0
      })()
      if (allZero) {
        for (let k = 2; k < r.points.length; k += STRIDE) r.points[k] = rz
      }
    }
    // 可见性/锁定/名称（第 19 步）：缺省补全（旧存档零迁移），name 空 = 未编辑
    r.visible = r.visible !== false
    r.locked = r.locked === true
    r.name = cleanName(r.name)
  }
  for (const r of m.regions) {
    // 区域语义（用户确认）：类型级共享 Z（陆地 -3 < 绿地 -2 < 水域 -1），无逐块 Z；
    // fill/stroke/opacity 缺省补默认；节点 z 同步类型 z。
    // 特殊用地（第 19 步）：preset 缺省 = type；z/fill/stroke 以 **preset 表**为准（旧档按 type 回退）。
    r.points = normalizePoints(r.points)
    if (!REGION_TYPES[r.type]) r.type = 'land'
    const spec = resolveRegionPreset(r.preset, r.type)
    r.preset = spec.id
    r.z = spec.z
    r.fill = r.fill ?? spec.fill
    r.stroke = r.stroke ?? spec.stroke ?? darken(spec.fill, 0.15)
    r.opacity = r.opacity == null ? 1 : r.opacity
    r.closed = true
    r.visible = r.visible !== false
    r.locked = r.locked === true
    r.name = cleanName(r.name)
    // 多块（第 21 步：合并后的区域可能含多块）——每块都归一化；空块剔除
    if (Array.isArray(r.pieces)) {
      r.pieces = r.pieces
        .filter((p) => Array.isArray(p))
        .map((p) => normalizePoints(p))
        .filter((p) => nodeCount(p) >= 3)
      for (const piece of r.pieces) {
        for (let k = 2; k < piece.length; k += STRIDE) piece[k] = spec.z
      }
      if (!r.pieces.length) delete r.pieces
    } else {
      delete r.pieces
    }
    // 洞（第 22 步：轮廓擦除在区域内部挖出的洞）——与 pieces 对齐：
    // holes[0] = 主块（points）的洞，holes[i] = pieces[i-1] 的洞；每项是洞环数组。
    if (Array.isArray(r.holes)) {
      const aligned = r.holes.length > 0 && Array.isArray(r.holes[0])
      const flat = (h) =>
        (Array.isArray(h) ? h : [])
          .filter((x) => Array.isArray(x))
          .map((x) => normalizePoints(x))
          .filter((x) => nodeCount(x) >= 3)
      const rawList = aligned ? r.holes : r.holes.length ? [r.holes] : []
      const cleaned = rawList.map(flat)
      for (const hs of cleaned) for (const h of hs) for (let k = 2; k < h.length; k += STRIDE) h[k] = spec.z
      // 与块数对齐（多余的洞丢弃：对应的块已不存在）
      const pieceCount = 1 + (Array.isArray(r.pieces) ? r.pieces.length : 0)
      const kept = cleaned.slice(0, pieceCount)
      while (kept.length < pieceCount) kept.push([])
      if (kept.some((hs) => hs.length)) r.holes = kept
      else delete r.holes
    } else {
      delete r.holes
    }
    for (let k = 2; k < r.points.length; k += STRIDE) r.points[k] = spec.z
  }
  for (const r of m.rails) {
    // 铁路默认值：preset/width/fill/stroke/dashed 缺省补全；节点 z 同步 rail.z（Z 与道路同空间，逐条可调）
    r.points = normalizePoints(r.points)
    if (!RAIL_PRESETS[r.preset]) r.preset = 'rail'
    const p = RAIL_PRESETS[r.preset]
    r.width = r.width ?? p.width
    r.fill = r.fill ?? p.fill
    r.stroke = r.stroke ?? p.stroke
    r.dashed = r.dashed ?? p.dashed
    r.closed = !!r.closed
    r.visible = r.visible !== false
    r.locked = r.locked === true
    r.name = cleanName(r.name)
    const rz = r.z ?? 0
    for (let k = 2; k < r.points.length; k += STRIDE) r.points[k] = rz
  }
  // 自定义 POI 图标（第 11 步）：校验结构（id/name/svg 字符串），剔除无效项
  if (!Array.isArray(m.poiIcons)) m.poiIcons = []
  m.poiIcons = m.poiIcons.filter((c) => c && typeof c === 'object' && typeof c.svg === 'string' && c.svg.trim())
  for (const c of m.poiIcons) {
    if (typeof c.name !== 'string' || !c.name.trim()) c.name = '图标'
    if (typeof c.id !== 'string' || !c.id) c.id = 'picon_x'
  }
  // POI（第 11 步，水滴图钉）：x/y 数字、icon 解析（内置合法 / custom 引用存在 / 否则回退默认）、
  // label/color 缺省补全；旧格式 icon 为完整 SVG 字符串时迁移为 custom 引用
  const customIds = new Set((m.poiIcons || []).map((c) => c.id))
  let piconNext = 0
  for (const c of m.poiIcons) {
    const mm = /_(\d+)$/.exec(c.id || '')
    if (mm) piconNext = Math.max(piconNext, Number(mm[1]))
  }
  for (const p of m.pois) {
    p.x = Number(p.x) || 0
    p.y = Number(p.y) || 0
    let icon = p.icon
    if (typeof icon !== 'string' || !icon) {
      icon = 'default'
    } else if (!POI_ICONS[icon] && !(icon.startsWith('custom:') && customIds.has(icon.slice(7)))) {
      if (/<svg/i.test(icon)) {
        // 旧格式：icon 直接存 SVG 字符串 -> 迁移为 poiIcons 引用（编号接续现有最大）
        piconNext += 1
        const cid = `picon_${piconNext}`
        m.poiIcons.push({ id: cid, name: p.label || '图标', svg: icon })
        customIds.add(cid)
        icon = `custom:${cid}`
      } else {
        icon = 'default'
      }
    }
    p.icon = icon
    const preset = getPoiIcon(icon.startsWith('custom:') ? 'default' : icon)
    const customName = icon.startsWith('custom:') ? m.poiIcons.find((c) => c.id === icon.slice(7))?.name : null
    p.label = typeof p.label === 'string' && p.label.trim() ? p.label : customName || preset.name
    p.color = isHexColor(p.color) ? p.color : getPoiIconColor(icon)
    // 不随缩放变化（per-POI 属性）：缺省 false（旧存档自动补齐）
    p.fixed = p.fixed === true
    // 用户是否编辑过名称（第 19 步）：旧档无此字段时按"label 与默认名不同"推断
    p.labelCustom = p.labelCustom === true || (p.labelCustom !== false && p.label !== (customName || preset.name))
    p.visible = p.visible !== false
    p.locked = p.locked === true
  }
  // 纯净文字注记（第 19 步）：texts 缺省空数组；逐项补默认 + 剔除空文本
  if (!Array.isArray(m.texts)) m.texts = []
  m.texts = m.texts.filter((t) => t && typeof t === 'object' && typeof t.text === 'string' && t.text.trim())
  for (const t of m.texts) {
    t.x = Number(t.x) || 0
    t.y = Number(t.y) || 0
    t.text = String(t.text).trim()
    t.size = Number(t.size) > 0 ? Number(t.size) : 28
    t.color = isHexColor(t.color) ? t.color : '#3C4658'
    t.stroke = typeof t.stroke === 'string' ? t.stroke : '#FFFFFF'
    t.rotation = Number(t.rotation) || 0
    t.align = ['left', 'center', 'right'].includes(t.align) ? t.align : 'center'
    t.visible = t.visible !== false
    t.locked = t.locked === true
  }
  return m
}

export function clearDraft() {  try {
    localStorage.removeItem(DRAFT_KEY)
  } catch {
    /* 忽略 */
  }
}

/** 下载 JSON 存档 */
export function downloadMap(map, name = 'cities-map.json') {
  const blob = new Blob([JSON.stringify(map, null, 2)], {
    type: 'application/json',
  })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  URL.revokeObjectURL(url)
}

/** 读取并校验存档文件，成功回调 map，失败回调 error */
export function openMapFile(file, onSuccess, onError) {
  file
    .text()
    .then((text) => {
      const m = normalizeMap(JSON.parse(text))
      if (!m) throw new Error('存档格式无效')
      onSuccess(m)
    })
    .catch((err) => onError && onError(err))
}
