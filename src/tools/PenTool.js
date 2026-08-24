/**
 * 钢笔工具（直线段 + PS 风格三次贝塞尔）
 *
 * 交互（仅当激活工具为 pen 时生效）：
 *   单击          添加角点（corner），两侧段均为直线，拐点锐角
 *   点击并拖动     该点成为平滑点：拖动位置为出向手柄，镜像生成入向手柄，
 *                 两端同时出现手柄（PS 默认行为），上一段随之弯曲
 *   移动（未按下） 灰色橡皮筋预览（始终为直线：只有拉动才是曲线）
 *   右键节点       删除草稿中该节点（未确认线段支持删点）
 *   Enter / 双击  完成绘制（至少 2 个节点）
 *   Esc           取消当前绘制
 *   Backspace     删除上一个节点
 *
 * 节点数据为 stride 7 扁平数组（x,y,z,ix,iy,ox,oy）。
 * 预览对象（线条/节点圆点/手柄标记/连接线）直接挂在 fabric 画布上，均为灰色；
 * 预览线在路径变化时重建 fabric.Path 对象（fabric 的 set('path') 不重解析几何）。
 * 预览坐标相对相机基准点（world - base），rebase 时整体重建。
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

const PREVIEW_STROKE_PX = 3 // 预览线宽（屏幕像素）
const DOT_RADIUS_PX = 3.5 // 节点圆点半径
const HANDLE_RADIUS_PX = 3 // 手柄标记半径
const NODE_HIT_PX = 12 // 右键删点命中半径
const PREVIEW_COLOR = '#9aa0a6' // 预览灰（线条/节点/入向手柄）
const HANDLE_COLOR = '#6b7280' // 出向手柄标记灰
const CONNECTOR_COLOR = 'rgba(107, 114, 128, 0.55)' // 手柄连接线
const DOUBLE_CLICK_SNAP_KM = 0.02 // 双击去重判定距离（20m）

export class PenTool {
  constructor({ container, camera, store, roadLayer, renderer, selectTool }) {
    this.container = container
    this.camera = camera
    this.store = store
    this.roadLayer = roadLayer
    this.renderer = renderer
    this.selectTool = selectTool

    this.draft = null // { preset, points: [x,y,z,ix,iy,ox,oy,...] }
    this.pending = null // 当前按下未松开的节点索引
    this.dragHandle = null // 拖拽中的出向手柄（世界坐标）
    this.cursor = null // 橡皮筋终点（世界坐标）
    this.previewLine = null
    this.dots = []
    this.handleMarkers = [] // 拖拽中的两个手柄标记
    this.connectors = null // 拖拽中的手柄连接线
    this._lastPath = null // 预览线去重
    this._baseX = camera.baseX
    this._baseY = camera.baseY

    // 缩放时预览线宽/圆点/手柄/连接线保持屏幕恒定；rebase 时整体重建
    camera.subscribe(() => {
      if (!this.draft) return
      if (this._baseX !== camera.baseX || this._baseY !== camera.baseY) {
        this._baseX = camera.baseX
        this._baseY = camera.baseY
        this._rebuild()
        return
      }
      if (this.previewLine) {
        this.previewLine.set('strokeWidth', PREVIEW_STROKE_PX / camera.scale)
      }
      const dotR = DOT_RADIUS_PX / camera.scale
      for (const d of this.dots) d.set('radius', dotR)
      const hR = HANDLE_RADIUS_PX / camera.scale
      for (const m of this.handleMarkers) m.set('radius', hR)
      if (this.connectors) {
        this.connectors.set('strokeWidth', 1 / camera.scale)
      }
      this.renderer.canvas.requestRenderAll()
    })

    this._bind()
  }

  get active() {
    return getActiveTool() === 'pen'
  }

  _bind() {
    this.container.addEventListener('pointerdown', (e) => {
      if (e.button === 2) {
        this._deleteNodeAt(e)
        return
      }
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
      // 按住拖动：拖动点充当出向手柄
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

    this.container.addEventListener('contextmenu', (e) => {
      if (!this.active || !this.draft) return
      e.preventDefault()
      this._deleteNodeAt(e)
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

  /** 右键删除草稿中命中的节点（移除最近的一个） */
  _deleteNodeAt(e) {
    if (!this.draft || nodeCount(this.draft.points) === 0) return
    const p = this._pointer(e)
    const pts = nodeList(this.draft.points)
    let best = -1
    let bestD = NODE_HIT_PX
    for (let i = 0; i < pts.length; i++) {
      const s = this.camera.worldToScreen(pts[i].x, pts[i].y)
      const d = Math.hypot(p.x - s.x, p.y - s.y)
      if (d < bestD) {
        bestD = d
        best = i
      }
    }
    if (best < 0) return
    this.draft.points.splice(best * STRIDE, STRIDE)
    this.pending = null
    this.dragHandle = null
    this._rebuild()
    updateStatus({ message: '已删除节点' })
  }

  _startDraft() {
    this.draft = { preset: 'secondary', points: [] }
    this.pending = null
    this.dragHandle = null
    this.cursor = null
    this.previewLine = null
    this.dots = []
    this.handleMarkers = []
    this.connectors = null
    this._lastPath = null
    updateStatus({ message: '钢笔绘制中：单击加点，点击拖动出曲线手柄，右键删点，Enter/双击完成，Esc 取消' })
  }

  _pointer(e) {
    const r = this.container.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }

  /** 提交当前按下的节点：拖动则写入平滑点双手柄（出向 + 入向镜像） */
  _commitPending() {
    if (this.pending === null) return
    const p = this.pending
    if (this.dragHandle) {
      const k = p * STRIDE
      const px = this.draft.points[k]
      const py = this.draft.points[k + 1]
      this.draft.points[k + 5] = roundCoord(this.dragHandle.x) // 出向
      this.draft.points[k + 6] = roundCoord(this.dragHandle.y)
      this.draft.points[k + 3] = roundCoord(2 * px - this.dragHandle.x) // 入向镜像
      this.draft.points[k + 4] = roundCoord(2 * py - this.dragHandle.y)
    }
    this.pending = null
    this.dragHandle = null
    this._rebuild()
  }

  /** 重建全部预览：节点圆点 + 手柄标记/连接线 + 预览线（坐标相对基准点） */
  _rebuild() {
    this._clearOverlays()
    const pts = nodeList(this.draft.points)
    const bx = this._baseX
    const by = this._baseY
    const dotR = DOT_RADIUS_PX / this.camera.scale
    for (const n of pts) {
      const dot = new Circle({
        left: n.x - bx,
        top: n.y - by,
        radius: dotR,
        fill: PREVIEW_COLOR,
        originX: 'center',
        originY: 'center',
      })
      this.dots.push(dot)
      this.renderer.canvas.add(dot)
    }
    this._buildHandleMarkers(pts, bx, by)
    this._rebuildPreviewLine()
    this.renderer.canvas.requestRenderAll()
  }

  /** 拖拽中的平滑点：出向 + 入向两个手柄标记与连接线 */
  _buildHandleMarkers(pts, bx, by) {
    if (this.pending === null || !this.dragHandle || !pts.length) return
    const P = pts[this.pending]
    if (!P) return
    const out = { x: this.dragHandle.x - bx, y: this.dragHandle.y - by }
    const inn = { x: 2 * P.x - this.dragHandle.x - bx, y: 2 * P.y - this.dragHandle.y - by }
    const hR = HANDLE_RADIUS_PX / this.camera.scale
    this.handleMarkers.push(
      new Circle({ left: out.x, top: out.y, radius: hR, fill: HANDLE_COLOR, originX: 'center', originY: 'center' }),
      new Circle({ left: inn.x, top: inn.y, radius: hR, fill: PREVIEW_COLOR, originX: 'center', originY: 'center' })
    )
    for (const m of this.handleMarkers) this.renderer.canvas.add(m)
    this.connectors = new FabricPath(
      `M ${P.x - bx} ${P.y - by} L ${out.x} ${out.y} M ${P.x - bx} ${P.y - by} L ${inn.x} ${inn.y}`,
      { stroke: CONNECTOR_COLOR, strokeWidth: 1 / this.camera.scale, fill: '' }
    )
    this.renderer.canvas.add(this.connectors)
  }

  /** 预览线：路径变化时重建 fabric.Path（set('path') 不会重解析几何） */
  _rebuildPreviewLine() {
    const d = this._buildPreviewPath()
    if (!d) return
    if (this.previewLine && d === this._lastPath) return // 形状未变
    if (this.previewLine) this.renderer.canvas.remove(this.previewLine)
    this.previewLine = new FabricPath(d, {
      stroke: PREVIEW_COLOR,
      strokeWidth: PREVIEW_STROKE_PX / this.camera.scale,
      strokeLineCap: 'round',
      strokeLineJoin: 'round',
      fill: '',
    })
    this._lastPath = d
    this.renderer.canvas.add(this.previewLine)
  }

  /** 组装预览路径（坐标相对基准点；拖拽段实时镜像；橡皮筋恒为直线） */
  _buildPreviewPath() {
    const pts = nodeList(this.draft.points)
    if (!pts.length) return ''
    const bx = this._baseX
    const by = this._baseY
    const c = (n) => ({ x: n.x - bx, y: n.y - by, ix: n.ix - bx, iy: n.iy - by, ox: n.ox - bx, oy: n.oy - by })
    const local = pts.map(c)
    let d = `M ${local[0].x} ${local[0].y}`
    const last = local.length - 1
    for (let i = 1; i <= last; i++) {
      const prev = local[i - 1]
      const cur = local[i]
      let ox = prev.ox
      let oy = prev.oy
      let ix = cur.ix
      let iy = cur.iy
      // 拖拽中的段：终点节点的入向手柄实时镜像
      if (this.pending === i && this.dragHandle) {
        ix = 2 * cur.x - (this.dragHandle.x - bx)
        iy = 2 * cur.y - (this.dragHandle.y - by)
      }
      const straight = ox === prev.x && oy === prev.y && ix === cur.x && iy === cur.y
      d += straight
        ? ` L ${cur.x} ${cur.y}`
        : ` C ${ox} ${oy}, ${ix} ${iy}, ${cur.x} ${cur.y}`
    }
    // 松手后的橡皮筋：始终直线预览（只有拉动才是曲线）
    if (this.pending === null && this.cursor) {
      d += ` L ${this.cursor.x - bx} ${this.cursor.y - by}`
    }
    return d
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
    this._lastPath = null
    this.renderer.canvas.requestRenderAll()
  }

  _clearOverlays() {
    for (const d of this.dots) this.renderer.canvas.remove(d)
    this.dots = []
    for (const m of this.handleMarkers) this.renderer.canvas.remove(m)
    this.handleMarkers = []
    if (this.connectors) {
      this.renderer.canvas.remove(this.connectors)
      this.connectors = null
    }
  }
}
