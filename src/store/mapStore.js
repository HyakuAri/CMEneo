/**
 * MapStore：地图数据状态容器（第 3 步基础版）
 *
 * 持有 map 文档，提供增删改查与变更订阅；
 * 撤销/重做（快照式事务）在后续部分接入。
 * 道路 CRUD 先行，区域/铁路/POI 随对应步骤补齐。
 */
import { createEmptyMap, createRoad, createRegion, createRail, createBasemap, createPoi, createText } from '../models/mapData.js'
import { isHexColor } from '../models/scaleUtils.js'

const BACKGROUND_PRESETS = ['transparent', 'land', 'green', 'water']

/** 撤销/重做（快照式事务，第 13 步） */
const MAX_UNDO = 100 // plan.md 要求的历史栈上限
const UNDO_MEMORY_BUDGET = 64 * 1024 * 1024 // 历史快照总内存预算（大图动态降深）

/**
 * 深克隆地图快照（撤销/重做/剪贴板共用）：
 *   - 对象 spread + points/nodeStyles 数组克隆（nodeStyles 元素克隆——代码只整体替换条目，防御性深克隆）；
 *   - basemap[].src / poiIcons[].svg 为字符串，spread 共享引用不重复占内存（大图 dataURL 不翻倍）。
 */
export function cloneMap(map) {
  const clone = { ...map }
  if (map.crs && typeof map.crs === 'object') clone.crs = { ...map.crs }
  for (const key of ['roads', 'regions', 'rails', 'pois', 'texts', 'styles', 'basemaps', 'poiIcons']) {
    const arr = map[key]
    if (!Array.isArray(arr)) {
      clone[key] = []
      continue
    }
    clone[key] = arr.map((o) => {
      const c = { ...o }
      if (Array.isArray(o.points)) c.points = o.points.slice()
      if (Array.isArray(o.nodeStyles)) {
        c.nodeStyles = o.nodeStyles.map((s) => (s && typeof s === 'object' ? { ...s } : null))
      }
      return c
    })
  }
  return clone
}

/** 扫描各对象数组的 `prefix_N` 型 id，返回最大编号（setMap 恢复计数器用） */
function restoreSeq(map) {
  let max = 0
  const scan = (arr) => {
    for (const o of arr || []) {
      const m = o && typeof o.id === 'string' ? /_(\d+)$/.exec(o.id) : null
      if (m) max = Math.max(max, Number(m[1]))
    }
  }
  scan(map.roads)
  scan(map.regions)
  scan(map.rails)
  scan(map.pois)
  scan(map.texts)
  scan(map.basemaps)
  scan(map.poiIcons)
  return max
}

export class MapStore {
  constructor() {
    this.map = createEmptyMap()
    this._listeners = new Set()
    this._seq = 0
    this.undoStack = []
    this.redoStack = []
    this._txOpen = false
    this._txMutations = 0
    this._txSnapshot = null
  }

  subscribe(fn) {
    this._listeners.add(fn)
    return () => this._listeners.delete(fn)
  }

  _emit() {
    if (this._txOpen) this._txMutations++
    for (const fn of this._listeners) fn(this.map)
  }

  /** 生成唯一 id，如 road_3 */
  nextId(prefix) {
    this._seq += 1
    return `${prefix}_${this._seq}`
  }

  getMap() {
    return this.map
  }

  /** 整体替换（导入存档/新建使用）。
   *  ★ 元老级 bug 修复：恢复 id 计数器到存档内已有最大编号——
   *    曾直接清零 _seq，导致载入后新对象复用 road_1… 与存档重复 id，
   *    引发"选择/移动总命中记录里第一条同名路、依次偏移"的连环选择错误。 */
  setMap(map) {
    this.map = map
    this._seq = restoreSeq(map)
    // 载入/新建清空历史（新文档起点）
    this.undoStack.length = 0
    this.redoStack.length = 0
    this._txOpen = false
    this._txSnapshot = null
    this._txMutations = 0
    this._emit()
  }

  // ---- 撤销/重做（快照式事务，第 13 步） ----

  /** 单快照估算字节（大图动态降深依据；basemap src 共享引用不计） */
  _estSnapshotBytes() {
    const m = this.map
    let bytes = 2048
    for (const r of [...(m.roads || []), ...(m.regions || []), ...(m.rails || [])]) {
      if (r && Array.isArray(r.points)) bytes += r.points.length * 16
      if (r && Array.isArray(r.nodeStyles)) bytes += r.nodeStyles.length * 48
    }
    bytes += (m.pois || []).length * 256
    bytes += (m.basemaps || []).length * 128
    bytes += (m.styles || []).length * 128
    return bytes
  }

  /** 当前可容纳的历史深度（100 上限，按快照体积动态下调，下限 8） */
  _undoDepth() {
    return Math.max(8, Math.min(MAX_UNDO, Math.floor(UNDO_MEMORY_BUDGET / Math.max(1, this._estSnapshotBytes()))))
  }

  /**
   * 开启事务：推入当前（pre 态）快照、清空 redo 栈。
   * 幂等：已打开时忽略（防嵌套）。每个用户动作（拖拽起止/工具完成/面板修改…）begin…commit 包裹。
   */
  beginTransaction() {
    if (this._txOpen) return
    this._txOpen = true
    this._txMutations = 0
    this._txSnapshot = cloneMap(this.map)
    this.undoStack.push(this._txSnapshot)
    const depth = this._undoDepth()
    while (this.undoStack.length > depth) this.undoStack.shift()
    this.redoStack.length = 0
  }

  /** 提交事务：期间无任何 store 变更（空操作点击等）则弹出快照不留历史 */
  commitTransaction() {
    if (!this._txOpen) return
    this._txOpen = false
    if (this._txMutations === 0) {
      const i = this.undoStack.indexOf(this._txSnapshot)
      if (i >= 0) this.undoStack.splice(i, 1)
    }
    this._txSnapshot = null
    this._txMutations = 0
  }

  /** 回滚事务：恢复 pre 态快照并移除该历史（供取消类动作；当前无调用方，保留 API） */
  rollbackTransaction() {
    if (!this._txOpen) return
    this._txOpen = false
    if (this._txMutations > 0 && this._txSnapshot) {
      this.map = this._txSnapshot
      this._seq = restoreSeq(this.map)
    }
    const i = this.undoStack.indexOf(this._txSnapshot)
    if (i >= 0) this.undoStack.splice(i, 1)
    this._txSnapshot = null
    this._txMutations = 0
  }

  /** 撤销：恢复最近 pre 态快照；事务打开（拖拽/绘制中）时拒绝 */
  undo() {
    if (this._txOpen) return false
    const snap = this.undoStack.pop()
    if (!snap) return false
    this.redoStack.push(cloneMap(this.map))
    this.map = snap
    this._seq = restoreSeq(this.map) // id 计数器随历史恢复（新对象不与历史 id 冲突）
    this._emit()
    return true
  }

  /** 重做：恢复撤销前的状态；事务打开时拒绝 */
  redo() {
    if (this._txOpen) return false
    const snap = this.redoStack.pop()
    if (!snap) return false
    this.undoStack.push(cloneMap(this.map))
    this.map = snap
    this._seq = restoreSeq(this.map)
    this._emit()
    return true
  }

  canUndo() {
    return !this._txOpen && this.undoStack.length > 0
  }

  canRedo() {
    return !this._txOpen && this.redoStack.length > 0
  }

  /** 新建空白地图 */
  newMap() {
    this.setMap(createEmptyMap())
  }

  // ---- roads ----
  addRoad(opts = {}) {
    const road = createRoad({ id: opts.id ?? this.nextId('road'), ...opts })
    this.map.roads.push(road)
    this._emit()
    return road
  }

  getRoad(id) {
    return this.map.roads.find((r) => r.id === id)
  }

  updateRoad(id, patch) {
    const road = this.getRoad(id)
    if (road) {
      Object.assign(road, patch)
      this._emit()
    }
    return road
  }

  removeRoad(id) {
    const i = this.map.roads.findIndex((r) => r.id === id)
    if (i >= 0) {
      this.map.roads.splice(i, 1)
      this._emit()
      return true
    }
    return false
  }

  // ---- styles（自定义道路样式） ----
  addStyle(style) {
    if (!Array.isArray(this.map.styles)) this.map.styles = []
    this.map.styles.push(style)
    this._emit()
    return style
  }

  removeStyle(id) {
    if (!Array.isArray(this.map.styles)) return false
    const i = this.map.styles.findIndex((s) => s.id === id)
    if (i >= 0) {
      this.map.styles.splice(i, 1)
      this._emit()
      return true
    }
    return false
  }

  // ---- regions（区域：陆地/绿地/水域） ----
  addRegion(opts = {}) {
    const region = createRegion({ id: opts.id ?? this.nextId('region'), ...opts })
    this.map.regions.push(region)
    this._emit()
    return region
  }

  getRegion(id) {
    return this.map.regions.find((r) => r.id === id)
  }

  updateRegion(id, patch) {
    const region = this.getRegion(id)
    if (region) {
      Object.assign(region, patch)
      this._emit()
    }
    return region
  }

  removeRegion(id) {
    const i = this.map.regions.findIndex((r) => r.id === id)
    if (i >= 0) {
      this.map.regions.splice(i, 1)
      this._emit()
      return true
    }
    return false
  }

  // ---- background（地图背景：transparent | land | green | water | #hex 自定义色） ----
  setBackground(bg) {
    const ok = BACKGROUND_PRESETS.includes(bg) || isHexColor(bg)
    if (!ok || this.map.background === bg) return
    this.map.background = bg
    this._emit()
    return bg
  }

  // ---- crs 单位（第 11 步：crs.scale = 每 1 世界单位 = X km，默认 1） ----
  setMapUnit(kmPerUnit) {
    const v = Number(kmPerUnit)
    if (!Number.isFinite(v) || v <= 0 || v > 1e6) return
    if (!this.map.crs) this.map.crs = { type: 'local', scale: 1 }
    if (this.map.crs.scale === v) return
    this.map.crs.scale = v
    this._emit()
    return v
  }

  // ---- basemap（底图，第 11 步：多图数组） ----
  addBasemap(opts = {}) {
    const b = createBasemap({ id: opts.id ?? this.nextId('bm'), ...opts })
    this.map.basemaps.push(b)
    this._emit()
    return b
  }

  getBasemap(id) {
    return this.map.basemaps.find((b) => b.id === id)
  }

  updateBasemap(id, patch) {
    const b = this.getBasemap(id)
    if (b) {
      Object.assign(b, patch)
      this._emit()
    }
    return b
  }

  removeBasemap(id) {
    const i = this.map.basemaps.findIndex((b) => b.id === id)
    if (i >= 0) {
      this.map.basemaps.splice(i, 1)
      this._emit()
      return true
    }
    return false
  }

  // ---- rails（铁路：轨道交通/航线） ----
  addRail(opts = {}) {
    const rail = createRail({ id: opts.id ?? this.nextId('rail'), ...opts })
    this.map.rails.push(rail)
    this._emit()
    return rail
  }

  getRail(id) {
    return this.map.rails.find((r) => r.id === id)
  }

  updateRail(id, patch) {
    const rail = this.getRail(id)
    if (rail) {
      Object.assign(rail, patch)
      this._emit()
    }
    return rail
  }

  removeRail(id) {
    const i = this.map.rails.findIndex((r) => r.id === id)
    if (i >= 0) {
      this.map.rails.splice(i, 1)
      this._emit()
      return true
    }
    return false
  }

  // ---- pois（地图标记，第 11 步：水滴图钉，尖端锚点 x/y） ----
  addPoi(opts = {}) {
    const poi = createPoi({ id: opts.id ?? this.nextId('poi'), ...opts })
    this.map.pois.push(poi)
    this._emit()
    return poi
  }

  getPoi(id) {
    return this.map.pois.find((p) => p.id === id)
  }

  updatePoi(id, patch) {
    const poi = this.getPoi(id)
    if (poi) {
      Object.assign(poi, patch)
      this._emit()
    }
    return poi
  }

  removePoi(id) {
    const i = this.map.pois.findIndex((p) => p.id === id)
    if (i >= 0) {
      this.map.pois.splice(i, 1)
      this._emit()
      return true
    }
    return false
  }

  // ---- texts（纯净文字注记，第 19 步） ----
  addText(opts = {}) {
    const t = createText({ id: opts.id ?? this.nextId('text'), ...opts })
    this.map.texts.push(t)
    this._emit()
    return t
  }

  getText(id) {
    return this.map.texts.find((t) => t.id === id)
  }

  updateText(id, patch) {
    const t = this.getText(id)
    if (t) {
      Object.assign(t, patch)
      this._emit()
    }
    return t
  }

  removeText(id) {
    const i = this.map.texts.findIndex((t) => t.id === id)
    if (i >= 0) {
      this.map.texts.splice(i, 1)
      this._emit()
      return true
    }
    return false
  }

  /**
   * 批量打补丁（第 19 步）：图层面板的组级显隐/锁定一次改上万对象。
   * ★ 关键：**只 emit 一次**——若逐个调用 updateRoad/updateRegion 会触发上万次
   *   store 通知（渲染刷新、草稿防抖、面板重建全部被拖死）。
   * @param {'road'|'region'|'rail'|'poi'|'text'} kind 对象类型
   * @param {string[]} ids 目标 id 列表
   * @param {object} patch 统一补丁（如 { visible: false }）
   * @returns {number} 实际修改的对象数
   */
  applyObjectPatch(kind, ids, patch) {
    const list = this._listOf(kind)
    if (!list || !patch) return 0
    // ids 允许数组或 Set（Set 没有 length，用 size 判断；两者都支持避免调用方转来转去）
    const size = ids instanceof Set ? ids.size : Array.isArray(ids) ? ids.length : 0
    if (!size) return 0
    const set = ids instanceof Set ? ids : new Set(ids)
    let n = 0
    for (const obj of list) {
      if (!set.has(obj.id)) continue
      Object.assign(obj, patch)
      n++
    }
    if (n) this._emit()
    return n
  }

  /** kind -> 数组（内部使用；未知返回 null） */
  _listOf(kind) {
    switch (kind) {
      case 'road':
        return this.map.roads
      case 'region':
        return this.map.regions
      case 'rail':
        return this.map.rails
      case 'poi':
        return this.map.pois
      case 'text':
        return this.map.texts
      default:
        return null
    }
  }

  // ---- poiIcons（自定义导入 POI 图标，随存档持久化） ----
  addPoiIcon(opts = {}) {
    const icon = { id: opts.id ?? this.nextId('picon'), name: opts.name || '图标', svg: opts.svg || '' }
    if (!Array.isArray(this.map.poiIcons)) this.map.poiIcons = []
    this.map.poiIcons.push(icon)
    this._emit()
    return icon
  }

  removePoiIcon(id) {
    if (!Array.isArray(this.map.poiIcons)) return false
    const i = this.map.poiIcons.findIndex((c) => c.id === id)
    if (i >= 0) {
      this.map.poiIcons.splice(i, 1)
      this._emit()
      return true
    }
    return false
  }
}
