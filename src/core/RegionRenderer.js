/**
 * RegionRenderer：区域渲染（陆地/绿地/水域，闭合多边形）
 *
 * 用户确认语义：
 *   - 区域常态**无描边**（现实地图风格，相邻区域共边不出现双线）；
 *   - 仅**选中时**显示边框（fill 路径临时加强调色描边）+ 半透明强调叠色；
 *   - 绘制中边框由 RegionTool 灰色预览提供。
 *
 * 层级（单画布内按排序键分层）：区域（worldZ 类型 z -3/-2/-1，typeRank 0）
 *   < 网格（worldZ 0，typeRank 0.5）< 道路（worldZ ≥0，typeRank 1）。
 *
 * 无损放大：路径坐标 = world - camera.base（对象 left/top 恒为 0）；
 * 相机 rebase / 缩放时按新基准重建全部对象。
 */

import { Path as FabricPath } from 'fabric'
import { nodeList } from '../models/nodes.js'
import { getRegionTypeZ } from '../models/regionPresets.js'
import { resolveRegionPreset } from '../models/landUsePresets.js'
import { regionHolesOf } from './regionBoolean.js'
import { ptsToPath } from './RoadRenderer.js'
import { douglasPeucker } from '../utils/geometry.js'
import { BASE_SCALE } from './Camera.js'

const BORDER_WIDTH = 2 // 选中时边框宽度（屏幕像素）
const ACCENT = '#1a73e8'
const ACCENT_TINT = 'rgba(26, 115, 232, 0.18)' // 选中时填充叠色
const REGION_LOD_ZOOM = 0.02 // <2% 缩放启用 LOD 抽稀
const REGION_LOD_MIN_NODES = 200

export class RegionRenderer {
  constructor(renderer, camera) {
    this.renderer = renderer
    this.camera = camera
    this._ids = new Set() // 已注册区域 id
    this._regions = [] // 最近一次同步的区域数据（rebase 重建用）
    this._entry = new Map() // regionId -> { fill, fillColor }
    this._regionOrder = new Map() // regionId -> 稳定区域序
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
      this.sync(this._regions)
    } else if (!this._rafId) {
      if (typeof requestAnimationFrame === 'undefined') {
        this.sync(this._regions)
      } else {
        this._rafId = requestAnimationFrame(() => {
          this._rafId = 0
          this.sync(this._regions)
        })
      }
    }
  }

  /** 全量重建（数据变更/相机变化时调用） */
  sync(regions = []) {
    if (this._rafId) {
      if (typeof cancelAnimationFrame !== 'undefined') cancelAnimationFrame(this._rafId)
      this._rafId = 0
    }
    this._regions = regions
    for (const id of this._ids) this.renderer.removeObject(id)
    this._ids.clear()
    this._entry.clear()
    this._regionOrder.clear()
    this._baseX = this.camera.baseX
    this._baseY = this.camera.baseY
    this._lastScale = this.camera.scale

    regions.forEach((r, i) => this._regionOrder.set(r.id, i))

    for (const r of regions) {
      const entry = this._buildEntry(r)
      if (!entry) continue
      this._register(entry, r)
    }
    this._applySelected()
    this.renderer.sortObjects()
    this.renderer.canvas.requestRenderAll()
  }

  /** 区域的全部"片"（第 21 步：合并后的区域可能含多块）——
   *  第 0 片 = region.points（可编辑），第 1+ 片 = region.pieces（合并/擦除产物，只读） */
  _piecesOf(region) {
    const out = [region.points]
    if (Array.isArray(region.pieces)) {
      for (const p of region.pieces) if (Array.isArray(p) && p.length >= 21) out.push(p)
    }
    return out
  }

  /** 与 _piecesOf 对齐的洞环（第 22 步：轮廓擦除在区域内部挖出的洞，evenodd 镂空） */
  _holesOf(region) {
    return regionHolesOf(region)
  }

  /** 单区域更新（拖动等高频编辑时避免全量重建） */
  updateRegion(region) {
    const oldEntry = this._entry.get(region.id)
    const oldOrder = this._regionOrder.get(region.id) ?? 0
    const oldKey = oldEntry ? `${oldOrder}|${oldEntry.fillColor}` : null
    this.renderer.removeObject(region.id)
    this._ids.delete(region.id)
    this._entry.delete(region.id)
    if (!this._regionOrder.has(region.id)) {
      let max = -1
      for (const v of this._regionOrder.values()) max = Math.max(max, v)
      this._regionOrder.set(region.id, max + 1)
    }
    const entry = this._buildEntry(region)
    if (entry) this._register(entry, region)
    const newKey = entry ? `${this._regionOrder.get(region.id) ?? 0}|${entry.fillColor}` : null
    if (oldKey !== newKey) this.renderer.requestSort()
    this._applySelected()
    this.renderer.sortObjects()
    this.renderer.canvas.requestRenderAll()
  }

  _register(entry, region) {
    const order = this._regionOrder.get(region.id) ?? 0
    const spec = resolveRegionPreset(region.preset, region.type)
    const z = region.z ?? spec.z ?? 0
    // 多片（合并结果）：每片一个填充对象，key 加片号；主片（第 0 片）保持既有 key
    entry.pieces.forEach((piece, pi) => {
      const key = pi === 0 ? `${region.id}:fill` : `${region.id}:fill${pi}`
      this.renderer.addLayerObject(region.id, key, piece.fill, piece.bounds, 0, z, {
        typeRank: 0,
        roadOrder: order,
        segOrder: pi,
        pieceIndex: pi,
        // 第 19 步：图层分组（按用地/基础类型）+ 同 z 稳定次序 + 单对象可见性
        groupKind: 'region',
        groupCat: spec.id,
        zoneRank: spec.typeIndex ?? 0,
        visible: region.visible !== false,
      })
    })
    this._ids.add(region.id)
    this._entry.set(region.id, entry)
  }

  _buildEntry(region) {
    const rawPieces = this._piecesOf(region)
    const rawHoles = this._holesOf(region)
    // LOD（第 14 步）：低缩放 + 大节点数 -> 抽稀（填充色块细节不可辨）；判定用编辑缩放
    const lod =
      this.camera.scale / this.camera.pixelFactor / BASE_SCALE < REGION_LOD_ZOOM &&
      rawPieces.some((p) => nodeList(p).length > REGION_LOD_MIN_NODES)
    if (lod) return this._buildLodEntry(region, rawPieces)
    const bx = this._baseX
    const by = this._baseY
    const fillColor = region.fill ?? '#F1F3F9'
    const pieces = []
    for (let pi = 0; pi < rawPieces.length; pi++) {
      const pts = nodeList(rawPieces[pi])
      if (pts.length < 3) continue
      const rings = [pts]
      // 洞环：与主环合并进**同一个 path**，配合 fillRule='evenodd' 镂空
      for (const hraw of rawHoles[pi] || []) {
        const hpts = nodeList(hraw)
        if (hpts.length >= 3) rings.push(hpts)
      }
      let d = ''
      for (const ring of rings) {
        const local = ring.map((n) => ({
          x: n.x - bx,
          y: n.y - by,
          ix: n.ix - bx,
          iy: n.iy - by,
          ox: n.ox - bx,
          oy: n.oy - by,
        }))
        d += ptsToPath(local, true)
      }
      const fill = new FabricPath(d, {
        fill: fillColor,
        fillRule: 'evenodd', // ★ 洞镂空（无洞时与 nonzero 等价）
        opacity: region.opacity ?? 1,
        objectCaching: false, // ★ 矢量重绘
      })
      pieces.push({ fill, bounds: ringsControlBounds(rings) })
    }
    if (!pieces.length) return null
    return {
      pieces,
      fill: pieces[0].fill, // 兼容既有调用（选中态/键计算）
      fillColor,
      bounds: pieces[0].bounds,
    }
  }

  /** LOD 简化条目：抽稀多边形（填充不变；worldZ = 类型 z 由 _register 取）；支持多片 + 洞 */
  _buildLodEntry(region, rawPieces) {
    const tol = 1 / this.camera.scale
    const bx = this._baseX
    const by = this._baseY
    const fillColor = region.fill ?? '#F1F3F9'
    const rawHoles = this._holesOf(region)
    const pieces = []
    for (let pi = 0; pi < rawPieces.length; pi++) {
      const pts = nodeList(rawPieces[pi])
      const kept = douglasPeucker(pts, tol).map((i) => pts[i])
      if (kept.length < 3) continue
      const rings = [kept]
      for (const hraw of rawHoles[pi] || []) {
        const hpts = nodeList(hraw)
        const hkept = douglasPeucker(hpts, tol).map((i) => hpts[i])
        if (hkept.length >= 3) rings.push(hkept)
      }
      let d = ''
      for (const ring of rings) {
        const local = ring.map((n) => ({
          x: n.x - bx,
          y: n.y - by,
          ix: n.x - bx,
          iy: n.y - by,
          ox: n.x - bx,
          oy: n.y - by,
        }))
        d += ptsToPath(local, true)
      }
      const fill = new FabricPath(d, {
        fill: fillColor,
        fillRule: 'evenodd',
        opacity: region.opacity ?? 1,
        objectCaching: false, // ★ 矢量重绘
      })
      pieces.push({ fill, bounds: ringsControlBounds(rings.length ? rings : [pts]) })
    }
    if (!pieces.length) return null
    return { pieces, fill: pieces[0].fill, fillColor, bounds: pieces[0].bounds }
  }

  /** 区域选中高亮（id 或 null 清除）：常态无描边；选中加强调色边框 + 半透明叠色。
   *  第 21 步：合并后的区域有多片 -> **每片都要描边**（否则只高亮第一块，看着像"没选中"）。 */
  setHighlight(id) {
    this.selectedId = id ?? null
    this._applySelected()
    this.renderer.canvas.requestRenderAll()
  }

  _applySelected() {
    const borderW = (BORDER_WIDTH * this.camera.pixelFactor) / this.camera.scale
    for (const [id, entry] of this._entry) {
      const hot = id === this.selectedId
      for (const piece of entry.pieces) {
        piece.fill.set({
          stroke: hot ? ACCENT : '',
          strokeWidth: hot ? borderW : 0,
          strokeLineCap: 'round',
          strokeLineJoin: 'round',
          fill: hot ? ACCENT_TINT : entry.fillColor,
        })
      }
    }
  }
}

/** 节点 + 双手柄控制点包围盒（曲线凸包保守范围，供视口裁剪） */
function regionControlBounds(pts) {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const n of pts) {
    minX = Math.min(minX, n.x, n.ix, n.ox)
    minY = Math.min(minY, n.y, n.iy, n.oy)
    maxX = Math.max(maxX, n.x, n.ix, n.ox)
    maxY = Math.max(maxY, n.y, n.iy, n.oy)
  }
  return { x1: minX, y1: minY, x2: maxX, y2: maxY }
}

/** 一个 piece 的全部环（外环 + 洞环）的合并包围盒 */
function ringsControlBounds(rings) {
  let out = null
  for (const pts of rings) {
    const b = regionControlBounds(pts)
    if (!out) out = b
    else
      out = {
        x1: Math.min(out.x1, b.x1),
        y1: Math.min(out.y1, b.y1),
        x2: Math.max(out.x2, b.x2),
        y2: Math.max(out.y2, b.y2),
      }
  }
  return out || { x1: 0, y1: 0, x2: 0, y2: 0 }
}
