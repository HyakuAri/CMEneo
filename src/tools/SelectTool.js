/**
 * 选择工具：道路/节点/线段选择与编辑 + 多选（Shift）+ 框选（空白拖动）
 *
 * 交互（仅当激活工具为 select 时生效）：
 *   点击道路（第一次）    选中道路（高亮），显示全部节点标记；此时拖动 = 整体平移
 *   再次点击同一条线      选中该线段（两端点高亮，整条路不高亮）；拖动 = 平移该段及其前后两个端点
 *   Shift+点击道路        多选道路（toggle；已选中则取消；首次进入多选时并入当前单选）
 *   线段选中态下 Shift+点击 多选线段（toggle，可跨道路；首次进入并入当前单选线段）
 *   空白拖动              框选：矩形覆盖的线段全部选中（只选线段；预览为 DOM 覆盖层，屏幕像素）
 *   点击节点              选中节点（角点方块/平滑点圆形，平滑点带双手柄）
 *   拖动节点/手柄         移动节点 / 调曲线（默认镜像对称，Alt 分离）
 *   双击节点              角点 <-> 平滑点切换
 *   Delete/Backspace      多选道路整批删除；单选按现有语义删除
 *
 * 命中优先级：选中节点手柄 > 道路线（选最上层）> 该路节点 > 孤立节点兜底。
 * Shift 命中按道路线优先解析（忽略手柄/节点优先级），重叠/共享端点处优先选中"尚未选中"的路。
 * 样式字段：fill（填充）/ stroke（描边）/ width（宽度），道路级 + 节点级 nodeStyles 覆盖。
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
  insertNodeStyleAt,
  deleteNodeStyleAt,
  STRIDE,
} from '../models/nodes.js'
import { nearestOnRoad, splitRoadAt, segmentInfos } from '../core/roadGeometry.js'
import {
  sampleCubic,
  segmentIntersection,
  pointInPolygon,
  nearestOnCurve,
  projectPointToSegment,
} from '../utils/geometry.js'
import { applyDragDelta, translateNode, segNodeIndices } from '../utils/dragDelta.js'
import { splitRoadBySegments, breakRoadAtNode, sliceNodeStyles, segmentsAroundNode } from '../models/roadSplit.js'
import { isSharedIntersection } from '../core/roadIntersections.js'
import { getRegionTypeZ } from '../models/regionPresets.js'
import { PIN_DESIGN, PIN_HEIGHT_PX, POI_HIDE_ZOOM, POI_FIXED_MIN_ZOOM, poiSizeFactor } from '../models/poiPresets.js'
import { BASE_SCALE } from '../core/Camera.js'
import { getActiveTool, getSelectionFilter } from '../ui/toolbar.js'
import { updateStatus } from '../ui/statusbar.js'

const NODE_HIT_PX = 6 // 节点命中半径（与节点标记尺寸相当，点击线不误中节点）
const HANDLE_HIT_PX = 10 // 手柄命中半径
const ROAD_HIT_PX = 8 // 道路线命中半径
const REGION_HIT_PX = 8 // 区域边缘命中半径（屏幕像素）
const NODE_SIZE_PX = 7 // 节点标记尺寸（方块边长/圆形直径）
const HANDLE_RADIUS_PX = 3.5 // 手柄标记半径
const BOX_DRAG_PX = 4 // 框选拖动阈值（屏幕像素）
const POI_HIT_PAD_PX = 6 // POI 水滴/标签命中外扩（屏幕像素）
const TEXT_HIT_PAD_PX = 5 // 文字注记命中外扩（屏幕像素，第 19 步）
const POI_LABEL_PX = 32 // POI 标签字号（与 PoiRenderer 一致，命中估算用）
const INDEX_CELL_PX = 64 // 段级空间哈希单元格（屏幕像素 -> 世界单位 cell = 64/scale）
const INDEX_MAX_CELLS = 64 // 超长段跨单元格上限（超过转 overflow 线性兜底，防索引爆炸）
const ACCENT = '#1a73e8'
const NODE_COLOR = '#9aa0a6'
const HANDLE_COLOR = '#6b7280'
const CONNECTOR_COLOR = 'rgba(107, 114, 128, 0.55)'

export class SelectTool {
  constructor({ container, camera, store, roadRenderer, regionRenderer, railRenderer, poiRenderer, renderer, onSelect }) {
    this.container = container
    this.camera = camera
    this.store = store
    this.roadRenderer = roadRenderer
    this.regionRenderer = regionRenderer // 区域渲染层（区域选中高亮）
    this.railRenderer = railRenderer // 铁路渲染层（铁路选中高亮）
    this.poiRenderer = poiRenderer // POI 渲染层（POI 选中高亮）
    this.renderer = renderer
    this.onSelect = onSelect

    this.selectedId = null
    this.nodeIndex = null // null = 非节点级选中
    this.segmentIndex = null // null = 非线段级选中
    this.regionSel = null // 区域选择：{ id, nodeIndex, segmentIndex } | null（独立于道路/铁路选择，互斥）
    this.railSel = null // 铁路选择：{ id, nodeIndex, segmentIndex } | null（独立状态，互斥）
    this.poiSel = null // POI 选择：{ id } | null（独立状态，互斥；POI 无节点/线段层级）
    this.textSel = null // 文字注记选择：{ id } | null（第 19 步；无节点/线段层级）
    this.drag = null // { type: 'road'|'segment'|'node'|'in'|'out'|'multiRoad'|'multiSeg', ... }
    this.markers = [] // 节点标记（方块/圆形）
    this.handleMarkers = [] // 手柄标记
    this.connectors = null // 手柄连接线
    this.multiRoads = new Set() // 多选道路
    this.multiSegs = new Map() // roadId -> Set<segIndex>（多选线段）
    this.multiPois = new Set() // 多选 POI（可与道路/线段混合：混合集仅支持整体移动）
    this.multiMarkers = [] // 多选线段端点标记
    this._pendingBox = null // 框选起点 { x0, y0, shift }
    this._boxDragging = false
    this._boxEnd = null // 框选终点（屏幕像素）
    // 框选矩形 DOM 覆盖层：绝对定位、屏幕像素，不受相机缩放/基准点影响（用户确认方案）
    this.boxOverlay = document.createElement('div')
    this.boxOverlay.id = 'box-select-overlay'
    this.container.appendChild(this.boxOverlay)
    this._baseX = camera.baseX
    this._baseY = camera.baseY
    // 段级空间哈希（第 14 步：命中加速；store/相机变化时懒重建）
    this._segIndex = null // cellKey -> [{ roadId, segIndex, info, ri }]
    this._segOverflow = [] // 超长段（跨太多单元格）线性兜底
    this._segIndexCell = 0
    this._indexDirty = true
    this._indexScale = camera.scale
    this._lastPointer = null // 最近一次指针世界坐标（拖拽重锚定用）
    this._pasteDrag = false // 粘贴后首拖 = 整组/整条移动（不进入二击线段模式），首拖后复位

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
      // 撤销事务：拖拽/框选/单击选择起点（pointerup 时统一 commit；空操作自动弹出快照）
      this.store.beginTransaction()
      const p = this._pointer(e)
      const w = this.camera.screenToWorld(p.x, p.y)
      // 命中检测异常兜底：绝不允许异常跳出 pointerdown（否则事务残留 -> undo/redo 永久被锁）
      let hit
      try {
        hit = this._hitTest(p)
      } catch (err) {
        console.error('命中检测异常（按未命中处理，事务照常闭合）', err)
        hit = null
      }
      this._lastDownHit = hit // 供 dblclick 两击命中不一致时用第一击
      // 粘贴组标志自动复位：本次按下未命中粘贴内容 -> 恢复常规编辑语义（二击线段模式等）
      if (this._pasteDrag && !this._isPasteTargetHit(hit)) this._pasteDrag = false
      if (!hit) {
        // 空白：进入框选预备（拖动出矩形；纯点击则清空选择——Shift 点空白保留多选）
        this._pendingBox = { x0: p.x, y0: p.y, shift: e.shiftKey }
        this._boxEnd = null
        this._showBoxOverlay(p.x, p.y)
        // ★ 指针捕获：拖出容器外释放也能收到 pointerup -> 撤销事务必然闭合（防残留 tx）
        this.container.setPointerCapture(e.pointerId)
        return
      }
      // Shift 模式：多选（道路/线段）。命中按道路线优先解析，避免手柄/节点优先级
      // 误 toggle 已选道路；重叠/共享端点处优先选中"尚未选中"的最上层路。
      if (e.shiftKey) {
        this._shiftSelect(p, w)
        return
      }

      // 文字注记（第 19 步）：单选 + 拖动移动（无节点层级；双击改名，Delete 删除）
      if (hit.kind === 'text') {
        this._clearMulti()
        this.selectText(hit.id)
        this.drag = {
          text: this.store.getText(hit.id),
          type: 'text',
          lastX: w.x,
          lastY: w.y,
          changed: false,
        }
        this.container.setPointerCapture(e.pointerId)
        return
      }

      // POI：多选成员点击 -> 整体平移（POI 多选 / 混合集）；否则单选 + 拖动
      if (hit.kind === 'poi') {
        if (this.multiPois.has(hit.id)) {
          // 多选 POI 中点击其一 -> 整体平移（含混入的道路/线段）
          this.drag = { type: 'multiPoi', lastX: w.x, lastY: w.y, changed: false }
          this.container.setPointerCapture(e.pointerId)
          return
        }
        this._clearMulti()
        this.selectPoi(hit.id)
        this.drag = {
          poi: this.store.getPoi(hit.id),
          type: 'poi',
          lastX: w.x,
          lastY: w.y,
          changed: false,
        }
        this.container.setPointerCapture(e.pointerId)
        return
      }

      if (hit.type === 'road') {
        // 多选道路中点击其中一条 -> 整体平移多选
        if (this.multiRoads.has(hit.id)) {
          this.select(hit.id, null, null)
          this.drag = {
            type: 'multiRoad',
            road: this.store.getRoad(hit.id),
            index: null,
            lastX: w.x,
            lastY: w.y,
            changed: false,
            extraRoads: [],
          }
          this.container.setPointerCapture(e.pointerId)
          return
        }
        // 多选线段中点击其中一段 -> 整体平移多选线段
        if (this.multiSegs.size > 0) {
          const seg = hit.segIndex ?? 0
          if (this.multiSegs.get(hit.id)?.has(seg)) {
            this.select(hit.id, null, seg)
            this.drag = {
              type: 'multiSeg',
              road: this.store.getRoad(hit.id),
              index: seg,
              lastX: w.x,
              lastY: w.y,
              changed: false,
              extraRoads: [],
            }
            this.container.setPointerCapture(e.pointerId)
            return
          }
        }
        // 再次点击同一条线（非多选）-> 选中线段并允许拖动该段
        if (
          hit.type === 'road' &&
          this.selectedId === hit.id &&
          this.nodeIndex === null &&
          this.segmentIndex === null
        ) {
          // ★ 粘贴后首拖：整条移动（不进入二击线段模式——用户刚粘贴完期望拖动整组定位）
          if (this._pasteDrag) {
            this.drag = {
              type: 'road',
              road: this.store.getRoad(hit.id),
              index: null,
              lastX: w.x,
              lastY: w.y,
              changed: false,
            }
            this.container.setPointerCapture(e.pointerId)
            return
          }
          this._clearMulti()
          const seg = hit.segIndex ?? 0
          this.select(hit.id, null, seg)
          this.drag = {
            type: 'segment',
            road: this.store.getRoad(hit.id),
            index: seg,
            lastX: w.x,
            lastY: w.y,
            changed: false,
          }
          this.container.setPointerCapture(e.pointerId)
          return
        }

        // 第一次点击道路线 -> 单选道路，可整体平移
        this._clearMulti()
        this.select(hit.id, null, null)
        this.drag = {
          type: 'road',
          road: this.store.getRoad(hit.id),
          index: null,
          lastX: w.x,
          lastY: w.y,
          changed: false,
        }
        this.container.setPointerCapture(e.pointerId)
        return
      }

      // 区域：手柄/节点/线段/整块（独立 regionSel 状态；线段级仅"再次点击已选区域边缘"进入）
      if (hit.kind === 'region') {
        this._clearMulti()
        const rid = hit.id
        const region = this.store.getRegion(rid)
        // 环地址：洞 / 副块 / 主块（用户要求洞可选中、可建点、可拖动）
        const addr =
          hit.holeIndexOf != null
            ? { holeIndexOf: hit.holeIndexOf }
            : hit.ringIndex != null
              ? { ringIndex: hit.ringIndex }
              : null
        if (hit.type === 'in' || hit.type === 'out') {
          // 区域节点贝塞尔手柄：选中节点 + 拖手柄（默认镜像，Alt 分离）
          this.selectRegion(rid, hit.nodeIndex, null, addr)
          this.drag = {
            region,
            ring: this._regionSelRing(region),
            type: 'region-in',
            index: hit.nodeIndex,
            lastX: hit.wx ?? w.x,
            lastY: hit.wy ?? w.y,
            changed: false,
          }
        } else if (hit.nodeIndex != null) {
          // 点击区域节点：选中节点，可拖动/调手柄
          this.selectRegion(rid, hit.nodeIndex, null, addr)
          this.drag = {
            region,
            ring: this._regionSelRing(region),
            type: 'region-node',
            index: hit.nodeIndex,
            lastX: w.x,
            lastY: w.y,
            changed: false,
            // 共享节点只在主块上判定（洞/副块不参与跨区域共享）
            shared: !addr && region ? this._sharedRegionNodes(region, hit.nodeIndex) : [],
          }
        } else if (hit.segIndex != null) {
          const sameRing =
            this.regionSel &&
            this.regionSel.id === rid &&
            (this.regionSel.ringIndex ?? null) === (addr?.ringIndex ?? null) &&
            (this.regionSel.holeIndexOf ?? null) === (addr?.holeIndexOf ?? null)
          // ★ 粘贴后首拖：整块移动（不进入二击线段模式）
          if (
            this._pasteDrag &&
            sameRing &&
            this.regionSel.nodeIndex === null &&
            this.regionSel.segmentIndex === null
          ) {
            this.drag = {
              region,
              ring: this._regionSelRing(region),
              type: addr ? 'region-node' : 'region-whole',
              lastX: w.x,
              lastY: w.y,
              changed: false,
            }
            this.container.setPointerCapture(e.pointerId)
            return
          }
          if (sameRing && this.regionSel.nodeIndex === null && this.regionSel.segmentIndex === null) {
            // 再次点击已选环边缘 -> 线段级（与道路一致）：拖动该段两端点
            this.selectRegion(rid, null, hit.segIndex, addr)
            this.drag = {
              region,
              ring: this._regionSelRing(region),
              type: 'region-seg',
              index: hit.segIndex,
              lastX: w.x,
              lastY: w.y,
              changed: false,
            }
          } else {
            // 首次点击边缘 -> 该环选中 + 拖动
            this.selectRegion(rid, null, null, addr)
            this.drag = {
              region,
              ring: this._regionSelRing(region),
              type: 'region-whole',
              lastX: w.x,
              lastY: w.y,
              changed: false,
            }
          }
        } else {
          // 内部填充 -> 整块选中 + 拖动（洞内部的点不算命中，见 _regionHitAt）
          this.selectRegion(rid, null, null, addr)
          this.drag = {
            region,
            ring: this._regionSelRing(region),
            type: 'region-whole',
            lastX: w.x,
            lastY: w.y,
            changed: false,
          }
        }
        this.container.setPointerCapture(e.pointerId)
        return
      }

      // 铁路：手柄/节点/线段/整块（独立 railSel 状态；线段级仅"再次点击已选铁路边缘"进入）
      if (hit.kind === 'rail') {
        this._clearMulti()
        const rid = hit.id
        const rail = this.store.getRail(rid)
        if (hit.type === 'in' || hit.type === 'out') {
          // 铁路节点贝塞尔手柄：选中节点 + 拖手柄（默认镜像，Alt 分离）
          this.selectRail(rid, hit.nodeIndex, null)
          this.drag = {
            rail,
            type: 'rail-in',
            index: hit.nodeIndex,
            lastX: hit.wx ?? w.x,
            lastY: hit.wy ?? w.y,
            changed: false,
          }
        } else if (hit.nodeIndex != null) {
          // 点击铁路节点：选中节点，可拖动/调手柄
          this.selectRail(rid, hit.nodeIndex, null)
          this.drag = { rail, type: 'rail-node', index: hit.nodeIndex, lastX: w.x, lastY: w.y, changed: false }
        } else if (hit.segIndex != null) {
          // ★ 粘贴后首拖：整条移动（不进入二击线段模式）
          if (
            this._pasteDrag &&
            this.railSel &&
            this.railSel.id === rid &&
            this.railSel.nodeIndex === null &&
            this.railSel.segmentIndex === null
          ) {
            this.drag = { rail, type: 'rail-whole', lastX: w.x, lastY: w.y, changed: false }
            this.container.setPointerCapture(e.pointerId)
            return
          }
          if (
            this.railSel &&
            this.railSel.id === rid &&
            this.railSel.nodeIndex === null &&
            this.railSel.segmentIndex === null
          ) {
            // 再次点击已选铁路边缘 -> 线段级（与道路一致）：拖动该段两端点
            this.selectRail(rid, null, hit.segIndex)
            this.drag = { rail, type: 'rail-seg', index: hit.segIndex, lastX: w.x, lastY: w.y, changed: false }
          } else {
            // 首次点击 -> 整条选中 + 拖动
            this.selectRail(rid, null, null)
            this.drag = { rail, type: 'rail-whole', lastX: w.x, lastY: w.y, changed: false }
          }
        } else {
          this.selectRail(rid, null, null)
          this.drag = { rail, type: 'rail-whole', lastX: w.x, lastY: w.y, changed: false }
        }
        this.container.setPointerCapture(e.pointerId)
        return
      }

      // 节点/手柄：退出多选，单选
      this._clearMulti()
      this.select(hit.id ?? hit.roadId, hit.nodeIndex, null)
      if (hit.type === 'node' || hit.type === 'in' || hit.type === 'out') {
        const road = this.store.getRoad(hit.id ?? hit.roadId)
        this.drag = {
          type: hit.type,
          road,
          index: hit.nodeIndex,
          lastX: hit.wx ?? w.x,
          lastY: hit.wy ?? w.y,
          changed: false,
          extraRoads: [],
          // 拖动开始时一次性检测共享路口伙伴
          shared: hit.type === 'node' && road ? this._sharedNodes(road, hit.nodeIndex) : [],
        }
        this.container.setPointerCapture(e.pointerId)
      }
    })

    this.container.addEventListener('pointermove', (e) => {
      if (getActiveTool() !== 'select') return
      const p = this._pointer(e)
      // 框选矩形：DOM 覆盖层（屏幕像素，不随相机缩放），几何计算仍按世界坐标
      if (this._pendingBox) {
        if (!this._boxDragging && Math.hypot(p.x - this._pendingBox.x0, p.y - this._pendingBox.y0) > BOX_DRAG_PX) {
          this._boxDragging = true
        }
        if (this._boxDragging) this._updateBoxOverlay(p)
        return
      }
      if (!this.drag) return
      const w = this.camera.screenToWorld(p.x, p.y)
      this._lastPointer = { x: p.x, y: p.y, wx: w.x, wy: w.y } // 拖拽重锚定/诊断用
      // ★ 瞬移修复：无论拖拽处理是否抛异常，都必须推进 lastX/lastY，
      //   否则下一次 move 的 dx/dy 会基于过期位置算出巨大增量
      try {
        this._applyDrag(w.x, w.y, e.altKey)
      } finally {
        this.drag.lastX = w.x
        this.drag.lastY = w.y
      }
    })

    const endDrag = () => {
      if (!this.drag) return
      const d = this.drag
      this.drag = null
      this._pasteDrag = false // 粘贴后首拖完成 -> 恢复常规编辑语义（二击线段模式等）
      if (!d.changed) return
      if (d.type === 'text') {
        // 文字注记移动提交（第 19 步）：一次 emit -> 注记层按新锚点重排
        if (d.text) this.store.updateText(d.text.id, { x: d.text.x, y: d.text.y })
        return
      }
      if (d.poi) {
        // POI（拖动移动尖端锚点）提交
        this.store.updatePoi(d.poi.id, { x: d.poi.x, y: d.poi.y })
        return
      }
      if (d.type === 'multiPoi') {
        // 多选 POI 整体移动提交（含混入的道路/线段）
        for (const pid of this.multiPois) {
          const p = this.store.getPoi(pid)
          if (p) this.store.updatePoi(pid, { x: p.x, y: p.y })
        }
        for (const rid of this.multiRoads) {
          const r = this.store.getRoad(rid)
          if (r) this.store.updateRoad(rid, { points: [...r.points] })
        }
        for (const [rid] of this.multiSegs) {
          const r = this.store.getRoad(rid)
          if (r) this.store.updateRoad(rid, { points: [...r.points] })
        }
        return
      }
      if (d.region) {
        // 区域（整块/节点/线段/手柄）提交
        this.store.updateRegion(d.region.id, { points: [...d.region.points] })
        for (const o of d.shared || []) {
          if (o.region && o.region.id !== d.region.id) {
            this.store.updateRegion(o.region.id, { points: [...o.region.points] })
          }
        }
        return
      }
      if (d.rail) {
        // 铁路（整条/节点/线段/手柄）提交
        this.store.updateRail(d.rail.id, { points: [...d.rail.points] })
        return
      }
      const { road, extraRoads } = d
      if (!road) return
      this.store.updateRoad(road.id, { points: [...road.points] })
      for (const r of extraRoads || []) {
        if (r.id !== road.id) this.store.updateRoad(r.id, { points: [...r.points] })
      }
      // 混合集（多选道路/线段拖动时平移的多选 POI）提交
      if (this.multiPois.size > 0 && (d.type === 'multiRoad' || d.type === 'multiSeg')) {
        for (const pid of this.multiPois) {
          const p = this.store.getPoi(pid)
          if (p) this.store.updatePoi(pid, { x: p.x, y: p.y })
        }
      }
    }
    const endPointer = () => {
      try {
        if (this._pendingBox) {
          const pb = this._pendingBox
          this._pendingBox = null
          this._hideBoxOverlay()
          if (this._boxDragging) {
            this._boxDragging = false
            const end = this._boxEnd || pb // 兜底：未捕获终点时以起点为终点（零尺寸）
            const tl = this.camera.screenToWorld(Math.min(pb.x0, end.x), Math.min(pb.y0, end.y))
            const br = this.camera.screenToWorld(Math.max(pb.x0, end.x), Math.max(pb.y0, end.y))
            const rect = { minX: tl.x, maxX: br.x, minY: tl.y, maxY: br.y }
            const segs = this._boxSelectSegments(rect)
            const pois = this._boxSelectPois(rect)
            const regions = this._boxSelectRegions(rect)
            const rails = this._boxSelectRails(rect)
            this._applyBoxSelection(segs, pois, regions, rails, pb.shift)
            return
          }
          // 空白纯点击：Shift 保留多选（追加语义），否则清空选择
          if (pb.shift) return
          this._clearMulti()
          this.select(null, null, null)
          return
        }
        endDrag()
      } finally {
        // 撤销事务：pointerdown 开启，这里统一提交（空操作自动弹出快照不留痕）
        this.store.commitTransaction()
      }
    }
    this.container.addEventListener('pointerup', (e) => {
      if (this._pendingBox && this._boxDragging) {
        const p = this._pointer(e)
        this._boxEnd = { x: p.x, y: p.y }
      }
      endPointer()
    })
    this.container.addEventListener('pointercancel', () => {
      this._pendingBox = null
      this._boxDragging = false
      this._boxEnd = null
      this._hideBoxOverlay()
      endDrag()
    })

    this.container.addEventListener('dblclick', (e) => {
      if (getActiveTool() !== 'select') return
      e.preventDefault()
      const p = this._pointer(e)
      const hitNow = this._hitTest(p)
      // 双击两击命中不同对象时（如第二击偏到上层/相邻的新对象），以第一击为准，
      // 避免把插值/切换误作用到错误对象上
      const hit =
        this._lastDownHit &&
        hitNow &&
        this._lastDownHit.id != null &&
        this._lastDownHit.id !== hitNow.id
          ? this._lastDownHit
          : hitNow
      if (!hit) return
      // 撤销事务：双击插值/切点/改名均为单步（空操作自动弹出快照）
      this.store.beginTransaction()
      try {
        if (hit.kind === 'poi') {
          // 双击 POI：打开内联重命名（放置后亦可随时改名，与属性面板改名并存）
          const poi = this.store.getPoi(hit.id)
          if (poi && this.poiTool) this.poiTool.openRename(poi, p)
          return
        }
        if (hit.kind === 'text') {
          // 双击文字注记（第 19 步）：打开内联编辑
          const t = this.store.getText(hit.id)
          if (t && this.textTool) this.textTool.openEditor(t, p)
          return
        }
        if (hit.kind === 'region') {
          if (hit.nodeIndex != null) {
            this._toggleRegionNodeType(hit.id, hit.nodeIndex)
          } else if (hit.segIndex != null) {
            // 双击区域边缘非节点处：插值新点（贝塞尔细分保形；区域恒闭合）
            const region = this.store.getRegion(hit.id)
            if (!region) return
            region.points = splitRoadAt(region.points, hit.segIndex, hit.t, hit.x, hit.y, true)
            this.store.updateRegion(hit.id, { points: region.points })
          }
          return
        }
        if (hit.kind === 'rail') {
          if (hit.nodeIndex != null) {
            this._toggleRailNodeType(hit.id, hit.nodeIndex)
          } else if (hit.segIndex != null) {
            // 双击铁路边缘非节点处：插值新点（贝塞尔细分保形；开/闭环按 rail.closed）
            const rail = this.store.getRail(hit.id)
            if (!rail) return
            rail.points = splitRoadAt(rail.points, hit.segIndex, hit.t, hit.x, hit.y, rail.closed)
            this.store.updateRail(hit.id, { points: rail.points })
          }
          return
        }
        if (hit.type === 'node') {
          this._toggleNodeType(hit.id ?? hit.roadId, hit.nodeIndex)
        } else if (hit.type === 'road') {
          // 双击非节点线段处：插值新点（贝塞尔细分保形）；nodeStyles 同步插入 null
          const road = this.store.getRoad(hit.id ?? hit.roadId)
          if (!road) return
          const nBefore = nodeCount(road.points)
          road.points = splitRoadAt(road.points, hit.segIndex, hit.t, hit.x, hit.y, road.closed)
          road.nodeStyles = insertNodeStyleAt(road.nodeStyles, hit.segIndex + 1, nBefore)
          this.store.updateRoad(hit.id ?? hit.roadId, { points: road.points, nodeStyles: road.nodeStyles })
        }
      } finally {
        this.store.commitTransaction()
      }
    })

    // 右键删除节点（路口共享节点受保护）；nodeStyles 同步删除；区域与道路同语义
    this._deleteNodeAt = (e) => {
      this.store.beginTransaction()
      try {
        this._doDeleteNodeAt(e)
      } finally {
        this.store.commitTransaction()
      }
    }
    this._doDeleteNodeAt = (e) => {
      const p = this._pointer(e)
      const hit = this._hitTest(p)
      if (!hit || hit.type !== 'node') return
      if (hit.kind === 'region') {
        const region = this.store.getRegion(hit.id)
        if (!region) return
        if (this._sharedRegionNodes(region, hit.nodeIndex).length > 0) {
          updateStatus({ message: '区域节点为共享节点，不可删除' })
          return
        }
        const res = removeVertex(region.points, hit.nodeIndex)
        if (res.action === 'remove') {
          this.store.removeRegion(hit.id)
          this.selectRegion(null, null, null)
        } else {
          this.store.updateRegion(hit.id, { points: res.points })
          if (res.action === 'shorten') this.selectRegion(hit.id, null, null)
          this._rebuildMarkers()
        }
        updateStatus({ message: '已删除节点' })
        return
      }
      if (hit.kind === 'rail') {
        const rail = this.store.getRail(hit.id)
        if (!rail) return
        const res = removeVertex(rail.points, hit.nodeIndex)
        if (res.action === 'remove') {
          this.store.removeRail(hit.id)
          this.selectRail(null, null, null)
        } else {
          this.store.updateRail(hit.id, { points: res.points })
          if (res.action === 'shorten') this.selectRail(hit.id, null, null)
          this._rebuildMarkers()
        }
        updateStatus({ message: '已删除节点' })
        return
      }
      const roads = this.store.getMap().roads
      if (isSharedIntersection(roads, hit.id ?? hit.roadId, hit.nodeIndex)) {
        updateStatus({ message: '路口节点为共享节点，不可删除' })
        return
      }
      const road = this.store.getRoad(hit.id ?? hit.roadId)
      if (!road) return
      const nBefore = nodeCount(road.points)
      const res = removeVertex(road.points, hit.nodeIndex)
      if (res.action === 'remove') {
        this.store.removeRoad(hit.id ?? hit.roadId)
        this.select(null, null, null)
      } else if (res.action === 'shorten' || res.action === 'vertex') {
        road.nodeStyles = deleteNodeStyleAt(road.nodeStyles, hit.nodeIndex, nBefore)
        this.store.updateRoad(hit.id ?? hit.roadId, { points: res.points, nodeStyles: road.nodeStyles })
        if (res.action === 'shorten') this.select(hit.id ?? hit.roadId, null, null)
      }
      updateStatus({ message: '已删除节点' })
    }

    // Z 轴编辑：PageUp/PageDown 调整当前所选元素的 Z（多选时仅单选生效）
    document.addEventListener('keydown', (e) => {
      if (getActiveTool() !== 'select') return
      if (e.key !== 'PageUp' && e.key !== 'PageDown') return
      if (!this.selectedId && !this.poiSel) return
      if (this.poiSel) {
        updateStatus({ message: 'POI 不参与 Z 分层（始终渲染在最上层）' })
        return
      }
      if (this.multiRoads.size > 1 || this.multiSegs.size > 0) {
        updateStatus({ message: '多选状态下请先单选再调整 Z' })
        return
      }
      if (this.regionSel) {
        updateStatus({ message: '区域 Z 由类型决定（陆地 < 绿地 < 水域），不可单独调整' })
        return
      }
      // 撤销事务：Z 调整单步
      this.store.beginTransaction()
      try {
        if (this.railSel) {
          // 铁路 Z 与道路同空间、逐条可调：改 rail.z 并同步全部节点 z
          const rail = this.store.getRail(this.railSel.id)
          if (!rail) return
          e.preventDefault()
          const delta = e.key === 'PageUp' ? 1 : -1
          const newZ = roundCoord((rail.z ?? 0) + delta)
          const pts = [...rail.points]
          for (let i = 0; i < nodeCount(pts); i++) pts[i * STRIDE + 2] = newZ
          this.store.updateRail(this.railSel.id, { z: newZ, points: pts })
          updateStatus({ z: newZ, message: `铁路 Z：${newZ}` })
          return
        }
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
          // 非闭合路的末点不充当任何段的起点：抬它不会改变任何段的渲染层（状态栏显示 z 但渲染无效）。
          // 把"以其为终点的最后一段"起点一并同步，使末端抬高立即可见（如新画道路点端点设 z）。
          const n = nodeCount(road.points)
          if (!road.closed && this.nodeIndex === n - 1 && n >= 2) {
            road.points[(n - 2) * STRIDE + 2] = newZ
          }
          this.store.updateRoad(this.selectedId, { points: [...road.points] })
          message = `节点 Z：${newZ}`
        } else if (this.segmentIndex !== null) {
          const k = this.segmentIndex * STRIDE
          newZ = roundCoord(road.points[k + 2] + delta)
          road.points[k + 2] = newZ
          this.store.updateRoad(this.selectedId, { points: [...road.points] })
          message = `线段 Z：${newZ}`
        } else {
          // 道路级 Z：同步该路全部节点 z（段级渲染排序按节点 z；
          // 不同步会导致整条路抬升后其段仍停在旧节点 z，被局部抬高的其他路盖住）
          newZ = roundCoord((road.z ?? 0) + delta)
          const pts = [...road.points]
          for (let i = 0; i < nodeCount(pts); i++) pts[i * STRIDE + 2] = newZ
          this.store.updateRoad(this.selectedId, { z: newZ, points: pts })
          message = `道路 Z：${newZ}`
        }
        updateStatus({ z: newZ, message })
      } finally {
        this.store.commitTransaction()
      }
    })
  }

  // ---------- 命中检测 ----------

  _hitTest(p) {
    const filt = getSelectionFilter() // 第 15 步：选择分类过滤（关闭=该类不可选/不可编辑）
    // 0) 文字注记命中（第 19 步：纯净文字，用户放置的注记优先）
    if (filt.text) {
      const textHit = this._textHitAt(p)
      if (textHit) return textHit
    }
    // 0.5) POI 命中（渲染最上层 typeRank=3，优先于一切）：水滴/尖端区域 + 标签区域
    if (filt.poi) {
      const poiHit = this._poiHitAt(p)
      if (poiHit) return poiHit
    }
    // 1) 手柄命中：选中节点的手柄，或道路/线段选中时其可视化手柄（可直接拖动调整）
    if (this.selectedId && filt.road) {
      const obj = this._selObj()
      if (obj) {
        const pts = nodeList(obj.points)
        const idxs = []
        if (this.nodeIndex !== null) {
          idxs.push(this.nodeIndex)
        } else if (this.segmentIndex !== null) {
          const i1 = this.segmentIndex + 1 >= pts.length ? 0 : this.segmentIndex + 1
          idxs.push(this.segmentIndex, i1)
        } else {
          for (let i = 0; i < pts.length; i++) {
            if (!isCorner(pts[i])) idxs.push(i)
          }
        }
        for (const i of idxs) {
          const node = pts[i]
          if (!node || isCorner(node)) continue
          const sIn = this.camera.worldToScreen(node.ix, node.iy)
          if (Math.hypot(p.x - sIn.x, p.y - sIn.y) <= HANDLE_HIT_PX) {
            return { type: 'in', kind: 'road', id: obj.id, nodeIndex: i, wx: node.ix, wy: node.iy }
          }
          const sOut = this.camera.worldToScreen(node.ox, node.oy)
          if (Math.hypot(p.x - sOut.x, p.y - sOut.y) <= HANDLE_HIT_PX) {
            return { type: 'out', kind: 'road', id: obj.id, nodeIndex: i, wx: node.ox, wy: node.oy }
          }
        }
      }
    }
    // 1.5) 区域节点手柄命中（区域选中态下可直接拖动调整，与道路一致）
    if (this.regionSel && filt.region) {
      const region = this._regionObj()
      if (region) {
        // ★ 手柄作用于**当前选中的那条环**（主块/副块/洞），洞也才能调曲线
        const ring = this._regionSelRing(region)
        const pts = nodeList(ring)
        const idxs = []
        if (this.regionSel.nodeIndex !== null) {
          idxs.push(this.regionSel.nodeIndex)
        } else if (this.regionSel.segmentIndex !== null) {
          const i1 = this.regionSel.segmentIndex + 1 >= pts.length ? 0 : this.regionSel.segmentIndex + 1
          idxs.push(this.regionSel.segmentIndex, i1)
        } else {
          for (let i = 0; i < pts.length; i++) {
            if (!isCorner(pts[i])) idxs.push(i)
          }
        }
        const addr =
          this.regionSel.holeIndexOf != null
            ? { holeIndexOf: this.regionSel.holeIndexOf }
            : this.regionSel.ringIndex != null
              ? { ringIndex: this.regionSel.ringIndex }
              : null
        for (const i of idxs) {
          const node = pts[i]
          if (!node || isCorner(node)) continue
          const sIn = this.camera.worldToScreen(node.ix, node.iy)
          if (Math.hypot(p.x - sIn.x, p.y - sIn.y) <= HANDLE_HIT_PX) {
            return { type: 'in', kind: 'region', id: region.id, nodeIndex: i, wx: node.ix, wy: node.iy, ...(addr || {}) }
          }
          const sOut = this.camera.worldToScreen(node.ox, node.oy)
          if (Math.hypot(p.x - sOut.x, p.y - sOut.y) <= HANDLE_HIT_PX) {
            return { type: 'out', kind: 'region', id: region.id, nodeIndex: i, wx: node.ox, wy: node.oy, ...(addr || {}) }
          }
        }
      }
    }
    // 1.6) 铁路节点手柄命中（铁路选中态下可直接拖动调整）
    if (this.railSel && filt.rail) {
      const rail = this.store.getRail(this.railSel.id)
      if (rail) {
        const pts = nodeList(rail.points)
        const idxs = []
        if (this.railSel.nodeIndex !== null) {
          idxs.push(this.railSel.nodeIndex)
        } else if (this.railSel.segmentIndex !== null) {
          const i1 =
            rail.closed && this.railSel.segmentIndex === pts.length - 1
              ? 0
              : this.railSel.segmentIndex + 1
          idxs.push(this.railSel.segmentIndex, i1)
        } else {
          for (let i = 0; i < pts.length; i++) {
            if (!isCorner(pts[i])) idxs.push(i)
          }
        }
        for (const i of idxs) {
          const node = pts[i]
          if (!node || isCorner(node)) continue
          const sIn = this.camera.worldToScreen(node.ix, node.iy)
          if (Math.hypot(p.x - sIn.x, p.y - sIn.y) <= HANDLE_HIT_PX) {
            return { type: 'in', kind: 'rail', id: rail.id, nodeIndex: i, wx: node.ix, wy: node.iy }
          }
          const sOut = this.camera.worldToScreen(node.ox, node.oy)
          if (Math.hypot(p.x - sOut.x, p.y - sOut.y) <= HANDLE_HIT_PX) {
            return { type: 'out', kind: 'rail', id: rail.id, nodeIndex: i, wx: node.ox, wy: node.oy }
          }
        }
      }
    }
    // 2) 铁路线（typeRank=2 渲染在道路之上，命中优先）：取最上层（z 最大，其次后插入）
    const w = this.camera.screenToWorld(p.x, p.y)
    if (filt.rail) {
      const railHit = this._railHitAt(w)
      if (railHit) return railHit
    }
    // 3) 道路线（贝塞尔曲线感知）：取最上层（z 最大，其次后插入）的命中道路
    //    （第 14 步：段级空间哈希候选，避免全量线性扫描）
    let topRoad = null
    let topRank = -1
    let topNear = null
    if (filt.road) {
    const bestByRoad = new Map() // roadId -> { near, rank, roadId }
    for (const c of this._candidatesAt(w.x, w.y)) {
      const road = this.store.getRoad(c.roadId)
      if (!road) continue
      const near = this._nearestOnSeg(c.info, w.x, w.y)
      if (near.dist * this.camera.scale > ROAD_HIT_PX) continue
      const prev = bestByRoad.get(c.roadId)
      if (!prev || near.dist < prev.near.dist) {
        bestByRoad.set(c.roadId, { near, rank: road.z * 1e6 + c.ri, roadId: c.roadId })
      }
    }
    for (const v of bestByRoad.values()) {
      if (v.rank > topRank) {
        topRank = v.rank
        topRoad = this.store.getRoad(v.roadId)
        topNear = v.near
      }
    }
    }
    if (topRoad) {
      // 3) 该路上的节点命中：取最近者（相邻节点/短路段重叠时避免按索引序误中另一节点）
      const pts = nodeList(topRoad.points)
      let bestNode = null
      let bestD = NODE_HIT_PX
      for (let i = 0; i < pts.length; i++) {
        const s = this.camera.worldToScreen(pts[i].x, pts[i].y)
        const d = Math.hypot(p.x - s.x, p.y - s.y)
        if (d <= bestD) {
          bestD = d
          bestNode = { type: 'node', kind: 'road', id: topRoad.id, nodeIndex: i, wx: pts[i].x, wy: pts[i].y }
        }
      }
      if (bestNode) return bestNode
      return {
        type: 'road',
        kind: 'road',
        id: topRoad.id,
        segIndex: topNear.segIndex,
        t: topNear.t,
        x: topNear.x,
        y: topNear.y,
      }
    }
    // 4) 区域命中（在道路线之后）：节点 -> 边缘线段 -> 内部填充，按渲染序倒序取最上层
    if (filt.region) {
      const regHit = this._regionHitAt(w)
      if (regHit) return regHit
    }
    // 5) 无道路线命中：孤立节点兜底（最近者）
    let bestNode = null
    let bestNodeD = Infinity
    if (filt.road) {
      for (const road of this.store.getMap().roads) {
        const pts = nodeList(road.points)
        for (let i = 0; i < pts.length; i++) {
          const s = this.camera.worldToScreen(pts[i].x, pts[i].y)
          const d = Math.hypot(p.x - s.x, p.y - s.y)
          if (d < NODE_HIT_PX && d < bestNodeD) {
            bestNodeD = d
            bestNode = { type: 'node', kind: 'road', id: road.id, nodeIndex: i, wx: pts[i].x, wy: pts[i].y }
          }
        }
      }
    }
    if (bestNode) return bestNode
    return null
  }

  /**
   * 区域命中（渲染序倒序取最上层：水域 -> 绿地 -> 陆地）：
   *   边缘曲线内最近节点 -> { nodeIndex }；边缘曲线（非节点）-> { segIndex, t, x, y }；
   *   内部填充 -> { fill: true }。
   */
  /** 区域的全部块（第 21 步：合并后的区域可能含多块 = region.points + region.pieces） */
  _regionPieces(r) {
    const out = [r.points]
    if (Array.isArray(r.pieces)) for (const p of r.pieces) if (Array.isArray(p) && p.length >= 21) out.push(p)
    return out
  }

  /** 与块对齐的洞环（第 22 步轮廓擦除产物）：holes[0] = 主块；兼容平铺形态 */
  _regionHoles(r) {
    const raw = Array.isArray(r.holes) ? r.holes : []
    const aligned = raw.length > 0 && Array.isArray(raw[0])
    const n = this._regionPieces(r).length
    const out = []
    for (let i = 0; i < n; i++) {
      const entry = aligned ? raw[i] : i === 0 ? raw : []
      if (!Array.isArray(entry)) out.push([])
      else if (entry.length && typeof entry[0] === 'number') out.push([entry])
      else out.push(entry.filter((h) => Array.isArray(h) && h.length >= 21))
    }
    return out
  }

  /** 点是否落在某块的实心区（外环内且在洞外） */
  _insidePiece(w, pts, holes) {
    if (!pointInPolygon(w.x, w.y, pts)) return false
    for (const hraw of holes || []) {
      if (pointInPolygon(w.x, w.y, nodeList(hraw))) return false
    }
    return true
  }

  _regionHitAt(w) {
    const regions = this.store.getMap().regions
    const sorted = [...regions].sort(
      (a, b) => (a.z ?? getRegionTypeZ(a.type)) - (b.z ?? getRegionTypeZ(b.type))
    )
    for (let i = sorted.length - 1; i >= 0; i--) {
      const r = sorted[i]
      const holes = this._regionHoles(r)
      // 多块区域：逐块判定（否则合并出来的"第二块"点不到、也没法框选）
      const raws = this._regionPieces(r)
      for (let pi = 0; pi < raws.length; pi++) {
        const raw = raws[pi]
        const pts = nodeList(raw)
        if (pts.length < 3) continue
        // 只有主块（第一块）可做节点级编辑；副块/洞只支持整块选中
        const isMain = raw === r.points
        const ringAddr = isMain ? null : { ringIndex: pi - 1 }
        // 1) 洞环优先：洞在填充之上（视觉上"洞就是镂空的边"），先判洞的边
        for (let hi = 0; hi < (holes[pi] || []).length; hi++) {
          const hraw = holes[pi][hi]
          const hpts = nodeList(hraw)
          if (hpts.length < 3) continue
          const hNear = nearestOnRoad(hraw, w.x, w.y, true)
          if (hNear && hNear.dist * this.camera.scale <= REGION_HIT_PX) {
            const holeIndexOf = this._holeGlobalIndex(r, pi, hi)
            // 洞上也能点节点（用户要求："镂空无法创建节点、选择拖动无法跟随"）
            let bestNode = null
            let bestD = NODE_HIT_PX
            for (let k = 0; k < hpts.length; k++) {
              const d = Math.hypot(hpts[k].x - w.x, hpts[k].y - w.y) * this.camera.scale
              if (d <= bestD) {
                bestD = d
                bestNode = k
              }
            }
            if (bestNode != null) {
              return {
                type: 'region',
                kind: 'region',
                id: r.id,
                region: r,
                nodeIndex: bestNode,
                holeIndexOf,
                ringLabel: `镂空 ${holeIndexOf + 1}`,
              }
            }
            return {
              type: 'region',
              kind: 'region',
              id: r.id,
              region: r,
              segIndex: hNear.segIndex,
              t: hNear.t,
              x: hNear.x,
              y: hNear.y,
              holeIndexOf,
            }
          }
        }
        const near = nearestOnRoad(raw, w.x, w.y, true)
        if (near && near.dist * this.camera.scale <= REGION_HIT_PX) {
          if (isMain) {
            let bestNode = null
            let bestD = NODE_HIT_PX
            for (let k = 0; k < pts.length; k++) {
              const d = Math.hypot(pts[k].x - w.x, pts[k].y - w.y) * this.camera.scale
              if (d <= bestD) {
                bestD = d
                bestNode = k
              }
            }
            if (bestNode != null) {
              return { type: 'region', kind: 'region', id: r.id, region: r, nodeIndex: bestNode }
            }
          }
          return {
            type: 'region',
            kind: 'region',
            id: r.id,
            region: r,
            segIndex: near.segIndex,
            t: near.t,
            x: near.x,
            y: near.y,
            // 副块只支持整块选中（节点/线段编辑仍作用于主块）
            piece: !isMain,
            ...(ringAddr || {}),
          }
        }
        // 洞内的点不算命中（擦除出来的洞应当"点不到实体"）
        if (this._insidePiece(w, pts, holes[pi])) {
          return { type: 'region', kind: 'region', id: r.id, region: r, fill: true, piece: !isMain, ...(ringAddr || {}) }
        }
      }
    }
    return null
  }

  /** 某块第 hi 个洞在"跨块展平"编号里的全局序号（`_regionHoleList` 的顺序） */
  _holeGlobalIndex(r, pi, hi) {
    const holes = this._regionHoles(r)
    let n = 0
    for (let k = 0; k < pi; k++) n += (holes[k] || []).length
    return n + hi
  }

  /**
   * 铁路命中（渲染序倒序取最上层）：边缘曲线内最近节点 -> { nodeIndex }；否则 -> { segIndex, t, x, y }。
   */
  _railHitAt(w) {
    const rails = this.store.getMap().rails
    const sorted = [...rails].sort((a, b) => (a.z ?? 0) - (b.z ?? 0))
    for (let i = sorted.length - 1; i >= 0; i--) {
      const r = sorted[i]
      const pts = nodeList(r.points)
      if (pts.length < 2) continue
      const near = nearestOnRoad(r.points, w.x, w.y, r.closed)
      if (near && near.dist * this.camera.scale <= ROAD_HIT_PX) {
        // 节点优先（最近者）
        let bestNode = null
        let bestD = NODE_HIT_PX
        for (let k = 0; k < pts.length; k++) {
          const d = Math.hypot(pts[k].x - w.x, pts[k].y - w.y) * this.camera.scale
          if (d <= bestD) {
            bestD = d
            bestNode = k
          }
        }
        if (bestNode != null) {
          return { type: 'rail', kind: 'rail', id: r.id, rail: r, nodeIndex: bestNode }
        }
        return { type: 'rail', kind: 'rail', id: r.id, rail: r, segIndex: near.segIndex, t: near.t, x: near.x, y: near.y }
      }
    }
    return null
  }

  /**
   * POI 命中（渲染最上层，取最近者）：
   *   覆盖**整个水滴（头部+尖端）+ 名称标签**的屏幕矩形——点击图形内任意位置即命中，
   *   避免"命中区以尖端为中心、视觉主体在头部"造成的上下 ~24px 偏移感（bug 修复）。
   */
  _poiHitAt(p) {
    const zoom = this.camera.scale / BASE_SCALE
    const hiddenAll = zoom < POI_HIDE_ZOOM // <2% 隐藏（poi.fixed 除外）
    const k0 = PIN_HEIGHT_PX / PIN_DESIGN.totalH // 基础屏幕 px / 设计单位
    const headR0 = PIN_DESIGN.headR * k0
    const totalH0 = PIN_DESIGN.totalH * k0
    let best = null
    let bestD = Infinity
    for (const poi of this.store.getMap().pois) {
      // per-POI：fixed（固定大小）≥5% 恒满尺寸、<5% 缩小且永不隐藏（<2% 也可命中）；
      // 普通 POI 随缩放缩小 + <2% 隐藏
      if (poi.fixed !== true) {
        if (hiddenAll) continue
      }
      const s = poi.fixed === true ? poiSizeFactor(zoom, POI_FIXED_MIN_ZOOM) : poiSizeFactor(zoom)
      const headRpx = headR0 * s
      const totalHpx = totalH0 * s
      const sp = this.camera.worldToScreen(poi.x, poi.y)
      const label = poi.label || ''
      const labelW = label.length * POI_LABEL_PX + 4
      const x1 = sp.x - headRpx - POI_HIT_PAD_PX
      const x2 = sp.x + headRpx + (label ? labelW : 0) + POI_HIT_PAD_PX
      const y1 = sp.y - totalHpx - POI_HIT_PAD_PX
      const y2 = sp.y + POI_HIT_PAD_PX
      if (p.x >= x1 && p.x <= x2 && p.y >= y1 && p.y <= y2) {
        const d = Math.hypot(p.x - sp.x, p.y - sp.y)
        if (d < bestD) {
          bestD = d
          best = poi
        }
      }
    }
    return best ? { type: 'poi', kind: 'poi', id: best.id, poi: best } : null
  }

  /**
   * 文字注记命中（第 19 步）：注记是"纯净文字"，命中区 = 屏幕估算的文字矩形（含少量外扩）。
   * 比 POI 更靠前判定：注记常画在区划中央，避免被下面的要素抢走点击。
   */
  _textHitAt(p) {
    const texts = this.store.getMap().texts || []
    let best = null
    let bestD = Infinity
    for (const t of texts) {
      if (t.visible === false) continue
      const text = String(t.text || '').trim()
      if (!text) continue
      const sp = this.camera.worldToScreen(t.x, t.y)
      const sizePx = Number(t.size) > 0 ? Number(t.size) : 28
      const w = text.length * sizePx
      const h = sizePx * 1.4
      const x1 = sp.x - w / 2 - TEXT_HIT_PAD_PX
      const x2 = sp.x + w / 2 + TEXT_HIT_PAD_PX
      const y1 = sp.y - h / 2 - TEXT_HIT_PAD_PX
      const y2 = sp.y + h / 2 + TEXT_HIT_PAD_PX
      if (p.x >= x1 && p.x <= x2 && p.y >= y1 && p.y <= y2) {
        const d = Math.hypot(p.x - sp.x, p.y - sp.y)
        if (d < bestD) {
          bestD = d
          best = t
        }
      }
    }
    return best ? { type: 'text', kind: 'text', id: best.id, textObj: best } : null
  }

  /** 与其他区域节点重合（0.5m 内）的共享节点，返回 [{region, index}] */
  _sharedRegionNodes(region, index) {
    const n = getNode(region.points, index)
    if (!n) return []
    const out = []
    for (const other of this.store.getMap().regions) {
      if (other.id === region.id) continue
      for (let i = 0; i < nodeCount(other.points); i++) {
        const m = getNode(other.points, i)
        if (Math.hypot(m.x - n.x, m.y - n.y) < 0.0005) {
          out.push({ region: other, index: i })
        }
      }
    }
    return out
  }

  // ---------- 选择 ----------

  /** 当前选中对象（道路） */
  _selObj() {
    return this.store.getRoad(this.selectedId)
  }

  /** 当前选中区域对象 */
  _regionObj() {
    return this.regionSel ? this.store.getRegion(this.regionSel.id) : null
  }

  /** 主块（region.points） */
  _regionMainRing(r) {
    return r?.points ?? null
  }

  /** 副块 ring（pieces[ringIndex]） */
  _regionPieceRing(r, ringIndex) {
    const pieces = Array.isArray(r?.pieces) ? r.pieces : []
    return pieces[ringIndex] ?? null
  }

  /**
   * 洞环：`holeIndexOf` 是**全局洞序号**（跨块连续编号，与 `_regionHoleList` 一致）。
   * 返回洞的扁平节点数组（可直接原地修改）。
   */
  _regionHoleRing(r, holeIndexOf) {
    return this._regionHoleList(r)[holeIndexOf] ?? null
  }

  /** 区域的全部洞环（跨块展平，顺序稳定：主块的洞在前、各副块的洞随后） */
  _regionHoleList(r) {
    const out = []
    const aligned = this._regionHoles(r)
    for (const hs of aligned) for (const h of hs) out.push(h)
    return out
  }

  /**
   * 区域的"环清单"（主块 + 副块，**不含洞**）：
   * `[{ ring, ringIndex: null | number }]`
   */
  _regionRingList(r) {
    const out = [{ ring: r?.points, ringIndex: null }]
    const pieces = Array.isArray(r?.pieces) ? r.pieces : []
    pieces.forEach((p, i) => out.push({ ring: p, ringIndex: i }))
    return out.filter((x) => Array.isArray(x.ring) && x.ring.length >= 21)
  }

  /**
   * 解析当前 `regionSel` 指向的那条环（主块 / 副块 / 洞），返回扁平节点数组。
   * ★ 用户要求："镂空的无法创建节点，选择拖动无法跟随" —— 洞必须能像主块一样
   *   选中/建点/拖点/拖段/拖整环，因此所有区域编辑都通过这个"环地址"取数组，
   *   不再硬编码 `region.points`。
   */
  _regionSelRing(region = this._regionObj()) {
    const sel = this.regionSel
    if (!region || !sel) return null
    if (sel.holeIndexOf != null) return this._regionHoleRing(region, sel.holeIndexOf)
    if (sel.ringIndex != null) return this._regionPieceRing(region, sel.ringIndex)
    return this._regionMainRing(region)
  }

  /** 环的显示名（状态栏/面板提示用） */
  _ringLabel(sel) {
    if (!sel) return ''
    if (sel.holeIndexOf != null) return `镂空 ${sel.holeIndexOf + 1}`
    if (sel.ringIndex != null) return `第 ${sel.ringIndex + 2} 块`
    return '主体'
  }

  /**
   * 把一条环的新几何写回数据（主块 -> points；副块/洞 -> 先拷贝 region 再改，保证 store 变更可被撤销栈捕获）。
   * 用户要求洞可编辑，因此洞也必须能写回。
   */
  _writeRing(region, sel, ring) {
    if (!region) return
    if (sel.holeIndexOf != null) {
      const holes = this._regionHoles(region).map((hs) => hs.slice())
      let n = 0
      for (let i = 0; i < holes.length; i++) {
        for (let k = 0; k < holes[i].length; k++) {
          if (n === sel.holeIndexOf) holes[i][k] = ring
          n++
        }
      }
      this.store.updateRegion(region.id, { holes })
      return
    }
    if (sel.ringIndex != null) {
      const pieces = (Array.isArray(region.pieces) ? region.pieces : []).slice()
      pieces[sel.ringIndex] = ring
      this.store.updateRegion(region.id, { pieces })
      return
    }
    this.store.updateRegion(region.id, { points: ring })
  }

  /** 删除整条环（洞/副块移除；主块 = 删整个区域） */
  _removeRing(region, sel) {
    if (!region) return
    if (sel.holeIndexOf != null) {
      const holes = this._regionHoles(region).map((hs) => hs.slice())
      let n = 0
      for (let i = 0; i < holes.length; i++) {
        const keep = []
        for (const h of holes[i]) {
          if (n !== sel.holeIndexOf) keep.push(h)
          n++
        }
        holes[i] = keep
      }
      this.store.updateRegion(region.id, { holes })
      return
    }
    if (sel.ringIndex != null) {
      const pieces = (Array.isArray(region.pieces) ? region.pieces : []).slice()
      pieces.splice(sel.ringIndex, 1)
      this.store.updateRegion(region.id, { pieces })
      return
    }
    this.store.removeRegion(region.id)
  }

  /** 选中道路（id / 节点级 / 线段级）；同时清除区域/铁路/POI 选择（互斥）。
   *  POI 高亮无条件清除（含多选光圈残留，防"取消选择高亮不消失"） */
  select(id, nodeIndex = null, segmentIndex = null) {
    if (this.regionSel) {
      this.regionSel = null
      if (this.regionRenderer) this.regionRenderer.setHighlight(null)
    }
    if (this.railSel) {
      this.railSel = null
      if (this.railRenderer) this.railRenderer.setHighlight(null)
    }
    if (this.poiSel) {
      this.poiSel = null
    }
    if (this.poiRenderer) this.poiRenderer.setHighlight(null)
    const changed =
      this.selectedId !== id ||
      this.nodeIndex !== nodeIndex ||
      this.segmentIndex !== segmentIndex
    this.selectedId = id
    this.nodeIndex = nodeIndex
    this.segmentIndex = segmentIndex
    this.roadRenderer.setHighlight(this._highlightRoadIds())
    this.roadRenderer.setSegmentSelection(this._segmentSelMap())
    this._rebuildMarkers()
    if (changed) {
      const road = id ? this.store.getRoad(id) : null
      let extra = null
      if (nodeIndex != null) extra = { nodeIndex }
      else if (segmentIndex != null) extra = { segmentIndex }
      if (this.onSelect) this.onSelect('road', road, extra, this._multiInfo())
    }
  }

  /**
   * 选中区域（id / 节点级 / 线段级；Z 类型级共享不可调）；同时清除道路选择（互斥）。
   * id 为 null 时仅清除区域选择。
   *
   * `addr` 指定**编辑对象是哪条环**（用户要求洞可编辑）：
   *   - `{}`                        → 主块（region.points）
   *   - `{ ringIndex: i }`          → 副块 pieces[i]
   *   - `{ holeIndexOf: k }`        → 第 k 个洞（跨块展平编号）
   */
  selectRegion(id, nodeIndex = null, segmentIndex = null, addr = null) {
    const prev = this.regionSel
    const ringIndex = addr?.ringIndex ?? null
    const holeIndexOf = addr?.holeIndexOf ?? null
    const changed =
      !prev ||
      prev.id !== id ||
      prev.nodeIndex !== nodeIndex ||
      prev.segmentIndex !== segmentIndex ||
      prev.ringIndex !== ringIndex ||
      prev.holeIndexOf !== holeIndexOf
    this.regionSel = id ? { id, nodeIndex, segmentIndex, ringIndex, holeIndexOf } : null
    // 清除道路/铁路/POI 选择状态（互斥）
    this.selectedId = null
    this.nodeIndex = null
    this.segmentIndex = null
    if (this.railSel) {
      this.railSel = null
      if (this.railRenderer) this.railRenderer.setHighlight(null)
    }
    if (this.poiSel) {
      this.poiSel = null
      if (this.poiRenderer) this.poiRenderer.setHighlight(null)
    }
    this._clearMulti()
    this.roadRenderer.setHighlight(null)
    this.roadRenderer.setSegmentSelection(null)
    this._clearMarkers()
    if (this.regionRenderer) this.regionRenderer.setHighlight(id ?? null)
    this._rebuildMarkers()
    if (changed) {
      const region = id ? this.store.getRegion(id) : null
      let extra = null
      if (nodeIndex != null) extra = { nodeIndex }
      else if (segmentIndex != null) extra = { segmentIndex }
      if (extra && (ringIndex != null || holeIndexOf != null)) {
        extra.ringIndex = ringIndex
        extra.holeIndexOf = holeIndexOf
        extra.ringLabel = this._ringLabel(this.regionSel)
      }
      if (this.onSelect) this.onSelect('region', region, extra, null)
    }
  }

  /** 选中铁路（id / 节点级 / 线段级；Z 与道路同空间可调）；同时清除道路/区域选择（互斥） */
  selectRail(id, nodeIndex = null, segmentIndex = null) {
    const prev = this.railSel
    const changed =
      !prev ||
      prev.id !== id ||
      prev.nodeIndex !== nodeIndex ||
      prev.segmentIndex !== segmentIndex
    this.railSel = id ? { id, nodeIndex, segmentIndex } : null
    // 清除道路/区域/POI 选择状态（互斥）
    this.selectedId = null
    this.nodeIndex = null
    this.segmentIndex = null
    if (this.regionSel) {
      this.regionSel = null
      if (this.regionRenderer) this.regionRenderer.setHighlight(null)
    }
    if (this.poiSel) {
      this.poiSel = null
      if (this.poiRenderer) this.poiRenderer.setHighlight(null)
    }
    this._clearMulti()
    this.roadRenderer.setHighlight(null)
    this.roadRenderer.setSegmentSelection(null)
    this._clearMarkers()
    if (this.railRenderer) this.railRenderer.setHighlight(id ?? null)
    this._rebuildMarkers()
    if (changed) {
      const rail = id ? this.store.getRail(id) : null
      let extra = null
      if (nodeIndex != null) extra = { nodeIndex }
      else if (segmentIndex != null) extra = { segmentIndex }
      if (this.onSelect) this.onSelect('rail', rail, extra, null)
    }
  }

  /**
   * 选中文字注记（第 19 步：id 或 null 清除）；清除道路/区域/铁路/POI 选择（互斥）。
   * 注记无节点/线段层级，只支持整体移动 + 双击改名 + Delete 删除。
   */
  selectText(id) {
    const prev = this.textSel
    const changed = !prev || prev.id !== id
    this.textSel = id ? { id } : null
    // 清除其它类型选择（互斥）
    this.selectedId = null
    this.nodeIndex = null
    this.segmentIndex = null
    if (this.regionSel) {
      this.regionSel = null
      if (this.regionRenderer) this.regionRenderer.setHighlight(null)
    }
    if (this.railSel) {
      this.railSel = null
      if (this.railRenderer) this.railRenderer.setHighlight(null)
    }
    if (this.poiSel) {
      this.poiSel = null
      if (this.poiRenderer) this.poiRenderer.setHighlight(null)
    }
    this._clearMulti()
    this.roadRenderer.setHighlight(null)
    this.roadRenderer.setSegmentSelection(null)
    this._clearMarkers()
    if (this.labelRenderer) this.labelRenderer.setHighlight(id ? [id] : [])
    if (changed) {
      const t = id ? this.store.getText(id) : null
      if (this.onSelect) this.onSelect('text', t, null, null)
    }
  }

  /** 选中 POI（id 或 null 清除；无节点/线段层级）；同时清除道路/区域/铁路选择（互斥）。
   *  注意：不清 multiPois（多选由调用方管理，单选路径显式 _clearMulti）。 */
  selectPoi(id) {
    const prev = this.poiSel
    const changed = !prev || prev.id !== id
    this.poiSel = id ? { id } : null
    // 清除道路/区域/铁路选择状态（互斥）
    this.selectedId = null
    this.nodeIndex = null
    this.segmentIndex = null
    if (this.regionSel) {
      this.regionSel = null
      if (this.regionRenderer) this.regionRenderer.setHighlight(null)
    }
    if (this.railSel) {
      this.railSel = null
      if (this.railRenderer) this.railRenderer.setHighlight(null)
    }
    this.roadRenderer.setHighlight(null)
    this.roadRenderer.setSegmentSelection(null)
    this._clearMarkers()
    if (this.poiRenderer) this.poiRenderer.setHighlight(id ?? null)
    if (changed) {
      const poi = id ? this.store.getPoi(id) : null
      if (this.onSelect) this.onSelect('poi', poi, null, this._multiInfo())
    }
  }

  /** 区域高亮：任何层级选中都整块描边（边框 + 节点/端点标记表示层级） */
  _highlightRegionIds() {
    if (this.regionSel && this.regionSel.id != null) return this.regionSel.id
    return null
  }

  /** 段级高亮映射：多选线段直接传；单选线段 -> Map(roadId, Set[segIndex])；否则 null */
  _segmentSelMap() {
    if (this.multiSegs.size > 0) return this.multiSegs
    if (this.segmentIndex !== null && this.selectedId != null) {
      return new Map([[this.selectedId, new Set([this.segmentIndex])]])
    }
    return null
  }

  /**
   * 粘贴后全选新对象（第 13 步：旧选择全部无效；本次粘贴内容整体高亮，可立即拖动调整）。
   * 道路/线段 -> multiRoads 多选高亮；POI -> multiPois；区域/铁路单选。
   * 混合粘贴（道路+POI）时两组同时入多选（拖动任一成员整体移动）。
   */
  selectObjects(roads = [], pois = [], regions = [], rails = []) {
    this.clearAllSelection()
    this._pasteDrag = true // 粘贴后首拖：整组/整条移动（首拖完成或选择他物后复位）
    const first = (arr) => (arr && arr.length ? arr[0] : null)
    if (roads.length) {
      if (roads.length > 1) {
        this.multiRoads = new Set(roads.map((r) => r.id))
      }
      this.select(first(roads).id, null, null)
      if (pois.length) this.multiPois = new Set(pois.map((p) => p.id))
      this._applyMultiHighlight()
      return
    }
    if (pois.length) {
      if (pois.length > 1) this.multiPois = new Set(pois.map((p) => p.id))
      this.selectPoi(first(pois).id)
      this._applyMultiHighlight()
      return
    }
    if (regions.length) {
      this.selectRegion(first(regions).id, null, null)
      return
    }
    if (rails.length) {
      this.selectRail(first(rails).id, null, null)
      return
    }
  }

  /** 命中是否为当前粘贴内容（粘贴组标志复位判断；null/其他对象 -> 复位） */
  _isPasteTargetHit(hit) {
    if (!hit) return false
    if (hit.kind === 'poi') return this.poiSel?.id === hit.id
    if (hit.kind === 'region') return this.regionSel?.id === hit.id
    if (hit.kind === 'rail') return this.railSel?.id === hit.id
    if (hit.type === 'road') return this.selectedId === hit.id
    return false
  }

  /** 清空全部选择（切钢笔等） */
  clearAllSelection() {
    this._clearMulti()
    this._pasteDrag = false
    this.select(null, null, null)
    this.regionSel = null
    this.railSel = null
    this.poiSel = null
    this.textSel = null // 第 19 步：文字注记选择一并清空
    // 渲染层双保险：无论选择状态如何，清除道路/段/区域/铁路/POI/注记高亮与标记
    this.roadRenderer.setHighlight(null)
    this.roadRenderer.setSegmentSelection(null)
    if (this.regionRenderer) this.regionRenderer.setHighlight(null)
    if (this.railRenderer) this.railRenderer.setHighlight(null)
    if (this.poiRenderer) this.poiRenderer.setHighlight(null)
    if (this.labelRenderer) this.labelRenderer.setHighlight([])
    this._clearMarkers()
    this._clearMultiMarkers()
    this.renderer.canvas.requestRenderAll()
  }

  /** 道路级高亮集合：多选道路全部；单选道路；线段/多选线段不高亮整条；节点选中高亮整条 */
  _highlightRoadIds() {
    if (this.multiSegs.size > 0) return null
    if (this.multiRoads.size > 0) return new Set(this.multiRoads)
    if (this.segmentIndex !== null) return null
    if (this.selectedId != null) return new Set([this.selectedId])
    return null
  }

  /** 多选信息（供属性面板统一修改）；null = 单选。
   *  'roads'/'segs' 纯道路类；'pois' 纯 POI 多选（可批量图标/颜色/删除）；
   *  'mixed' 混合选择（含道路/段与 POI）——仅支持整体移动。 */
  _multiInfo() {
    if (this.multiRoads.size > 1 && this.multiSegs.size === 0 && this.multiPois.size === 0) {
      return { kind: 'roads', ids: [...this.multiRoads] }
    }
    if (this.multiSegs.size > 0 && this.multiRoads.size === 0 && this.multiPois.size === 0) {
      const segs = []
      for (const [rid, set] of this.multiSegs) {
        for (const si of set) segs.push({ roadId: rid, segIndex: si })
      }
      return { kind: 'segs', segs }
    }
    if (this.multiPois.size > 0 && this.multiRoads.size === 0 && this.multiSegs.size === 0) {
      return { kind: 'pois', ids: [...this.multiPois] }
    }
    if (this.multiRoads.size > 0 || this.multiSegs.size > 0 || this.multiPois.size > 0) {
      return { kind: 'mixed' }
    }
    return null
  }

  // ---------- 多选 ----------

  _toggleRoad(id) {
    // 首次进入多选道路：把当前道路级单选并入多选集（避免首条被丢）
    if (
      this.multiRoads.size === 0 &&
      this.selectedId != null &&
      this.selectedId !== id &&
      this.nodeIndex === null &&
      this.segmentIndex === null
    ) {
      this.multiRoads.add(this.selectedId)
    }
    if (this.multiRoads.has(id)) {
      this.multiRoads.delete(id)
      // 取消后：selectedId 移到多选内剩余第一条（或 null），节点/线段级状态复位
      const remaining = [...this.multiRoads]
      this.select(remaining.length > 0 ? remaining[0] : null, null, null)
    } else {
      this.multiRoads.add(id)
      this.select(id, null, null)
    }
    this._applyMultiHighlight()
  }

  _toggleSeg(roadId, segIndex) {
    // 首次进入多选线段：把当前单选线段并入多选集（避免首段被丢；重复点击同一段除外）
    if (this.multiSegs.size === 0 && this.segmentIndex !== null && this.selectedId != null) {
      const sid = this.selectedId
      const sIdx = this.segmentIndex
      if (!(sid === roadId && sIdx === segIndex)) {
        const set = this.multiSegs.get(sid)
        if (!set) this.multiSegs.set(sid, new Set([sIdx]))
        else set.add(sIdx)
      }
    }
    const set = this.multiSegs.get(roadId)
    if (set && set.has(segIndex)) {
      set.delete(segIndex)
      if (set.size === 0) this.multiSegs.delete(roadId)
      // 取消后指向多选内剩余第一条（无则退化为该路道路级），避免刚取消的段残留高亮
      const first = this._firstMultiSeg()
      if (first) this.select(first.roadId, null, first.segIndex)
      else this.select(roadId, null, null)
    } else {
      if (!set) this.multiSegs.set(roadId, new Set([segIndex]))
      else set.add(segIndex)
      this.select(roadId, null, segIndex)
    }
    this._applyMultiHighlight()
  }

  /** 多选线段内第一条（稳定序）；无则 null */
  _firstMultiSeg() {
    for (const [rid, set] of this.multiSegs) {
      for (const si of set) return { roadId: rid, segIndex: si }
    }
    return null
  }

  _applyMultiHighlight() {
    this.roadRenderer.setHighlight(this._highlightRoadIds())
    this.roadRenderer.setSegmentSelection(this._segmentSelMap())
    // POI 多选高亮：多选集合整体高亮；无多选回落单选 poiSel
    if (this.poiRenderer) {
      const ids = this.multiPois.size ? new Set(this.multiPois) : this.poiSel?.id ?? null
      this.poiRenderer.setHighlight(ids)
    }
    this._rebuildMarkers()
    this._rebuildMultiSegMarkers()
  }

  _clearMulti() {
    this.multiRoads.clear()
    this.multiSegs.clear()
    this.multiPois.clear()
    // 双保险：清空多选时同步清 POI 高亮（单选高亮由 selectPoi/_applyMultiHighlight 重新设置）
    if (this.poiRenderer) this.poiRenderer.setHighlight(null)
    this._clearMultiMarkers()
  }

  /**
   * Shift 点击多选（toggle）。
   * 命中按道路线优先解析（忽略手柄/节点优先级，避免误 toggle 已选道路）；
   * 重叠/共享端点处优先选中"尚未选中"的最上层路；全部已选中才取消最上层。
   */
  _shiftSelect(p, w) {
    // POI 多选（Shift+点击 POI toggle；过滤门控）
    if (getSelectionFilter().poi) {
      const poiHit = this._poiHitAt(p)
      if (poiHit) {
        this._togglePoi(poiHit.id)
        return
      }
    }
    const hits = this._roadHitsAt(w) // 道路线命中列表（上层优先；过滤门控）
    const segMode = this.segmentIndex !== null || this.multiSegs.size > 0
    const covered = (rid) =>
      segMode
        ? this.multiSegs.get(rid)?.size > 0 || (this.selectedId === rid && this.segmentIndex !== null)
        : this.multiRoads.has(rid)
    const target = hits.find((h) => !covered(h.road.id)) || hits[0] || null
    if (target) {
      if (segMode) this._toggleSeg(target.road.id, target.segIndex)
      else this._toggleRoad(target.road.id)
      return
    }
    // 无道路线命中：孤立节点兜底 -> 按该路多选
    const node = this._isolatedNodeHit(w)
    if (node) {
      if (segMode) this._toggleSeg(node.roadId, 0)
      else this._toggleRoad(node.roadId)
    }
  }

  /** Shift 点击 POI：多选 toggle（首次并入当前单选 POI） */
  _togglePoi(id) {
    if (this.multiPois.size === 0 && this.poiSel && this.poiSel.id && this.poiSel.id !== id) {
      this.multiPois.add(this.poiSel.id)
    }
    if (this.multiPois.has(id)) {
      this.multiPois.delete(id)
      const remaining = [...this.multiPois]
      this.selectPoi(remaining.length > 0 ? remaining[remaining.length - 1] : null)
    } else {
      this.multiPois.add(id)
      this.selectPoi(id)
    }
    this._applyMultiHighlight()
  }

  /** 点击点附近按道路线命中的道路列表（z 优先、后插入者更上层）；无则 []（空间哈希候选；过滤门控） */
  _roadHitsAt(w) {
    const hits = []
    if (!getSelectionFilter().road) return hits
    const bestByRoad = new Map() // roadId -> { road, segIndex, rank, near }
    for (const c of this._candidatesAt(w.x, w.y)) {
      const road = this.store.getRoad(c.roadId)
      if (!road) continue
      const near = this._nearestOnSeg(c.info, w.x, w.y)
      if (near.dist * this.camera.scale > ROAD_HIT_PX) continue
      const prev = bestByRoad.get(c.roadId)
      if (!prev || near.dist < prev.near.dist) {
        bestByRoad.set(c.roadId, {
          road,
          segIndex: near.segIndex,
          rank: road.z * 1e6 + c.ri,
          near,
        })
      }
    }
    for (const v of bestByRoad.values()) hits.push({ road: v.road, segIndex: v.segIndex, rank: v.rank })
    hits.sort((a, b) => b.rank - a.rank)
    return hits
  }

  /** 孤立节点兜底命中（无道路线命中时）：点击半径内最近的节点所属道路 */
  _isolatedNodeHit(w) {
    let best = null
    let bestD = NODE_HIT_PX / this.camera.scale
    for (const road of this.store.getMap().roads) {
      for (const n of nodeList(road.points)) {
        const d = Math.hypot(n.x - w.x, n.y - w.y)
        if (d < bestD) {
          bestD = d
          best = { roadId: road.id }
        }
      }
    }
    return best
  }

  // ---------- 框选 ----------

  /** 显示/定位框选覆盖层（屏幕像素，不受相机变换影响） */
  _showBoxOverlay(x, y) {
    this.boxOverlay.style.display = 'block'
    this.boxOverlay.style.left = x + 'px'
    this.boxOverlay.style.top = y + 'px'
    this.boxOverlay.style.width = '0px'
    this.boxOverlay.style.height = '0px'
  }

  /** 拖动中更新覆盖层矩形 */
  _updateBoxOverlay(p) {
    const x0 = this._pendingBox.x0
    const y0 = this._pendingBox.y0
    this.boxOverlay.style.left = Math.min(x0, p.x) + 'px'
    this.boxOverlay.style.top = Math.min(y0, p.y) + 'px'
    this.boxOverlay.style.width = Math.abs(p.x - x0) + 'px'
    this.boxOverlay.style.height = Math.abs(p.y - y0) + 'px'
  }

  /** 隐藏覆盖层（框选结束/取消） */
  _hideBoxOverlay() {
    this.boxOverlay.style.display = 'none'
  }

  /** 矩形（世界坐标）覆盖的线段：{roadId, segIndex}[]（直线含穿过判定，曲线采样判定；空间哈希候选；过滤门控） */
  _boxSelectSegments(rect) {
    const out = []
    if (!getSelectionFilter().road) return out
    const seen = new Set()
    for (const c of this._candidatesInRect(rect)) {
      const key = `${c.roadId}:${c.segIndex}`
      if (seen.has(key)) continue
      seen.add(key)
      if (this._segHitsRect(c.info, rect)) out.push({ roadId: c.roadId, segIndex: c.segIndex })
    }
    return out
  }

  _segHitsRect(info, rect) {
    const inRect = (p) => p.x >= rect.minX && p.x <= rect.maxX && p.y >= rect.minY && p.y <= rect.maxY
    if (inRect(info.aPt) || inRect(info.bPt)) return true
    if (info.straight) {
      const edges = [
        [{ x: rect.minX, y: rect.minY }, { x: rect.maxX, y: rect.minY }],
        [{ x: rect.maxX, y: rect.minY }, { x: rect.maxX, y: rect.maxY }],
        [{ x: rect.maxX, y: rect.maxY }, { x: rect.minX, y: rect.maxY }],
        [{ x: rect.minX, y: rect.maxY }, { x: rect.minX, y: rect.minY }],
      ]
      for (const [p, q] of edges) {
        if (segmentIntersection(info.aPt, info.bPt, p, q)) return true
      }
      return false
    }
    return sampleCubic(info.aPt, info.c1, info.c2, info.bPt, 12).some(inRect)
  }

  // ---------- 段级空间哈希（第 14 步：命中加速） ----------

  /** 构建段索引（store 变更/相机缩放变化后懒重建）；超长段进 overflow 线性兜底 */
  _buildSegIndex() {
    const cell = INDEX_CELL_PX / this.camera.scale
    const map = new Map()
    const overflow = []
    const roads = this.store.getMap().roads
    const pad = ROAD_HIT_PX / this.camera.scale
    for (let ri = 0; ri < roads.length; ri++) {
      const road = roads[ri]
      if (nodeCount(road.points) < 2) continue
      const infos = segmentInfos(road.points, road.closed)
      for (const info of infos) {
        // 段包围盒（含控制点）+ 命中半径外扩
        let minX = Math.min(info.aPt.x, info.bPt.x, info.c1.x, info.c2.x)
        let minY = Math.min(info.aPt.y, info.bPt.y, info.c1.y, info.c2.y)
        let maxX = Math.max(info.aPt.x, info.bPt.x, info.c1.x, info.c2.x)
        let maxY = Math.max(info.aPt.y, info.bPt.y, info.c1.y, info.c2.y)
        minX -= pad
        minY -= pad
        maxX += pad
        maxY += pad
        const x0 = Math.floor(minX / cell)
        const x1 = Math.floor(maxX / cell)
        const y0 = Math.floor(minY / cell)
        const y1 = Math.floor(maxY / cell)
        const cells = (x1 - x0 + 1) * (y1 - y0 + 1)
        if (cells > INDEX_MAX_CELLS) {
          overflow.push({ roadId: road.id, segIndex: info.segIndex, info, ri })
          continue
        }
        for (let cx = x0; cx <= x1; cx++) {
          for (let cy = y0; cy <= y1; cy++) {
            const k = `${cx},${cy}`
            let arr = map.get(k)
            if (!arr) {
              arr = []
              map.set(k, arr)
            }
            arr.push({ roadId: road.id, segIndex: info.segIndex, info, ri })
          }
        }
      }
    }
    this._segIndex = map
    this._segOverflow = overflow
    this._segIndexCell = cell
    this._indexScale = this.camera.scale
    this._indexDirty = false
  }

  _ensureIndex() {
    if (this._segIndex === null || this._indexDirty || this._indexScale !== this.camera.scale) {
      this._buildSegIndex()
    }
  }

  /** 点（世界坐标）周围命中半径内的候选段（overflow + 邻域单元格） */
  _candidatesAt(wx, wy) {
    this._ensureIndex()
    const pad = ROAD_HIT_PX / this.camera.scale
    const cell = this._segIndexCell
    const x0 = Math.floor((wx - pad) / cell)
    const x1 = Math.floor((wx + pad) / cell)
    const y0 = Math.floor((wy - pad) / cell)
    const y1 = Math.floor((wy + pad) / cell)
    const out = []
    const seen = new Set()
    const push = (c) => {
      const k = `${c.roadId}:${c.segIndex}`
      if (!seen.has(k)) {
        seen.add(k)
        out.push(c)
      }
    }
    for (const c of this._segOverflow) push(c)
    for (let cx = x0; cx <= x1; cx++) {
      for (let cy = y0; cy <= y1; cy++) {
        const arr = this._segIndex.get(`${cx},${cy}`)
        if (!arr) continue
        for (const c of arr) push(c)
      }
    }
    return out
  }

  /** 矩形覆盖单元格内的候选段（框选用） */
  _candidatesInRect(rect) {
    this._ensureIndex()
    const cell = this._segIndexCell
    const x0 = Math.floor(rect.minX / cell)
    const x1 = Math.floor(rect.maxX / cell)
    const y0 = Math.floor(rect.minY / cell)
    const y1 = Math.floor(rect.maxY / cell)
    const out = []
    const seen = new Set()
    const push = (c) => {
      const k = `${c.roadId}:${c.segIndex}`
      if (!seen.has(k)) {
        seen.add(k)
        out.push(c)
      }
    }
    for (const c of this._segOverflow) push(c)
    for (let cx = x0; cx <= x1; cx++) {
      for (let cy = y0; cy <= y1; cy++) {
        const arr = this._segIndex.get(`${cx},${cy}`)
        if (!arr) continue
        for (const c of arr) push(c)
      }
    }
    return out
  }

  /** 单段最近点（直线投影 / 曲线采样+牛顿细化，与 nearestOnRoad 同精度） */
  _nearestOnSeg(info, px, py) {
    if (info.straight) {
      const r = projectPointToSegment(px, py, info.aPt, info.bPt)
      return { segIndex: info.segIndex, t: r.t, x: r.x, y: r.y, dist: r.dist }
    }
    const r = nearestOnCurve(info.aPt, info.c1, info.c2, info.bPt, px, py)
    return { segIndex: info.segIndex, t: r.t, x: r.x, y: r.y, dist: r.dist }
  }

  /** 矩形（世界坐标）覆盖的 POI：尖端锚点在矩形内（±外扩）。2% 隐藏/不随缩放不影响框选收集；过滤门控 */
  _boxSelectPois(rect) {
    const out = []
    if (!getSelectionFilter().poi) return out
    const pad = (PIN_HEIGHT_PX * 0.5) / this.camera.scale
    for (const poi of this.store.getMap().pois) {
      if (poi.x >= rect.minX - pad && poi.x <= rect.maxX + pad && poi.y >= rect.minY - pad && poi.y <= rect.maxY + pad) {
        out.push(poi.id)
      }
    }
    return out
  }

  /** 第 15 步：矩形覆盖的区域（任一边与矩形相交，或矩形角点落在区域内——含"矩形完全包在区域内"；过滤门控）；返回区域 id[]（按类型 z 升序） */
  _boxSelectRegions(rect) {
    const out = []
    if (!getSelectionFilter().region) return out
    const corners = [
      { x: rect.minX, y: rect.minY },
      { x: rect.maxX, y: rect.minY },
      { x: rect.maxX, y: rect.maxY },
      { x: rect.minX, y: rect.maxY },
    ]
    for (const region of this.store.getMap().regions) {
      // 多块区域（第 21 步）：任一块与矩形相交即入选
      let hit = false
      for (const raw of this._regionPieces(region)) {
        const infos = segmentInfos(raw, true)
        for (const info of infos) {
          if (this._segHitsRect(info, rect)) {
            hit = true
            break
          }
        }
        if (hit) break
      }
      if (!hit) {
        // 矩形完全包在区域内（无边相交）：任一角点在任一块内即入选
        for (const raw of this._regionPieces(region)) {
          const pts = nodeList(raw)
          if (pts.length < 3) continue
          for (const c of corners) {
            if (pointInPolygon(c.x, c.y, pts)) {
              hit = true
              break
            }
          }
          if (hit) break
        }
      }
      if (hit) out.push(region)
    }
    out.sort((a, b) => (a.z ?? getRegionTypeZ(a.type)) - (b.z ?? getRegionTypeZ(b.type)))
    return out
  }

  /** 第 15 步：矩形覆盖的铁路（任一段与矩形相交，或矩形角点在闭合环内；过滤门控）；返回 rail[]（按 z 升序） */
  _boxSelectRails(rect) {
    const out = []
    if (!getSelectionFilter().rail) return out
    const corners = [
      { x: rect.minX, y: rect.minY },
      { x: rect.maxX, y: rect.minY },
      { x: rect.maxX, y: rect.maxY },
      { x: rect.minX, y: rect.maxY },
    ]
    for (const rail of this.store.getMap().rails) {
      const infos = segmentInfos(rail.points, rail.closed === true)
      let hit = false
      for (const info of infos) {
        if (this._segHitsRect(info, rect)) {
          hit = true
          break
        }
      }
      if (!hit && rail.closed === true) {
        const pts = nodeList(rail.points)
        for (const c of corners) {
          if (pointInPolygon(c.x, c.y, pts)) {
            hit = true
            break
          }
        }
      }
      if (hit) out.push(rail)
    }
    out.sort((a, b) => (a.z ?? 0) - (b.z ?? 0))
    return out
  }

  _applyBoxSelection(segs, pois, regions, rails, shift) {
    regions = regions || []
    rails = rails || []
    if (!shift) {
      this.multiSegs.clear()
      this.multiPois.clear()
    } else {
      // Shift 框选：把当前单选线段/POI 并入多选集（避免首条被丢）
      if (this.multiSegs.size === 0 && this.segmentIndex !== null && this.selectedId != null) {
        const set = this.multiSegs.get(this.selectedId)
        if (!set) this.multiSegs.set(this.selectedId, new Set([this.segmentIndex]))
        else set.add(this.segmentIndex)
      }
      if (this.multiPois.size === 0 && this.poiSel && this.poiSel.id) this.multiPois.add(this.poiSel.id)
    }
    for (const s of segs) {
      let set = this.multiSegs.get(s.roadId)
      if (!set) {
        set = new Set()
        this.multiSegs.set(s.roadId, set)
      }
      set.add(s.segIndex)
    }
    for (const id of pois) this.multiPois.add(id)
    if (segs.length) {
      const first = segs[0]
      this.select(first.roadId, null, first.segIndex)
      this._applyMultiHighlight()
    } else if (pois.length) {
      this.selectPoi(pois[pois.length - 1])
      this._applyMultiHighlight()
    } else if (regions.length) {
      // 第 15 步：框选区域（单选最上层：类型 z 最大者）
      const top = regions[regions.length - 1]
      this.selectRegion(top.id, null, null)
    } else if (rails.length) {
      // 框选铁路（单选最上层：z 最大者）
      const top = rails[rails.length - 1]
      this.selectRail(top.id, null, null)
    } else if (this.multiSegs.size === 0 && this.multiPois.size === 0 && !shift) {
      this._clearMulti()
      this.select(null, null, null)
    } else {
      this._applyMultiHighlight()
    }
  }

  // ---------- 拖拽 ----------

  _applyDrag(wx, wy, alt) {
    if (!this.drag) return
    if (this.drag.poi) {
      // POI 拖动：移动尖端锚点（roundCoord 1mm 精度），渲染即时跟随
      const poi = this.drag.poi
      const dx = wx - this.drag.lastX
      const dy = wy - this.drag.lastY
      if (dx === 0 && dy === 0) return
      this.drag.changed = true
      poi.x = roundCoord(poi.x + dx)
      poi.y = roundCoord(poi.y + dy)
      try {
        this.poiRenderer.updatePoi(poi)
      } catch (err) {
        console.error('POI 拖拽渲染失败（数据不受影响）', err)
      }
      return
    }
    if (this.drag.region) {
      this._applyRegionDrag(wx, wy, alt)
      return
    }
    if (this.drag.rail) {
      this._applyRailDrag(wx, wy, alt)
      return
    }
    const { road } = this.drag
    const pts = road ? road.points : []
    const dx = wx - this.drag.lastX
    const dy = wy - this.drag.lastY
    if (dx === 0 && dy === 0) return
    this.drag.changed = true

    // 文字注记拖动（第 19 步）：改锚点世界坐标。
    // ★ 拖动过程必须**实时预览**：只搬该注记的双层 Text 对象（O(1)，不重算布局避让），
    //   否则拖到哪都看不到，只在松手后"跳"一下（用户反馈的"文字无拖动过程预览"）。
    if (this.drag.type === 'text') {
      const t = this.drag.text
      if (t) {
        t.x = roundCoord(t.x + dx)
        t.y = roundCoord(t.y + dy)
        if (this.labelRenderer) this.labelRenderer.moveText(t.id, t.x, t.y)
      }
      return
    }

    // 多选 POI 整体移动（自身 + 混入的道路/线段）
    if (this.drag.type === 'multiPoi') {
      this._applyMultiPoiDrag(dx, dy)
      return
    }
    // 任意多选拖动（道路/线段）若含多选 POI（混合集）→ 同步平移 POIs
    if (this.multiPois.size > 0 && (this.drag.type === 'multiRoad' || this.drag.type === 'multiSeg')) {
      for (const pid of this.multiPois) {
        const p = this.store.getPoi(pid)
        if (!p) continue
        p.x = roundCoord(p.x + dx)
        p.y = roundCoord(p.y + dy)
        try {
          this.poiRenderer.updatePoi(p)
        } catch (err) {
          console.error('POI 拖拽渲染失败（数据不受影响）', err)
        }
      }
    }

    if (this.drag.type === 'road') {
      // 整体平移：所有节点与手柄
      applyDragDelta(pts, 'road', 0, dx, dy)
    } else if (this.drag.type === 'multiRoad') {
      // 多选道路整体平移（含各自共享节点，由 updateRoad 同步渲染）
      for (const rid of this.multiRoads) {
        const r = this.store.getRoad(rid)
        if (!r) continue
        applyDragDelta(r.points, 'road', 0, dx, dy)
        if (r.id !== road.id) {
          if (!this.drag.extraRoads.includes(r)) this.drag.extraRoads.push(r)
          this.roadRenderer.updateRoad(r)
        }
      }
    } else if (this.drag.type === 'segment') {
      // 平移该段及其前后两个端点（连同各自手柄）；
      // 闭合道路的闭合段（末点 -> 首点）环绕：平移末点与首点
      applyDragDelta(pts, 'segment', this.drag.index, dx, dy)
    } else if (this.drag.type === 'multiSeg') {
      // 多选线段整体平移（各段的端点对）
      // ★ 远古 bug 根因修复：相邻段共享端点去重（只平移一次，否则交汇点被算两次 -> 距离翻倍）
      for (const [rid, set] of this.multiSegs) {
        const r = this.store.getRoad(rid)
        if (!r) continue
        for (const i of segNodeIndices(nodeCount(r.points), r.closed === true, set)) {
          translateNode(r.points, i, dx, dy)
        }
        if (r.id !== road.id) {
          if (!this.drag.extraRoads.includes(r)) this.drag.extraRoads.push(r)
          this.roadRenderer.updateRoad(r)
        }
      }
    } else if (this.drag.type === 'node') {
      // 共享路口：默认两条路一起移动（同步渲染伙伴路）；按住 Alt 单独移动（解除相交）
      applyDragDelta(pts, 'node', this.drag.index, dx, dy, alt, this.drag.shared || [])
      if (!alt) {
        for (const o of this.drag.shared || []) {
          if (!this.drag.extraRoads.includes(o.road)) this.drag.extraRoads.push(o.road)
          this.roadRenderer.updateRoad(o.road) // 一起动时同步渲染，避免松手才跳变
        }
      }
    } else {
      // 手柄：默认镜像对称，Alt 分离（纯几何增量，等价于"手柄=鼠标绝对位置"）
      applyDragDelta(pts, this.drag.type, this.drag.index, dx, dy, alt)
    }
    // 渲染异常不应中断拖拽（数据仍在推进，松开时提交）
    try {
      this.roadRenderer.updateRoad(road)
      this._rebuildMarkers()
      this._rebuildMultiSegMarkers()
    } catch (err) {
      console.error('拖拽渲染失败（数据不受影响）', err)
    }
  }

  /** 多选 POI 整体平移（POI + 混入的道路/线段；数据即时推进，松手统一提交） */
  _applyMultiPoiDrag(dx, dy) {
    for (const pid of this.multiPois) {
      const p = this.store.getPoi(pid)
      if (!p) continue
      p.x = roundCoord(p.x + dx)
      p.y = roundCoord(p.y + dy)
      try {
        this.poiRenderer.updatePoi(p)
      } catch (err) {
        console.error('POI 拖拽渲染失败（数据不受影响）', err)
      }
    }
    for (const rid of this.multiRoads) {
      const r = this.store.getRoad(rid)
      if (!r) continue
      for (let i = 0; i < nodeCount(r.points); i++) this._translateNode(r.points, i, dx, dy)
      this.roadRenderer.updateRoad(r)
    }
    for (const [rid, set] of this.multiSegs) {
      const r = this.store.getRoad(rid)
      if (!r) continue
      // ★ 相邻段共享端点去重（交汇点只平移一次，避免距离翻倍）
      for (const i of segNodeIndices(nodeCount(r.points), r.closed === true, set)) {
        this._translateNode(r.points, i, dx, dy)
      }
      this.roadRenderer.updateRoad(r)
    }
  }

  /** 区域拖拽（整块/节点/线段/手柄；所有渲染调用兜底，数据推进不受影响） */
  _applyRegionDrag(wx, wy, alt) {
    const d = this.drag
    const dx = wx - d.lastX
    const dy = wy - d.lastY
    if (dx === 0 && dy === 0) return
    d.changed = true
    // ★ 所有区域编辑都作用于 `d.ring`（选中环：主块/副块/洞），不再硬编码 region.points
    const rpts = d.ring || d.region.points
    if (d.type === 'region-node') {
      this._translateNode(rpts, d.index, dx, dy)
      // 共享区域节点：默认一起移动（Alt 单独）
      if (!alt) {
        for (const o of d.shared || []) {
          this._translateNode(o.region.points, o.index, dx, dy)
        }
      }
    } else if (d.type === 'region-seg') {
      // 平移该段及其前后两个端点（区域恒闭合：末段环绕首点）
      const i = d.index
      const n = nodeCount(rpts)
      const j = i + 1 >= n ? 0 : i + 1
      this._translateNode(rpts, i, dx, dy)
      this._translateNode(rpts, j, dx, dy)
    } else if (d.type === 'region-in' || d.type === 'region-out') {
      // 手柄：默认镜像对称，Alt 分离
      const k = d.index * STRIDE
      const x = rpts[k]
      const y = rpts[k + 1]
      if (d.type === 'region-out') {
        rpts[k + 5] = roundCoord(wx)
        rpts[k + 6] = roundCoord(wy)
        if (!alt) {
          rpts[k + 3] = roundCoord(2 * x - wx)
          rpts[k + 4] = roundCoord(2 * y - wy)
        }
      } else {
        rpts[k + 3] = roundCoord(wx)
        rpts[k + 4] = roundCoord(wy)
        if (!alt) {
          rpts[k + 5] = roundCoord(2 * x - wx)
          rpts[k + 6] = roundCoord(2 * y - wy)
        }
      }
    } else {
      // 整块平移：全部节点与手柄
      for (let i = 0; i < nodeCount(rpts); i++) this._translateNode(rpts, i, dx, dy)
    }
    // 渲染异常不应中断拖拽（数据仍在推进，松开时提交）
    try {
      this.regionRenderer.updateRegion(d.region)
      for (const o of d.shared || []) {
        if (o.region && o.region.id !== d.region.id) this.regionRenderer.updateRegion(o.region)
      }
      this._rebuildMarkers()
    } catch (err) {
      console.error('区域拖拽渲染失败（数据不受影响）', err)
    }
  }

  /** 铁路拖拽（整条/节点/线段/手柄；所有渲染调用兜底，数据推进不受影响） */
  _applyRailDrag(wx, wy, alt) {
    const d = this.drag
    const dx = wx - d.lastX
    const dy = wy - d.lastY
    if (dx === 0 && dy === 0) return
    d.changed = true
    const rpts = d.rail.points
    if (d.type === 'rail-node') {
      this._translateNode(rpts, d.index, dx, dy)
    } else if (d.type === 'rail-seg') {
      // 平移该段及其前后两个端点（闭合铁路末段环绕首点；开环无环绕）
      const i = d.index
      const n = nodeCount(rpts)
      const j = i + 1 >= n ? 0 : i + 1
      this._translateNode(rpts, i, dx, dy)
      this._translateNode(rpts, j, dx, dy)
    } else if (d.type === 'rail-in' || d.type === 'rail-out') {
      // 手柄：默认镜像对称，Alt 分离
      const k = d.index * STRIDE
      const x = rpts[k]
      const y = rpts[k + 1]
      if (d.type === 'rail-out') {
        rpts[k + 5] = roundCoord(wx)
        rpts[k + 6] = roundCoord(wy)
        if (!alt) {
          rpts[k + 3] = roundCoord(2 * x - wx)
          rpts[k + 4] = roundCoord(2 * y - wy)
        }
      } else {
        rpts[k + 3] = roundCoord(wx)
        rpts[k + 4] = roundCoord(wy)
        if (!alt) {
          rpts[k + 5] = roundCoord(2 * x - wx)
          rpts[k + 6] = roundCoord(2 * y - wy)
        }
      }
    } else {
      // 整条平移：全部节点与手柄
      for (let i = 0; i < nodeCount(rpts); i++) this._translateNode(rpts, i, dx, dy)
    }
    // 渲染异常不应中断拖拽（数据仍在推进，松开时提交）
    try {
      this.railRenderer.updateRail(d.rail)
      this._rebuildMarkers()
    } catch (err) {
      console.error('铁路拖拽渲染失败（数据不受影响）', err)
    }
  }

  /** 平移单个节点及其双手柄（区域/铁路/多选 POI 拖拽共用；纯几何见 utils/dragDelta.js） */
  _translateNode(pts, i, dx, dy) {
    translateNode(pts, i, dx, dy)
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

  /** 双击区域节点：角点 <-> 平滑点（与道路同语义；区域恒闭合） */
  _toggleRegionNodeType(regionId, index) {
    const region = this.store.getRegion(regionId)
    if (!region) return
    const pts = region.points
    const k = index * STRIDE
    const x = pts[k]
    const y = pts[k + 1]
    const node = getNode(pts, index)
    const n = nodeCount(pts)
    const prev = index > 0 ? getNode(pts, index - 1) : n > 1 ? getNode(pts, n - 1) : null
    const next = index < n - 1 ? getNode(pts, index + 1) : getNode(pts, 0)
    if (isCorner(node)) {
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
      const minLen = 0.025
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
    this.store.updateRegion(regionId, { points: [...pts] })
    this._rebuildMarkers()
  }

  /** 双击铁路节点：角点 <-> 平滑点（与道路同语义；开/闭环按 rail.closed） */
  _toggleRailNodeType(railId, index) {
    const rail = this.store.getRail(railId)
    if (!rail) return
    const pts = rail.points
    const k = index * STRIDE
    const x = pts[k]
    const y = pts[k + 1]
    const node = getNode(pts, index)
    const n = nodeCount(pts)
    const closed = rail.closed === true
    const prev = index > 0 ? getNode(pts, index - 1) : closed && n > 1 ? getNode(pts, n - 1) : null
    const next = index < n - 1 ? getNode(pts, index + 1) : closed ? getNode(pts, 0) : null
    if (isCorner(node)) {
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
      const minLen = 0.025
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
    this.store.updateRail(railId, { points: [...pts] })
    this._rebuildMarkers()
  }

  /** 删除：多选 POI 批量（混合集仅提示）；POI 单删；区域/铁路节点级/整块；多选道路整批；
   *  ★ 第 13 步新语义：段级/多选线段 Del = 拆分道路（片段新 id）；中间节点 Del = 断点拆分。 */
  deleteSelected() {
    this.store.beginTransaction()
    try {
      this._doDeleteSelected()
    } finally {
      this.store.commitTransaction()
    }
  }

  _doDeleteSelected() {
    // 文字注记（第 19 步）：单选删除
    if (this.textSel && this.textSel.id) {
      const id = this.textSel.id
      const t = this.store.getText(id)
      this.store.removeText(id)
      this.selectText(null)
      updateStatus({ message: `已删除文字注记「${t?.text || id}」` })
      return
    }
    if (this.multiPois.size > 0) {
      if (this.multiRoads.size > 0 || this.multiSegs.size > 0) {
        updateStatus({ message: '混合选择（含道路/POI）：仅支持整体移动，删除请先单选 POI' })
        return
      }
      const ids = [...this.multiPois]
      for (const id of ids) this.store.removePoi(id)
      this._clearMulti()
      this.selectPoi(null)
      updateStatus({ message: `已删除 ${ids.length} 个 POI` })
      return
    }
    if (this.poiSel && this.poiSel.id) {
      const id = this.poiSel.id
      this.store.removePoi(id)
      this.selectPoi(null)
      updateStatus({ message: `已删除 POI ${id}` })
      return
    }
    if (this.regionSel && this.regionSel.id) {
      const id = this.regionSel.id
      const region = this.store.getRegion(id)
      if (this.regionSel.nodeIndex === null || !region) {
        // 整块/线段级 -> 删整块
        this.store.removeRegion(id)
        this.selectRegion(null, null, null)
        updateStatus({ message: `已删除区域 ${id}` })
        return
      }
      // 节点级：端点缩短、中间节点/剩余不足 2 点删整块（与道路 deleteNode 语义一致）
      // ★ 作用于当前选中的那条环（洞也能删点：删完不足 3 点则该洞整体移除）
      const ring = this._regionSelRing(region)
      const res = deleteNode(ring, this.regionSel.nodeIndex)
      if (res.action === 'remove') {
        this._removeRing(region, this.regionSel)
        this.selectRegion(id, null, null)
        updateStatus({ message: `已删除${this._ringLabel(this.regionSel)}` })
        return
      }
      if (res.action === 'shorten') this._writeRing(region, this.regionSel, res.points)
      this._rebuildMarkers()
      updateStatus({ message: '已删除节点' })
      return
    }
    if (this.railSel && this.railSel.id) {
      const id = this.railSel.id
      const rail = this.store.getRail(id)
      if (this.railSel.nodeIndex === null || !rail) {
        // 整条/线段级 -> 删整条
        this.store.removeRail(id)
        this.selectRail(null, null, null)
        updateStatus({ message: `已删除铁路 ${id}` })
        return
      }
      // 节点级：端点缩短、中间节点/剩余不足 2 点删整条（与道路 deleteNode 语义一致）
      const res = deleteNode(rail.points, this.railSel.nodeIndex)
      if (res.action === 'remove') {
        this.store.removeRail(id)
        this.selectRail(null, null, null)
      } else if (res.action === 'shorten') {
        this.store.updateRail(id, { points: res.points })
        this.selectRail(id, null, null)
      }
      updateStatus({ message: '已删除节点' })
      return
    }
    if (this.multiRoads.size > 0) {
      const ids = [...this.multiRoads]
      for (const id of ids) this.store.removeRoad(id)
      this._clearMulti()
      this.select(null, null, null)
      updateStatus({ message: `已删除 ${ids.length} 条道路` })
      return
    }
    // ★ 多选线段：删除这些段，逐路拆分（片段新 id）
    if (this.multiSegs.size > 0) {
      const created = []
      for (const [rid, set] of this.multiSegs) {
        const road = this.store.getRoad(rid)
        if (!road) continue
        created.push(...this._splitRoad(road, [...set]))
      }
      this._clearMulti()
      this.select(null, null, null)
      updateStatus({
        message: created.length
          ? `已删除多选线段并拆分为 ${created.map((r) => r.id).join('、')}`
          : '已删除所选线段（无剩余片段）',
      })
      return
    }
    if (!this.selectedId) return
    // 单选线段级：删除该段并拆分
    if (this.segmentIndex !== null) {
      const road = this.store.getRoad(this.selectedId)
      if (!road) return
      const created = this._splitRoad(road, [this.segmentIndex])
      this.select(null, null, null)
      updateStatus({
        message: created.length
          ? `已拆分道路 → ${created.map((r) => r.id).join('、')}`
          : '已删除该段（无剩余片段）',
      })
      return
    }
    if (this.nodeIndex === null) {
      this.store.removeRoad(this.selectedId)
      this.select(null, null, null)
      return
    }
    const road = this.store.getRoad(this.selectedId)
    if (!road) return
    // ★ 节点级 Del：路口共享节点受保护（与右键一致）；中间节点断点拆分；端点缩短
    if (isSharedIntersection(this.store.getMap().roads, this.selectedId, this.nodeIndex)) {
      updateStatus({ message: '路口节点为共享节点，不可删除' })
      return
    }
    const res = breakRoadAtNode(road.points, road.closed === true, this.nodeIndex)
    if (res.action === 'remove') {
      this.store.removeRoad(this.selectedId)
      this.select(null, null, null)
      updateStatus({ message: '已删除道路' })
      return
    }
    if (res.action === 'shorten') {
      const nBefore = nodeCount(road.points)
      road.nodeStyles = deleteNodeStyleAt(road.nodeStyles, this.nodeIndex, nBefore)
      this.store.updateRoad(this.selectedId, { points: res.points, nodeStyles: road.nodeStyles })
      this.select(this.selectedId, null, null)
      updateStatus({ message: '已删除节点（端点缩短）' })
      return
    }
    // break：移除原路 + 片段新 id
    const created = this._splitRoad(road, segmentsAroundNode(nodeCount(road.points), road.closed === true, this.nodeIndex))
    this.select(null, null, null)
    updateStatus({
      message: created.length
        ? `已断开道路 → ${created.map((r) => r.id).join('、')}`
        : '已删除该节点（无剩余片段）',
    })
  }

  /** 拆分道路：删除指定段集合，原路移除、片段全部新 id（参数拷贝 + nodeStyles 切片）；返回新片段数组 */
  _splitRoad(road, segs) {
    const { fragments } = splitRoadBySegments(road.points, road.closed === true, segs)
    if (fragments.length === 0) {
      this.store.removeRoad(road.id)
      return []
    }
    this.store.removeRoad(road.id)
    const created = []
    for (const f of fragments) {
      const styles = sliceNodeStyles(road.nodeStyles, f.nodeIdx)
      created.push(
        this.store.addRoad({
          preset: road.preset,
          styleId: road.styleId,
          width: road.width,
          fill: road.fill,
          stroke: road.stroke,
          z: road.z ?? 0,
          points: f.points,
          nodeStyles: styles,
          closed: f.closed === true,
        })
      )
    }
    return created
  }

  // ---------- 标记渲染 ----------

  /** 节点标记：角点方块 / 平滑点圆形；节点/线段选中态强调色；选中节点加手柄标记（道路/区域/铁路共用） */
  _rebuildMarkers() {
    this._clearMarkers()
    if (this.regionSel) {
      const region = this._regionObj()
      if (region) {
        // ★ 标记渲染在**当前选中的那条环**上（主块/副块/洞），洞才能看到并拖动节点
        const ring = this._regionSelRing(region)
        this._buildMarkers({ points: ring }, this.regionSel.nodeIndex, this.regionSel.segmentIndex, true)
      }
      return
    }
    if (this.railSel) {
      const rail = this.store.getRail(this.railSel.id)
      if (rail) this._buildMarkers(rail, this.railSel.nodeIndex, this.railSel.segmentIndex, rail.closed === true)
      return
    }
    // ★ 多选线段（框选/Shift 多选）：渲染全部选中段的曲线手柄（此前仅首个选中段显示）
    if (this.multiSegs.size > 0) {
      this._buildMultiSegHandleMarkers()
      return
    }
    if (!this.selectedId) return
    const obj = this._selObj()
    if (!obj) return
    this._buildMarkers(obj, this.nodeIndex, this.segmentIndex, obj.closed === true)
  }

  /** 通用节点/手柄标记渲染（道路与区域共用） */
  _buildMarkers(obj, nodeIndex, segmentIndex, closed) {
    const pts = nodeList(obj.points)
    const bx = this._baseX
    const by = this._baseY
    const size = NODE_SIZE_PX / this.camera.scale
    const dotR = size / 2
    pts.forEach((n, i) => {
      const cx = n.x - bx
      const cy = n.y - by
      const segSel =
        segmentIndex !== null &&
        (i === segmentIndex ||
          i === segmentIndex + 1 ||
          (closed && segmentIndex === pts.length - 1 && i === 0))
      const selected = i === nodeIndex || segSel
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
            objectCaching: false, // ★ 矢量重绘（消除缓存位图随缩放放大失真）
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
            objectCaching: false, // ★ 矢量重绘
          })
        )
      }
    })
    for (const m of this.markers) this.renderer.canvas.add(m)

    // 贝塞尔手柄可视化（用户确认：选中后有贝塞尔的节点显示手柄）
    // 节点级：该节点；线段级：该段两端节点；对象级：全部非角点节点
    const handleNodes = []
    if (nodeIndex !== null) {
      if (pts[nodeIndex] && !isCorner(pts[nodeIndex])) handleNodes.push(pts[nodeIndex])
    } else if (segmentIndex !== null) {
      const i1 = closed && segmentIndex === pts.length - 1 ? 0 : segmentIndex + 1
      if (pts[segmentIndex] && !isCorner(pts[segmentIndex])) handleNodes.push(pts[segmentIndex])
      if (pts[i1] && !isCorner(pts[i1])) handleNodes.push(pts[i1])
    } else {
      for (const n of pts) {
        if (!isCorner(n)) handleNodes.push(n)
      }
    }
    if (handleNodes.length) {
      const hx = HANDLE_RADIUS_PX / this.camera.scale
      const segs = []
      for (const node of handleNodes) {
        const sIn = { x: node.ix - bx, y: node.iy - by }
        const sOut = { x: node.ox - bx, y: node.oy - by }
        this.handleMarkers.push(
          new Circle({ left: sIn.x, top: sIn.y, radius: hx, fill: HANDLE_COLOR, originX: 'center', originY: 'center', objectCaching: false }),
          new Circle({ left: sOut.x, top: sOut.y, radius: hx, fill: ACCENT, originX: 'center', originY: 'center', objectCaching: false })
        )
        const ncx = node.x - bx
        const ncy = node.y - by
        segs.push(`M ${ncx} ${ncy} L ${sIn.x} ${sIn.y} M ${ncx} ${ncy} L ${sOut.x} ${sOut.y}`)
      }
      for (const m of this.handleMarkers) this.renderer.canvas.add(m)
      this.connectors = new FabricPath(segs.join(' '), {
        stroke: CONNECTOR_COLOR,
        strokeWidth: 1 / this.camera.scale,
        fill: '',
        objectCaching: false, // ★ 手柄直线杆矢量重绘（缓存位图随缩放放大失真）
      })
      this.renderer.canvas.add(this.connectors)
    }
    this.renderer.canvas.requestRenderAll()
  }

  /** 多选线段端点标记（各段两端强调色方块） */
  _rebuildMultiSegMarkers() {
    this._clearMultiMarkers()
    if (this.multiSegs.size === 0) return
    const bx = this._baseX
    const by = this._baseY
    const size = NODE_SIZE_PX / this.camera.scale
    for (const [rid, set] of this.multiSegs) {
      const road = this.store.getRoad(rid)
      if (!road) continue
      const pts = nodeList(road.points)
      for (const segIdx of set) {
        const i1 = road.closed && segIdx === pts.length - 1 ? 0 : segIdx + 1
        const n0 = pts[segIdx]
        const n1 = pts[i1]
        if (!n0 || !n1) continue
        this.multiMarkers.push(
          new Rect({ left: n0.x - bx, top: n0.y - by, width: size, height: size, fill: ACCENT, originX: 'center', originY: 'center', objectCaching: false }),
          new Rect({ left: n1.x - bx, top: n1.y - by, width: size, height: size, fill: ACCENT, originX: 'center', originY: 'center', objectCaching: false })
        )
      }
    }
    for (const m of this.multiMarkers) this.renderer.canvas.add(m)
    this.renderer.canvas.requestRenderAll()
  }

  /**
   * 多选线段：渲染全部选中段的端点贝塞尔手柄（★ 框选修复——此前仅首个选中段显示）。
   * 遍历 multiSegs 内每条路每个选中段的两个端点，非角点端点显示 入/出 手柄点 + 连接线；
   * 跨段共享端点去重。节点方块标记由 _rebuildMultiSegMarkers 提供（强调色方块）。
   */
  _buildMultiSegHandleMarkers() {
    if (this.multiSegs.size === 0) return
    const bx = this._baseX
    const by = this._baseY
    const hx = HANDLE_RADIUS_PX / this.camera.scale
    const seen = new Set()
    const handleNodes = [] // { cx, cy, ix, iy, ox, oy }
    for (const [rid, set] of this.multiSegs) {
      const road = this.store.getRoad(rid)
      if (!road) continue
      const pts = nodeList(road.points)
      const closed = road.closed === true
      for (const segIdx of set) {
        const i1 = closed && segIdx === pts.length - 1 ? 0 : segIdx + 1
        for (const i of [segIdx, i1]) {
          const n = pts[i]
          if (!n || isCorner(n)) continue
          const k = `${rid}:${i}`
          if (seen.has(k)) continue
          seen.add(k)
          handleNodes.push({
            cx: n.x - bx,
            cy: n.y - by,
            ix: n.ix - bx,
            iy: n.iy - by,
            ox: n.ox - bx,
            oy: n.oy - by,
          })
        }
      }
    }
    if (!handleNodes.length) return
    const segs = []
    for (const h of handleNodes) {
      this.handleMarkers.push(
        new Circle({ left: h.ix, top: h.iy, radius: hx, fill: HANDLE_COLOR, originX: 'center', originY: 'center', objectCaching: false }),
        new Circle({ left: h.ox, top: h.oy, radius: hx, fill: ACCENT, originX: 'center', originY: 'center', objectCaching: false })
      )
      segs.push(`M ${h.cx} ${h.cy} L ${h.ix} ${h.iy} M ${h.cx} ${h.cy} L ${h.ox} ${h.oy}`)
    }
    for (const m of this.handleMarkers) this.renderer.canvas.add(m)
    this.connectors = new FabricPath(segs.join(' '), {
      stroke: CONNECTOR_COLOR,
      strokeWidth: 1 / this.camera.scale,
      fill: '',
      objectCaching: false, // ★ 矢量重绘
    })
    this.renderer.canvas.add(this.connectors)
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

  _clearMultiMarkers() {
    for (const m of this.multiMarkers) this.renderer.canvas.remove(m)
    this.multiMarkers = []
  }

  // ---------- 相机 / store 联动 ----------

  /** 外部强制刷新标记（如相交检测插入节点后） */
  refresh() {
    this._rebuildMarkers()
    this._rebuildMultiSegMarkers()
  }

  _onCamera() {
    if (this._baseX !== this.camera.baseX || this._baseY !== this.camera.baseY) {
      this._baseX = this.camera.baseX
      this._baseY = this.camera.baseY
    }
    // ★ 远古 bug 稳健修复：拖拽中相机世界<->屏幕映射跳变（滚轮缩放/rebase）会污染下一次
    //   指针增量（局部拖拽表现为"不跟鼠标/距离更大"）——把增量基准重新锚定到当前指针世界坐标
    if (this.drag && this._lastPointer) {
      this.drag.lastX = this._lastPointer.wx
      this.drag.lastY = this._lastPointer.wy
    }
    // 缩放变化 -> 单元格尺寸变化，命中索引失效（懒重建）
    if (this._indexScale !== this.camera.scale) {
      this._indexScale = this.camera.scale
      this._indexDirty = true
    }
    this._rebuildMarkers() // 尺寸/位置随缩放与基准点重建
    this._rebuildMultiSegMarkers()
  }

  _onStoreChange() {
    this._indexDirty = true // 几何/增删变化 -> 段索引失效（懒重建）
    // 多选集合去脏（道路被删/节点减少）
    for (const id of [...this.multiRoads]) {
      if (!this.store.getRoad(id)) this.multiRoads.delete(id)
    }
    for (const id of [...this.multiPois]) {
      if (!this.store.getPoi(id)) this.multiPois.delete(id)
    }
    for (const rid of [...this.multiSegs.keys()]) {
      const road = this.store.getRoad(rid)
      if (!road) {
        this.multiSegs.delete(rid)
        continue
      }
      const n = nodeCount(road.points)
      const set = this.multiSegs.get(rid)
      for (const si of [...set]) {
        if (si >= n) set.delete(si)
      }
      if (set.size === 0) this.multiSegs.delete(rid)
    }
    if (this.regionSel) {
      // 区域被删/被替换：清除选择与高亮
      if (!this.store.getRegion(this.regionSel.id)) {
        this.regionSel = null
        if (this.regionRenderer) this.regionRenderer.setHighlight(null)
        if (this.onSelect) this.onSelect('region', null, null, null)
      }
    } else if (this.railSel) {
      // 铁路被删/被替换：清除选择与高亮
      if (!this.store.getRail(this.railSel.id)) {
        this.railSel = null
        if (this.railRenderer) this.railRenderer.setHighlight(null)
        if (this.onSelect) this.onSelect('rail', null, null, null)
      }
    } else if (this.poiSel) {
      // POI 被删：清除选择与高亮
      if (!this.store.getPoi(this.poiSel.id)) {
        this.poiSel = null
        if (this.poiRenderer) this.poiRenderer.setHighlight(null)
        if (this.onSelect) this.onSelect('poi', null, null, null)
      }
    } else if (this.selectedId && !this.store.getRoad(this.selectedId)) {
      this.selectedId = null
      this.nodeIndex = null
      this.segmentIndex = null
      this.roadRenderer.setHighlight(null)
      if (this.onSelect) this.onSelect('road', null, null, null)
    }
    this._rebuildMarkers()
    this._rebuildMultiSegMarkers()
  }

  _pointer(e) {
    const r = this.container.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
}
