/**
 * RoadRenderer：道路渲染引擎（双层自动轮廓 + 节点级样式，第 5 步扩展）
 *
 * 每条道路按【段】渲染：每段两个 fabric.Path（无填充）——
 *   底层描边（rank 0）：线宽 = width + OUTLINE_WIDTH（4px 常量），颜色 stroke
 *   上层路面（rank 1）：线宽 = width，颜色 fill
 * 段样式 = 段起点节点的 nodeStyles 覆盖（若有）作用于道路级样式；
 * 路口/共享节点处两层圆头描边自然融合（自动轮廓融合）。
 *
 * 宽度语义（用户确认）：
 *   缩放 ≥10%（pct = scale/BASE_SCALE）时屏幕宽度恒定（现行为）；
 *   缩放 <10% 时宽度与缩放成正比（k = pct/0.1），世界宽度锁定，10% 处连续。
 *
 * 层级模型（用户确认）：
 *   跨 z：低 z 在下；同 z：全部描边在全部路面之下；
 *   描边段内 / 路面段内按道路等级（快速路＞主路＞次级＞支路），再按道路/段序稳定。
 *   排序由 renderer 按 (worldZ, layerRank, gradeRank, roadOrder, segOrder) 全量完成。
 *
 * 无损放大：路径坐标 = world - camera.base（对象 left/top 恒为 0）；
 * 相机 rebase / 缩放时按新基准重建全部对象。
 */

import { Path as FabricPath } from 'fabric'
import { nodeList } from '../models/nodes.js'
import { getRoadPreset, getGradeRank } from '../models/roadPresets.js'
import { segmentInfos } from './roadGeometry.js'
import { cubicPoint, douglasPeucker } from '../utils/geometry.js'
import { BASE_SCALE } from './Camera.js'

const OUTLINE_WIDTH = 4 // 描边宽度常量（屏幕像素）
const WIDTH_SCALE_PCT = 0.1 // 宽度随缩放生效阈值（10%）
const ACCENT = '#1a73e8'
// LOD（第 14 步）：仅 <2% 缩放（道路已成细线、曲线细节不可辨）且节点 >200 的大路才抽稀，
// 常规视野（≥2%）与普通道路完全走逐段渲染（贝塞尔圆弧不受影响）
const ROAD_LOD_ZOOM = 0.02
const ROAD_LOD_MIN_NODES = 200

export class RoadRenderer {
  constructor(renderer, camera) {
    this.renderer = renderer
    this.camera = camera
    this._ids = new Set() // 已注册道路 id
    this._roads = [] // 最近一次同步的道路数据（rebase 重建用）
    this._entry = new Map() // roadId -> { items: [{ outline, surface, stroke, fill }], road }
    this._roadOrder = new Map() // roadId -> 稳定道路序（同 z/同等级排序兜底）
    this.selectedId = null
    this._flashId = null
    this.selectedIds = new Set() // 道路级选中（整条高亮）
    this.segmentSel = null // Map<roadId, Set<segIndex>> 段级选中（仅高亮该段）
    this._baseX = camera.baseX
    this._baseY = camera.baseY
    this._lastScale = camera.scale
    this._rafId = 0 // 缩放重建 rAF 节流（第 14 步）
    camera.subscribe(() => this._onCamera())
  }

  _onCamera() {
    const cam = this.camera
    const baseChanged = this._baseX !== cam.baseX || this._baseY !== cam.baseY
    const scaleChanged = this._lastScale !== cam.scale
    if (!baseChanged && !scaleChanged) return
    if (baseChanged) {
      // rebase：同步重建（防一帧跳位）
      if (this._rafId) {
        if (typeof cancelAnimationFrame !== 'undefined') cancelAnimationFrame(this._rafId)
        this._rafId = 0
      }
      this.sync(this._roads)
    } else if (!this._rafId) {
      // 缩放：rAF 合并同帧多次通知为一次重建（快速滚轮缩放不再每 tick 全量重建）
      if (typeof requestAnimationFrame === 'undefined') {
        this.sync(this._roads)
      } else {
        this._rafId = requestAnimationFrame(() => {
          this._rafId = 0
          this.sync(this._roads)
        })
      }
    }
  }

  /** 全量重建（数据变更/相机变化时调用） */
  sync(roads) {
    if (this._rafId) {
      if (typeof cancelAnimationFrame !== 'undefined') cancelAnimationFrame(this._rafId)
      this._rafId = 0
    }
    this._roads = roads
    for (const id of this._ids) this.renderer.removeObject(id)
    this._ids.clear()
    this._entry.clear()
    this._roadOrder.clear()
    this._baseX = this.camera.baseX
    this._baseY = this.camera.baseY
    this._lastScale = this.camera.scale

    // 稳定道路序 = 原始数组下标（同 z/同等级排序兜底，编辑单路不跳层）
    roads.forEach((r, i) => this._roadOrder.set(r.id, i))

    for (const r of roads) {
      const entry = this._buildEntry(r)
      if (!entry) continue
      this._register(entry, r)
    }
    this._applySelected()
    this.renderer.sortObjects()
    this.renderer.canvas.requestRenderAll()
  }

  /** 单路更新（节点拖动等高频编辑时避免全量重建），z 序由 renderer 增量排序保持 */
  updateRoad(road) {
    const oldEntry = this._entry.get(road.id)
    const oldOrder = this._roadOrder.get(road.id) ?? 0
    const oldKey = oldEntry ? this._sortKey(oldEntry, oldOrder) : null
    this.renderer.removeObject(road.id) // 幂等
    this._ids.delete(road.id)
    this._entry.delete(road.id)
    if (!this._roadOrder.has(road.id)) {
      let max = -1
      for (const v of this._roadOrder.values()) max = Math.max(max, v)
      this._roadOrder.set(road.id, max + 1)
    }
    const entry = this._buildEntry(road)
    if (entry) this._register(entry, road)
    const newKey = entry ? this._sortKey(entry, this._roadOrder.get(road.id) ?? 0) : null
    // 排序键（z/等级/道路序）未变 -> 跳过全量排序（几何/颜色/宽度编辑不重排）
    if (oldKey !== newKey) this.renderer.requestSort()
    this._applySelected()
    this.renderer.sortObjects()
    this.renderer.canvas.requestRenderAll()
  }

  /** 排序键：roadOrder + 每段 (z, gradeRank)（增量排序判定用） */
  _sortKey(entry, order) {
    let s = `${order}|`
    for (const it of entry.items) s += `${it.z},${it.gradeRank};`
    return s
  }

  _register(entry, road) {
    const roadOrder = this._roadOrder.get(road.id) ?? 0
    const pad = ((entry.maxWidth + OUTLINE_WIDTH) * this.camera.pixelFactor / this.camera.scale) / 2
    entry.items.forEach((item, i) => {
      // 段包围盒 = 四个控制点范围 + 最宽描边外扩（曲线凸包保守）
      const b = padBounds(item.bounds, pad)
      // 段级 gradeRank：段实际生效样式等级（节点覆盖的样式等级；无覆盖回落道路级），
      // 同一条路内不同等级的段也遵守"高等级在上"的层叠规则
      const extra = {
        gradeRank: item.gradeRank,
        roadOrder,
        segOrder: i,
        typeRank: 1,
        // 第 19 步：图层分组（按等级）+ 单对象可见性（图层面板裁决用）
        groupKind: 'road',
        groupCat: road.preset ?? 'secondary',
        visible: road.visible !== false,
      }
      // 段级 worldZ：段起点节点的实际 z（PageUp/Down 节点/线段级抬高立即参与排序，
      // 与 z=0 的其他道路形成上下层区分；无节点 z 时回落道路级 z）
      this.renderer.addLayerObject(road.id, `${road.id}:s${i}:o`, item.outline, b, 0, item.z, extra)
      this.renderer.addLayerObject(road.id, `${road.id}:s${i}:f`, item.surface, b, 1, item.z, extra)
    })
    this._ids.add(road.id)
    this._entry.set(road.id, entry)
  }

  _buildEntry(road) {
    const pts = nodeList(road.points)
    if (pts.length < 2) return null
    // LOD（第 14 步）：低缩放 + 大节点数 -> 道格拉斯-普克抽稀直线折线，每路 1 组描边+路面
    //（nodeStyles/贝塞尔细节在 <5% 缩放不可辨；≥5% 或小道路完全走现有逐段渲染，零回归）
    // 判定用**编辑缩放**（导出像素密度不改变 LOD 语义：导出 = 屏幕所见同比例放大）
    if (this.camera.scale / this.camera.pixelFactor / BASE_SCALE < ROAD_LOD_ZOOM && pts.length > ROAD_LOD_MIN_NODES) {
      return this._buildLodEntry(road, pts)
    }
    const segs = segmentInfos(road.points, road.closed)
    const bx = this._baseX
    const by = this._baseY
    const k = this._widthK() // 缩放宽度因子
    const scale = this.camera.scale
    // 导出像素因子（编辑态 = 1）：像素语义常量（线宽/轮廓附加量）按它放大，
    // 保证导出倍率下画面比例与编辑界面一致（否则倍率越大线越细）
    const pf = this.camera.pixelFactor
    const base = {
      fill: '',
      strokeLineCap: 'round',
      strokeLineJoin: 'round',
      objectCaching: false, // ★ 矢量重绘，消除缓存位图随缩放放大失真
    }
    const items = []
    let maxWidth = 0
    // 预计算每段的实际渲染 z（= 段起点节点 z，闭合段用末点；无则回落道路级）——
    // 直接取节点 z，**不取 max**（max 会把负 Z 顶回 road.z，导致 -z 无法沉到更低层）。
    // 旧版"道路级编辑只改 road.z"的数据由 persistence.normalizeMap 载入时迁移同步。
    const segZs = segs.map((seg) => {
      const zStart = road.closed && seg.segIndex === pts.length - 1 ? pts.length - 1 : seg.segIndex
      return pts[zStart]?.z ?? road.z ?? 0
    })
    segs.forEach((seg, i) => {
      const style = this._segStyle(road, seg.segIndex, pts.length)
      maxWidth = Math.max(maxWidth, style.width)
      const segZ = segZs[i]
      // 相邻段 z（同一条道路内；首段起点/末段终点无相邻段时不延伸；闭合路环绕衔接）
      const prevZ = i > 0 ? segZs[i - 1] : road.closed ? segZs[segZs.length - 1] : segZ
      const nextZ = i < segZs.length - 1 ? segZs[i + 1] : road.closed ? segZs[0] : segZ
      // 引桥遮盖：当前段 z 高于相邻段 -> 该端向低 Z 段方向"多画一段"（上桥端加起点段、下桥端加终点段）。
      // 主曲线轮廓/路面两层完全一致（零移位），仅路面层追加更长盖住轮廓圆头。
      const startUp = segZ > prevZ
      const endUp = segZ > nextZ
      // 基础追加（轮廓层）= 轮廓线宽 × 0.25；路面额外追加 = 0.7 × 轮廓宽度
      // （多出 2.8px > 圆头半径 = 轮廓宽/2 = 2px，足够遮盖又不溢出）。
      // 追加量乘宽度因子 k：与线宽同步缩放——缩小时随之缩短（长度缩小），比例恒定不溢出。
      const outlineW = ((style.width + OUTLINE_WIDTH) * k * pf) / scale
      const baseExt = outlineW * 0.25
      const fillExtra = (OUTLINE_WIDTH * k * pf * 0.7) / scale
      const extS = startUp ? baseExt : 0
      const extE = endUp ? baseExt : 0
      const fillS = startUp ? baseExt + fillExtra : 0
      const fillE = endUp ? baseExt + fillExtra : 0
      // 追加方向 = 相邻段在共享端点处的走向（路径在拐角处怎么弯，追加就怎么弯）：
      //   起点方向 <- 前一段终点走向；终点方向 <- 后一段起点走向（闭合路环绕衔接）
      const prevSeg = i > 0 ? segs[i - 1] : road.closed ? segs[segs.length - 1] : null
      const nextSeg = i < segs.length - 1 ? segs[i + 1] : road.closed ? segs[0] : null
      const startDir = startUp && prevSeg ? segEndDir(prevSeg) : null
      const endDir = endUp && nextSeg ? segStartDir(nextSeg) : null
      const dOutline = segPathDWithAppend(seg, bx, by, extS, extE, startDir, endDir)
      const dSurface = segPathDWithAppend(seg, bx, by, fillS, fillE, startDir, endDir)
      const wOutline = ((style.width + OUTLINE_WIDTH) * k * pf) / scale
      const wSurface = (style.width * k * pf) / scale
      const outline = new FabricPath(dOutline, { ...base, stroke: style.stroke, strokeWidth: wOutline })
      const surface = new FabricPath(dSurface, { ...base, stroke: style.fill, strokeWidth: wSurface })
      items.push({
        outline,
        surface,
        stroke: style.stroke,
        fill: style.fill,
        gradeRank: style.gradeRank, // 段实际等级（段级排序依据）
        z: segZ, // 段实际 z（段级排序依据）
        bounds: segControlBounds(seg),
      })
    })
    return { items, road, maxWidth }
  }

  /** 段样式：节点样式覆盖（段起点节点，闭合段用末点）-> 道路级 -> 预设；
   *  gradeRank = 段实际生效样式的等级（覆盖记录的 preset；无覆盖回落道路级） */
  _segStyle(road, segIndex, ptsCount) {
    const startIdx = road.closed && segIndex === ptsCount - 1 ? ptsCount - 1 : segIndex
    const ns = (road.nodeStyles && road.nodeStyles[startIdx]) || null
    const preset = getRoadPreset(road.preset)
    return {
      fill: ns?.fill ?? road.fill ?? road.color ?? preset.fill,
      stroke: ns?.stroke ?? road.stroke ?? road.outlineColor ?? preset.stroke,
      width: ns?.width ?? road.width ?? preset.width,
      gradeRank: getGradeRank(ns?.preset ?? road.preset),
    }
  }

  /** 缩放宽度因子：pct ≥ 10% 恒 1；<10% 与缩放成正比 */
  _widthK() {
    return Math.min(1, (this.camera.scale / BASE_SCALE) / WIDTH_SCALE_PCT)
  }

  /** LOD 简化条目：每路 1 组描边+路面；样式取道路级（nodeStyles 低缩放不可辨）；worldZ = road.z */
  _buildLodEntry(road, pts) {
    const tol = this.camera.pixelFactor / this.camera.scale // 容差 = 导出像素 1px
    const kept = douglasPeucker(pts, tol)
    const bx = this._baseX
    const by = this._baseY
    const k = this._widthK()
    const pf = this.camera.pixelFactor
    const scale = this.camera.scale
    const style = this._segStyle(road, 0, pts.length)
    const z = road.z ?? 0
    const d = kept
      .map((idx, n) => {
        const p = pts[idx]
        return `${n === 0 ? 'M' : 'L'} ${p.x - bx} ${p.y - by}`
      })
      .join(' ')
    const wOutline = ((style.width + OUTLINE_WIDTH) * k * pf) / scale
    const wSurface = (style.width * k * pf) / scale
    const base = { fill: '', strokeLineCap: 'round', strokeLineJoin: 'round', objectCaching: false }
    const outline = new FabricPath(d, { ...base, stroke: style.stroke, strokeWidth: wOutline })
    const surface = new FabricPath(d, { ...base, stroke: style.fill, strokeWidth: wSurface })
    return {
      items: [
        {
          outline,
          surface,
          stroke: style.stroke,
          fill: style.fill,
          gradeRank: style.gradeRank,
          z,
          bounds: ptsBounds(pts),
        },
      ],
      road,
      maxWidth: style.width,
    }
  }

  /** 道路级高亮（null/空清除）：id 或 Set/数组（多选）；描边/路面两层同刷强调色。
   *  支持多选道路同时高亮（SelectTool 多选调用），颜色恢复从 entry 原始 stroke/fill 读取。 */
  setHighlight(ids) {
    this.selectedIds = new Set(ids == null ? [] : ids instanceof Set ? ids : Array.isArray(ids) ? ids : [ids])
    this._applySelected()
    this.renderer.canvas.requestRenderAll()
  }

  /**
   * 段级选中高亮（线段选中/多选线段时调用，整条路不高亮只高亮段本身）：
   * 传入 Map<roadId, Set<segIndex>> 或 null 清除；null 时 segmentSel 视为无。
   */
  setSegmentSelection(sel) {
    if (!sel || sel.size === 0) {
      this.segmentSel = null
    } else {
      this.segmentSel = new Map()
      for (const [rid, set] of sel) {
        if (set && set.size > 0) this.segmentSel.set(rid, new Set(set))
      }
      if (this.segmentSel.size === 0) this.segmentSel = null
    }
    this._applySelected()
    this.renderer.canvas.requestRenderAll()
  }

  /** 临时闪亮（吸附高亮目标道路），null 清除 */
  flash(id) {
    this._flashId = id
    this._applySelected()
    this.renderer.canvas.requestRenderAll()
  }

  _applySelected() {
    for (const [id, entry] of this._entry) {
      const hot = (this.selectedIds && this.selectedIds.has(id)) || id === this._flashId
      const segSet = hot ? null : this.segmentSel ? this.segmentSel.get(id) : null
      for (let i = 0; i < entry.items.length; i++) {
        const item = entry.items[i]
        const segHot = hot || (segSet ? segSet.has(i) : false)
        item.outline.set('stroke', segHot ? ACCENT : item.stroke)
        item.surface.set('stroke', segHot ? ACCENT : item.fill)
      }
    }
  }
}

/**
 * 带端点追加遮盖的单段 SVG path（遮盖方式：主曲线原样，端点外"多画一段"；只用于渲染，不改数据模型）：
 *   - 主路径（轮廓层与路面层共用）完全不变——两层零移位；
 *   - 需要延伸的端点在主路径端点外**追加一段**，路面层追加更长（baseExt+fillExtra），
 *     把轮廓层端头的圆头踩在脚下；
 *   - 追加方向 = 相邻段在共享端点处的走向（startDir=前一段来向 / endDir=后一段去向）——
 *     路径在拐角处怎么弯，追加就怎么弯（直角拐角处延伸沿相邻段方向，非当前段切线）；
 *     无相邻段时回落自身采样切线（B(ε)-B(0) / B(1)-B(1-ε)）。
 */
export function segPathDWithAppend(seg, bx, by, startExt, endExt, startDir = null, endDir = null) {
  const a = seg.a
  const b = seg.b
  const c1 = { x: a.ox, y: a.oy }
  const c2 = { x: b.ix, y: b.iy }
  const straight = c1.x === a.x && c1.y === a.y && c2.x === b.x && c2.y === b.y
  // 起点追加方向
  let uxS, uyS
  if (startDir) {
    uxS = startDir.x
    uyS = startDir.y
  } else {
    const nearS = cubicPoint(a, c1, c2, b, 0.02)
    let dxS = nearS.x - a.x
    let dyS = nearS.y - a.y
    let lS = Math.hypot(dxS, dyS)
    if (lS < 1e-12) {
      dxS = b.x - a.x
      dyS = b.y - a.y
      lS = Math.hypot(dxS, dyS)
    }
    uxS = lS > 0 ? dxS / lS : 1
    uyS = lS > 0 ? dyS / lS : 0
  }
  // 终点追加方向
  let uxE, uyE
  if (endDir) {
    uxE = endDir.x
    uyE = endDir.y
  } else {
    const nearE = cubicPoint(a, c1, c2, b, 0.98)
    let dxE = b.x - nearE.x
    let dyE = b.y - nearE.y
    let lE = Math.hypot(dxE, dyE)
    if (lE < 1e-12) {
      dxE = b.x - a.x
      dyE = b.y - a.y
      lE = Math.hypot(dxE, dyE)
    }
    uxE = lE > 0 ? dxE / lE : 1
    uyE = lE > 0 ? dyE / lE : 0
  }
  // 主路径（原样，不拉伸）
  let d = straight
    ? `M ${a.x - bx} ${a.y - by} L ${b.x - bx} ${b.y - by}`
    : `M ${a.x - bx} ${a.y - by} C ${c1.x - bx} ${c1.y - by}, ${c2.x - bx} ${c2.y - by}, ${b.x - bx} ${b.y - by}`
  // 起点追加（向段外、沿相邻段走向）：M a' L a + 主路径
  if (startExt > 0) {
    const a2x = a.x - uxS * startExt - bx
    const a2y = a.y - uyS * startExt - by
    const mainTail = straight
      ? ` L ${b.x - bx} ${b.y - by}`
      : ` C ${c1.x - bx} ${c1.y - by}, ${c2.x - bx} ${c2.y - by}, ${b.x - bx} ${b.y - by}`
    d = `M ${a2x} ${a2y} L ${a.x - bx} ${a.y - by}${mainTail}`
  }
  // 终点追加（向段外、沿相邻段走向）：主路径 + L b'
  if (endExt > 0) {
    const b2x = b.x + uxE * endExt - bx
    const b2y = b.y + uyE * endExt - by
    d += ` L ${b2x} ${b2y}`
  }
  return d
}

/** 段在起点处的走向（单位向量；采样切线退化时沿段方向） */
function segStartDir(seg) {
  const a = seg.a
  const b = seg.b
  const c1 = { x: a.ox, y: a.oy }
  const c2 = { x: b.ix, y: b.iy }
  const near = cubicPoint(a, c1, c2, b, 0.02)
  let dx = near.x - a.x
  let dy = near.y - a.y
  let l = Math.hypot(dx, dy)
  if (l < 1e-12) {
    dx = b.x - a.x
    dy = b.y - a.y
    l = Math.hypot(dx, dy)
  }
  return l > 0 ? { x: dx / l, y: dy / l } : { x: 1, y: 0 }
}

/** 段在终点处的走向（单位向量；采样切线退化时沿段方向） */
function segEndDir(seg) {
  const a = seg.a
  const b = seg.b
  const c1 = { x: a.ox, y: a.oy }
  const c2 = { x: b.ix, y: b.iy }
  const near = cubicPoint(a, c1, c2, b, 0.98)
  let dx = b.x - near.x
  let dy = b.y - near.y
  let l = Math.hypot(dx, dy)
  if (l < 1e-12) {
    dx = b.x - a.x
    dy = b.y - a.y
    l = Math.hypot(dx, dy)
  }
  return l > 0 ? { x: dx / l, y: dy / l } : { x: 1, y: 0 }
}

/**
 * 节点对象数组（含双手柄） -> SVG path 字符串（直线 L / 三次贝塞尔 C / 闭合）
 * 段两侧手柄都在自身坐标 -> 直线；否则 C 出向, 入向, 终点。
 * closed 时闭合段（末点 -> 首点）同样遵循手柄：任一侧有手柄则输出 C。
 * （渲染已按段拆分用 segPathD；本函数供预览/导出/测试复用。）
 */
export function ptsToPath(pts, closed = false) {
  let d = `M ${pts[0].x} ${pts[0].y}`
  for (let i = 1; i < pts.length; i++) {
    const prev = pts[i - 1]
    const cur = pts[i]
    const straight =
      prev.ox === prev.x && prev.oy === prev.y && cur.ix === cur.x && cur.iy === cur.y
    if (straight) {
      d += ` L ${cur.x} ${cur.y}`
    } else {
      d += ` C ${prev.ox} ${prev.oy}, ${cur.ix} ${cur.iy}, ${cur.x} ${cur.y}`
    }
  }
  if (closed && pts.length >= 2) {
    const first = pts[0]
    const last = pts[pts.length - 1]
    const curved =
      last.ox !== last.x || last.oy !== last.y || first.ix !== first.x || first.iy !== first.y
    if (curved) {
      d += ` C ${last.ox} ${last.oy}, ${first.ix} ${first.iy}, ${first.x} ${first.y}`
    }
  }
  if (closed) d += ' Z'
  return d
}

/** 段包围盒（含控制点，曲线凸包保守范围；pad 由 _register 外扩） */
function segControlBounds(seg) {
  let minX = Math.min(seg.a.x, seg.b.x)
  let minY = Math.min(seg.a.y, seg.b.y)
  let maxX = Math.max(seg.a.x, seg.b.x)
  let maxY = Math.max(seg.a.y, seg.b.y)
  for (const p of [seg.c1, seg.c2]) {
    minX = Math.min(minX, p.x)
    minY = Math.min(minY, p.y)
    maxX = Math.max(maxX, p.x)
    maxY = Math.max(maxY, p.y)
  }
  return { x1: minX, y1: minY, x2: maxX, y2: maxY }
}

/** 世界包围盒外扩 pad（世界单位），null 原样返回 */
function padBounds(b, pad) {
  if (!b) return null
  return { x1: b.x1 - pad, y1: b.y1 - pad, x2: b.x2 + pad, y2: b.y2 + pad }
}

/** 节点位置包围盒（LOD 裁剪用；全部节点保守范围） */
function ptsBounds(pts) {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const p of pts) {
    if (p.x < minX) minX = p.x
    if (p.y < minY) minY = p.y
    if (p.x > maxX) maxX = p.x
    if (p.y > maxY) maxY = p.y
  }
  return { x1: minX, y1: minY, x2: maxX, y2: maxY }
}
