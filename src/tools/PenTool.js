/**
 * 钢笔工具（直线段绘制）
 *
 * 交互（仅当激活工具为 pen 时生效）：
 *   单击        添加一个直线节点
 *   移动        橡皮筋预览当前段
 *   Enter/双击  完成绘制（至少 2 个节点）
 *   Esc         取消当前绘制
 *   Backspace   删除上一个节点
 *
 * 绘制中的道路先保存在本地草稿（不进入 store），完成时统一写入；
 * 预览对象（线条 + 节点圆点）直接挂在 fabric 画布上。
 * 贝塞尔拖拽控制点、节点编辑在第 5 步补齐。
 */

import { Path as FabricPath, Circle } from 'fabric'
import { pushNode, nodeCount, nodeList } from '../models/nodes.js'
import { getRoadPreset } from '../models/roadPresets.js'
import { getActiveTool } from '../ui/toolbar.js'
import { updateStatus } from '../ui/statusbar.js'
import { ptsToPath } from '../core/RoadLayer.js'

const DOT_RADIUS_PX = 3.5
const PREVIEW_STROKE_PX = 3

export class PenTool {
  constructor({ container, camera, store, roadLayer, renderer, selectTool }) {
    this.container = container
    this.camera = camera
    this.store = store
    this.roadLayer = roadLayer
    this.renderer = renderer
    this.selectTool = selectTool

    this.draft = null // { preset, points: [x,y,z,...] }
    this.cursor = null // 橡皮筋终点（世界坐标）
    this.previewLine = null
    this.dots = []

    // 缩放时预览线宽/圆点半径保持屏幕恒定
    camera.subscribe(() => {
      if (this.previewLine) {
        this.previewLine.set('strokeWidth', PREVIEW_STROKE_PX / camera.scale)
      }
      for (const d of this.dots) d.set('radius', DOT_RADIUS_PX / camera.scale)
      if (this.draft) renderer.canvas.requestRenderAll()
    })

    this._bind()
  }

  get active() {
    return getActiveTool() === 'pen'
  }

  _bind() {
    this.container.addEventListener('pointerdown', (e) => {
      if (!this.active || e.button !== 0) return
      if (!this.draft) this._startDraft()
      const p = this._pointer(e)
      const w = this.camera.screenToWorld(p.x, p.y)
      pushNode(this.draft.points, { x: w.x, y: w.y, z: 0 })
      this._rebuild()
    })

    this.container.addEventListener('pointermove', (e) => {
      if (!this.active || !this.draft) return
      const p = this._pointer(e)
      this.cursor = this.camera.screenToWorld(p.x, p.y)
      this._rebuildLine()
    })

    this.container.addEventListener('dblclick', (e) => {
      if (!this.active || !this.draft) return
      e.preventDefault()
      // 双击的第二次单击已添加节点，先移除再闭合
      if (nodeCount(this.draft.points) > 0) this.draft.points.length -= 3
      this._finish()
    })

    document.addEventListener('keydown', (e) => {
      if (!this.active || !this.draft) return
      if (e.key === 'Escape') {
        e.preventDefault()
        this.cancel()
      } else if (e.key === 'Enter') {
        e.preventDefault()
        this._finish()
      } else if (e.key === 'Backspace') {
        e.preventDefault()
        this._popNode()
      }
    })
  }

  _startDraft() {
    this.draft = { preset: 'secondary', points: [] }
    this.cursor = null
    this.previewLine = null
    this.dots = []
    updateStatus({ message: '钢笔绘制中：单击加点，Enter/双击完成，Esc 取消' })
  }

  _pointer(e) {
    const r = this.container.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }

  /** 重建节点圆点 + 折线 */
  _rebuild() {
    this._clearDots()
    const pts = nodeList(this.draft.points)
    const preset = getRoadPreset(this.draft.preset)
    for (const n of pts) {
      const dot = new Circle({
        left: n.x,
        top: n.y,
        radius: DOT_RADIUS_PX / this.camera.scale,
        fill: '#1a73e8',
        originX: 'center',
        originY: 'center',
      })
      this.dots.push(dot)
      this.renderer.canvas.add(dot)
    }
    if (!this.previewLine) {
      this.previewLine = new FabricPath('', {
        stroke: preset.outlineColor,
        strokeWidth: PREVIEW_STROKE_PX / this.camera.scale,
        strokeLineCap: 'round',
        strokeLineJoin: 'round',
        fill: '',
      })
      this.renderer.canvas.add(this.previewLine)
    }
    this._rebuildLine()
    this.renderer.canvas.requestRenderAll()
  }

  /** 重建预览折线（含橡皮筋段） */
  _rebuildLine() {
    if (!this.previewLine) return
    const pts = nodeList(this.draft.points)
    if (!pts.length) return
    let d = ptsToPath(pts)
    if (this.cursor) d += ` L ${this.cursor.x} ${this.cursor.y}`
    this.previewLine.set('path', d)
    this.renderer.canvas.requestRenderAll()
  }

  _popNode() {
    if (nodeCount(this.draft.points) > 0) {
      this.draft.points.length -= 3
      this._rebuild()
    }
  }

  /** 完成绘制：写入 store 并选中新道路 */
  _finish() {
    if (!this.draft) return
    const pts = [...this.draft.points]
    this._cleanup()
    if (nodeCount(pts) >= 2) {
      const road = this.store.addRoad({ preset: 'secondary', points: pts, z: 0 })
      this.selectTool.select(road.id)
      updateStatus({ message: `已添加道路 ${road.id}` })
    } else {
      updateStatus({ message: '道路至少需要 2 个节点' })
    }
  }

  /** 取消绘制（外部切换工具时也会调用） */
  cancel() {
    if (!this.draft) return
    this._cleanup()
    updateStatus({ message: '已取消绘制' })
  }

  _cleanup() {
    this._clearDots()
    if (this.previewLine) {
      this.renderer.canvas.remove(this.previewLine)
      this.previewLine = null
    }
    this.draft = null
    this.cursor = null
    this.renderer.canvas.requestRenderAll()
  }

  _clearDots() {
    for (const d of this.dots) this.renderer.canvas.remove(d)
    this.dots = []
  }
}
