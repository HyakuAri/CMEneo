/**
 * 铁路工具（轨道交通/航线绘制）
 *
 * 交互内核与钢笔一致（单击角点/拖动平滑点、灰色预览、首点虚线闭合、Enter 完成、Esc 取消、
 * Backspace 删点、右键删草稿点、PageUp/Down 预调 Z）；无吸附（铁路不参与道路吸附）。
 * 与区域差异：可**开环**（Enter 完成即开环）也可闭环（点击首点）；最少 2 点完成。
 * 端点续绘（第 9 部分）：靠近开环铁路端点高亮，点击从该端点续绘延长本线（自动反转保形）；
 *   续绘中画到另一条线端点 -> Enter 合并两条线；画回本线另一端点 -> Enter 闭合；按住 Alt 新建。
 * 样式：铁路（6px 黑描边 + 内部黑白相间）/ 地铁（3px 纯填充）/ 航线（8px 虚线），左面板色块切换。
 */

import { Path as FabricPath, Circle } from 'fabric'
import {
  pushNode,
  nodeCount,
  nodeList,
  getNode,
  roundCoord,
  reversePoints,
  STRIDE,
} from '../models/nodes.js'
import { samePoint } from '../core/roadGeometry.js'
import { getActiveTool, getActiveRailPresetId, onRailPresetChange } from '../ui/toolbar.js'
import { getRailPreset } from '../models/railPresets.js'
import { updateStatus } from '../ui/statusbar.js'

const PREVIEW_STROKE_PX = 3
const DOT_RADIUS_PX = 3.5
const HANDLE_RADIUS_PX = 3
const NODE_HIT_PX = 12 // 右键删点命中半径
const CLOSE_PX = 14 // 闭合提示阈值（屏幕像素）
const ENDPOINT_PX = 14 // 端点续绘吸附阈值（屏幕像素）
const PREVIEW_COLOR = '#9aa0a6'
const HANDLE_COLOR = '#6b7280'
const ACCENT = '#1a73e8'
const CONNECTOR_COLOR = 'rgba(107, 114, 128, 0.55)'

export class RailTool {
  constructor({ container, camera, store, railRenderer, renderer, selectTool }) {
    this.container = container
    this.camera = camera
    this.store = store
    this.railRenderer = railRenderer
    this.renderer = renderer
    this.selectTool = selectTool

    this.draft = null
    this.pending = null
    this.dragHandle = null
    this.cursor = null
    this.alt = false
    this.pendingZ = 0 // 未开始绘制时预调的 Z
    this.continue = null // 续绘目标 { roadId, road, nodeIndex }（端点续绘）
    this.endpointSnap = null // 端点吸附：{ roadId, road, nodeIndex }（靠近开环铁路端点）
    this.endpointMarker = null // 端点吸附高亮标记
    this._lastEndpointSnap = null
    this._hintShown = false
    this.previewLine = null
    this.dots = []
    this.handleMarkers = []
    this.connectors = null
    this.closureLine = null
    this._lastPath = null
    this._baseX = camera.baseX
    this._baseY = camera.baseY

    camera.subscribe(() => {
      if (this._baseX !== camera.baseX || this._baseY !== camera.baseY) {
        this._baseX = camera.baseX
        this._baseY = camera.baseY
        this._rebuild()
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

    // 绘制中切换铁路样式：同步草稿字段（新铁路按最新所选样式生成）
    onRailPresetChange(() => {
      if (this.draft) {
        const p = this._currentPreset()
        this.draft.preset = p.id
        this.draft.width = p.width
        this.draft.fill = p.fill
        this.draft.stroke = p.stroke
        this.draft.dashed = p.dashed
      }
    })
  }

  get active() {
    return getActiveTool() === 'rail'
  }

  /** 当前铁路样式预设 */
  _currentPreset() {
    return getRailPreset(getActiveRailPresetId())
  }

  _bind() {
    this.container.addEventListener('pointerdown', (e) => {
      if (e.button === 2) {
        this._deleteNodeAt(e)
        return
      }
      if (!this.active || e.button !== 0) return
      const pt = this._pointer(e)
      this.cursor = this.camera.screenToWorld(pt.x, pt.y)
      if (!this.draft) {
        // 端点续绘：靠近开环铁路端点优先，其次选择工具选中的端点节点；按住 Alt 则新建
        let cont = null
        if (!e.altKey) {
          if (this.endpointSnap) {
            cont = {
              roadId: this.endpointSnap.roadId,
              road: this.endpointSnap.road,
              nodeIndex: this.endpointSnap.nodeIndex,
            }
          } else {
            cont = this._continueTarget()
          }
        }
        if (cont) {
          // 续绘：本次点击仅锚定端点（不加点），橡皮筋从端点连向光标
          this._startDraft(cont)
          this.pending = null
          this.dragHandle = null
          this._rebuild()
          return
        }
        this._startDraft(null)
      }

      // 闭合：靠近首点且未按 Alt -> 闭环完成（续绘模式禁用闭合，避免闭环回锚点）
      if (!this.continue && !this.alt && this._closureActive()) {
        this._finish(true)
        return
      }

      // 续绘模式下：端点吸附优先（点击端点 = 合并/闭合目标，精确吸附，不分裂目标线）
      const useEndpoint = this.continue && !this.alt && this.endpointSnap
      let wx, wy
      if (useEndpoint) {
        const en = getNode(this.endpointSnap.road.points, this.endpointSnap.nodeIndex)
        wx = en.x
        wy = en.y
      } else {
        wx = this.cursor.x
        wy = this.cursor.y
      }
      pushNode(this.draft.points, { x: wx, y: wy, z: 0 })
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
      this._computeEndpointSnap(this.alt)
      if (this.draft) {
        if (this.pending !== null && (e.buttons & 1)) {
          this.dragHandle = { x: this.cursor.x, y: this.cursor.y }
        }
        this._rebuild()
      } else {
        this._updateEndpointMarker()
        this._maybeHintContinue()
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
        // 铁路模式：调整绘制 Z（未开始绘制也可预调）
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

  // ---------- 闭合 ----------

  _closureActive() {
    if (this.continue) return false // 续绘模式禁用闭合（避免闭环回锚点）
    if (!this.draft || this.pending !== null) return false
    if (nodeCount(this.draft.points) < 2 || !this.cursor) return false
    const first = getNode(this.draft.points, 0)
    const d = Math.hypot(this.cursor.x - first.x, this.cursor.y - first.y) * this.camera.scale
    return d <= CLOSE_PX
  }

  // ---------- 端点吸附（续绘） ----------

  /** 端点吸附：鼠标靠近开环铁路端点（index 0 或 n-1）时记录续绘目标；Alt 取消 */
  _computeEndpointSnap(alt) {
    this.endpointSnap = !alt && this.cursor ? this._findEndpointAt(this.cursor.x, this.cursor.y) : null
  }

  /** 点附近的开环铁路端点（合并/闭合目标）：返回 { roadId, road, nodeIndex } 或 null（闭合线无端点） */
  _findEndpointAt(wx, wy) {
    let best = null
    let bestD = ENDPOINT_PX
    for (const rail of this.store.getMap().rails) {
      if (rail.closed) continue
      const n = nodeCount(rail.points)
      if (n < 2) continue
      for (const idx of [0, n - 1]) {
        const node = getNode(rail.points, idx)
        const d = Math.hypot(wx - node.x, wy - node.y) * this.camera.scale
        if (d <= bestD) {
          bestD = d
          best = { roadId: rail.id, road: rail, nodeIndex: idx }
        }
      }
    }
    return best
  }

  /** 端点吸附高亮标记（仅在铁路激活且无草稿时显示） */
  _updateEndpointMarker() {
    if (this.endpointMarker) {
      this.renderer.canvas.remove(this.endpointMarker)
      this.endpointMarker = null
    }
    const show = this.active && !this.draft && this.endpointSnap
    if (show) {
      const node = getNode(this.endpointSnap.road.points, this.endpointSnap.nodeIndex)
      this.endpointMarker = new Circle({
        left: node.x - this._baseX,
        top: node.y - this._baseY,
        radius: 6 / this.camera.scale,
        stroke: ACCENT,
        strokeWidth: 2 / this.camera.scale,
        fill: 'rgba(26, 115, 232, 0.12)',
        originX: 'center',
        originY: 'center',
        objectCaching: false, // ★ 矢量重绘
      })
      this.renderer.canvas.add(this.endpointMarker)
      const key = `${this.endpointSnap.roadId}#${this.endpointSnap.nodeIndex}`
      if (this._lastEndpointSnap !== key) {
        this._lastEndpointSnap = key
        updateStatus({ message: '端点续绘：点击从此端点延长本线（按住 Alt 新建铁路）' })
      }
    } else if (this._lastEndpointSnap) {
      this._lastEndpointSnap = null
    }
    this.renderer.canvas.requestRenderAll()
  }

  /** 续绘目标：选择工具选中了开环铁路的端点节点（index 0 或 n-1）时返回，否则 null */
  _continueTarget() {
    const sel = this.selectTool?.railSel
    if (!sel || sel.id == null || sel.nodeIndex == null) return null
    const rail = this.store.getRail(sel.id)
    if (!rail || rail.closed) return null
    const n = nodeCount(rail.points)
    if (n < 2 || (sel.nodeIndex !== 0 && sel.nodeIndex !== n - 1)) return null
    return { roadId: rail.id, road: rail, nodeIndex: sel.nodeIndex }
  }

  /** 续绘就绪提示（仅一次，避免状态栏刷屏） */
  _maybeHintContinue() {
    const ready = !this.alt && !!this._continueTarget()
    if (ready && !this._hintShown) {
      this._hintShown = true
      updateStatus({ message: '续绘：从选中端点继续延长铁路（按住 Alt 新建铁路）' })
    } else if (!ready) {
      this._hintShown = false
    }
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
    // 第 15 步：空白/无吸附点处右键 = 取消本次创建（回滚续绘反转，不留历史）
    if (best < 0) {
      this.cancel()
      updateStatus({ message: '已取消绘制' })
      return
    }
    if (this.continue && best === 0) {
      updateStatus({ message: '续绘锚点为铁路端点，不可删除' })
      return
    }
    this.draft.points.splice(best * STRIDE, STRIDE)
    this.pending = null
    this.dragHandle = null
    this._rebuild()
    updateStatus({ message: '已删除节点' })
  }

  _startDraft(cont = null) {
    // 撤销事务：一次绘制 = 一个事务（含续绘反转/合并/闭合）；Esc/切工具 = rollback
    this.store.beginTransaction()
    const p = this._currentPreset()
    this.draft = { points: [], z: this.pendingZ ?? 0 }
    this.continue = null
    this.endpointSnap = null
    this._lastEndpointSnap = null
    this.pending = null
    this.dragHandle = null
    this.previewLine = null
    this.dots = []
    this.handleMarkers = []
    this.connectors = null
    this.closureLine = null
    this._lastPath = null
    this._hintShown = false
    this._updateEndpointMarker() // 隐藏端点吸附标记
    if (cont) {
      // 起点端点（index 0）：先把铁路反转，使续绘点成为末节点（形状不变，手柄角色互换）
      if (cont.nodeIndex === 0) {
        const reversed = reversePoints(cont.road.points)
        this.store.updateRail(cont.road.id, { points: reversed })
        this.selectTool.selectRail(cont.road.id, nodeCount(reversed) - 1, null)
        cont.road = this.store.getRail(cont.road.id)
        cont.nodeIndex = nodeCount(reversed) - 1
      }
      // 锚点 = 端点副本（含双手柄：预览首段曲线与最终渲染一致）
      const last = getNode(cont.road.points, nodeCount(cont.road.points) - 1)
      pushNode(this.draft.points, last)
      this.draft.z = cont.road.z ?? 0
      this.continue = cont
      updateStatus({ z: this.draft.z, message: '续绘：从选中端点继续延长铁路（按住 Alt 新建铁路）' })
    } else {
      updateStatus({
        z: this.draft.z,
        message: `铁路绘制（${p.label}，Z=${this.draft.z}）：单击加点，拖动出曲线，点击首点闭合，Enter 完成，PageUp/Down 调 Z，Esc 取消`,
      })
    }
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
          objectCaching: false, // ★ 矢量重绘
        }
      )
      this.renderer.canvas.add(this.closureLine)
    }

    this._rebuildPreviewLine()
    this._updateEndpointMarker()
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
        objectCaching: false, // ★ 手柄直线杆矢量重绘（缓存位图随缩放放大失真）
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
      objectCaching: false, // ★ 矢量重绘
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
    if (this.pending === null && this.cursor && !this._closureActive()) {
      d += ` L ${this.cursor.x - bx} ${this.cursor.y - by}`
    }
    return d
  }

  _popNode() {
    // 续绘模式至少保留锚点（1 个节点）
    const min = this.continue ? 1 : 0
    if (nodeCount(this.draft.points) > min) {
      this.draft.points.length -= STRIDE
      this.pending = null
      this.dragHandle = null
      this._rebuild()
    }
  }

  /** 完成绘制：续绘模式追加到原铁路，否则新建铁路；最少 2 点；新建后不选中（一个撤销事务） */
  _finish(closed) {
    if (!this.draft) return
    this.store.beginTransaction() // 幂等
    try {
      if (this.continue) {
        this._finishContinue()
        return
      }
      const pts = [...this.draft.points]
      const p = this._currentPreset()
      const z = this.draft.z ?? this.pendingZ ?? 0
      for (let i = 0; i < nodeCount(pts); i++) pts[i * STRIDE + 2] = z // 绘制 Z 写入每个节点
      this._cleanup()
      if (nodeCount(pts) >= 2) {
        const rail = this.store.addRail({
          preset: p.id,
          width: p.width,
          fill: p.fill,
          stroke: p.stroke,
          dashed: p.dashed,
          points: pts,
          z,
          closed,
        })
        this.selectTool.clearAllSelection()
        updateStatus({ message: `已添加${p.label} ${rail.id}（Z=${z}${closed ? '，闭合' : ''}）` })
      } else {
        updateStatus({ message: '铁路至少需要 2 个节点' })
      }
    } finally {
      this.store.commitTransaction()
    }
  }

  /**
   * 续绘完成：
   *   最后节点命中开环铁路端点 ->
   *     同一条线另一端点 -> 闭合（末节点吸附首点、去重、closed=true）
   *     另一条线端点     -> 合并（A + 新段 + B，B 反转使被点击端点成为首节点，删除 B）
   *   未命中端点 -> 普通延长（追加到原铁路）
   */
  _finishContinue() {
    const cont = this.continue
    const railA = this.store.getRail(cont.roadId)
    const z = this.draft.z ?? railA?.z ?? 0
    let add = this.draft.points.slice(STRIDE) // 去掉锚点
    // 丢弃与锚点重合的首个新增节点（点击端点本身产生的零长段）
    if (add.length >= STRIDE && samePoint(getNode(add, 0), getNode(this.draft.points, 0))) {
      add = add.slice(STRIDE)
    }
    let n = nodeCount(add)
    // 终点端点判定（合并/闭合目标）
    let end = null
    if (n > 0) {
      const last = getNode(add, n - 1)
      end = this._findEndpointAt(last.x, last.y)
      // 画回锚点本身不算闭合/合并
      if (end && end.roadId === cont.roadId && end.nodeIndex === cont.nodeIndex) end = null
    }
    this._cleanup()
    if (!railA) {
      updateStatus({ message: '原铁路已不存在，续绘取消' })
      return
    }
    // 未命中端点：普通延长
    if (!end) {
      if (n === 0) {
        updateStatus({ message: '未添加新节点' })
        return
      }
      for (let i = 0; i < n; i++) add[i * STRIDE + 2] = z
      const merged = [...railA.points, ...add]
      this.store.updateRail(railA.id, { points: merged })
      this.selectTool.clearAllSelection()
      updateStatus({ message: `已延长铁路 ${railA.id}（新增 ${n} 个节点）` })
      return
    }
    if (end.roadId === cont.roadId) {
      // 闭合：画回本线另一端 -> 末节点吸附到首点并去掉，闭合铁路
      const first = getNode(railA.points, 0)
      const lastIdx = (n - 1) * STRIDE
      add[lastIdx] = first.x
      add[lastIdx + 1] = first.y
      add = add.slice(0, lastIdx) // 末节点与首点重合，去掉
      n = nodeCount(add)
      for (let i = 0; i < n; i++) add[i * STRIDE + 2] = z
      const merged = [...railA.points, ...add]
      this.store.updateRail(railA.id, { points: merged, closed: true })
      this.selectTool.clearAllSelection()
      updateStatus({ message: `已闭合铁路 ${railA.id}（新增 ${n} 个节点）` })
      return
    }
    // 合并两条线：A + 新段 + B（B 反转使被点击端点成为首节点）
    const railB = this.store.getRail(end.roadId)
    if (!railB) {
      updateStatus({ message: '目标铁路已不存在，仅延长本线' })
      for (let i = 0; i < n; i++) add[i * STRIDE + 2] = z
      const merged = [...railA.points, ...add]
      this.store.updateRail(railA.id, { points: merged })
      this.selectTool.clearAllSelection()
      return
    }
    add = add.slice(0, (n - 1) * STRIDE) // 末节点与 B 首节点重合，去掉
    n = nodeCount(add)
    for (let i = 0; i < n; i++) add[i * STRIDE + 2] = z
    const bPoints = end.nodeIndex === 0 ? railB.points : reversePoints(railB.points)
    const merged = [...railA.points, ...add, ...bPoints]
    this.store.updateRail(railA.id, { points: merged })
    this.store.removeRail(railB.id)
    this.selectTool.clearAllSelection()
    updateStatus({ message: `已合并铁路 ${railA.id} + ${railB.id} 为一条（新增 ${n} 个节点）` })
  }

  cancel() {
    if (!this.draft) return
    this._cleanup()
    // 回滚本绘制事务（恢复 pre 态：撤销续绘反转，不留历史）
    this.store.rollbackTransaction()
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
    this.continue = null
    this.endpointSnap = null
    this._lastEndpointSnap = null
    this._hintShown = false
    this._lastPath = null
    this._updateEndpointMarker()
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
