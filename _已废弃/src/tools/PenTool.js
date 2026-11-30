/**
 * 钢笔工具（直线段 + PS 风格三次贝塞尔 + 闭合 + 吸附支路 + 端点续绘/合并/闭合）
 *
 * 交互（仅当激活工具为 pen 时生效）：
 *   单击          添加角点（两侧直线，拐点锐角）
 *   点击并拖动     该点成为平滑点：出向手柄 = 拖动点，入向手柄 = 镜像
 *   移动（未按下） 灰色橡皮筋预览（恒直线）
 *   靠近首点      虚线提示可闭合，点击闭环（Alt 按住则继续绘制不闭合）
 *   靠近已有线段  高亮目标路 + 吸附标记，点击吸附到线上创建分支
 *                 （交点两路共享：目标路同步插入共享节点）
 *   靠近开环道路端点 高亮端点，点击从该端点续绘延长本线
 *   续绘中画到另一条线端点 -> Enter 合并两条线为一条
 *   续绘中画回本线另一端点 -> Enter 闭合道路
 *   右键节点      删除草稿中该节点
 *   Enter         完成绘制（开环/续绘合并/闭合；双击不再完成，防误操作）
 *   Esc 取消；Backspace 删上一个点
 *
 * 预览对象（线条/节点圆点/手柄标记/连接线/吸附标记/闭合虚线/端点高亮）直接挂
 * fabric 画布，坐标相对相机基准点（world - base）。
 */

import { Path as FabricPath, Circle } from 'fabric'
import {
  pushNode,
  nodeCount,
  nodeList,
  getNode,
  roundCoord,
  reversePoints,
  reverseNodeStyles,
  normalizeNodeStyles,
  STRIDE,
} from '../models/nodes.js'
import { nearestOnRoad, splitRoadAt, samePoint } from '../core/roadGeometry.js'
import { getActiveTool, getActiveStyleId, onStyleIdChange } from '../ui/toolbar.js'
import { getStyleById } from '../models/roadStyles.js'
import { updateStatus } from '../ui/statusbar.js'

const PREVIEW_STROKE_PX = 3
const DOT_RADIUS_PX = 3.5
const HANDLE_RADIUS_PX = 3
const NODE_HIT_PX = 12 // 右键删点命中半径
const SNAP_PX = 12 // 吸附阈值（屏幕像素）
const CLOSE_PX = 14 // 闭合提示阈值（屏幕像素）
const ENDPOINT_PX = 14 // 端点续绘吸附阈值（屏幕像素）
const PREVIEW_COLOR = '#9aa0a6'
const HANDLE_COLOR = '#6b7280'
const ACCENT = '#1a73e8'
const CONNECTOR_COLOR = 'rgba(107, 114, 128, 0.55)'

export class PenTool {
  constructor({ container, camera, store, roadRenderer, renderer, selectTool }) {
    this.container = container
    this.camera = camera
    this.store = store
    this.roadRenderer = roadRenderer
    this.renderer = renderer
    this.selectTool = selectTool

    this.draft = null
    this.pending = null
    this.dragHandle = null
    this.cursor = null
    this.alt = false
    this.snap = null // { roadId, segIndex, t, x, y }
    this.pendingZ = 0 // 未开始绘制时预调的 Z
    this.continue = null // 续绘目标 { roadId, road, nodeIndex }（端点续绘）
    this.endpointSnap = null // 端点吸附：{ roadId, road, nodeIndex }（钢笔靠近开环道路端点）
    this.endpointMarker = null // 端点吸附高亮标记
    this._lastEndpointSnap = null // 提示去重（roadId#nodeIndex）
    this._hintShown = false // 续绘就绪提示只显示一次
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

    // 绘制中切换样式：同步草稿样式（新道路按最新所选样式生成）
    onStyleIdChange(() => {
      if (this.draft) {
        const st = this._currentStyle()
        this.draft.styleId = st.id
        this.draft.preset = st.preset
        this.draft.width = st.width
        this.draft.fill = st.fill
        this.draft.stroke = st.stroke
      }
    })
  }

  /** 当前绘制样式（内置或自定义） */
  _currentStyle() {
    return getStyleById(getActiveStyleId(), this.store.getMap().styles || [])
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
      // 点击即光标位置：切换钢笔后首击立即落点（默认就绪，无需先点画布"激活"）
      const pt = this._pointer(e)
      this.cursor = this.camera.screenToWorld(pt.x, pt.y)
      if (!this.draft) {
        // 续绘：端点吸附优先（钢笔靠近开环道路端点），其次选择工具选中的端点节点；
        // 按住 Alt 则不续绘（新建道路）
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

      // 续绘模式下：端点吸附优先（点击端点 = 合并/闭合目标，精确吸附、不分裂目标线）
      const useEndpoint = this.continue && !this.alt && this.endpointSnap
      const useSnap = !useEndpoint && !this.alt && this.snap
      let wx, wy
      if (useEndpoint) {
        const en = getNode(this.endpointSnap.road.points, this.endpointSnap.nodeIndex)
        wx = en.x
        wy = en.y
      } else {
        wx = useSnap ? this.snap.x : this.cursor.x
        wy = useSnap ? this.snap.y : this.cursor.y
      }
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
      this._computeEndpointSnap(this.alt)
      if (this.draft) {
        if (this.pending !== null && (e.buttons & 1)) {
          this.dragHandle = { x: this.cursor.x, y: this.cursor.y }
        }
        this._rebuild()
      } else {
        this._updateSnapMarker()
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

    // 注意：钢笔绘制完成仅支持 Enter（双击不再完成，防止误操作）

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
    this.roadRenderer.flash(next ? next.roadId : null)
  }

  // ---------- 端点吸附（续绘本线） ----------

  /** 端点吸附：鼠标靠近开环道路端点（index 0 或 n-1）时记录续绘目标；Alt 取消 */
  _computeEndpointSnap(alt) {
    this.endpointSnap = !alt && this.cursor ? this._findEndpointAt(this.cursor.x, this.cursor.y) : null
  }

  /**
   * 点附近的开环道路端点（合并/闭合目标）：
   * 返回 { roadId, road, nodeIndex } 或 null（闭合道路无端点，跳过）。
   */
  _findEndpointAt(wx, wy) {
    let best = null
    let bestD = ENDPOINT_PX
    for (const road of this.store.getMap().roads) {
      if (road.closed) continue
      const n = nodeCount(road.points)
      if (n < 2) continue
      for (const idx of [0, n - 1]) {
        const node = getNode(road.points, idx)
        const d = Math.hypot(wx - node.x, wy - node.y) * this.camera.scale
        if (d <= bestD) {
          bestD = d
          best = { roadId: road.id, road, nodeIndex: idx }
        }
      }
    }
    return best
  }

  /** 端点吸附高亮标记（仅在钢笔激活且无草稿时显示） */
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
        updateStatus({ message: '端点续绘：点击从此端点延长本线（按住 Alt 新建道路）' })
      }
    } else if (this._lastEndpointSnap) {
      this._lastEndpointSnap = null
    }
    this.renderer.canvas.requestRenderAll()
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
    // 第 15 步：空白/无吸附点处右键 = 取消本次创建（回滚续绘反转/吸附插入，不留历史）
    if (best < 0) {
      this.cancel()
      updateStatus({ message: '已取消绘制' })
      return
    }
    if (this.continue && best === 0) {
      updateStatus({ message: '续绘锚点为道路端点，不可删除' })
      return
    }
    this.draft.points.splice(best * STRIDE, STRIDE)
    this.pending = null
    this.dragHandle = null
    this._rebuild()
    updateStatus({ message: '已删除节点' })
  }

  _startDraft(cont = null) {
    // 撤销事务：一次绘制 = 一个事务（含续绘反转、吸附插入共享节点、最终新建/合并），
    // Esc/切工具 = rollback（撤销快照恢复，绘制中插入目标路的节点一并回退）
    this.store.beginTransaction()
    const st = this._currentStyle()
    this.draft = {
      styleId: st.id,
      preset: st.preset,
      width: st.width,
      fill: st.fill,
      stroke: st.stroke,
      points: [],
      z: this.pendingZ ?? 0,
    }
    this.continue = null
    this.endpointSnap = null
    this._lastEndpointSnap = null
    this.pending = null
    this.dragHandle = null
    // 注意：不清 this.cursor——首击落点依赖点击位置即光标（默认就绪）；
    // 续绘锚定后橡皮筋也从锚点连向点击处，随后由 pointermove 更新。
    this.previewLine = null
    this.dots = []
    this.handleMarkers = []
    this.connectors = null
    this.closureLine = null
    this._lastPath = null
    this._hintShown = false
    this._updateEndpointMarker() // 隐藏端点吸附标记
    if (cont) {
      // 起点端点（index 0）：先把道路反转，使续绘点成为末节点（形状不变，手柄角色互换）
      if (cont.nodeIndex === 0) {
        const reversed = reversePoints(cont.road.points)
        this.store.updateRoad(cont.road.id, {
          points: reversed,
          nodeStyles: reverseNodeStyles(cont.road.nodeStyles),
        })
        this.selectTool.select(cont.road.id, nodeCount(reversed) - 1)
        cont.road = this.store.getRoad(cont.road.id)
        cont.nodeIndex = nodeCount(reversed) - 1
      }
      // 锚点 = 端点副本（含双手柄：预览首段曲线与最终渲染一致）
      const last = getNode(cont.road.points, nodeCount(cont.road.points) - 1)
      pushNode(this.draft.points, last)
      this.draft.z = cont.road.z ?? 0
      this.continue = cont
      updateStatus({ z: this.draft.z, message: '续绘：从选中端点继续延长道路（按住 Alt 新建道路）' })
    } else {
      updateStatus({ z: 0, message: '钢笔绘制：单击加点，拖动出曲线，PageUp/Down 调 Z，Enter 完成，Esc 取消' })
    }
  }

  _pointer(e) {
    const r = this.container.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }

  // ---------- 端点续绘 ----------

  /** 续绘目标：选择工具选中了开环道路的端点节点（index 0 或 n-1）时返回，否则 null */
  _continueTarget() {
    const id = this.selectTool?.selectedId
    const idx = this.selectTool?.nodeIndex
    if (id == null || idx == null) return null
    const road = this.store.getRoad(id)
    if (!road || road.closed) return null
    const n = nodeCount(road.points)
    if (n < 2 || (idx !== 0 && idx !== n - 1)) return null
    return { roadId: road.id, road, nodeIndex: idx }
  }

  /** 续绘就绪提示（仅一次，避免状态栏刷屏） */
  _maybeHintContinue() {
    const ready = !this.alt && !!this._continueTarget()
    if (ready && !this._hintShown) {
      this._hintShown = true
      updateStatus({ message: '续绘：从选中端点继续延长道路（按住 Alt 新建道路）' })
    } else if (!ready) {
      this._hintShown = false
    }
  }

  /**
   * 续绘完成：
   *   最后节点命中开环道路端点 ->
   *     同一条线另一端点 -> 闭合（末节点吸附首点、去重、closed=true）
   *     另一条线端点     -> 合并（A + 新段 + B，B 反转使被点击端点成为首节点，删除 B）
   *   未命中端点 -> 普通延长（追加到原道路）
   */
  _finishContinue() {
    const cont = this.continue
    const roadA = this.store.getRoad(cont.roadId)
    const z = this.draft.z ?? roadA?.z ?? 0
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
    if (!roadA) {
      updateStatus({ message: '原道路已不存在，续绘取消' })
      return
    }
    // 未命中端点：普通延长
    if (!end) {
      if (n === 0) {
        updateStatus({ message: '未添加新节点' })
        return
      }
      for (let i = 0; i < n; i++) add[i * STRIDE + 2] = z
      const merged = [...roadA.points, ...add]
      const styles = normalizeNodeStyles(roadA.nodeStyles, nodeCount(roadA.points)).concat(new Array(n).fill(null))
      this.store.updateRoad(roadA.id, { points: merged, nodeStyles: styles })
      this.selectTool.clearAllSelection()
      updateStatus({ message: `已延长道路 ${roadA.id}（新增 ${n} 个节点）` })
      return
    }
    if (end.roadId === cont.roadId) {
      // 闭合：画回本线另一端 -> 末节点吸附到首点并去掉，闭合道路
      const first = getNode(roadA.points, 0)
      const lastIdx = (n - 1) * STRIDE
      add[lastIdx] = first.x
      add[lastIdx + 1] = first.y
      add = add.slice(0, lastIdx) // 末节点与首点重合，去掉
      n = nodeCount(add)
      for (let i = 0; i < n; i++) add[i * STRIDE + 2] = z
      const merged = [...roadA.points, ...add]
      const styles = normalizeNodeStyles(roadA.nodeStyles, nodeCount(roadA.points)).concat(new Array(n).fill(null))
      this.store.updateRoad(roadA.id, { points: merged, closed: true, nodeStyles: styles })
      this.selectTool.clearAllSelection()
      updateStatus({ message: `已闭合道路 ${roadA.id}（新增 ${n} 个节点）` })
      return
    }
    // 合并两条线：A + 新段 + B（B 反转使被点击端点成为首节点）
    const roadB = this.store.getRoad(end.roadId)
    if (!roadB) {
      updateStatus({ message: '目标道路已不存在，仅延长本线' })
      for (let i = 0; i < n; i++) add[i * STRIDE + 2] = z
      const merged = [...roadA.points, ...add]
      const styles = normalizeNodeStyles(roadA.nodeStyles, nodeCount(roadA.points)).concat(new Array(n).fill(null))
      this.store.updateRoad(roadA.id, { points: merged, nodeStyles: styles })
      this.selectTool.clearAllSelection()
      return
    }
    add = add.slice(0, (n - 1) * STRIDE) // 末节点与 B 首节点重合，去掉
    n = nodeCount(add)
    for (let i = 0; i < n; i++) add[i * STRIDE + 2] = z
    const bPoints = end.nodeIndex === 0 ? roadB.points : reversePoints(roadB.points)
    const bStyles = normalizeNodeStyles(roadB.nodeStyles, nodeCount(roadB.points))
    const styles = [
      ...normalizeNodeStyles(roadA.nodeStyles, nodeCount(roadA.points)),
      ...new Array(n).fill(null),
      ...(end.nodeIndex === 0 ? bStyles : reverseNodeStyles(bStyles)),
    ]
    const merged = [...roadA.points, ...add, ...bPoints]
    this.store.updateRoad(roadA.id, { points: merged, nodeStyles: styles })
    this.store.removeRoad(roadB.id)
    this.selectTool.clearAllSelection()
    updateStatus({ message: `已合并道路 ${roadA.id} + ${roadB.id} 为一条（新增 ${n} 个节点）` })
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
          objectCaching: false, // ★ 矢量重绘
        }
      )
      this.renderer.canvas.add(this.closureLine)
    }

    this._rebuildPreviewLine()
    this._updateSnapMarker()
    this._updateEndpointMarker()
    this.renderer.canvas.requestRenderAll()
  }

  /**
   * 贝塞尔手柄标记（草稿期间持续显示，不随松手消失）：
   * 所有非角点节点显示出向/入向手柄圆点 + 连接线；
   * 正在拖动（pending + dragHandle）的节点用动态手柄（入向 = 镜像）。
   */
  _buildHandleMarkers(pts, bx, by) {
    if (!pts.length) return
    const hR = HANDLE_RADIUS_PX / this.camera.scale
    const segs = []
    for (let i = 0; i < pts.length; i++) {
      const n = pts[i]
      const dragging = this.pending === i && this.dragHandle
      // 拖动中的新节点（points 内仍是角点）也要显示动态手柄
      if (!dragging && n.ix === n.x && n.iy === n.y && n.ox === n.x && n.oy === n.y) continue
      let ox = n.ox - bx
      let oy = n.oy - by
      let ix = n.ix - bx
      let iy = n.iy - by
      if (dragging) {
        // 拖动中：出向 = 拖动点（强调色），入向 = 镜像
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
        objectCaching: false, // ★ 矢量重绘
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
    // 松手后的橡皮筋：恒为直线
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

  /** 完成绘制：续绘模式追加到原道路，否则新建道路并选中（一个撤销事务） */
  _finish(closed) {
    if (!this.draft) return
    this.store.beginTransaction() // 幂等：_startDraft 已开启则忽略
    try {
      if (this.continue) {
        this._finishContinue()
        return
      }
      const pts = [...this.draft.points]
      const z = this.draft.z ?? 0
      const preset = this.draft.preset ?? 'secondary'
      const styleId = this.draft.styleId ?? `preset:${preset}`
      const width = this.draft.width
      const fill = this.draft.fill
      const stroke = this.draft.stroke
      // 绘制 Z 写入每个节点（z 按节点计算）与道路级 z
      for (let i = 0; i < nodeCount(pts); i++) pts[i * STRIDE + 2] = z
      this._cleanup()
      if (nodeCount(pts) >= 2) {
        const road = this.store.addRoad({
          preset,
          styleId,
          width,
          fill,
          stroke,
          points: pts,
          z,
          closed,
        })
        // 用户确认：完成后不选中（无高亮）——彻底复位选择工具状态（标记/高亮/面板）
        this.selectTool.clearAllSelection()
        updateStatus({ message: `已添加${closed ? '闭合' : ''}道路 ${road.id}（Z=${z}）` })
      } else {
        updateStatus({ message: '道路至少需要 2 个节点' })
      }
    } finally {
      this.store.commitTransaction()
    }
  }

  cancel() {
    if (!this.draft) return
    this._cleanup()
    // 回滚本绘制事务（恢复 pre 态：撤销续绘反转/吸附插入，不留历史）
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
    this.snap = null
    this.continue = null
    this.endpointSnap = null
    this._lastEndpointSnap = null
    this._hintShown = false
    this._lastPath = null
    this.roadRenderer.flash(null)
    this._updateSnapMarker()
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
