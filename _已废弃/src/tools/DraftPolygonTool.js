/**
 * DraftPolygonTool：区域类工具的**共用绘制内核**（第 22 步抽出的基类）
 *
 * 用户要求（第 21 步）：抽屉里的「区域增添」「区域删除」**操作方式与「区域」工具完全一样**
 * ——单击加点、拖动出曲线（平滑点）、点首点/Enter 闭合、Esc 取消、Backspace 退点、右键删点。
 *
 * 历史问题：RegionTool 把这套内核写在自己身上，RegionEraseTool 于是走了另一套
 * "点击/框选删整个区域"的交互，与用户要的"用钢笔工具的像区域那样按轮廓删除"完全不符。
 * 抽出基类后：三个区域类工具共用同一套手指记忆，差异只在 `finishOutline()`。
 *
 * 子类需要提供：
 *   - `isActive()`：当前是否激活（读 toolbar 的当前工具）；
 *   - `finishOutline(points)`：轮廓闭合后的收尾动作。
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
import { getRegionType } from '../models/regionPresets.js'
import { updateStatus } from '../ui/statusbar.js'

const PREVIEW_STROKE_PX = 3
const DOT_RADIUS_PX = 3.5
const HANDLE_RADIUS_PX = 3
const NODE_HIT_PX = 12 // 右键删点命中半径
const CLOSE_PX = 14 // 闭合提示阈值（屏幕像素）
const PREVIEW_COLOR = '#9aa0a6'
const HANDLE_COLOR = '#6b7280'
const ACCENT = '#1a73e8'
const CONNECTOR_COLOR = 'rgba(107, 114, 128, 0.55)'

export class DraftPolygonTool {
  constructor({ container, camera, renderer }) {
    this.container = container
    this.camera = camera
    this.renderer = renderer

    this.draft = null
    this.pending = null
    this.dragHandle = null
    this.cursor = null
    this.alt = false
    this.previewLine = null
    this.dots = []
    this.handleMarkers = []
    this.connectors = null
    this.closureLine = null
    this._lastPath = null
    this._baseX = camera.baseX
    this._baseY = camera.baseY
  }

  /** 子类覆写：当前是否激活 */
  isActive() {
    return false
  }

  /** 子类覆写：轮廓闭合（含 Enter 强制闭合）后调用 */
  finishOutline() {}

  /** 子类可在 _startDraft 后追加提示 */
  statusHint() {
    return ''
  }

  subscribeCamera() {
    this.camera.subscribe(() => {
      if (this._baseX !== this.camera.baseX || this._baseY !== this.camera.baseY) {
        this._baseX = this.camera.baseX
        this._baseY = this.camera.baseY
        this._rebuild()
        return
      }
      if (!this.draft) return
      if (this.previewLine) this.previewLine.set('strokeWidth', PREVIEW_STROKE_PX / this.camera.scale)
      const dotR = DOT_RADIUS_PX / this.camera.scale
      for (const d of this.dots) d.set('radius', dotR)
      const hR = HANDLE_RADIUS_PX / this.camera.scale
      for (const m of this.handleMarkers) m.set('radius', hR)
      if (this.connectors) this.connectors.set('strokeWidth', 1 / this.camera.scale)
      if (this.closureLine) this.closureLine.set('strokeWidth', 1.5 / this.camera.scale)
      this.renderer.canvas.requestRenderAll()
    })
  }

  bind() {
    // 基类只负责挂监听；这里用「指针是否命中自己」的两段式判断（基类无 store/selectTool）
    this.container.addEventListener('pointerdown', (e) => {
      if (!this.isActive()) return
      if (e.button === 2) {
        this._deleteNodeAt(e)
        return
      }
      if (e.button !== 0) return
      this.onPointerDown(e)
    })

    this.container.addEventListener('pointermove', (e) => {
      if (!this.isActive()) return
      this.onPointerMove(e)
    })

    this.container.addEventListener('pointerup', (e) => {
      if (!this.isActive()) return
      if (e.button !== 0) return
      this.onPointerUp(e)
    })

    this.container.addEventListener('pointercancel', () => {
      if (!this.isActive()) return
      this.pending = null
      this.dragHandle = null
      this._rebuild()
    })

    document.addEventListener('keydown', (e) => {
      if (!this.isActive()) return
      if (e.key === 'Escape') {
        if (this.draft) {
          e.preventDefault()
          this.cancel()
        }
      } else if (e.key === 'Enter') {
        if (this.draft) {
          e.preventDefault()
          this._commitPending()
          this._finish()
        }
      } else if (e.key === 'Backspace') {
        if (this.draft) {
          e.preventDefault()
          this._popNode()
        }
      }
    })
  }

  // ---------- 指针（基类默认实现；子类通常直接复用） ----------

  onPointerDown(e) {
    const pt = this._pointer(e)
    this.cursor = this.camera.screenToWorld(pt.x, pt.y)
    if (!this.draft) this._startDraft()

    // 闭合：靠近首点且未按 Alt -> 完成
    if (!this.alt && this._closureActive()) {
      this._finish()
      return
    }

    pushNode(this.draft.points, { x: this.cursor.x, y: this.cursor.y, z: 0 })
    this.pending = nodeCount(this.draft.points) - 1
    this.dragHandle = null
    this.container.setPointerCapture?.(e.pointerId)
    this._rebuild()
  }

  onPointerMove(e) {
    const p = this._pointer(e)
    this.cursor = this.camera.screenToWorld(p.x, p.y)
    this.alt = e.altKey
    if (this.draft) {
      if (this.pending !== null && e.buttons & 1) {
        this.dragHandle = { x: this.cursor.x, y: this.cursor.y }
      }
      this._rebuild()
    }
  }

  onPointerUp() {
    this._commitPending()
  }

  // ---------- 草稿生命周期 ----------

  /** 子类覆写以开启撤销事务（基类不知道 store） */
  beginDraftTransaction() {}

  rollbackDraftTransaction() {}

  _startDraft() {
    this.beginDraftTransaction()
    this.draft = { points: [], z: 0 }
    this.pending = null
    this.dragHandle = null
    this.previewLine = null
    this.dots = []
    this.handleMarkers = []
    this.connectors = null
    this.closureLine = null
    this._lastPath = null
    updateStatus({ message: this.statusHint() })
  }

  _commitPending() {
    if (this.pending === null || !this.draft) return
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

  _closureActive() {
    if (!this.draft || this.pending !== null) return false
    if (nodeCount(this.draft.points) < 3 || !this.cursor) return false
    const first = getNode(this.draft.points, 0)
    const d = Math.hypot(this.cursor.x - first.x, this.cursor.y - first.y) * this.camera.scale
    return d <= CLOSE_PX
  }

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
    // 空白/无吸附点处右键 = 取消本次创建（不留历史）
    if (best < 0) {
      this.cancel()
      return
    }
    this.draft.points.splice(best * STRIDE, STRIDE)
    this.pending = null
    this.dragHandle = null
    this._rebuild()
    updateStatus({ message: '已删除节点' })
  }

  _popNode() {
    if (nodeCount(this.draft.points) > 0) {
      this.draft.points.length -= STRIDE
      this.pending = null
      this.dragHandle = null
      this._rebuild()
    }
  }

  /** 闭合完成：交出节点快照给子类，然后清理草稿（**不**回滚事务：子类要么写入要么自行回滚） */
  _finish() {
    if (!this.draft) return
    const pts = [...this.draft.points]
    this._cleanup()
    if (nodeCount(pts) < 3) {
      this.rollbackDraftTransaction()
      updateStatus({ message: '区域至少需要 3 个节点' })
      return
    }
    this.finishOutline(pts)
  }

  cancel() {
    if (!this.draft) return
    this._cleanup()
    this.rollbackDraftTransaction()
    updateStatus({ message: '已取消绘制' })
  }

  _pointer(e) {
    const r = this.container.getBoundingClientRect?.() || { left: 0, top: 0 }
    return { x: e.clientX - r.left, y: e.clientY - r.top }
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
          objectCaching: false, // ★ 矢量重绘
        })
      )
    })
    for (const d of this.dots) this.renderer.canvas.add(d)

    this._buildHandleMarkers(pts, bx, by)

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
          objectCaching: false,
        }
      )
      this.renderer.canvas.add(this.closureLine)
    }

    this._rebuildPreviewLine()
    this.renderer.canvas.requestRenderAll()
  }

  _buildHandleMarkers(pts, bx, by) {
    if (!pts.length) return
    const hR = HANDLE_RADIUS_PX / this.camera.scale
    const segs = []
    for (let i = 0; i < pts.length; i++) {
      const n = pts[i]
      const dragging = this.pending === i && this.dragHandle
      if (!dragging && n.ix === n.x && n.iy === n.y && n.ox === n.x && n.oy === n.y) continue
      let ox = n.ox - bx
      let oy = n.oy - by
      let ix = n.ix - bx
      let iy = n.iy - by
      if (dragging) {
        ox = this.dragHandle.x - bx
        oy = this.dragHandle.y - by
        ix = 2 * n.x - this.dragHandle.x - bx
        iy = 2 * n.y - this.dragHandle.y - by
      }
      const nx = n.x - bx
      const ny = n.y - by
      this.handleMarkers.push(
        new Circle({ left: ox, top: oy, radius: hR, fill: dragging ? ACCENT : HANDLE_COLOR, originX: 'center', originY: 'center', objectCaching: false }),
        new Circle({ left: ix, top: iy, radius: hR, fill: PREVIEW_COLOR, originX: 'center', originY: 'center', objectCaching: false })
      )
      segs.push(`M ${nx} ${ny} L ${ox} ${oy} M ${nx} ${ny} L ${ix} ${iy}`)
    }
    if (segs.length) {
      this.connectors = new FabricPath(segs.join(' '), {
        stroke: CONNECTOR_COLOR,
        strokeWidth: 1 / this.camera.scale,
        fill: '',
        objectCaching: false,
      })
      this.renderer.canvas.add(this.connectors)
    }
    for (const m of this.handleMarkers) this.renderer.canvas.add(m)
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
      objectCaching: false,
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

/** 区域类工具共用的绘制提示（subclass 可拼接自己的收尾语义） */
export function regionDrawHint(type, tail = '') {
  const base = `区域绘制（${getRegionType(type).label}）：单击加点，拖动出曲线，点击首点或 Enter 闭合，Esc 取消`
  return tail ? `${base}；${tail}` : base
}
