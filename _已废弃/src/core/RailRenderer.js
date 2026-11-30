/**
 * RailRenderer：铁路渲染（轨道交通/航线）
 *
 * 样式（用户确认，第 9 部分）：
 *   - rail  铁路：每段**双层**渲染——下层黑色描边（宽 = rail.width 6px），
 *           上层内部白色等距短线段（宽 = 线宽一半，dash = 3px/3px 屏幕恒定）形成「黑白相间」，
 *           即"6px 宽、黑色描边、内部黑白相间的线段"；
 *   - metro 地铁：单层单色实线（stroke = fill，宽 3px，只有填充）；
 *   - air   航线：单层虚线（fill + dashed，宽 8px）。
 * 宽度/虚线均为屏幕像素语义（随缩放同道路）：世界单位 = px × k / scale，dash 按 `[4,3] × k / scale`。
 * 层级：typeRank=2（同 z 时在道路 typeRank=1 之上）、worldZ = 段起点节点 z（闭合段用末点，无则回落 rail.z）；
 * 铁路双层内：轮廓 rank0 < 内部 rank1（排序键含 layerRank）。
 * 排序由 renderer 按 (worldZ, typeRank, layerRank, gradeRank, roadOrder, segOrder) 全量完成。
 */

import { Path as FabricPath } from 'fabric'
import { nodeList } from '../models/nodes.js'
import { getRailPreset } from '../models/railPresets.js'
import { segmentInfos } from './roadGeometry.js'
import { segPathDWithAppend } from './RoadRenderer.js'
import { douglasPeucker } from '../utils/geometry.js'
import { BASE_SCALE } from './Camera.js'

const WIDTH_SCALE_PCT = 0.1 // 宽度随缩放生效阈值（10%，与道路一致）
const ACCENT = '#1a73e8'
const RAIL_INNER_RATIO = 0.5 // 铁路内部白线段宽 = 线宽 × 0.5（6px 黑边内留 1.5px 黑边）
const RAIL_DASH_PX = 45 // 铁路黑白相间：白色短线段/黑色间隔各 45px（屏幕恒定，用户确认 ≥ 原 3px 的 15 倍）
const RAIL_LOD_ZOOM = 0.02 // <2% 缩放启用 LOD 抽稀（曲线细节不可辨）
const RAIL_LOD_MIN_NODES = 200

export class RailRenderer {
  constructor(renderer, camera) {
    this.renderer = renderer
    this.camera = camera
    this._ids = new Set()
    this._rails = []
    this._entry = new Map() // railId -> { items: [{ obj, color, z, bounds }] }
    this._railOrder = new Map()
    this.selectedId = null
    this._baseX = camera.baseX
    this._baseY = camera.baseY
    this._lastScale = camera.scale
    this._rafId = 0
    camera.subscribe(() => this._onCamera())
  }

  _onCamera() {
    const cam = this.camera
    const baseChanged = this._baseX !== cam.baseX || this._baseY !== cam.baseY
    const scaleChanged = this._lastScale !== cam.scale
    if (!baseChanged && !scaleChanged) return
    if (baseChanged) {
      if (this._rafId) {
        if (typeof cancelAnimationFrame !== 'undefined') cancelAnimationFrame(this._rafId)
        this._rafId = 0
      }
      this.sync(this._rails)
    } else if (!this._rafId) {
      if (typeof requestAnimationFrame === 'undefined') {
        this.sync(this._rails)
      } else {
        this._rafId = requestAnimationFrame(() => {
          this._rafId = 0
          this.sync(this._rails)
        })
      }
    }
  }

  /** 全量重建（数据变更/相机变化时调用） */
  sync(rails = []) {
    if (this._rafId) {
      if (typeof cancelAnimationFrame !== 'undefined') cancelAnimationFrame(this._rafId)
      this._rafId = 0
    }
    this._rails = rails
    for (const id of this._ids) this.renderer.removeObject(id)
    this._ids.clear()
    this._entry.clear()
    this._railOrder.clear()
    this._baseX = this.camera.baseX
    this._baseY = this.camera.baseY
    this._lastScale = this.camera.scale

    rails.forEach((r, i) => this._railOrder.set(r.id, i))

    for (const r of rails) {
      const entry = this._buildEntry(r)
      if (!entry) continue
      this._register(entry, r)
    }
    this._applySelected()
    this.renderer.sortObjects()
    this.renderer.canvas.requestRenderAll()
  }

  /** 单铁路更新（拖动等高频编辑时避免全量重建） */
  updateRail(rail) {
    const oldEntry = this._entry.get(rail.id)
    const oldOrder = this._railOrder.get(rail.id) ?? 0
    const oldKey = oldEntry ? this._sortKey(oldEntry, oldOrder) : null
    this.renderer.removeObject(rail.id)
    this._ids.delete(rail.id)
    this._entry.delete(rail.id)
    if (!this._railOrder.has(rail.id)) {
      let max = -1
      for (const v of this._railOrder.values()) max = Math.max(max, v)
      this._railOrder.set(rail.id, max + 1)
    }
    const entry = this._buildEntry(rail)
    if (entry) this._register(entry, rail)
    const newKey = entry ? this._sortKey(entry, this._railOrder.get(rail.id) ?? 0) : null
    if (oldKey !== newKey) this.renderer.requestSort()
    this._applySelected()
    this.renderer.sortObjects()
    this.renderer.canvas.requestRenderAll()
  }

  /** 排序键：railOrder + 每部件 (z, rank) */
  _sortKey(entry, order) {
    let s = `${order}|`
    for (const it of entry.items) s += `${it.z},${it.rank};`
    return s
  }

  _register(entry, rail) {
    const order = this._railOrder.get(rail.id) ?? 0
    entry.items.forEach((item, i) => {
      const b = padBounds(item.bounds, (rail.width / 2) / this.camera.scale)
      this.renderer.addLayerObject(rail.id, `${rail.id}:s${i}`, item.obj, b, item.rank ?? 1, item.z, {
        typeRank: 2,
        roadOrder: order,
        segOrder: i,
        // 第 19 步：图层分组（按预设）+ 单对象可见性
        groupKind: 'rail',
        groupCat: rail.preset ?? 'rail',
        visible: rail.visible !== false,
      })
    })
    this._ids.add(rail.id)
    this._entry.set(rail.id, entry)
  }

  _buildEntry(rail) {
    const pts = nodeList(rail.points)
    if (pts.length < 2) return null
    // LOD（第 14 步）：低缩放 + 大节点数 -> 抽稀直线折线（每路 1 组双层/单层）；判定用编辑缩放
    if (this.camera.scale / this.camera.pixelFactor / BASE_SCALE < RAIL_LOD_ZOOM && pts.length > RAIL_LOD_MIN_NODES) {
      return this._buildLodEntry(rail, pts)
    }
    const segs = segmentInfos(rail.points, rail.closed)
    const bx = this._baseX
    const by = this._baseY
    const k = Math.min(1, (this.camera.scale / BASE_SCALE) / WIDTH_SCALE_PCT) // 缩放宽度因子（同道路）
    const scale = this.camera.scale
    const pf = this.camera.pixelFactor // 导出像素因子（编辑态 1）：线宽/虚线间距随导出倍率放大
    const w = ((rail.width ?? 3) * k * pf) / scale
    const preset = getRailPreset(rail.preset)
    const dashArray = preset.dashArray ?? [4, 3] // 航线预设放宽虚线间隔；其余默认 4/3
    const dash = rail.dashed ? dashArray.map((v) => (v * k * pf) / scale) : null
    const isPattern = rail.preset === 'rail' // 铁路：黑色描边 + 内部黑白相间
    const outlineColor = rail.stroke ?? '#111111'
    // 铁路内部恒为白色（黑白相间语义，不受历史 fill 污染）；地铁/航线单色用 rail.fill
    const color = isPattern ? '#ffffff' : rail.fill ?? '#4A5F70'
    const items = []
    segs.forEach((seg, i) => {
      const zStart = rail.closed && seg.segIndex === pts.length - 1 ? pts.length - 1 : seg.segIndex
      const z = pts[zStart]?.z ?? rail.z ?? 0
      const d = segPathDWithAppend(seg, bx, by, 0, 0)
      if (isPattern) {
        // 铁路双层：轮廓层 rank0（黑描边）+ 内部层 rank1（白色等距短线，黑白相间）
        const outline = new FabricPath(d, {
          stroke: outlineColor,
          strokeWidth: w,
          strokeLineCap: 'round',
          strokeLineJoin: 'round',
          fill: '',
          objectCaching: false, // ★ 矢量重绘
        })
        const inner = new FabricPath(d, {
          stroke: color,
          strokeWidth: w * RAIL_INNER_RATIO,
          strokeDashArray: [RAIL_DASH_PX * k * pf / scale, RAIL_DASH_PX * k * pf / scale],
          strokeLineCap: 'butt',
          strokeLineJoin: 'round',
          fill: '',
          objectCaching: false, // ★ 矢量重绘
        })
        items.push(
          { obj: outline, color: outlineColor, z, bounds: segControlBounds(seg), rank: 0 },
          { obj: inner, color, z, bounds: segControlBounds(seg), rank: 1 }
        )
      } else {
        // 地铁/航线：单层（fill 单色；air 虚线）
        const obj = new FabricPath(d, {
          stroke: color,
          strokeWidth: w,
          strokeDashArray: dash,
          strokeLineCap: 'round',
          strokeLineJoin: 'round',
          fill: '',
          objectCaching: false, // ★ 矢量重绘
        })
        items.push({ obj, color, z, bounds: segControlBounds(seg), rank: 1 })
      }
    })
    return { items, rail }
  }

  /** LOD 简化条目：每路 1 组（铁路双层 / 地铁航线单层）；worldZ = rail.z */
  _buildLodEntry(rail, pts) {
    const tol = this.camera.pixelFactor / this.camera.scale
    const kept = douglasPeucker(pts, tol)
    const bx = this._baseX
    const by = this._baseY
    const k = Math.min(1, (this.camera.scale / BASE_SCALE) / WIDTH_SCALE_PCT)
    const scale = this.camera.scale
    const pf = this.camera.pixelFactor
    const w = ((rail.width ?? 3) * k * pf) / scale
    const preset = getRailPreset(rail.preset)
    const dashArray = preset.dashArray ?? [4, 3]
    const dash = rail.dashed ? dashArray.map((v) => (v * k * pf) / scale) : null
    const isPattern = rail.preset === 'rail'
    const outlineColor = rail.stroke ?? '#111111'
    const color = isPattern ? '#ffffff' : rail.fill ?? '#4A5F70'
    const z = rail.z ?? 0
    const d = kept
      .map((idx, n) => {
        const p = pts[idx]
        return `${n === 0 ? 'M' : 'L'} ${p.x - bx} ${p.y - by}`
      })
      .join(' ')
    const bounds = segControlBoundsOf(pts)
    const items = []
    if (isPattern) {
      const outline = new FabricPath(d, {
        stroke: outlineColor,
        strokeWidth: w,
        strokeLineCap: 'round',
        strokeLineJoin: 'round',
        fill: '',
        objectCaching: false,
      })
      const inner = new FabricPath(d, {
        stroke: color,
        strokeWidth: w * RAIL_INNER_RATIO,
        strokeDashArray: [RAIL_DASH_PX * k / scale, RAIL_DASH_PX * k / scale],
        strokeLineCap: 'butt',
        strokeLineJoin: 'round',
        fill: '',
        objectCaching: false,
      })
      items.push(
        { obj: outline, color: outlineColor, z, bounds, rank: 0 },
        { obj: inner, color, z, bounds, rank: 1 }
      )
    } else {
      const obj = new FabricPath(d, {
        stroke: color,
        strokeWidth: w,
        strokeDashArray: dash,
        strokeLineCap: 'round',
        strokeLineJoin: 'round',
        fill: '',
        objectCaching: false,
      })
      items.push({ obj, color, z, bounds, rank: 1 })
    }
    return { items, rail }
  }

  /** 铁路选中高亮（id 或 null 清除）：线色 -> 强调色 */
  setHighlight(id) {
    this.selectedId = id ?? null
    this._applySelected()
    this.renderer.canvas.requestRenderAll()
  }

  /** 铁路选中高亮（id / null 清除） */
  _applySelected() {
    for (const [id, entry] of this._entry) {
      const hot = id === this.selectedId
      for (const item of entry.items) {
        const isOutline = item.rank === 0
        const next = hot ? (isOutline ? ACCENT : item.color) : item.color
        item.obj.set('stroke', hot && !isOutline ? ACCENT : next)
      }
    }
  }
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

/** 世界包围盒外扩 pad（世界单位） */
function padBounds(b, pad) {
  if (!b) return null
  return { x1: b.x1 - pad, y1: b.y1 - pad, x2: b.x2 + pad, y2: b.y2 + pad }
}

/** 节点位置包围盒（LOD 裁剪用） */
function segControlBoundsOf(pts) {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const p of pts) {
    minX = Math.min(minX, p.x)
    minY = Math.min(minY, p.y)
    maxX = Math.max(maxX, p.x)
    maxY = Math.max(maxY, p.y)
  }
  return { x1: minX, y1: minY, x2: maxX, y2: maxY }
}
