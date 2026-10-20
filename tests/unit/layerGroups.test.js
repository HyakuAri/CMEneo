/**
 * 图层自动归类回归测试（第 19 步）
 *
 * 核心诉求（用户提出："如果图层有几万个，你怎么办？所以你最好自动分类"）：
 *   上万对象**绝不**平铺成上万行 DOM——先按"用户能理解的类别"自动归类成
 *   十几到几十组（数量级恒定），面板默认只显示组行。
 * 本测试锁住：分组维度正确、组数不随对象数线性增长、每对象只归一组。
 */
import { describe, it, expect } from 'vitest'
import { buildLayerGroups, summarizeGroups, KIND_ORDER } from '../../src/models/layerGroups.js'
import { createEmptyMap, createRoad, createRegion, createRail, createPoi, createText } from '../../src/models/mapData.js'
import { REGION_PRESET_ORDER } from '../../src/models/landUsePresets.js'
import { pushNode } from '../../src/models/nodes.js'

const mkPts = (nodes) => {
  const out = []
  for (const [x, y] of nodes) pushNode(out, { x, y, z: 0 })
  return out
}

describe('buildLayerGroups · 自动分类', () => {
  it('按类型维度分组：道路按等级 / 区域按用地 / 铁路按预设 / POI 按 8 组配色 / 文字单组', () => {
    const m = createEmptyMap()
    m.roads.push(createRoad({ id: 'road_1', preset: 'primary', points: mkPts([[0, 0], [1, 0]]) }))
    m.roads.push(createRoad({ id: 'road_2', preset: 'branch', points: mkPts([[0, 1], [1, 1]]) }))
    m.regions.push(createRegion({ id: 'region_1', type: 'water', points: mkPts([[0, 0], [1, 0], [1, 1]]) }))
    m.regions.push(createRegion({ id: 'region_2', type: 'land', preset: 'school', points: mkPts([[2, 2], [3, 2], [3, 3]]) }))
    m.rails.push(createRail({ id: 'rail_1', preset: 'metro', points: mkPts([[0, 2], [1, 2]]) }))
    m.pois.push(createPoi({ id: 'poi_1', x: 0, y: 0, icon: 'school' }))
    m.texts.push(createText({ id: 'text_1', x: 1, y: 1, text: '城东新区' }))

    const gs = buildLayerGroups(m)
    const key = (k, c) => gs.find((g) => g.kind === k && g.cat === c)
    expect(key('road', 'primary')?.ids).toEqual(['road_1'])
    expect(key('road', 'branch')?.ids).toEqual(['road_2'])
    expect(key('region', 'water')?.ids).toEqual(['region_1'])
    expect(key('region', 'school')?.ids).toEqual(['region_2']) // 特殊用地按预设分组
    expect(key('rail', 'metro')?.ids).toEqual(['rail_1'])
    expect(key('poi', 'edu')?.ids).toEqual(['poi_1']) // 教育体育默认组（学校图标）
    expect(key('text', 'all')?.ids).toEqual(['text_1'])
  })

  it('★ 组数恒定：分组数量与对象数量无关（几千个对象也不增加组行）', () => {
    const m = createEmptyMap()
    const presets = ['expressway', 'primary', 'secondary', 'branch']
    for (let i = 0; i < 3000; i++) {
      m.roads.push(
        createRoad({ id: `road_${i + 1}`, preset: presets[i % presets.length], points: mkPts([[i, 0], [i, 1]]) })
      )
    }
    const gs = buildLayerGroups(m)
    // 只有 4 个等级组（+ 可能的"未分级"，此处不会有）
    expect(gs.length).toBeLessThanOrEqual(5)
    const total = gs.reduce((n, g) => n + g.ids.length, 0)
    expect(total).toBe(3000) // 不丢对象
  })

  it('每个对象只归一组（分组互斥，面板不会重复显示）', () => {
    const m = createEmptyMap()
    for (let i = 0; i < 50; i++) {
      m.roads.push(createRoad({ id: `road_${i + 1}`, preset: 'secondary', points: mkPts([[i, 0], [i, 1]]) }))
      m.regions.push(createRegion({ id: `region_${i + 1}`, preset: 'shopping', points: mkPts([[i, 5], [i + 1, 5], [i + 1, 6]]) }))
    }
    const gs = buildLayerGroups(m)
    const seen = new Set()
    for (const g of gs) {
      for (const id of g.ids) {
        expect(seen.has(id)).toBe(false)
        seen.add(id)
      }
    }
    expect(seen.size).toBe(100)
  })

  it('空地图 -> 无分组（面板显示空态提示）', () => {
    expect(buildLayerGroups(createEmptyMap())).toEqual([])
  })

  it('未知等级/预设归入"未分类"组，不丢对象', () => {
    const m = createEmptyMap()
    m.roads.push(createRoad({ id: 'road_1', preset: 'secondary', points: mkPts([[0, 0], [1, 0]]) }))
    m.roads[0].preset = 'not-a-preset'
    m.rails.push(createRail({ id: 'rail_1', preset: 'rail', points: mkPts([[0, 0], [1, 0]]) }))
    m.rails[0].preset = 'nope'
    const gs = buildLayerGroups(m)
    expect(gs.find((g) => g.kind === 'road' && g.cat === 'other')?.ids).toEqual(['road_1'])
    expect(gs.find((g) => g.kind === 'rail' && g.cat === 'other')?.ids).toEqual(['rail_1'])
  })

  it('区域预设全表都能成组（基础 3 + 特殊用地）', () => {
    const m = createEmptyMap()
    REGION_PRESET_ORDER.forEach((pid, i) => {
      m.regions.push(createRegion({ id: `region_${i + 1}`, preset: pid, points: mkPts([[i, 0], [i + 1, 0], [i + 1, 1]]) }))
    })
    const gs = buildLayerGroups(m).filter((g) => g.kind === 'region')
    expect(gs.length).toBe(REGION_PRESET_ORDER.length)
    expect(gs.every((g) => g.ids.length === 1)).toBe(true)
  })

  it('KIND_ORDER 覆盖全部类型（面板按此顺序渲染分区）', () => {
    const m = createEmptyMap()
    m.roads.push(createRoad({ id: 'road_1', points: mkPts([[0, 0], [1, 0]]) }))
    m.regions.push(createRegion({ id: 'region_1', points: mkPts([[0, 0], [1, 0], [1, 1]]) }))
    m.rails.push(createRail({ id: 'rail_1', points: mkPts([[0, 2], [1, 2]]) }))
    m.pois.push(createPoi({ id: 'poi_1', x: 0, y: 0 }))
    m.texts.push(createText({ id: 'text_1', x: 0, y: 0, text: 'x' }))
    const kinds = new Set(buildLayerGroups(m).map((g) => g.kind))
    for (const k of kinds) expect(KIND_ORDER).toContain(k)
  })
})

describe('summarizeGroups', () => {
  it('统计对象总数 / 组数 / 被隐藏组数', () => {
    const m = createEmptyMap()
    m.roads.push(createRoad({ id: 'road_1', preset: 'primary', points: mkPts([[0, 0], [1, 0]]) }))
    m.roads.push(createRoad({ id: 'road_2', preset: 'branch', points: mkPts([[0, 1], [1, 1]]) }))
    const gs = buildLayerGroups(m)
    expect(summarizeGroups(gs)).toEqual({ total: 2, groups: 2, hiddenGroups: 0 })
    expect(summarizeGroups(gs, (k, c) => k === 'road' && c === 'branch').hiddenGroups).toBe(1)
  })
})
