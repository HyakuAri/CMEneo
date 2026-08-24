/**
 * RoadLayer：道路渲染层（编辑期简单线渲染占位）
 *
 * 每条道路 = 一个 fabric.Path 单线（用 outlineColor 保证在浅色底图上可见），
 * 线宽 = 屏幕像素宽度 / scale，缩放时屏幕宽度恒定。
 * 按 Z 轴值排序（低 z 在下层）；选中时以强调色高亮。
 *
 * 说明：完整的「路面 + 轮廓」双层自动轮廓渲染在第 4 步实现，
 * 编辑期先用单线代表道路，保证绘制/保存闭环可用。
 */

import { Path as FabricPath } from 'fabric'
import { nodeList, computeBounds } from '../models/nodes.js'
import { getRoadPreset } from '../models/roadPresets.js'

const ACCENT = '#1a73e8'

export class RoadLayer {
  constructor(renderer, camera) {
    this.renderer = renderer
    this.camera = camera
    this.objs = new Map() // roadId -> { obj, stroke, width }
    this.selectedId = null
    camera.subscribe(() => this.applyZoom())
  }

  /** 全量重建（数据变更时调用；对象数少，直接重建） */
  sync(roads) {
    for (const id of this.objs.keys()) this.renderer.removeObject(id)
    this.objs.clear()

    // 按 z 升序稳定排序，低 z 在底层
    const sorted = roads
      .map((r, i) => ({ r, i }))
      .sort((a, b) => a.r.z - b.r.z || a.i - b.i)

    for (const { r } of sorted) {
      const pts = nodeList(r.points)
      if (pts.length < 2) continue
      const preset = getRoadPreset(r.preset)
      const stroke = r.outlineColor || preset.outlineColor
      const obj = new FabricPath(ptsToPath(pts), {
        stroke,
        strokeWidth: r.width / this.camera.scale,
        strokeLineCap: 'round',
        strokeLineJoin: 'round',
        fill: '',
      })
      const bounds = computeBounds(r.points)
      this.renderer.addObject(r.id, obj, bounds)
      this.objs.set(r.id, { obj, stroke, width: r.width })
    }
    this._applySelected()
    this.renderer.canvas.requestRenderAll()
  }

  /** 选中高亮（null 清除选中） */
  setSelected(id) {
    this.selectedId = id
    this._applySelected()
    this.renderer.canvas.requestRenderAll()
  }

  _applySelected() {
    for (const [id, entry] of this.objs) {
      entry.obj.set('stroke', id === this.selectedId ? ACCENT : entry.stroke)
    }
  }

  /** 相机缩放时更新线宽，保持屏幕宽度恒定 */
  applyZoom() {
    for (const entry of this.objs.values()) {
      entry.obj.set('strokeWidth', entry.width / this.camera.scale)
    }
    this.renderer.canvas.requestRenderAll()
  }
}

/**
 * 扁平节点数组 -> SVG path 字符串（直线 L / 三次贝塞尔 C）
 * 段两侧手柄都在自身坐标 -> 直线；否则 C 出向, 入向, 终点
 */
export function ptsToPath(pts) {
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
  return d
}
