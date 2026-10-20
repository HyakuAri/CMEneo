/**
 * Renderer：fabric 画布封装
 *
 * 职责：
 *   1. 初始化 fabric.Canvas（禁用默认交互，数据渲染分离）
 *   2. 相机联动：每次相机变化时同步 viewportTransform
 *   3. 对象注册表 + 视口裁剪：仅渲染与当前视口相交的对象
 *
 * 对象以世界坐标（km）放置，缩放由 viewportTransform 统一完成；
 * 每个对象需在注册时提供世界包围盒 {x1, y1, x2, y2}（由数据模型计算）。
 */

import * as fabric from 'fabric'
import { hiddenGroupKeys } from '../store/layerPrefs.js'
const FabricCanvas = fabric.Canvas


/** 渲染中间值上限（px）：GPU 浮点精度约 2^24，留 128 倍余量避免任何可见失真 */
const MAX_INTERMEDIATE = 131072 // 2^17

export class Renderer {
  constructor(container, camera) {
    this.camera = camera
    this.canvasEl = document.createElement('canvas')
    this.canvasEl.className = 'fabric-canvas'
    container.appendChild(this.canvasEl)

    this.canvas = new FabricCanvas(this.canvasEl, {
      selection: false,
      preserveObjectStacking: true,
      skipTargetFind: true,
      stopContextMenu: false, // 右键事件需冒泡到容器供工具处理（自行 preventDefault）
      renderOnAddRemove: false,
      enableRetinaScaling: true,
    })

    this.objects = new Map() // objKey -> fabric 对象（裁剪遍历；key 唯一）
    this._byWorld = new Map() // worldId -> [{ key, rank, obj }]（同 worldId 可多对象）
    this._worldIds = new Set() // 有注册对象的 worldId
    this._needsSort = true // 增量排序（第 14 步）：仅排序键可能变化时全量重排
    camera.subscribe(() => this.syncViewport())
    this.syncViewport()
  }

  get width() {
    return this.canvas.getWidth()
  }

  get height() {
    return this.canvas.getHeight()
  }

  /** 调整画布尺寸（配合 ResizeObserver） */
  resize(width, height) {
    this.canvas.setDimensions({ width, height })
    this.syncViewport()
  }

  /** 相机 -> fabric viewportTransform：世界坐标整体缩放平移（相对基准点） */
  syncViewport() {
    const { scale, offsetX, offsetY } = this.camera
    this.canvas.setViewportTransform([scale, 0, 0, scale, offsetX, offsetY])
    this.applyCulling()
    this.canvas.requestRenderAll()
    this._maybeRebase()
  }

  /**
   * 视口中心距基准点的渲染中间值 (viewCenter - base) * scale 超过上限时
   * 平移基准点，避免 GPU 浮点失真（大坐标高缩放下线条抖动）。
   */
  _maybeRebase() {
    const cam = this.camera
    const vb = cam.viewportWorldBounds(this.width, this.height)
    const cx = (vb.minX + vb.maxX) / 2
    const cy = (vb.minY + vb.maxY) / 2
    const limit = MAX_INTERMEDIATE / cam.scale
    if (Math.abs(cx - cam.baseX) > limit || Math.abs(cy - cam.baseY) > limit) {
      cam.rebaseTo(cx, cy)
    }
  }

/**
 * 层级模型（用户确认 + 第三阶段扩展 + 第六阶段 POI 整体分块）：
 *   排序键 = (worldZ, typeRank, groupKey, layerRank, gradeRank, roadOrder, segOrder) 升序：
 *   - 跨 z：低 z 在下（区域 z 为类型级负值，天然沉于道路之下）；
 *   - 同 z：先按对象类型（region=0 < road=1 < rail=2，区域恒在道路下、道路在铁路下）；
 *   - **groupKey（整体分块主键，默认 0）**：多部件对象整体成块用（如 POI：
 *     背景轮廓+图标+文字三部件随整体一起堆叠，后放置者整体在上）——
 *     groupKey 相同者再按 layerRank 分部件；道路/区域/铁路不设（=0）保持原语义；
 *   - 同类型无 groupKey：全部描边（rank 0）在全部路面（rank 1）之下；
 *   - 描边段内 / 路面段内按道路等级（gradeRank：快速路=3 最上 … 支路=0），
 *     同等级按道路序/段序稳定。
 * 稳定排序保持同组内注册顺序；其余对象（标记/预览等）保持原相对顺序置于顶层。
 */
  /** 标记排序键可能变化（z/类型/等级/顺序等），下次 sortObjects 全量重排（备用路径） */
  requestSort() {
    this._needsSort = true
  }

  /**
   * 全量排序（备用路径）：层级模型见上。注册路径已按排序键稳定插入（_placeSorted），
   * 通常无需全量排序；此方法仅在 requestSort 被显式标记后执行（兜底）。
   */
  sortObjects() {
    if (!this._needsSort) return
    this._needsSort = false
    const registered = []
    const rest = []
    for (const obj of this.canvas.getObjects()) {
      if (obj.data && obj.data.worldId != null) registered.push(obj)
      else rest.push(obj)
    }
    registered.sort((a, b) => compareLayerData(a.data, b.data))
    this.canvas._objects = [...registered, ...rest]
    this.canvas.requestRenderAll()
  }

  /** 注册单个对象（worldBounds 为其世界包围盒，用于裁剪） */
  addObject(id, obj, worldBounds) {
    this._register(id, id, obj, 0, worldBounds, 0)
  }

  /**
   * 注册同一 worldId 的多个对象（如道路段：描边 rank 0、路面 rank 1）。
   * key 必须唯一；worldZ 为排序层级；extra 合并进 obj.data 供排序使用
   * （gradeRank / roadOrder / segOrder 等）。
   */
  addLayerObject(id, key, obj, worldBounds, rank = 0, worldZ = 0, extra = {}) {
    this._register(id, key, obj, rank, worldBounds, worldZ, extra)
  }

  _register(worldId, key, obj, rank, worldBounds, worldZ, extra = {}) {
    obj.data = {
      ...(obj.data || {}),
      ...extra,
      worldId,
      layerKey: key,
      worldBounds,
      layerRank: rank,
      worldZ: worldZ ?? 0,
    }
    this.objects.set(key, obj)
    let arr = this._byWorld.get(worldId)
    if (!arr) {
      arr = []
      this._byWorld.set(worldId, arr)
      this._worldIds.add(worldId)
    }
    arr.push({ key, rank, obj })
    this.canvas.add(obj) // 追加到末端（设置 obj.canvas 等 fabric 簿记）
    this._placeSorted(obj) // ★ 第 14 步：稳定二分插入到注册区段正确位置（免全量排序）
    this.applyCulling()
  }

  /**
   * 稳定插入：canvas.add 把对象追加到末端（其余对象之后），此处把它移动到
   * 注册对象区段内按排序键的正确位置（二分 O(log N)），rest 对象（标记/预览）保持在区段后。
   * 等价于"注册时即有序"，几何/颜色/宽度编辑不再需要全量 sortObjects。
   */
  _placeSorted(obj) {
    const objs = this.canvas._objects
    const endIdx = objs.length - 1
    if (endIdx <= 0) return
    // 注册区段终点 = 首个非注册对象下标（obj 在末端，其前若有 rest 则更靠前）
    let split = 0
    while (split < endIdx && objs[split].data && objs[split].data.worldId != null) split++
    if (split === 0) return // 无其他注册对象，追加即正确
    const d = obj.data
    let lo = 0
    let hi = split
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (compareLayerData(objs[mid].data, d) <= 0) lo = mid + 1
      else hi = mid
    }
    if (lo === endIdx) return // 已在正确位置（末尾且比所有注册对象都大）
    objs.splice(endIdx, 1)
    objs.splice(lo, 0, obj)
  }

  /** 移除 worldId 的全部对象（幂等） */
  removeObject(id) {
    const arr = this._byWorld.get(id)
    if (!arr) return
    for (const { key, obj } of arr) {
      this.canvas.remove(obj)
      this.objects.delete(key)
    }
    this._byWorld.delete(id)
    this._worldIds.delete(id)
  }

  /** 对象移动/变形后更新其世界包围盒（该 worldId 的全部对象） */
  setWorldBounds(id, worldBounds) {
    const arr = this._byWorld.get(id)
    if (arr) for (const { obj } of arr) obj.data.worldBounds = worldBounds
    this.applyCulling()
  }

  /**
   * 视口裁剪 + 可见性裁决（第 19 步修复）：
   *   obj.visible = 「对象自身未被隐藏」 && 「所属分组未被隐藏」 && 「与视口相交」
   * ★ 历史坑：本方法曾**无条件覆写** obj.visible，导致图层面板的"单独隐藏"被裁剪逻辑冲掉。
   *   渲染器注册时把数据层 visible 与分类键写入 obj.data（见 addLayerObject 的 extra），
   *   此处统一裁决；组级隐藏是会话偏好（layerPrefs），不进存档。
   */
  applyCulling() {
    const vb = this.camera.viewportWorldBounds(this.width, this.height)
    const hidden = hiddenGroupKeys()
    for (const obj of this.objects.values()) {
      const d = obj.data || {}
      const b = d.worldBounds
      const selfOn = d.visible !== false
      const groupOn = !(d.groupKind && d.groupCat && hidden.has(`${d.groupKind}:${d.groupCat}`))
      obj.visible = selfOn && groupOn && (b ? intersects(b, vb) : true)
    }
    this.canvas.requestRenderAll()
  }
}

function intersects(a, b) {
  return a.x1 <= b.maxX && a.x2 >= b.minX && a.y1 <= b.maxY && a.y2 >= b.minY
}

/**
 * 层级排序键比较（纯函数，供 sortObjects 与测试使用）：
 * (worldZ, typeRank, groupKey, layerRank, gradeRank, roadOrder, segOrder) 升序。
 * - groupKey 默认 0（道路/区域/铁路）：保持"同 z 全部描边在全部路面之下"原语义；
 * - groupKey > 0（POI 等整体分块对象）：先按整体分块，再分部件层级；
 * - zoneRank（第 19 步）：**区域同 z 时的用地类型稳定次序**（特殊用地类型级 z 可能相同），
 *   插在 worldZ 之后——区域的 z 由预设决定，同 z 时必须按预设序号稳定排列，
 *   否则同一地图里"学校/商场"叠在一起的上下关系会随机。
 */
export function compareLayerData(da, db) {
  const dz = (da.worldZ ?? 0) - (db.worldZ ?? 0)
  if (dz !== 0) return dz
  const dzn = (da.zoneRank ?? 0) - (db.zoneRank ?? 0)
  if (dzn !== 0) return dzn
  const dt = (da.typeRank ?? 0) - (db.typeRank ?? 0)
  if (dt !== 0) return dt
  const dk = (da.groupKey ?? 0) - (db.groupKey ?? 0)
  if (dk !== 0) return dk
  const dl = (da.layerRank ?? 0) - (db.layerRank ?? 0)
  if (dl !== 0) return dl
  const dg = (da.gradeRank ?? 0) - (db.gradeRank ?? 0)
  if (dg !== 0) return dg
  const dr = (da.roadOrder ?? 0) - (db.roadOrder ?? 0)
  if (dr !== 0) return dr
  return (da.segOrder ?? 0) - (db.segOrder ?? 0)
}
