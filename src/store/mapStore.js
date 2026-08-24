/**
 * MapStore：地图数据状态容器（第 3 步基础版）
 *
 * 持有 map 文档，提供增删改查与变更订阅；
 * 撤销/重做（命令模式）在第 13 步接入。
 * 道路 CRUD 先行，区域/铁路/POI 随对应步骤补齐。
 */
import { createEmptyMap, createRoad } from '../models/mapData.js'

export class MapStore {
  constructor() {
    this.map = createEmptyMap()
    this._listeners = new Set()
    this._seq = 0
  }

  subscribe(fn) {
    this._listeners.add(fn)
    return () => this._listeners.delete(fn)
  }

  _emit() {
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

  /** 整体替换（导入存档/新建使用），同步重置 id 计数 */
  setMap(map) {
    this.map = map
    this._seq = 0
    this._emit()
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
}
