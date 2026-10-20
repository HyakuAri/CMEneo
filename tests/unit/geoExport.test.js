/**
 * GeoJSON 导出单元测试（第 16 步：导出与分享）
 * 覆盖：道路/区域/铁路/POI 几何映射、properties、空地图、坐标顺序。
 */
import { describe, it, expect } from 'vitest'
import {
  roadToGeoJson,
  regionToGeoJson,
  railToGeoJson,
  poiToGeoJson,
  mapToGeoJSON,
} from '../../src/store/geoExport.js'

/** stride-7 节点数组（x,y,z,ix,iy,ox,oy） */
const mk = (nodes) => {
  const out = []
  for (const [x, y] of nodes) out.push(x, y, 0, x, y, x, y)
  return out
}

const road = {
  id: 'road_1',
  z: 0,
  preset: 'primary',
  styleId: 'preset:primary',
  width: 12,
  fill: '#FBEDC0',
  stroke: '#F7CF91',
  closed: false,
  points: mk([[0, 0], [2, 0], [2, 2]]),
}

describe('geoExport 几何映射', () => {
  it('开环道路 -> LineString（坐标按节点顺序）', () => {
    const f = roadToGeoJson(road)
    expect(f.geometry.type).toBe('LineString')
    expect(f.geometry.coordinates).toEqual([[0, 0], [2, 0], [2, 2]])
  })

  it('闭环道路 -> Polygon（首尾闭合环）', () => {
    const f = roadToGeoJson({ ...road, closed: true })
    expect(f.geometry.type).toBe('Polygon')
    expect(f.geometry.coordinates[0]).toEqual([[0, 0], [2, 0], [2, 2], [0, 0]])
  })

  it('两点闭环（不足以成面）-> 仍 LineString', () => {
    const f = roadToGeoJson({ ...road, closed: true, points: mk([[0, 0], [2, 0]]) })
    expect(f.geometry.type).toBe('LineString')
  })

  it('区域恒闭合 -> Polygon', () => {
    const f = regionToGeoJson({ id: 'rg', type: 'land', z: -3, fill: '#F1F3F9', opacity: 1, points: mk([[0, 0], [2, 0], [2, 2]]) })
    expect(f.geometry.type).toBe('Polygon')
    expect(f.geometry.coordinates[0]).toEqual([[0, 0], [2, 0], [2, 2], [0, 0]])
    expect(f.properties).toMatchObject({ kind: 'region', id: 'rg', type: 'land', z: -3, fill: '#F1F3F9', opacity: 1 })
  })

  it('铁路 -> LineString + dashed 属性', () => {
    const f = railToGeoJson({ id: 'rail_1', z: 1, preset: 'metro', width: 3, fill: '#4677E8', stroke: null, dashed: true, closed: false, points: mk([[0, 0], [1, 1]]) })
    expect(f.geometry.type).toBe('LineString')
    expect(f.geometry.coordinates).toEqual([[0, 0], [1, 1]])
    expect(f.properties.dashed).toBe(true)
    expect(f.properties.kind).toBe('rail')
  })

  it('POI -> Point（尖端锚点 = poi.x/y）', () => {
    const f = poiToGeoJson({ id: 'poi_1', x: 5.5, y: -3.25, icon: 'school', label: '一中', color: '#2EC4D5', fixed: true })
    expect(f.geometry.type).toBe('Point')
    expect(f.geometry.coordinates).toEqual([5.5, -3.25])
    expect(f.properties).toMatchObject({ kind: 'poi', id: 'poi_1', icon: 'school', label: '一中', color: '#2EC4D5', fixed: true })
  })
})

describe('geoExport 属性与汇总', () => {
  it('道路 properties 含 id/z/样式/宽度/闭合', () => {
    const f = roadToGeoJson(road)
    expect(f.properties).toEqual({
      kind: 'road',
      id: 'road_1',
      z: 0,
      preset: 'primary',
      styleId: 'preset:primary',
      width: 12,
      fill: '#FBEDC0',
      stroke: '#F7CF91',
      closed: false,
    })
  })

  it('mapToGeoJSON 汇总全部类型 + crs 注明本地单位', () => {
    const gj = mapToGeoJSON({
      roads: [road],
      regions: [{ id: 'rg', type: 'water', z: -1, fill: '#A1DAF3', opacity: 1, points: mk([[0, 0], [1, 0], [1, 1]]) }],
      rails: [{ id: 'rail_1', z: 0, preset: 'air', width: 8, fill: null, stroke: null, dashed: true, closed: false, points: mk([[0, 0], [3, 4]]) }],
      pois: [{ id: 'poi_1', x: 1, y: 1, icon: 'default', label: '地点', color: '#2EC4D5', fixed: false }],
    })
    expect(gj.type).toBe('FeatureCollection')
    expect(gj.crs.properties.name).toBe('urn:cities-map-editor:local')
    expect(gj.features).toHaveLength(4)
    expect(gj.features.map((f) => f.properties.kind)).toEqual(['road', 'region', 'rail', 'poi'])
  })

  it('空地图 -> 空 FeatureCollection（crs 保留）', () => {
    const gj = mapToGeoJSON({ roads: [], regions: [], rails: [], pois: [] })
    expect(gj.features).toEqual([])
    expect(gj.crs).toBeDefined()
  })

  it('缺字段容错（非法对象跳过为空数组）', () => {
    expect(() => mapToGeoJSON(null)).not.toThrow()
    expect(() => mapToGeoJSON({ roads: null, regions: undefined, rails: 1, pois: 'x' })).not.toThrow()
    const gj = mapToGeoJSON({ roads: null, regions: undefined, rails: [], pois: [] })
    expect(gj.features).toEqual([])
  })
})
