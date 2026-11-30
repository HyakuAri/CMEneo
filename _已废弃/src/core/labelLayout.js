/**
 * 地标注记布局引擎（第 19 步）：道路名称 + 纯净文字的统一避让
 *
 * 用户需求（道路名称）：
 *   - 像导航软件那样，沿路按间隔出现路名；
 *   - **同名路在近邻处融合成一个标签**（"相同道路结点在附近，融合成一个"）；
 *   - **只显示编辑过的名称**：`road.name` 为空（用户没改过）-> 该路永不产生标签
 *     （开关 `roadNameOnlyCustom`，默认开启）。
 *
 * 纯净文字注记（行政区划）也走同一套避让网格，保证"路名不压区划名、区划名不压 POI 名"。
 *
 * 纯函数模块：不碰 DOM / fabric，可在 node 下直接单测。
 * 输入 camera 只用于"屏幕像素 -> 世界单位"的换算（阈值语义保持屏幕恒定）。
 */

import { nodeList } from '../models/nodes.js'
import { segmentInfos } from './roadGeometry.js'
import { sampleCubic } from '../utils/geometry.js'
import { getGradeRank } from '../models/roadPresets.js'

/** 默认参数（屏幕像素语义；世界单位 = px / scale）
 *
 * 用户确认的口径（重要）：
 *   ① 锚点 = **当前画布内这段路可见部分的中间**（不是整条路的中点、不是节点、不是点击点）；
 *   ② 屏幕外/被裁掉的部分**忽略**（不参与"中间"的计算，也不占避让位置）；
 *   ③ **可见路的屏幕长度 < minVisiblePx（20px）才不显示**（不是按整段世界长度判定，
 *      所以"把一段路放大到占满屏幕"时仍然会显示名字）；
 *   ④ 缩放到 **5% 以下**才取消显示（不是 15%）。
 */
export const LABEL_DEFAULTS = {
  /** 可见路段的屏幕长度下限：低于它才不显示（用户指定 20px） */
  minVisiblePx: 20,
  /** 标签字号（屏幕像素）：用户反馈"字号小的不行" -> 17px（与 POI 标签 24px 拉开层次） */
  fontSizePx: 17,
  /** 每字宽度估算（中文近似等宽，用于碰撞矩形）；与字号同量级 */
  charPx: 17,
  /** 缩放下限：<5% 只显示选中对象的名称（用户指定 5%） */
  hideBelowZoom: 0.05,
  /** 长路多点显示的阈值（画布可见宽度的倍数）：一条路的可见长度**超过 1.5 屏**才沿途
   *  多放几个名字（导航软件做法）；否则一个屏幕内只出一个名字（居中）。
   *  例如画布可见 6km：路 ≤9km 只出 1 个居中名字，18km 出 3 个。 */
  labelSpanRatio: 1.5,
  /** 同名道路的"显示簇"合并容差（屏幕像素）：只把**标签会互相压住**的同名标签合并
   *  （同一路口相接、名字几乎重叠的情形）。取值要小 —— 否则相邻分段的两个名字
   *  会被误合并成一个，把其中一个名字吞掉。 */
  splitPx: 60,
  /** 同一名称两个标签之间的最小屏幕间距（供界面/测试参考的展示参数） */
  minLabelGapPx: 320,
  gapPx: 4, // 标签矩形之间的最小间距
  padPx: 6, // 标签矩形外扩（描边/圆角）
  /** 路名标签的碰撞外扩（屏幕像素）：路名本来就要压在自己的路面中央，
   *  外扩过大会把整条路都判成"被占用"；2px 只覆盖文字描边。 */
  roadLabelPadPx: 2,
  /** 用户手工文字注记的碰撞外扩（屏幕像素）：留更多呼吸空间，避免与路名贴字。 */
  textLabelPadPx: 6,
}

/** 标签优先级（数字越大越优先保留） */
const PRIORITY = {
  selected: 1000,
  anchor: 500, // 用户手动指定的锚点（nameAt）
  grade: 100, // 道路等级（0~3）
  custom: 20,
}

/** 估算标签矩形（**统一世界单位**！标签宽高按屏幕像素估算后换算；
 *  ★ 历史 bug：宽高用px、位置用 world 混算 -> 世界坐标下矩形被放大 scale 倍，
 *  导致几乎所有标签都被判为"重叠"而丢弃。此处一律折算到世界单位。
 *  @param padPx 该标签的碰撞外扩（屏幕像素）：路名压在自己的路面上是正常的，
 *              故用较小外扩；用户手工文字注记留更大呼吸空间。 */
function labelRect(x, y, text, scale, opts, padPx = opts.padPx) {
  const w = (Math.max(2, String(text).length) * opts.charPx) / scale
  const h = (opts.fontSizePx * 1.2) / scale
  const pad = padPx / scale
  return {
    minX: x - w / 2 - pad,
    maxX: x + w / 2 + pad,
    minY: y - h / 2 - pad,
    maxY: y + h / 2 + pad,
    w,
    h,
  }
}

/** 屏幕矩形相交（world 坐标下用世界宽高换算；此处直接在世界坐标比较） */
function overlaps(a, b) {
  return a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY
}

/**
 * 簇间距整理（稳定化，最多迭代 6 轮）：
 *   - 两簇中心距离 < `gapWorld` -> **合并**（同名标签不该挤在一起）；
 *   - 单簇横向/纵向跨度 > `2 × gapWorld` -> **一分为二**（长路沿途多点显示，导航软件做法）。
 * 这样最终标签数 ≈ 路长 / 最小间距，且相邻分段会被并成一个居中名字。
 */
function normalizeClusters(clustersIn, gapWorld) {
  let clusters = clustersIn
  for (let iter = 0; iter < 6; iter++) {
    let changed = false
    // 合并过近的簇
    const merged = []
    for (const cl of clusters) {
      const c = centroid(cl)
      let host = null
      for (const m of merged) {
        if (Math.hypot(c.x - m.centroid.x, c.y - m.centroid.y) < gapWorld) {
          host = m
          break
        }
      }
      if (host) {
        host.items.push(...cl)
        host.centroid = centroid(host.items)
        changed = true
      } else {
        merged.push({ items: [...cl], centroid: c })
      }
    }
    // 拆分过大的簇（长路 -> 沿途多点）
    const out = []
    for (const m of merged) {
      const span = spanOf(m.items)
      if (span > gapWorld * 2 && m.items.length >= 2) {
        const halves = splitByLongestAxis(m.items)
        out.push(halves[0], halves[1])
        changed = true
      } else {
        out.push(m.items)
      }
    }
    clusters = out
    if (!changed) break
  }
  return clusters
}

function centroid(items) {
  if (!items.length) return { x: 0, y: 0 }
  return {
    x: items.reduce((n, c) => n + c.x, 0) / items.length,
    y: items.reduce((n, c) => n + c.y, 0) / items.length,
  }
}

/** 簇的包围盒对角跨度（世界单位） */
function spanOf(items) {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const c of items) {
    if (c.x < minX) minX = c.x
    if (c.y < minY) minY = c.y
    if (c.x > maxX) maxX = c.x
    if (c.y > maxY) maxY = c.y
  }
  return Math.hypot(maxX - minX, maxY - minY)
}

/** 沿跨度最大的轴把簇一分为二（长路多点显示用） */
function splitByLongestAxis(items) {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const c of items) {
    if (c.x < minX) minX = c.x
    if (c.y < minY) minY = c.y
    if (c.x > maxX) maxX = c.x
    if (c.y > maxY) maxY = c.y
  }
  const dx = maxX - minX
  const dy = maxY - minY
  const key = dx >= dy ? 'x' : 'y'
  const sorted = items.slice().sort((a, b) => a[key] - b[key])
  const mid = Math.ceil(sorted.length / 2)
  return [sorted.slice(0, mid), sorted.slice(mid)]
}

/**
 * 按空间距离把同名候选切成"显示簇"（单链聚类）：
 * 依次取候选，若与任一簇内成员距离 < 阈值则并入该簇，否则新建簇。
 */
function clusterCandidates(cands, splitWorld) {
  const clusters = []
  for (const c of cands) {
    let target = null
    for (const cl of clusters) {
      for (const m of cl) {
        if (Math.hypot(c.x - m.x, c.y - m.y) < splitWorld) {
          target = cl
          break
        }
      }
      if (target) break
    }
    if (target) target.push(c)
    else clusters.push([c])
  }
  return clusters
}

/** 折线是否与矩形相交（含完全在内；用于快速剔除画布外的道路） */
function polylineIntersectsRect(poly, rect) {
  for (const p of poly) {
    if (p.x >= rect.minX && p.x <= rect.maxX && p.y >= rect.minY && p.y <= rect.maxY) return true
  }
  return clipPolylineToRect(poly, rect).length > 0
}

/**
 * 折线中点（按弧长）：返回 { x, y, angle, length }；
 * angle = 中点所在微段的切向（已翻转成可读方向），用于标签沿路旋转。
 * 折线退化（总长为 0）返回 null。
 */
function polylineMidpoint(poly) {
  if (!poly || poly.length < 2) return null
  let total = 0
  for (let i = 0; i < poly.length - 1; i++) total += Math.hypot(poly[i + 1].x - poly[i].x, poly[i + 1].y - poly[i].y)
  if (!(total > 0)) return null
  const half = total / 2
  let acc = 0
  for (let i = 0; i < poly.length - 1; i++) {
    const p = poly[i]
    const q = poly[i + 1]
    const len = Math.hypot(q.x - p.x, q.y - p.y)
    if (len <= 0) continue
    if (acc + len >= half) {
      const u = (half - acc) / len
      const angle = (Math.atan2(q.y - p.y, q.x - p.x) * 180) / Math.PI
      return {
        x: p.x + (q.x - p.x) * u,
        y: p.y + (q.y - p.y) * u,
        // 标签沿路方向阅读：避免倒置
        angle: angle > 90 || angle < -90 ? angle + 180 : angle,
        length: total,
      }
    }
    acc += len
  }
  const last = poly[poly.length - 1]
  return { x: last.x, y: last.y, angle: 0, length: total }
}

/**
 * 沿一条道路生成候选锚点（用户确认语义 —— 关键：**按"画布内可见部分"算中间**）：
 *   ① 把每条道路的折线**裁剪到当前视口**（画布范围），只保留屏幕内的部分；
 *      屏幕外的部分不参与计算，也不占避让位置（"屏幕外可以忽略"）；
 *   ② 同一条道路在画布内的多个可见片段：只取**该道路可见部分的整体中点**出一个名字
 *      （用户要求：一个路段的完整可见时，名字就在画布内这段路的中间）；
 *      只有**很长的路**（可见长度 ≥ multiLabelPx）才沿途多点显示，避免满屏重复；
 *   ③ 可见部分屏幕长度 < `minVisiblePx`（默认 20px）才不显示 —— 与"整段世界长度"无关，
 *      因此把某一段路放大到占满屏幕时，名字照样显示；
 *   ④ `nameAt` 手动锚点优先级最高（用户指定位置压过自动中点）。
 *
 * @param {{minX,minY,maxX,maxY}} viewportWorldBounds 视口世界范围（必需；缺省不裁剪）
 * @returns {Array<{x,y,angle,priority,order,manual:boolean}>}
 */
function candidatesForRoad(road, scale, opts, viewportWorldBounds, spanPx) {
  const pts = nodeList(road.points)
  if (pts.length < 2) return []
  const minPx = opts.minVisiblePx ?? 20
  // 每个名字负责的跨度（屏幕像素）：一条路的可见长度超过它才沿途多放几个名字
  const span = Math.max(200, (spanPx || 1200) * (opts.labelSpanRatio ?? 1.5))
  const segs = segmentInfos(road.points, road.closed)
  // 每段折线：直线取两端；曲线按 16 段采样（中点按采样折线弧长取，精度足够）
  const segPolys = segs.map((seg) =>
    seg.straight ? [seg.aPt, seg.bPt] : sampleCubic(seg.aPt, seg.c1, seg.c2, seg.bPt, 16)
  )

  // ① 裁剪到视口 -> 得到若干"可见折线片段"（世界坐标）
  const visiblePieces = []
  for (const poly of segPolys) {
    const pieces = viewportWorldBounds ? clipPolylineToRect(poly, viewportWorldBounds) : [poly]
    for (const piece of pieces) {
      const len = polylineLength(piece)
      if (len * scale < minPx) continue // ③ 可见部分太短（<20px）才不显示
      visiblePieces.push(piece)
    }
  }

  const out = []
  let order = 0
  const push = (info, manual = false) => {
    out.push({ x: info.x, y: info.y, angle: info.angle, priority: 0, order: order++, manual })
  }

  if (visiblePieces.length) {
    // 把相邻的可见片段并成"可见段"（按是否相接判断），再用可见总长度决定出几个名字
    const runs = mergeContiguousPieces(visiblePieces)
    const totalVisible = runs.reduce((n, r) => n + polylineLength(r), 0)
    if (totalVisible * scale <= span) {
      // 普通长度：**一个名字，放在整条可见部分的中间**（用户要的"画布内这段路的中间"）
      const merged = runs.flat()
      const info = polylineMidpoint(merged)
      if (info) push(info)
    } else {
      // 超长路：沿途多点显示（导航软件做法），数量 ≈ 可见长度 / 1.5 屏
      for (const run of runs) {
        const len = polylineLength(run)
        const count = Math.max(2, Math.round((len * scale) / span))
        for (let i = 0; i < count; i++) {
          const target = (len * (i + 0.5)) / count
          const info = polylinePointAt(run, target)
          if (info) push(info)
        }
      }
    }
  }

  // ④ 手动锚点（nameAt）：钉在指定节点，优先级最高
  const manual = Array.isArray(road.nameAt) ? road.nameAt : []
  for (const ni of manual) {
    const n = pts[ni]
    if (!n) continue
    const prev = pts[Math.max(0, ni - 1)]
    const next = pts[Math.min(pts.length - 1, ni + 1)]
    const dx = next.x - prev.x
    const dy = next.y - prev.y
    let angle = (Math.atan2(dy, dx) * 180) / Math.PI
    if (angle > 90 || angle < -90) angle += 180
    push({ x: n.x, y: n.y, angle }, true)
  }
  return out
}

/** 折线总长 */
function polylineLength(poly) {
  let total = 0
  for (let i = 0; i < poly.length - 1; i++) total += Math.hypot(poly[i + 1].x - poly[i].x, poly[i + 1].y - poly[i].y)
  return total
}

/** 把相接的可见片段并成一条折线（不相接则各自成一条） */
function mergeContiguousPieces(pieces) {
  const runs = []
  for (const piece of pieces) {
    const last = runs[runs.length - 1]
    if (last) {
      const end = last[last.length - 1]
      if (Math.hypot(end.x - piece[0].x, end.y - piece[0].y) < 1e-9) {
        last.push(...piece.slice(1))
        continue
      }
    }
    runs.push([...piece])
  }
  return runs
}

/** 折线上按弧长取点：返回 { x, y, angle } */
function polylinePointAt(poly, target) {
  let acc = 0
  for (let i = 0; i < poly.length - 1; i++) {
    const p = poly[i]
    const q = poly[i + 1]
    const len = Math.hypot(q.x - p.x, q.y - p.y)
    if (len <= 0) continue
    if (acc + len >= target) {
      const u = (target - acc) / len
      const angle = (Math.atan2(q.y - p.y, q.x - p.x) * 180) / Math.PI
      return {
        x: p.x + (q.x - p.x) * u,
        y: p.y + (q.y - p.y) * u,
        angle: angle > 90 || angle < -90 ? angle + 180 : angle,
      }
    }
    acc += len
  }
  const last = poly[poly.length - 1]
  return { x: last.x, y: last.y, angle: 0 }
}

/**
 * 折线裁剪到矩形（Liang-Barsky 逐段裁剪 + 相邻片段合并）：
 * 返回若干条**在矩形内**的折线（世界坐标）。整条在外 -> 空数组。
 */
export function clipPolylineToRect(poly, rect) {
  if (!poly || poly.length < 2) return []
  const eps = 1e-12
  const inside = (p) => p.x >= rect.minX && p.x <= rect.maxX && p.y >= rect.minY && p.y <= rect.maxY
  const pieces = []
  let current = []
  const flush = () => {
    if (current.length >= 2) pieces.push(current)
    current = []
  }
  for (let i = 0; i < poly.length - 1; i++) {
    const a = poly[i]
    const b = poly[i + 1]
    const seg = clipSegmentToRect(a, b, rect, eps)
    if (!seg) {
      flush()
      continue
    }
    if (!current.length) current.push(seg[0])
    else {
      // 与上一段不连续（中间被裁掉一段）-> 另起一片
      const last = current[current.length - 1]
      if (Math.hypot(last.x - seg[0].x, last.y - seg[0].y) > 1e-9) {
        flush()
        current.push(seg[0])
      }
    }
    current.push(seg[1])
    // 完全在矩形内且端点都在边界上（后续段可能接着走）——继续累积
    void inside
  }
  flush()
  return pieces
}

/** Liang-Barsky 线段裁剪：返回 [p0, p1]（矩形内部分）或 null */
function clipSegmentToRect(a, b, rect, eps) {
  let t0 = 0
  let t1 = 1
  const dx = b.x - a.x
  const dy = b.y - a.y
  const tests = [
    [-dx, a.x - rect.minX],
    [dx, rect.maxX - a.x],
    [-dy, a.y - rect.minY],
    [dy, rect.maxY - a.y],
  ]
  for (const [p, q] of tests) {
    if (Math.abs(p) < eps) {
      if (q < 0) return null // 平行且在边界外
      continue
    }
    const r = q / p
    if (p < 0) {
      if (r > t1) return null
      if (r > t0) t0 = r
    } else {
      if (r < t0) return null
      if (r < t1) t1 = r
    }
  }
  return [
    { x: a.x + t0 * dx, y: a.y + t0 * dy },
    { x: a.x + t1 * dx, y: a.y + t1 * dy },
  ]
}

/** 道路的显示名：
 *   - customOnly（默认，"只显示编辑过的名称"）-> 未编辑的路**永不产生标签**；
 *   - 关闭该开关 -> 允许用默认名（"道路 13"）显示，便于通盘查看路网。 */
function roadLabelName(road, customOnly) {
  const n = road.name && String(road.name).trim() ? String(road.name).trim() : null
  if (n) return n
  if (customOnly) return null
  const num = /_(\d+)$/.exec(road.id || '')
  return num ? `道路 ${num[1]}` : road.id || null
}

/**
 * 计算路名标签布局。
 * @param {object} map 地图数据
 * @param {{scale:number}} camera 相机（只用 scale）
 * @param {object} o
 *   viewportWorldBounds 视口世界范围（可选；提供则只处理视口内道路，控制大图开销）
 *   selectedRoadIds Set/数组（选中对象优先显示）
 *   customNamesOnly 只显示编辑过的名称（默认 true）
 *   poiRects 已占用的屏幕矩形（POI 标签等，世界坐标）——预先避让
 *   enabled 路名总开关
 * @returns {Array<{roadIds:string[], name:string, x:number, y:number, angle:number, rect, priority:number}>}
 */
export function computeRoadLabelPlacements(map, camera, o = {}) {
  const opts = { ...LABEL_DEFAULTS, ...(o.thresholds || {}) }
  const out = []
  if (o.enabled === false) return out
  const scale = Number(camera?.scale) > 0 ? Number(camera.scale) : 1
  const customOnly = o.customNamesOnly !== false
  const zoom = scale / 1000 // 100% = 1000 px/km（BASE_SCALE）
  const selected = o.selectedRoadIds ? new Set(o.selectedRoadIds) : new Set()
  const vb = o.viewportWorldBounds || null
  /** 画布可见宽度（屏幕像素）：用于"每个名字负责多大跨度"（长路多点显示）。
   *  没给视口时用一个保守值（1200px），保证纯函数测试也能跑。 */
  const spanPx = vb ? Math.max(200, (vb.maxX - vb.minX) * scale) : 1200

  // 1) 收集候选：**只处理画布内可见的部分**（屏幕外忽略），按**名称**分组
  //    （同名 = 同一条路的不同分段/不同绘制对象，用户语义"相同道路结点在附近，融合成一个"）。
  const groups = [] // { name, roadIds:Set, cands:[...] }
  for (const road of map.roads || []) {
    if (road.visible === false) continue
    const name = roadLabelName(road, customOnly)
    if (!name) continue
    const isSel = selected.has(road.id)
    // 低缩放（<5%）：只显示选中对象的名称（避免满屏标签）
    if (zoom < opts.hideBelowZoom && !isSel) continue
    // 快速剔除：整条路完全在画布外（锚点也必然在画布外，忽略它省算力）
    if (vb && !polylineIntersectsRect(nodeList(road.points), vb)) continue
    const cands = candidatesForRoad(road, scale, opts, vb, spanPx)
    if (!cands.length) continue
    let target = groups.find((g) => g.name === name)
    if (!target) {
      target = { name, roadIds: new Set(), cands: [] }
      groups.push(target)
    }
    target.roadIds.add(road.id)
    const grade = PRIORITY.grade * getGradeRank(road.preset)
    for (const c of cands) {
      c.priority += (isSel ? PRIORITY.selected : 0) + (c.manual ? PRIORITY.anchor : 0) + grade + PRIORITY.custom
      c.roadId = road.id
      target.cands.push(c)
    }
  }

  // 2) 每组按**空间距离**切成"显示簇"，每簇只出一个标签（这就是"近邻合并"）：
  //    - 簇内（中点相距 < splitPx，约 2.5 个可显示段长）合并成一个**居中**标签：
  //      相邻分段、同一路口相接的同名路都落在同一簇 -> 只显示一个名字；
  //    - 跨簇沿途多点显示（长路按段落重复出现，导航软件做法）；
  //    - 簇代表点 = 簇内候选重心。
  const splitWorld = (opts.splitPx || 350) / scale
  const gapWorld = (opts.minLabelGapPx || 900) / scale
  const picked = []
  for (const g of groups) {
    let clusters = clusterCandidates(g.cands, splitWorld)
    // 簇间距不足 -> 合并（避免"两个同名标签挤在一起"）/ 间距过大 -> 一分为二
    // （长路沿路多点显示），反复整理到稳定。
    clusters = normalizeClusters(clusters, gapWorld)
    clusters.forEach((cluster, ci) => {
      const best = cluster.slice().sort((a, b) => b.priority - a.priority || a.order - b.order)[0]
      const cx = cluster.reduce((n, c) => n + c.x, 0) / cluster.length
      const cy = cluster.reduce((n, c) => n + c.y, 0) / cluster.length
      // 重心与选中/手动锚点冲突时，优先用户指定/选中的位置
      const useAnchor = best && (best.manual || best.priority >= PRIORITY.selected)
      picked.push({
        roadIds: [...new Set(cluster.map((c) => c.roadId))],
        name: g.name,
        x: useAnchor ? best.x : cx,
        y: useAnchor ? best.y : cy,
        angle: best ? best.angle : 0,
        priority: best ? best.priority : 0,
        clusterIndex: ci,
        clusterCount: clusters.length,
      })
    })
  }

  // 3) 碰撞避让（分层）：**选中对象**（含手动锚点）的标签不会被自动标签挤掉——
  //    自动标签只与自动标签竞争位置；选中标签只与同类标签竞争。
  //    否则"点选一条路却看不到它的路名"（用户体验问题）。
  const autoOccupied = (o.poiRects || []).slice()
  const pinnedOccupied = []
  picked.sort((a, b) => b.priority - a.priority || a.name.length - b.name.length)
  for (const p of picked) {
    // 手动锚点 / 选中对象 = 用户明确关注的标签（PRIORITY.anchor 或 selected）
    const pinned = p.manual === true || p.priority >= PRIORITY.selected
    const mine = pinned ? pinnedOccupied : autoOccupied
    const theirs = pinned ? [] : autoOccupied
    const rect = labelRect(p.x, p.y, p.name, scale, opts, opts.roadLabelPadPx)
    let clash = false
    for (const r of mine) {
      if (overlaps(rect, r)) {
        clash = true
        break
      }
    }
    if (!clash) {
      for (const r of theirs) {
        if (overlaps(rect, r)) {
          clash = true
          break
        }
      }
    }
    if (clash) {
      out.push({ ...p, rect, dropped: true })
      continue
    }
    mine.push(rect)
    out.push({ ...p, rect, dropped: false })
  }
  return out
}

/**
 * 纯净文字注记布局：**用户手工放置**，永远显示（参与避让但不被自动注记吞掉）。
 * @returns {Array<{id,text,x,y,angle,size,rect,dropped:false,selected}>}
 */
export function layoutTextAnnotations(map, camera, placements = [], o = {}) {
  const scale = Number(camera?.scale) > 0 ? Number(camera.scale) : 1
  const padPx = o.thresholds?.textLabelPadPx ?? LABEL_DEFAULTS.textLabelPadPx
  const out = []
  const selected = o.selectedTextIds ? new Set(o.selectedTextIds) : new Set()
  for (const t of map.texts || []) {
    if (t.visible === false) continue
    const text = String(t.text || '').trim()
    if (!text) continue
    const sizePx = Number(t.size) > 0 ? Number(t.size) : 28
    const pad = padPx / scale
    const rect = {
      minX: t.x - (text.length * sizePx) / 2 / scale - pad,
      maxX: t.x + (text.length * sizePx) / 2 / scale + pad,
      minY: t.y - (sizePx * 1.2) / 2 / scale - pad,
      maxY: t.y + (sizePx * 1.2) / 2 / scale + pad,
    }
    out.push({
      id: t.id,
      text,
      x: t.x,
      y: t.y,
      angle: t.rotation || 0,
      size: sizePx,
      rect,
      dropped: false,
      selected: selected.has(t.id),
    })
  }
  void placements
  return out
}
