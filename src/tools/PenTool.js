/**
 * 钢笔工具（直线段 + PS 风格三次贝塞尔 + 闭合 + 吸附支路）
 *
 * 交互（仅当激活工具为 pen 时生效）：
 *   单击          添加角点（两侧直线，拐点锐角）
 *   点击并拖动     该点成为平滑点：出向手柄 = 拖动点，入向手柄 = 镜像
 *   移动（未按下） 灰色橡皮筋预览（恒直线）
 *   靠近首点      虚线提示可闭合，点击闭环（Alt 按住则继续绘制不闭合）
 *   靠近已有线段  高亮目标路 + 吸附标记，点击吸附到线上创建分支
 *                 （交点两路共享：目标路同步插入共享节点）
 *   右键节点      删除草稿中该节点
 *   Enter / 双击  完成绘制（开环）；Esc 取消；Backspace 删上一个点
 *
 * 预览对象（线条/节点圆点/手柄标记/连接线/吸附标记/闭合虚线）直接挂
 * fabric 画布，坐标相对相机基准点（world - base）。
 */

import { Path as FabricPath, Circle } from 'fabric'
import {
  pushNode,
  nodeCount,
  nodeList,
  getNode,
  roundCoord,
  STRIDE,
} from '../models/nodes.js'
import { nearestOnRoad, splitRoadAt } from '../core/roadGeometry.js'
import { getActiveTool } from '../ui/toolbar.js'
import { updateStatus } from '../ui/statusbar.js'

const PREVIEW_STROKE_PX = 3
const DOT_RADIUS_PX = 3.5
const HANDLE_RADIUS_PX = 3
const NODE_HIT_PX = 12 // 右键删点命中半径
const SNAP_PX = 12 // 吸附阈值（屏幕像素）
const CLOSE_PX = 14 // 闭合提示阈值（屏幕像素）
const PREVIEW_COLOR = '#9aa0a6'
const HANDLE_COLOR = '#6b7280'
const ACCENT = '#1a73e8'
const CONNECTOR_COLOR = 'rgba(107, 114, 128, 0.55)'
const DOUBLE_CLICK_SNAP_KM = 0.02

export class PenTool {
  constructor({ container, camera, store, roadLayer, renderer, selectTool }) {
    this.container = container
    this.camera = camera
    this.store = store
    this.roadLayer = roadLayer
    this.renderer = renderer
    this.selectTool = selectTool

    this.draft = null
    this.pending = null
    this.dragHandle = null
    this.cursor = null
    this.alt = false
    this.snap = null // { roadId, segIndex, t, x, y }
    this.pendingZ = 0 // 未开始绘制时预调的 Z
    this.previewLine = null
    this.dots = []
    this.handleMarkers = []
    this.connectors = null
    this.snapMarker = null
    this.closureLine = null
    this._lastPath = null
    this._baseX = camera.baseX
    this._baseY = camera.baseY

    camera.subscribe(() => {
      if (this._baseX !== camera.baseX || this._baseY !== camera.baseY) {
        this._baseX = camera.baseX
        this._baseY = camera.baseY
        this._rebuild()
        this._updateSnapMarker()
        return
      }
      if (!this.draft) return
      if (this.previewLine) this.previewLine.set('strokeWidth', PREVIEW_STROKE_PX / camera.scale)
      const dotR = DOT_RADIUS_PX / camera.scale
      for (const d of this.dots) d.set('radius', dotR)
      const hR = HANDLE_RADIUS_PX / camera.scale
      for (const m of this.handleMarkers) m.set('radius', hR)
      if (this.connectors) this.connectors.set('strokeWidth', 1 / camera.scale)
      if (this.closureLine) this.closureLine.set('strokeWidth', 1.5 / camera.scale)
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

      // 闭合：靠近首点且未按 Alt -> 闭环完成
      if (!this.alt && this._closureActive()) {
        this._finish(true)
        return
      }

      // 吸附点优先（Alt 取消吸附）
      const useSnap = !this.alt && this.snap
      const wx = useSnap ? this.snap.x : this.cursor.x
      const wy = useSnap ? this.snap.y : this.cursor.y
      pushNode(this.draft.points, { x: wx, y: wy, z: 0 })

      // 吸附到已有线段：交点两路共享（目标路同步插入共享节点）
      if (useSnap && this.snap.t > 0.01 && this.snap.t < 0.99) {
        const target = this.store.getRoad(this.snap.roadId)
        if (target) {
          target.points = splitRoadAt(target.points, this.snap.segIndex, this.snap.t, this.snap.x, this.snap.y, target.closed)
          this.store.updateRoad(target.id, { points: target.points })
        }
      }

      this.pending = nodeCount(this.draft.points) - 1
      this.dragHandle = null
      this.container.setPointerCapture(e.pointerId)
      this._rebuild()
    })

    this.container.addEventListener('pointermove', (e) => {
      const p = this._pointer(e)
      this.cursor = this.camera.screenToWorld(p.x, p.y)
      this.alt = e.altKey
      if (!this.active) return
      this._computeSnap(this.alt)
      if (this.draft) {
        if (this.pending !== null && (e.buttons & 1)) {
          this.dragHandle = { x: this.cursor.x, y: this.cursor.y }
        }
        this._rebuild()
      } else {
        this._updateSnapMarker()
      }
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
      if (nodeCount(this.draft.points) >= 2) {
        const pts = nodeList(this.draft.points)
        const a = pts[pts.length - 1]
        const b = pts[pts.length - 2]
        if (Math.hypot(a.x - b.x, a.y - b.y) < DOUBLE_CLICK_SNAP_KM) {
          this.draft.points.length -= STRIDE
        }
      }
      this._finish(false)
    })

    document.addEventListener('keydown', (e) => {
      if (!this.active) return
      if (e.key === 'Escape') {
        if (this.draft) {
          e.preventDefault()
          this.cancel()
        }
      } else if (e.key === 'Enter') {
        if (this.draft) {
          e.preventDefault()
          this._commitPending()
          this._finish(false)
        }
      } else if (e.key === 'Backspace') {
        if (this.draft) {
          e.preventDefault()
          this._popNode()
        }
      } else if (e.key === 'PageUp' || e.key === 'PageDown') {
        // 钢笔模式：调整绘制道路的 Z（未开始绘制也可预调）
        e.preventDefault()
        const delta = e.key === 'PageUp' ? 1 : -1
        if (this.draft) {
          this.draft.z = (this.draft.z ?? 0) + delta
          updateStatus({ z: this.draft.z, message: `绘制 Z：${this.draft.z}` })
        } else {
          this.pendingZ += delta
          updateStatus({ z: this.pendingZ, message: `将绘制 Z：${this.pendingZ}` })
        }
      }
    })
  }

  // ---------- 吸附 ----------

  _computeSnap(alt) {
    let next = null
    if (!alt) {
      let bestD = Infinity
      for (const road of this.store.getMap().roads) {
        const near = nearestOnRoad(road.points, this.cursor.x, this.cursor.y, road.closed)
        if (near && near.dist * this.camera.scale <= SNAP_PX && near.dist < bestD) {
          bestD = near.dist
          next = { roadId: road.id, segIndex: near.segIndex, t: near.t, x: near.x, y: near.y }
        }
      }
    }
    this.snap = next
    this.roadLayer.flash(next ? next.roadId : null)
  }

  // ---------- 闭合 ----------

  _closureActive() {
    if (!this.draft || this.pending !== null) return false
    if (nodeCount(this.draft.points) < 2 || !this.cursor) return false
    const first = getNode(this.draft.points, 0)
    const d = Math.hypot(this.cursor.x - first.x, this.cursor.y - first.y) * this.camera.scale
    return d <= CLOSE_PX
  }

  // ---------- 右键删点 ----------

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
    this.draft = { preset: 'secondary', points: [], z: this.pendingZ ?? 0 }
    this.pending = null
    this.dragHandle = null
    this.cursor = null
    this.previewLine = null
    this.dots = []
    this.handleMarkers = []
    this.connectors = null
    this.closureLine = null
    this._lastPath = null
    updateStatus({ z: 0, message: '钢笔绘制：单击加点，拖动出曲线，PageUp/Down 调 Z，Enter 完成，Esc 取消' })
  }

  _pointer(e) {
    const r = this.container.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }

  _commitPending() {
    if (this.pending === null) return
    const p = this.pending
    if (this.dragHandle) {
      const k = p * STRIDE
      const px = this.draft.points[k]
      const py = this.draft.points[k + 1]
      this.draft.points[k + 5] = roundCoord(this.dragHandle.x)
      this.draft.points[k + 6] = roundCoord(this.dragHandle.y)
      this.draft.points[k + 3] = roundCoord(2 * px - this.dragHandle.x)
      this.draft.points[k + 4] = roundCoord(2 * py - this.dragHandle.y)
    }
    this.pending = null
    this.dragHandle = null
    this._rebuild()
  }

  // ---------- 预览渲染 ----------

  _rebuild() {
    this._clearOverlays()
    const pts = this.draft ? nodeList(this.draft.points) : []
    const bx = this._baseX
    const by = this._baseY
    const dotR = DOT_RADIUS_PX / this.camera.scale
    const closure = !this.alt && this._closureActive()
    pts.forEach((n, i) => {
      this.dots.push(
        new Circle({
          left: n.x - bx,
          top: n.y - by,
          radius: dotR,
          fill: closure && i === 0 ? ACCENT : PREVIEW_COLOR,
          originX: 'center',
          originY: 'center',
        })
      )
    })
    for (const d of this.dots) this.renderer.canvas.add(d)

    this._buildHandleMarkers(pts, bx, by)

    // 闭合虚线预览（最后节点 -> 首点）
    if (closure && pts.length >= 2) {
      const last = pts[pts.length - 1]
      const first = pts[0]
      this.closureLine = new FabricPath(
        `M ${last.x - bx} ${last.y - by} L ${first.x - bx} ${first.y - by}`,
        {
          stroke: PREVIEW_COLOR,
          strokeWidth: 1.5 / this.camera.scale,
          strokeDashArray: [6 / this.camera.scale, 4 / this.camera.scale],
          fill: '',
        }
      )
      this.renderer.canvas.add(this.closureLine)
    }

    this._rebuildPreviewLine()
    this._updateSnapMarker()
    this.renderer.canvas.requestRenderAll()
  }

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

  /** 吸附标记（独立于草稿，未开始绘制时也显示） */
  _updateSnapMarker() {
    if (this.snapMarker) {
      this.renderer.canvas.remove(this.snapMarker)
      this.snapMarker = null
    }
    if (this.snap && this.active) {
      this.snapMarker = new Circle({
        left: this.snap.x - this._baseX,
        top: this.snap.y - this._baseY,
        radius: 4 / this.camera.scale,
        stroke: ACCENT,
        strokeWidth: 2 / this.camera.scale,
        fill: 'rgba(26, 115, 232, 0.15)',
        originX: 'center',
        originY: 'center',
      })
      this.renderer.canvas.add(this.snapMarker)
    }
    this.renderer.canvas.requestRenderAll()
  }

  _rebuildPreviewLine() {
    if (!this.draft) return
    const d = this._buildPreviewPath()
    if (!d) return
    if (this.previewLine && d === this._lastPath) return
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
      if (this.pending === i && this.dragHandle) {
        ix = 2 * cur.x - (this.dragHandle.x - bx)
        iy = 2 * cur.y - (this.dragHandle.y - by)
      }
      const straight = ox === prev.x && oy === prev.y && ix === cur.x && iy === cur.y
      d += straight ? ` L ${cur.x} ${cur.y}` : ` C ${ox} ${oy}, ${ix} ${iy}, ${cur.x} ${cur.y}`
    }
    // 松手后的橡皮筋：恒为直线
    if (this.pending === null && this.cursor && !this._closureActive()) {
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
  _finish(closed) {
    if (!this.draft) return
    const pts = [...this.draft.points]
    const z = this.draft.z ?? 0
    // 绘制 Z 写入每个节点（z 按节点计算）与道路级 z
    for (let i = 0; i < nodeCount(pts); i++) pts[i * STRIDE + 2] = z
    this._cleanup()
    if (nodeCount(pts) >= 2) {
      const road = this.store.addRoad({ preset: 'secondary', points: pts, z, closed })
      this.selectTool.select(road.id)
      updateStatus({ message: `已添加${closed ? '闭合' : ''}道路 ${road.id}（Z=${z}）` })
    } else {
      updateStatus({ message: '道路至少需要 2 个节点' })
    }
  }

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
    this.snap = null
    this._lastPath = null
    this.roadLayer.flash(null)
    this._updateSnapMarker()
    updateStatus({ z: null })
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
    if (this.closureLine) {
      this.renderer.canvas.remove(this.closureLine)
      this.closureLine = null
    }
  }
}
