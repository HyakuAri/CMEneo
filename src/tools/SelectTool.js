/**
 * 选择工具：道路/节点/线段选择与编辑
 *
 * 交互（仅当激活工具为 select 时生效）：
 *   点击道路（第一次）    选中道路（高亮），显示全部节点标记；此时拖动 = 整体平移
 *   再次点击同一条线      选中该线段（两个端点高亮）；拖动 = 平移该段及其前后两个端点
 *   点击节点              选中节点（角点方块/平滑点圆形，平滑点带双手柄）
 *   拖动节点/手柄         移动节点 / 调曲线（默认镜像对称，Alt 分离）
 *   双击节点              角点 <-> 平滑点切换（转平滑给默认长度手柄）
 *   Delete/Backspace      道路级/线段级删整条；节点级：端点缩短，中间节点删整条
 *
 * 命中优先级：选中节点手柄 > 道路线（选最上层）> 该路节点 > 孤立节点兜底。
 */

import { Path as FabricPath, Circle, Rect } from 'fabric'
import {
  nodeList,
  nodeCount,
  getNode,
  roundCoord,
  deleteNode,
  removeVertex,
  isCorner,
  STRIDE,
} from '../models/nodes.js'
import { nearestOnRoad, splitRoadAt } from '../core/roadGeometry.js'
import { isSharedIntersection } from '../core/roadIntersections.js'
import { getActiveTool } from '../ui/toolbar.js'
import { updateStatus } from '../ui/statusbar.js'

const NODE_HIT_PX = 6 // 节点命中半径（与节点标记尺寸相当，点击线不误中节点）
const HANDLE_HIT_PX = 10 // 手柄命中半径
const ROAD_HIT_PX = 8 // 道路线命中半径
const NODE_SIZE_PX = 7 // 节点标记尺寸（方块边长/圆形直径）
const HANDLE_RADIUS_PX = 3.5 // 手柄标记半径
const ACCENT = '#1a73e8'
const NODE_COLOR = '#9aa0a6'
const HANDLE_COLOR = '#6b7280'
const CONNECTOR_COLOR = 'rgba(107, 114, 128, 0.55)'

export class SelectTool {
  constructor({ container, camera, store, roadLayer, renderer, onSelect }) {
    this.container = container
    this.camera = camera
    this.store = store
    this.roadLayer = roadLayer
    this.renderer = renderer
    this.onSelect = onSelect

    this.selectedId = null
    this.nodeIndex = null // null = 非节点级选中
    this.segmentIndex = null // null = 非线段级选中
    this.drag = null // { type: 'road'|'segment'|'node'|'in'|'out', road, index, lastX, lastY, changed }
    this.markers = [] // 节点标记（方块/圆形）
    this.handleMarkers = [] // 手柄标记
    this.connectors = null // 手柄连接线
    this._baseX = camera.baseX
    this._baseY = camera.baseY

    camera.subscribe(() => this._onCamera())
    store.subscribe(() => this._onStoreChange())
    this._bind()
  }

  _bind() {
    this.container.addEventListener('pointerdown', (e) => {
      // 右键：删除节点（路口共享节点受保护）
      if (e.button === 2 && getActiveTool() === 'select') {
        this._deleteNodeAt(e)
        return
      }
      if (getActiveTool() !== 'select' || e.button !== 0) return
      const p = this._pointer(e)
      const w = this.camera.screenToWorld(p.x, p.y)
      const hit = this._hitTest(p)
      if (!hit) {
        this.select(null, null, null)
        return
      }

      // 再次点击同一条线（非节点选中态）-> 选中线段并允许拖动该段
      if (
        hit.type === 'road' &&
        this.selectedId === hit.roadId &&
        this.nodeIndex === null &&
        this.segmentIndex === null
      ) {
        const seg = hit.segIndex ?? 0
        this.select(hit.roadId, null, seg)
        this.drag = {
          type: 'segment',
          road: this.store.getRoad(hit.roadId),
          index: seg,
          lastX: w.x,
          lastY: w.y,
          changed: false,
        }
        this.container.setPointerCapture(e.pointerId)
        return
      }

      // 第一次点击道路线 -> 选中道路，可整体平移
      if (hit.type === 'road') {
        this.select(hit.roadId, null, null)
        this.drag = {
          type: 'road',
          road: this.store.getRoad(hit.roadId),
          index: null,
          lastX: w.x,
          lastY: w.y,
          changed: false,
        }
        this.container.setPointerCapture(e.pointerId)
        return
      }

      // 节点/手柄
      this.select(hit.roadId, hit.nodeIndex, null)
      if (hit.type === 'node' || hit.type === 'in' || hit.type === 'out') {
        const road = this.store.getRoad(hit.roadId)
        this.drag = {
          type: hit.type,
          road,
          index: hit.nodeIndex,
          lastX: hit.wx ?? w.x,
          lastY: hit.wy ?? w.y,
          changed: false,
          extraRoads: [],
          // 拖动开始时一次性检测共享路口伙伴（此后移动期间不再重新检测，
          // 避免拖动节点偏离后检测失效导致"没有一起移动"）
          shared: hit.type === 'node' && road ? this._sharedNodes(road, hit.nodeIndex) : [],
        }
        this.container.setPointerCapture(e.pointerId)
      }
    })

    this.container.addEventListener('pointermove', (e) => {
      if (!this.drag) return
      const p = this._pointer(e)
      const w = this.camera.screenToWorld(p.x, p.y)
      this._applyDrag(w.x, w.y, e.altKey)
      this.drag.lastX = w.x
      this.drag.lastY = w.y
    })

    const endDrag = () => {
      if (!this.drag) return
      const { road, changed, extraRoads } = this.drag
      this.drag = null
      if (!road || !changed) return
      this.store.updateRoad(road.id, { points: [...road.points] })
      for (const r of extraRoads || []) {
        if (r.id !== road.id) this.store.updateRoad(r.id, { points: [...r.points] })
      }
    }
    this.container.addEventListener('pointerup', endDrag)
    this.container.addEventListener('pointercancel', endDrag)

    this.container.addEventListener('dblclick', (e) => {
      if (getActiveTool() !== 'select') return
      e.preventDefault()
      const p = this._pointer(e)
      const hit = this._hitTest(p)
      if (!hit) return
      if (hit.type === 'node') {
        this._toggleNodeType(hit.roadId, hit.nodeIndex)
      } else if (hit.type === 'road') {
        // 双击非节点线段处：插值新点（贝塞尔细分保形）
        const road = this.store.getRoad(hit.roadId)
        if (!road) return
        road.points = splitRoadAt(road.points, hit.segIndex, hit.t, hit.x, hit.y, road.closed)
        this.store.updateRoad(hit.roadId, { points: road.points })
      }
    })

    // 右键删除节点（路口共享节点受保护）
    this._deleteNodeAt = (e) => {
      const p = this._pointer(e)
      const hit = this._hitTest(p)
      if (!hit || hit.type !== 'node') return
      const roads = this.store.getMap().roads
      if (isSharedIntersection(roads, hit.roadId, hit.nodeIndex)) {
        updateStatus({ message: '路口节点为共享节点，不可删除' })
        return
      }
      const road = this.store.getRoad(hit.roadId)
      if (!road) return
      const res = removeVertex(road.points, hit.nodeIndex)
      if (res.action === 'remove') {
        this.store.removeRoad(hit.roadId)
        this.select(null, null, null)
      } else if (res.action === 'shorten' || res.action === 'vertex') {
        this.store.updateRoad(hit.roadId, { points: res.points })
        if (res.action === 'shorten') this.select(hit.roadId, null, null)
      }
      updateStatus({ message: '已删除节点' })
    }

    // Z 轴编辑：PageUp/PageDown 调整当前所选元素的 Z
    // 道路级 -> 道路 z；节点 -> 该节点 z；线段 -> 该段起点节点 z（只改所选线段，不改整条路）
    document.addEventListener('keydown', (e) => {
      if (getActiveTool() !== 'select' || !this.selectedId) return
      if (e.key !== 'PageUp' && e.key !== 'PageDown') return
      const road = this.store.getRoad(this.selectedId)
      if (!road) return
      e.preventDefault()
      const delta = e.key === 'PageUp' ? 1 : -1
      let newZ
      let message
      if (this.nodeIndex !== null) {
        const k = this.nodeIndex * STRIDE
        newZ = roundCoord(road.points[k + 2] + delta)
        road.points[k + 2] = newZ
        this.store.updateRoad(this.selectedId, { points: [...road.points] })
        message = `节点 Z：${newZ}`
      } else if (this.segmentIndex !== null) {
        const k = this.segmentIndex * STRIDE
        newZ = roundCoord(road.points[k + 2] + delta)
        road.points[k + 2] = newZ
        this.store.updateRoad(this.selectedId, { points: [...road.points] })
        message = `线段 Z：${newZ}`
      } else {
        newZ = roundCoord((road.z ?? 0) + delta)
        this.store.updateRoad(this.selectedId, { z: newZ })
        message = `道路 Z：${newZ}`
      }
      updateStatus({ z: newZ, message })
    })
  }

  // ---------- 命中检测 ----------

  _hitTest(p) {
    // 1) 选中节点的手柄（优先）
    if (this.nodeIndex !== null && this.selectedId) {
      const road = this.store.getRoad(this.selectedId)
      if (road) {
        const node = getNode(road.points, this.nodeIndex)
        if (!isCorner(node)) {
          const sIn = this.camera.worldToScreen(node.ix, node.iy)
          const sOut = this.camera.worldToScreen(node.ox, node.oy)
          if (Math.hypot(p.x - sIn.x, p.y - sIn.y) <= HANDLE_HIT_PX) {
            return { type: 'in', roadId: road.id, nodeIndex: this.nodeIndex, wx: node.ix, wy: node.iy }
          }
          if (Math.hypot(p.x - sOut.x, p.y - sOut.y) <= HANDLE_HIT_PX) {
            return { type: 'out', roadId: road.id, nodeIndex: this.nodeIndex, wx: node.ox, wy: node.oy }
          }
        }
      }
    }
    // 2) 道路线（贝塞尔曲线感知）：取最上层（z 最大，其次后插入）的命中道路
    const w = this.camera.screenToWorld(p.x, p.y)
    const roads = this.store.getMap().roads
    let topRoad = null
    let topRank = -1
    let topNear = null
    for (let ri = 0; ri < roads.length; ri++) {
      const road = roads[ri]
      if (nodeCount(road.points) < 2) continue
      const near = nearestOnRoad(road.points, w.x, w.y, road.closed)
      if (near && near.dist * this.camera.scale <= ROAD_HIT_PX) {
        const rank = road.z * 1e6 + ri // z 优先，后插入者更上层
        if (rank > topRank) {
          topRank = rank
          topRoad = road
          topNear = near
        }
      }
    }
    if (topRoad) {
      // 3) 该路上的节点命中（点击点靠近其节点则选中节点）
      const pts = nodeList(topRoad.points)
      for (let i = 0; i < pts.length; i++) {
        const s = this.camera.worldToScreen(pts[i].x, pts[i].y)
        if (Math.hypot(p.x - s.x, p.y - s.y) <= NODE_HIT_PX) {
          return { type: 'node', roadId: topRoad.id, nodeIndex: i, wx: pts[i].x, wy: pts[i].y }
        }
      }
      return {
        type: 'road',
        roadId: topRoad.id,
        segIndex: topNear.segIndex,
        t: topNear.t,
        x: topNear.x,
        y: topNear.y,
      }
    }
    // 4) 无道路线命中：孤立节点兜底（最近者）
    let bestNode = null
    let bestNodeD = Infinity
    for (const road of roads) {
      const pts = nodeList(road.points)
      for (let i = 0; i < pts.length; i++) {
        const s = this.camera.worldToScreen(pts[i].x, pts[i].y)
        const d = Math.hypot(p.x - s.x, p.y - s.y)
        if (d < NODE_HIT_PX && d < bestNodeD) {
          bestNodeD = d
          bestNode = { roadId: road.id, nodeIndex: i, wx: pts[i].x, wy: pts[i].y }
        }
      }
    }
    if (bestNode) return { type: 'node', ...bestNode }
    return null
  }

  // ---------- 选择 ----------

  select(id, nodeIndex = null, segmentIndex = null) {
    if (this.selectedId === id && this.nodeIndex === nodeIndex && this.segmentIndex === segmentIndex) {
      this._rebuildMarkers()
      return
    }
    this.selectedId = id
    this.nodeIndex = nodeIndex
    this.segmentIndex = segmentIndex
    this.roadLayer.setSelected(id)
    this._rebuildMarkers()
    const road = id ? this.store.getRoad(id) : null
    if (this.onSelect) {
      let extra = null
      if (nodeIndex != null) extra = { nodeIndex }
      else if (segmentIndex != null) extra = { segmentIndex }
      this.onSelect(road, extra)
    }
  }

  // ---------- 拖拽 ----------

  _applyDrag(wx, wy, alt) {
    if (!this.drag) return
    const { road } = this.drag
    const pts = road.points
    const dx = wx - this.drag.lastX
    const dy = wy - this.drag.lastY
    if (dx === 0 && dy === 0) return
    this.drag.changed = true

    if (this.drag.type === 'road') {
      // 整体平移：所有节点与手柄
      for (let i = 0; i < nodeCount(pts); i++) this._translateNode(pts, i, dx, dy)
    } else if (this.drag.type === 'segment') {
      // 平移该段及其前后两个端点（连同各自手柄）
      const i = this.drag.index
      this._translateNode(pts, i, dx, dy)
      this._translateNode(pts, i + 1, dx, dy)
    } else if (this.drag.type === 'node') {
      this._translateNode(pts, this.drag.index, dx, dy)
      // 共享路口：默认两条路一起移动（同步渲染伙伴路）；按住 Alt 单独移动（解除相交）
      if (!alt) {
        for (const o of this.drag.shared || []) {
          this._translateNode(o.points, o.index, dx, dy)
          if (!this.drag.extraRoads.includes(o.road)) this.drag.extraRoads.push(o.road)
          this.roadLayer.updateRoad(o.road) // 一起动时同步渲染，避免松手才跳变
        }
      }
    } else {
      // 手柄：默认镜像对称，Alt 分离
      const k = this.drag.index * STRIDE
      const x = pts[k]
      const y = pts[k + 1]
      if (this.drag.type === 'out') {
        pts[k + 5] = roundCoord(wx)
        pts[k + 6] = roundCoord(wy)
        if (!alt) {
          pts[k + 3] = roundCoord(2 * x - wx)
          pts[k + 4] = roundCoord(2 * y - wy)
        }
      } else {
        pts[k + 3] = roundCoord(wx)
        pts[k + 4] = roundCoord(wy)
        if (!alt) {
          pts[k + 5] = roundCoord(2 * x - wx)
          pts[k + 6] = roundCoord(2 * y - wy)
        }
      }
    }
    // 渲染异常不应中断拖拽（数据仍在推进，松开时提交）
    try {
      this.roadLayer.updateRoad(road)
      this._rebuildMarkers()
    } catch (err) {
      console.error('拖拽渲染失败（数据不受影响）', err)
    }
  }

  /** 平移单个节点及其双手柄 */
  _translateNode(pts, i, dx, dy) {
    const k = i * STRIDE
    pts[k] = roundCoord(pts[k] + dx)
    pts[k + 1] = roundCoord(pts[k + 1] + dy)
    pts[k + 3] = roundCoord(pts[k + 3] + dx)
    pts[k + 4] = roundCoord(pts[k + 4] + dy)
    pts[k + 5] = roundCoord(pts[k + 5] + dx)
    pts[k + 6] = roundCoord(pts[k + 6] + dy)
  }

  /** 与其他道路重合（0.5m 内）的共享节点（路口），返回 [{road, index}] */
  _sharedNodes(road, index) {
    const n = getNode(road.points, index)
    if (!n) return []
    const out = []
    for (const other of this.store.getMap().roads) {
      if (other.id === road.id) continue
      for (let i = 0; i < nodeCount(other.points); i++) {
        const m = getNode(other.points, i)
        if (Math.hypot(m.x - n.x, m.y - n.y) < 0.0005) {
          out.push({ road: other, index: i })
        }
      }
    }
    return out
  }

  /** 双击节点：角点 <-> 平滑点（转平滑给默认长度手柄，方向朝下一节点） */
  _toggleNodeType(roadId, index) {
    const road = this.store.getRoad(roadId)
    if (!road) return
    const pts = road.points
    const k = index * STRIDE
    const x = pts[k]
    const y = pts[k + 1]
    const node = getNode(pts, index)
    if (isCorner(node)) {
      const count = nodeCount(pts)
      const prev = index > 0 ? getNode(pts, index - 1) : null
      const next = index < count - 1 ? getNode(pts, index + 1) : null
      let dirX = 1
      let dirY = 0
      if (next) {
        const l = Math.hypot(next.x - x, next.y - y) || 1
        dirX = (next.x - x) / l
        dirY = (next.y - y) / l
      } else if (prev) {
        const l = Math.hypot(x - prev.x, y - prev.y) || 1
        dirX = (x - prev.x) / l
        dirY = (y - prev.y) / l
      }
      const segOut = next ? Math.hypot(next.x - x, next.y - y) : 0
      const segIn = prev ? Math.hypot(x - prev.x, y - prev.y) : segOut
      let len = (segOut || segIn) * 0.25
      const minLen = 0.025 // 默认手柄下限 25m（世界单位，与缩放无关，避免低倍缩放下手柄过大）
      if (len < minLen) len = minLen
      pts[k + 5] = roundCoord(x + dirX * len)
      pts[k + 6] = roundCoord(y + dirY * len)
      pts[k + 3] = roundCoord(x - dirX * len)
      pts[k + 4] = roundCoord(y - dirY * len)
    } else {
      pts[k + 3] = x
      pts[k + 4] = y
      pts[k + 5] = x
      pts[k + 6] = y
    }
    this.store.updateRoad(roadId, { points: [...pts] })
    this._rebuildMarkers()
  }

  /** 删除：道路级/线段级删整条；节点级端点缩短、中间节点删整条 */
  deleteSelected() {
    if (!this.selectedId) return
    if (this.nodeIndex === null) {
      this.store.removeRoad(this.selectedId)
      this.select(null, null, null)
      return
    }
    const road = this.store.getRoad(this.selectedId)
    if (!road) return
    const res = deleteNode(road.points, this.nodeIndex)
    if (res.action === 'remove') {
      this.store.removeRoad(this.selectedId)
      this.select(null, null, null)
    } else if (res.action === 'shorten') {
      this.store.updateRoad(this.selectedId, { points: res.points })
      this.select(this.selectedId, null, null)
    }
  }

  // ---------- 标记渲染 ----------

  /** 节点标记：角点方块 / 平滑点圆形；节点/线段选中态强调色；选中节点加手柄标记 */
  _rebuildMarkers() {
    this._clearMarkers()
    if (!this.selectedId) return
    const road = this.store.getRoad(this.selectedId)
    if (!road) return
    const pts = nodeList(road.points)
    const bx = this._baseX
    const by = this._baseY
    const size = NODE_SIZE_PX / this.camera.scale
    const dotR = size / 2
    pts.forEach((n, i) => {
      const cx = n.x - bx
      const cy = n.y - by
      const segSel =
        this.segmentIndex !== null &&
        (i === this.segmentIndex ||
          i === this.segmentIndex + 1 ||
          (road.closed && this.segmentIndex === pts.length - 1 && i === 0))
      const selected = i === this.nodeIndex || segSel
      if (isCorner(n)) {
        this.markers.push(
          new Rect({
            left: cx,
            top: cy,
            width: size,
            height: size,
            fill: selected ? ACCENT : NODE_COLOR,
            originX: 'center',
            originY: 'center',
          })
        )
      } else {
        this.markers.push(
          new Circle({
            left: cx,
            top: cy,
            radius: dotR,
            fill: selected ? ACCENT : NODE_COLOR,
            originX: 'center',
            originY: 'center',
          })
        )
      }
    })
    for (const m of this.markers) this.renderer.canvas.add(m)

    // 选中平滑点的双手柄标记 + 连接线
    if (this.nodeIndex !== null) {
      const node = pts[this.nodeIndex]
      if (node && !isCorner(node)) {
        const hx = HANDLE_RADIUS_PX / this.camera.scale
        const sIn = { x: node.ix - bx, y: node.iy - by }
        const sOut = { x: node.ox - bx, y: node.oy - by }
        this.handleMarkers.push(
          new Circle({ left: sIn.x, top: sIn.y, radius: hx, fill: HANDLE_COLOR, originX: 'center', originY: 'center' }),
          new Circle({ left: sOut.x, top: sOut.y, radius: hx, fill: ACCENT, originX: 'center', originY: 'center' })
        )
        for (const m of this.handleMarkers) this.renderer.canvas.add(m)
        const ncx = node.x - bx
        const ncy = node.y - by
        this.connectors = new FabricPath(
          `M ${ncx} ${ncy} L ${sIn.x} ${sIn.y} M ${ncx} ${ncy} L ${sOut.x} ${sOut.y}`,
          { stroke: CONNECTOR_COLOR, strokeWidth: 1 / this.camera.scale, fill: '' }
        )
        this.renderer.canvas.add(this.connectors)
      }
    }
    this.renderer.canvas.requestRenderAll()
  }

  _clearMarkers() {
    for (const m of this.markers) this.renderer.canvas.remove(m)
    this.markers = []
    for (const m of this.handleMarkers) this.renderer.canvas.remove(m)
    this.handleMarkers = []
    if (this.connectors) {
      this.renderer.canvas.remove(this.connectors)
      this.connectors = null
    }
  }

  // ---------- 相机 / store 联动 ----------

  /** 外部强制刷新标记（如相交检测插入节点后） */
  refresh() {
    this._rebuildMarkers()
  }

  _onCamera() {
    if (this._baseX !== this.camera.baseX || this._baseY !== this.camera.baseY) {
      this._baseX = this.camera.baseX
      this._baseY = this.camera.baseY
    }
    this._rebuildMarkers() // 尺寸/位置随缩放与基准点重建
  }

  _onStoreChange() {
    if (this.selectedId && !this.store.getRoad(this.selectedId)) {
      this.selectedId = null
      this.nodeIndex = null
      this.segmentIndex = null
      this.roadLayer.setSelected(null)
      if (this.onSelect) this.onSelect(null)
    }
    this._rebuildMarkers()
  }

  _pointer(e) {
    const r = this.container.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
}
