import { describe, expect, it } from 'vitest'
import {
  DEFAULT_ROAD_CATEGORY,
  LAND_USE_PRESETS,
  RAIL_PRESETS,
  REGION_BASE_TYPES,
  REGION_TYPES,
  ROAD_CATEGORIES,
  catalogStats,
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
    }
  })

  it('旧工程的 4 个类别 id 必须还在（旧存档直接引用）', () => {
    const ids = ROAD_CATEGORIES.map((c) => c.id)
    for (const id of ['expressway', 'primary', 'secondary', 'branch']) expect(ids).toContain(id)
  })

  it('roadCategory：查得到用查到的，未知回落 secondary', () => {
    expect(roadCategory('expressway').width).toBe(16)
    expect(roadCategory('secondary')).toEqual(roadCategory(DEFAULT_ROAD_CATEGORY))
    expect(roadCategory('nonsense')).toEqual(roadCategory(DEFAULT_ROAD_CATEGORY))
    expect(roadCategory(undefined).id).toBe(DEFAULT_ROAD_CATEGORY)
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
