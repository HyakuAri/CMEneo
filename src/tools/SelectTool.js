/**
 * 选择工具：道路/节点选择与编辑
 *
 * 交互（仅当激活工具为 select 时生效）：
 *   点击道路          选中道路（高亮），显示全部节点标记
 *   点击节点          选中节点：角点显示方块，平滑点显示圆形，平滑点带双手柄标记
 *   拖动节点          移动节点（双手柄随之平移）
 *   拖动手柄          调整曲线；默认镜像另一侧（保持对称），按住 Alt 分离（不对称）
 *   双击节点          角点 <-> 平滑点切换（转平滑时给默认长度手柄）
 *   Delete/Backspace  道路级删除整条；节点级：端点缩短，中间节点删整条
 */

import { Path as FabricPath, Circle, Rect } from 'fabric'
import {
  nodeList,
  nodeCount,
  getNode,
  roundCoord,
  deleteNode,
  isCorner,
  STRIDE,
} from '../models/nodes.js'
import { distToPolyline } from '../utils/geometry.js'
import { getActiveTool } from '../ui/toolbar.js'

const NODE_HIT_PX = 10 // 节点命中半径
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
    this.nodeIndex = null // null = 道路级选中
    this.drag = null // { type: 'node'|'in'|'out', road, index, lastX, lastY }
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
      if (getActiveTool() !== 'select' || e.button !== 0) return
      const p = this._pointer(e)
      const hit = this._hitTest(p)
      if (!hit) {
        this.select(null, null)
        return
      }
      this.select(hit.roadId, hit.nodeIndex ?? null)
      if (hit.type === 'node' || hit.type === 'in' || hit.type === 'out') {
        this.drag = {
          type: hit.type,
          road: this.store.getRoad(hit.roadId),
          index: hit.nodeIndex,
          lastX: hit.wx,
          lastY: hit.wy,
        }
        this.container.setPointerCapture(e.pointerId)
      }
    })

    this.container.addEventListener('pointermove', (e) => {
      if (!this.drag) return
      const p = this._pointer(e)
      const w = this.camera.screenToWorld(p.x, p.y)
      const alt = e.altKey
      this._applyDrag(w.x, w.y, alt)
      this.drag.lastX = w.x
      this.drag.lastY = w.y
    })

    const endDrag = () => {
      if (!this.drag) return
      const road = this.drag.road
      this.drag = null
      if (road) {
        this.store.updateRoad(road.id, { points: [...road.points] })
      }
    }
    this.container.addEventListener('pointerup', endDrag)
    this.container.addEventListener('pointercancel', endDrag)

    this.container.addEventListener('dblclick', (e) => {
      if (getActiveTool() !== 'select') return
      e.preventDefault()
      const p = this._pointer(e)
      const hit = this._hitTest(p)
      if (hit && hit.type === 'node') {
        this._toggleNodeType(hit.roadId, hit.nodeIndex)
      }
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
    // 2) 节点
    let bestNode = null
    let bestNodeD = Infinity
    for (const road of this.store.getMap().roads) {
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
    // 3) 道路线
    let bestRoad = null
    let bestRoadD = Infinity
    for (const road of this.store.getMap().roads) {
      const pts = nodeList(road.points)
      if (pts.length < 2) continue
      const sp = pts.map((n) => this.camera.worldToScreen(n.x, n.y))
      const d = distToPolyline(p.x, p.y, sp)
      if (d < ROAD_HIT_PX && d < bestRoadD) {
        bestRoadD = d
        bestRoad = road
      }
    }
    if (bestRoad) return { type: 'road', roadId: bestRoad.id }
    return null
  }

  // ---------- 选择 ----------

  select(id, nodeIndex) {
    if (this.selectedId === id && this.nodeIndex === nodeIndex) {
      this._rebuildMarkers()
      return
    }
    this.selectedId = id
    this.nodeIndex = nodeIndex
    this.roadLayer.setSelected(id)
    this._rebuildMarkers()
    const road = id ? this.store.getRoad(id) : null
    if (this.onSelect) {
      this.onSelect(road, nodeIndex == null ? null : { nodeIndex })
    }
  }

  // ---------- 拖拽 ----------

  _applyDrag(wx, wy, alt) {
    if (!this.drag) return
    const { road, index } = this.drag
    const pts = road.points
    const k = index * STRIDE
    if (this.drag.type === 'node') {
      const dx = wx - this.drag.lastX
      const dy = wy - this.drag.lastY
      pts[k] = roundCoord(pts[k] + dx)
      pts[k + 1] = roundCoord(pts[k + 1] + dy)
      pts[k + 3] = roundCoord(pts[k + 3] + dx) // 入向随节点平移
      pts[k + 4] = roundCoord(pts[k + 4] + dy)
      pts[k + 5] = roundCoord(pts[k + 5] + dx) // 出向随节点平移
      pts[k + 6] = roundCoord(pts[k + 6] + dy)
    } else {
      const x = pts[k]
      const y = pts[k + 1]
      if (this.drag.type === 'out') {
        pts[k + 5] = roundCoord(wx)
        pts[k + 6] = roundCoord(wy)
        if (!alt) {
          pts[k + 3] = roundCoord(2 * x - wx) // 默认镜像保持对称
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
    this.roadLayer.updateRoad(road)
    this._rebuildMarkers()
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
      const minLen = 5 / this.camera.scale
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

  /** 删除：道路级删整条；节点级端点缩短、中间节点删整条 */
  deleteSelected() {
    if (!this.selectedId) return
    if (this.nodeIndex === null) {
      this.store.removeRoad(this.selectedId)
      this.select(null, null)
      return
    }
    const road = this.store.getRoad(this.selectedId)
    if (!road) return
    const res = deleteNode(road.points, this.nodeIndex)
    if (res.action === 'remove') {
      this.store.removeRoad(this.selectedId)
      this.select(null, null)
    } else if (res.action === 'shorten') {
      this.store.updateRoad(this.selectedId, { points: res.points })
      this.select(this.selectedId, null)
    }
  }

  // ---------- 标记渲染 ----------

  /** 选中道路的节点标记：角点方块 / 平滑点圆形；选中节点加手柄标记 */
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
      const selected = i === this.nodeIndex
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

  _onCamera() {
    // rebase 后标记坐标 = world - base 变化，重建
    if (this._baseX !== this.camera.baseX || this._baseY !== this.camera.baseY) {
      this._baseX = this.camera.baseX
      this._baseY = this.camera.baseY
      this._rebuildMarkers()
    } else {
      // 仅缩放：标记尺寸保持屏幕恒定
      this._rebuildMarkers()
    }
  }

  _onStoreChange() {
    if (this.selectedId && !this.store.getRoad(this.selectedId)) {
      this.selectedId = null
      this.nodeIndex = null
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
