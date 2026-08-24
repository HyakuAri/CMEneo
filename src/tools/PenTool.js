/**
 * 钢笔工具（直线段 + 二次贝塞尔曲线）
 *
 * 交互（仅当激活工具为 pen 时生效）：
 *   单击          添加节点；两点之间默认直线段（拐点锐角）
 *   点击并拖动     拖动位置作为该段贝塞尔手柄（控制点），生成曲线
 *   移动（未按下） 灰色橡皮筋预览
 *   Enter / 双击  完成绘制（至少 2 个节点）
 *   Esc           取消当前绘制
 *   Backspace     删除上一个节点
 *
 * 节点数据为 stride 5 扁平数组（x,y,z,hx,hy），手柄 = 节点坐标时表示直线段。
 * 绘制中的道路先保存在本地草稿（不进入 store），完成时统一写入；
 * 预览对象（线条 + 节点圆点 + 手柄标记）直接挂在 fabric 画布上，均为灰色。
 */

import { Path as FabricPath, Circle } from 'fabric'
import {
  pushNode,
  nodeCount,
  nodeList,
  roundCoord,
  STRIDE,
} from '../models/nodes.js'
import { getActiveTool } from '../ui/toolbar.js'
import { updateStatus } from '../ui/statusbar.js'
import { ptsToPath } from '../core/RoadLayer.js'

const PREVIEW_STROKE_PX = 3 // 预览线宽（屏幕像素）
const DOT_RADIUS_PX = 3.5 // 节点圆点半径
const HANDLE_RADIUS_PX = 3 // 手柄标记半径
const PREVIEW_COLOR = '#9aa0a6' // 预览灰色（线条/节点）
const HANDLE_COLOR = '#6b7280' // 手柄标记灰
const DOUBLE_CLICK_SNAP_KM = 0.02 // 双击去重判定距离（20m）

export class PenTool {
  constructor({ container, camera, store, roadLayer, renderer, selectTool }) {
    this.container = container
    this.camera = camera
    this.store = store
    this.roadLayer = roadLayer
    this.renderer = renderer
    this.selectTool = selectTool

    this.draft = null // { preset, points: [x,y,z,hx,hy,...] }
    this.pending = null // 当前按下未松开的节点索引（其前一段手柄可拖动）
    this.dragHandle = null // 拖拽中的手柄（世界坐标）
    this.cursor = null // 橡皮筋终点（世界坐标）
    this.previewLine = null
    this.dots = []
    this.handleDot = null

    // 缩放时预览线宽/圆点/手柄半径保持屏幕恒定
    camera.subscribe(() => {
      if (!this.draft) return
      if (this.previewLine) {
        this.previewLine.set('strokeWidth', PREVIEW_STROKE_PX / camera.scale)
      }
      const dotR = DOT_RADIUS_PX / camera.scale
      for (const d of this.dots) d.set('radius', dotR)
      if (this.handleDot) this.handleDot.set('radius', HANDLE_RADIUS_PX / camera.scale)
      this.renderer.canvas.requestRenderAll()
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
      const w = this.camera.screenToWorld(this._pointer(e).x, this._pointer(e).y)
      pushNode(this.draft.points, { x: w.x, y: w.y, z: 0 })
      this.pending = nodeCount(this.draft.points) - 1
      this.dragHandle = null
      this.container.setPointerCapture(e.pointerId)
      this._rebuild()
    })

    this.container.addEventListener('pointermove', (e) => {
      const p = this._pointer(e)
      this.cursor = this.camera.screenToWorld(p.x, p.y)
      if (!this.active || !this.draft) return
      // 按住拖动：拖动点充当手柄
      if (this.pending !== null && (e.buttons & 1)) {
        this.dragHandle = { x: this.cursor.x, y: this.cursor.y }
      }
      this._rebuild()
    })

    this.container.addEventListener('pointerup', (e) => {
      if (e.button !== 0) return
      this._commitPending()
    })

    this.container.addEventListener('pointercancel', () => {
      this.pending = null
      this.dragHandle = null
      this._rebuild()
    })

    this.container.addEventListener('dblclick', (e) => {
      if (!this.active || !this.draft) return
      e.preventDefault()
      this._commitPending()
      // 双击的第二击已添加节点：与上一节点重合则移除，再闭合
      if (nodeCount(this.draft.points) >= 2) {
        const pts = nodeList(this.draft.points)
        const a = pts[pts.length - 1]
        const b = pts[pts.length - 2]
        if (Math.hypot(a.x - b.x, a.y - b.y) < DOUBLE_CLICK_SNAP_KM) {
          this.draft.points.length -= STRIDE
        }
      }
      this._finish()
    })

    document.addEventListener('keydown', (e) => {
      if (!this.active || !this.draft) return
      if (e.key === 'Escape') {
        e.preventDefault()
        this.cancel()
      } else if (e.key === 'Enter') {
        e.preventDefault()
        this._commitPending()
        this._finish()
      } else if (e.key === 'Backspace') {
        e.preventDefault()
        this._popNode()
      }
    })
  }

  _startDraft() {
    this.draft = { preset: 'secondary', points: [] }
    this.pending = null
    this.dragHandle = null
    this.cursor = null
    this.previewLine = null
    this.dots = []
    this.handleDot = null
    updateStatus({ message: '钢笔绘制中：单击加点，点击拖动出曲线，Enter/双击完成，Esc 取消' })
  }

  _pointer(e) {
    const r = this.container.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }

  /** 提交当前按下的节点：手柄写入前一节点（若有拖拽） */
  _commitPending() {
    if (this.pending === null) return
    if (this.dragHandle && this.pending >= 1) {
      const k = (this.pending - 1) * STRIDE
      this.draft.points[k + 3] = roundCoord(this.dragHandle.x)
      this.draft.points[k + 4] = roundCoord(this.dragHandle.y)
    }
    this.pending = null
    this.dragHandle = null
    this._rebuild()
  }

  /** 重建全部预览：节点圆点 + 手柄标记 + 折线 */
  _rebuild() {
    this._clearOverlays()
    const pts = nodeList(this.draft.points)
    const dotR = DOT_RADIUS_PX / this.camera.scale
    for (const n of pts) {
      const dot = new Circle({
        left: n.x,
        top: n.y,
        radius: dotR,
        fill: PREVIEW_COLOR,
        originX: 'center',
        originY: 'center',
      })
      this.dots.push(dot)
      this.renderer.canvas.add(dot)
    }
    if (this.dragHandle) {
      this.handleDot = new Circle({
        left: this.dragHandle.x,
        top: this.dragHandle.y,
        radius: HANDLE_RADIUS_PX / this.camera.scale,
        fill: HANDLE_COLOR,
        originX: 'center',
        originY: 'center',
      })
      this.renderer.canvas.add(this.handleDot)
    }
    if (!this.previewLine) {
      this.previewLine = new FabricPath('', {
        stroke: PREVIEW_COLOR,
        strokeWidth: PREVIEW_STROKE_PX / this.camera.scale,
        strokeLineCap: 'round',
        strokeLineJoin: 'round',
        fill: '',
      })
      this.renderer.canvas.add(this.previewLine)
    }
    this._updatePreviewPath()
    this.renderer.canvas.requestRenderAll()
  }

  /** 更新预览折线（含拖拽手柄段与松手后的橡皮筋） */
  _updatePreviewPath() {
    if (!this.previewLine) return
    const pts = nodeList(this.draft.points)
    if (!pts.length) return
    let d = `M ${pts[0].x} ${pts[0].y}`
    const last = pts.length - 1
    for (let i = 1; i <= last; i++) {
      const prev = pts[i - 1]
      const cur = pts[i]
      let hx = prev.hx
      let hy = prev.hy
      // 拖拽中的段：手柄实时跟随指针
      if (this.pending === i && this.dragHandle) {
        hx = this.dragHandle.x
        hy = this.dragHandle.y
      }
      d += hx === prev.x && hy === prev.y
        ? ` L ${cur.x} ${cur.y}`
        : ` Q ${hx} ${hy} ${cur.x} ${cur.y}`
    }
    // 松手后的橡皮筋（直线预览到光标）
    if (this.pending === null && this.cursor) {
      d += ` L ${this.cursor.x} ${this.cursor.y}`
    }
    this.previewLine.set('path', d)
  }

  _popNode() {
    if (nodeCount(this.draft.points) > 0) {
      this.draft.points.length -= STRIDE
      this.pending = null
      this.dragHandle = null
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
    this._clearOverlays()
    if (this.previewLine) {
      this.renderer.canvas.remove(this.previewLine)
      this.previewLine = null
    }
    this.draft = null
    this.pending = null
    this.dragHandle = null
    this.cursor = null
    this.renderer.canvas.requestRenderAll()
  }

  _clearOverlays() {
    for (const d of this.dots) this.renderer.canvas.remove(d)
    this.dots = []
    if (this.handleDot) {
      this.renderer.canvas.remove(this.handleDot)
      this.handleDot = null
    }
  }
}
