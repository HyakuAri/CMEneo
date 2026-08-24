/**
 * RoadLayer：道路渲染层（编辑期简单线渲染占位）
 *
 * 每条道路 = 一个 fabric.Path 单线（用 outlineColor 保证在浅色底图上可见），
 * 线宽 = 屏幕像素宽度 / scale，缩放时屏幕宽度恒定。
 * 按 Z 轴值排序（低 z 在下层）；选中时以强调色高亮。
 *
 * 无损放大：路径坐标 = world - camera.base（对象 left/top 恒为 0）；
 * 相机 rebase 时按新基准重建全部对象（对象变换不累积大位移，
 * 避免 GPU 矩阵精度问题导致的整体定位错误）。
 *
 * 说明：完整的「路面 + 轮廓」双层自动轮廓渲染在第 5 步实现，
 * 编辑期先用单线代表道路，保证绘制/编辑/保存闭环可用。
 */

import { Path as FabricPath } from 'fabric'
import { nodeList, computeBounds } from '../models/nodes.js'
import { getRoadPreset } from '../models/roadPresets.js'
import * as fabric from 'fabric'

const ACCENT = '#1a73e8'

export class RoadLayer {
  constructor(renderer, camera) {
    this.renderer = renderer
    this.camera = camera
    this.objs = new Map() // roadId -> { obj, stroke, width }
    this._order = [] // z 升序的道路 id 列表（渲染顺序）
    this._roads = [] // 最近一次同步的道路数据（rebase 重建用）
    this.selectedId = null
    this._flashId = null
    this._baseX = camera.baseX
    this._baseY = camera.baseY
    this._lastScale = camera.scale
    camera.subscribe(() => this._onCamera())
  }

  _onCamera() {
    const cam = this.camera
    // 基准点或缩放变化：统一按当前基准/缩放重建全部对象。
    // 保证任何绘制时机、任何缩放下，渲染几何都来自最新数据（无损放大）。
    if (
      this._baseX !== cam.baseX ||
      this._baseY !== cam.baseY ||
      this._lastScale !== cam.scale
    ) {
      this.sync(this._roads)
    }
  }

  /** 全量重建（数据变更/相机变化时调用） */
  sync(roads) {
    this._roads = roads
    for (const id of this.objs.keys()) this.renderer.removeObject(id)
    this.objs.clear()
    this._order = []
    this._baseX = this.camera.baseX
    this._baseY = this.camera.baseY
    this._lastScale = this.camera.scale

    // 按 z 升序稳定排序，低 z 在底层
    const sorted = roads
      .map((r, i) => ({ r, i }))
      .sort((a, b) => a.r.z - b.r.z || a.i - b.i)

    for (const { r } of sorted) {
      const entry = this._buildEntry(r)
      if (!entry) continue
      this.renderer.addObject(r.id, entry.obj, computeBounds(r.points))
      this.objs.set(r.id, entry)
      this._order.push(r.id)
    }
    this._applySelected()
    this.renderer.sortObjects(this._order)
    this.renderer.canvas.requestRenderAll()
  }

  /** 单路更新（节点拖动等高频编辑时避免全量重建），保持 z 序不变 */
  updateRoad(road) {
    this.renderer.removeObject(road.id) // 幂等：无论是否存在都移除旧对象
    const entry = this._buildEntry(road)
    if (entry) {
      this.renderer.addObject(road.id, entry.obj, computeBounds(road.points))
      this.objs.set(road.id, entry)
      if (!this._order.includes(road.id)) this._order.push(road.id)
    } else {
      this.objs.delete(road.id)
      const i = this._order.indexOf(road.id)
      if (i >= 0) this._order.splice(i, 1)
    }
    this._applySelected()
    this.renderer.sortObjects(this._order)
    this.renderer.canvas.requestRenderAll()
  }

  _buildEntry(road) {
    const pts = nodeList(road.points)
    if (pts.length < 2) return null
    const preset = getRoadPreset(road.preset)
    const stroke = road.outlineColor || preset.outlineColor
    const bx = this._baseX
    const by = this._baseY
    const local = pts.map((n) => ({
      x: n.x - bx,
      y: n.y - by,
      ix: n.ix - bx,
      iy: n.iy - by,
      ox: n.ox - bx,
      oy: n.oy - by,
    }))
    const obj = new fabric.Path(ptsToPath(local, road.closed), {
      stroke,
      strokeWidth: road.width / this.camera.scale,
      strokeLineCap: 'round',
      strokeLineJoin: 'round',
      fill: '',
      objectCaching: false,   // ★ 这一行是关键
    })
    return { obj, stroke, width: road.width }
  }

  /** 选中高亮（null 清除选中） */
  setSelected(id) {
    this.selectedId = id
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
    for (const [id, entry] of this.objs) {
      const isFlash = this._flashId === id
      const isSelected = id === this.selectedId
      entry.obj.set('stroke', isFlash || isSelected ? ACCENT : entry.stroke)
    }
  }
}

/**
 * 节点对象数组（含双手柄） -> SVG path 字符串（直线 L / 三次贝塞尔 C / 闭合）
 * 段两侧手柄都在自身坐标 -> 直线；否则 C 出向, 入向, 终点。
 * closed 时闭合段（末点 -> 首点）同样遵循手柄：任一侧有手柄则输出 C。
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
