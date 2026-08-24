/**
 * 地图数据根结构（JSON Schema，第 3 步）
 *
 * {
 *   "version": 1,
 *   "crs": { "type": "local", "scale": 1 },
 *   "roads":   [ { "id", "z", "preset", "width", "color", "outlineColor", "points": [x,y,z,...] } ],
 *   "regions": [ { "id", "z", "type": "land|water|green", "fillColor", "outlineColor", "points": [x,y,z,...] } ],
 *   "rails":   [ { "id", "z", "width", "color", "points": [x,y,z,...] } ],
 *   "pois":    [ { "id", "x", "y", "icon", "label" } ]
 * }
 *
 * 数据与渲染完全分离：本模块只负责数据形态与默认值，不触碰画布。
 * 道路样式字段由预设（roadPresets）填充默认值，允许按条覆盖。
 */
import { getRoadPreset } from './roadPresets.js'
import { normalizePoints } from './nodes.js'

export function createEmptyMap() {
  return {
    version: 1,
    crs: { type: 'local', scale: 1 },
    roads: [],
    regions: [],
    rails: [],
    pois: [],
  }
}

/** 创建道路数据对象（points 为扁平节点数组，自动归一化到 stride 5） */
export function createRoad({ id, z = 0, preset = 'secondary', points = [], closed = false, ...overrides } = {}) {
  const p = getRoadPreset(preset)
  return {
    id,
    z,
    preset,
    width: p.width,
    color: p.color,
    outlineColor: p.outlineColor,
    closed,
    points: normalizePoints(points),
    ...overrides,
  }
}
