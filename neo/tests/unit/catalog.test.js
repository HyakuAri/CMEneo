import { describe, expect, it } from 'vitest'
import {
  DEFAULT_ROAD_CATEGORY,
  LAND_USE_PRESETS,
  RAIL_PRESETS,
  REGION_BASE_TYPES,
  REGION_TYPES,
  ROAD_CATEGORIES,
  catalogStats,
  defaultLanes,
  railPreset,
  regionSpec,
  roadCategory,
  smartRoadAllowed,
} from '../../src/l0-model/catalog.js'

describe('道路类别', () => {
  it('14 个类别，id 唯一，宽度与最小缩放都是合法数', () => {
    expect(ROAD_CATEGORIES).toHaveLength(14)
    expect(new Set(ROAD_CATEGORIES.map((c) => c.id)).size).toBe(14)
    for (const c of ROAD_CATEGORIES) {
      expect(c.width).toBeGreaterThan(0)
      expect(c.minZoom).toBeGreaterThanOrEqual(0)
      expect(c.minZoom).toBeLessThan(1)
      expect(c.fill).toMatch(/^#[0-9A-F]{6}$/i)
      expect(c.stroke).toMatch(/^#[0-9A-F]{6}$/i)
      expect(typeof c.name).toBe('string')
      // 决策 D12：每个类别都带一份合法的缺省 lanes
      expect(c.lanes.count).toBeGreaterThanOrEqual(1)
      expect(Number.isInteger(c.lanes.count)).toBe(true)
      expect(typeof c.lanes.divided).toBe('boolean')
      expect(c.lanes.separator).toBeGreaterThanOrEqual(0)
    }
  })

  it('旧工程的 4 个类别 id 必须还在（旧存档直接引用）', () => {
    const ids = ROAD_CATEGORIES.map((c) => c.id)
    for (const id of ['expressway', 'primary', 'secondary', 'branch']) expect(ids).toContain(id)
  })

  it('roadCategory：查得到用查到的，未知回落 secondary', () => {
    // D12 起 width 是**单车道**宽，不再是整条路宽
    expect(roadCategory('expressway').width).toBe(3.25)
    expect(roadCategory('secondary')).toEqual(roadCategory(DEFAULT_ROAD_CATEGORY))
    expect(roadCategory('nonsense')).toEqual(roadCategory(DEFAULT_ROAD_CATEGORY))
    expect(roadCategory(undefined).id).toBe(DEFAULT_ROAD_CATEGORY)
  })

  it('D12 · 12.9：每个类别的总宽 = count × width + separator（且与 D12 之前的目录逐行相等）', () => {
    // 旧目录的总宽快照（D12 之前 catalog 里写的就是这个数）。换模型后必须逐行对得上，
    // 否则既有地图会突然变胖变瘦 —— 这是 12.9 那张表的可执行版本。
    const legacyTotal = {
      expressway: 16,
      trunk: 14,
      primary: 12,
      secondary: 8,
      tertiary: 6,
      residential: 5,
      living: 4,
      service: 3,
      branch: 4,
      ramp: 4,
      pedestrian: 2,
      cycleway: 2,
      track: 2,
      steps: 2,
    }
    for (const c of ROAD_CATEGORIES) {
      const total = c.lanes.count * c.width + (c.lanes.divided ? c.lanes.separator : 0)
      expect(total).toBeCloseTo(legacyTotal[c.id], 10)
    }
  })

  it('D12：defaultLanes() 返回拷贝，改它不会污染目录', () => {
    const a = defaultLanes('expressway')
    a.count = 99
    expect(defaultLanes('expressway').count).toBe(4)
    expect(roadCategory('expressway').lanes.count).toBe(4)
  })
})

describe('断面资格（第 4.7.5 节）', () => {
  it('只有快速路/主干/次干/支路/街巷允许断面', () => {
    for (const id of ['expressway', 'trunk', 'primary', 'secondary', 'tertiary']) {
      expect(smartRoadAllowed(id)).toBe(true)
    }
    for (const id of ['residential', 'living', 'service', 'branch', 'ramp', 'pedestrian']) {
      expect(smartRoadAllowed(id)).toBe(false)
    }
  })

  it('motorway 是 expressway 的同义写法', () => {
    expect(smartRoadAllowed('motorway')).toBe(true)
    expect(smartRoadAllowed('unknown')).toBe(false)
    expect(smartRoadAllowed(undefined)).toBe(false)
  })
})

describe('铁路与用地', () => {
  it('rail 预设三个，air 带虚线', () => {
    expect(Object.keys(RAIL_PRESETS)).toEqual(['rail', 'metro', 'air'])
    expect(RAIL_PRESETS.air.dash).toEqual([12, 8])
    expect(RAIL_PRESETS.rail.dash).toBeNull()
    expect(railPreset('metro').width).toBe(3)
    expect(railPreset('unknown')).toEqual(RAIL_PRESETS.rail)
  })

  it('基础类型 z 递增：land < green < water < 0', () => {
    expect(REGION_TYPES).toEqual(['land', 'green', 'water'])
    expect(REGION_BASE_TYPES.land.z).toBeLessThan(REGION_BASE_TYPES.green.z)
    expect(REGION_BASE_TYPES.green.z).toBeLessThan(REGION_BASE_TYPES.water.z)
    expect(REGION_BASE_TYPES.water.z).toBeLessThan(0)
  })

  it('特殊用地都在陆地之上、道路之下，z 互不相同', () => {
    const zs = Object.values(LAND_USE_PRESETS).map((p) => p.z)
    expect(new Set(zs).size).toBe(zs.length)
    for (const z of zs) {
      expect(z).toBeGreaterThan(REGION_BASE_TYPES.land.z)
      expect(z).toBeLessThan(0)
    }
  })

  it('regionSpec：特殊预设 / 基础类型 / 未知回落', () => {
    const hospital = regionSpec('hospital', 'land')
    expect(hospital.baseType).toBe('land')
    expect(hospital.z).toBe(-2.8)
    expect(hospital.fill).toBe('#FEEEEC')

    expect(regionSpec('water')).toMatchObject({ id: 'water', baseType: 'water', z: -1 })
    expect(regionSpec('green')).toMatchObject({ baseType: 'green' })

    // 未知 preset 但有 type → 用 type
    expect(regionSpec('nonsense', 'green')).toMatchObject({ id: 'green', baseType: 'green' })
    // 全未知 → land
    expect(regionSpec('nonsense', 'nonsense')).toMatchObject({ id: 'land', baseType: 'land' })
    expect(regionSpec(undefined, undefined).baseType).toBe('land')
  })
})

describe('目录自述', () => {
  it('catalogStats：14 + 3 + 3 + 12 = 32（落在 30–40 类的要求内）', () => {
    const stats = catalogStats()
    expect(stats).toEqual({ roads: 14, rails: 3, baseTypes: 3, landUse: 12, total: 32 })
  })
})
