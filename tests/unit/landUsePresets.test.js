/**
 * 区域预设（特殊用地）与纯净文字数据模型回归测试（第 19 步）
 *
 * 用户需求（最终版）：
 *   - **只有这几种特殊用地**：楼盘 #E4EBF2 / 景区 #FCF3EE / 医院 #FEEEEC / 商场 #F6ECF9 / 学校 #EAF6FB；
 *   - 纯净文字（行政区划）-> map.texts + createText 缺省补全；
 *   - 不破坏既有语义：区域仍是**类型级共享 Z、无逐块 Z**。
 */
import { describe, it, expect } from 'vitest'
import {
  REGION_PRESETS,
  REGION_PRESET_ORDER,
  BASE_PRESET_ORDER,
  LAND_USE_PRESET_ORDER,
  getRegionPreset,
  resolveRegionPreset,
  regionZoneRank,
  baseTypeOf,
  isLandUse,
} from '../../src/models/landUsePresets.js'
import { REGION_TYPE_Z } from '../../src/models/regionPresets.js'
import { createEmptyMap, createRegion, createText, cleanName, hasCustomName } from '../../src/models/mapData.js'
import { pushNode } from '../../src/models/nodes.js'

const mkPts = (nodes) => {
  const out = []
  for (const [x, y] of nodes) pushNode(out, { x, y, z: 0 })
  return out
}

/** 用户指定的特殊用地色板（勿改） */
const LAND_USE_COLORS = {
  community: '#E4EBF2', // 楼盘
  ancientTravelSpot: '#FCF3EE', // 景区
  hospital: '#FEEEEC', // 医院
  shopping: '#F6ECF9', // 商场
  school: '#EAF6FB', // 学校
}

describe('landUsePresets · 特殊用地预设', () => {
  it('基础类型保持原语义：Z 与既有 REGION_TYPE_Z 完全一致', () => {
    for (const id of BASE_PRESET_ORDER) {
      expect(REGION_PRESETS[id].z).toBe(REGION_TYPE_Z[id])
      expect(REGION_PRESETS[id].kind).toBe('base')
      expect(REGION_PRESETS[id].baseType).toBe(id)
    }
  })

  it('★ 只有 5 种特殊用地，且色板为指定值（勿改）', () => {
    expect(LAND_USE_PRESET_ORDER.sort()).toEqual(Object.keys(LAND_USE_COLORS).sort())
    for (const [id, color] of Object.entries(LAND_USE_COLORS)) {
      const p = REGION_PRESETS[id]
      expect(p.fill).toBe(color)
      expect(p.kind).toBe('landuse')
      expect(p.label).toBeTruthy()
    }
    // 名称对应（楼盘/景区/医院/商场/学校）
    expect(REGION_PRESETS.community.label).toBe('楼盘')
    expect(REGION_PRESETS.ancientTravelSpot.label).toBe('景区')
    expect(REGION_PRESETS.hospital.label).toBe('医院')
    expect(REGION_PRESETS.shopping.label).toBe('商场')
    expect(REGION_PRESETS.school.label).toBe('学校')
  })

  it('全部用地 Z 落在 (陆地 -3, 道路 0) 区间内，且同 z 有稳定次序', () => {
    for (const id of LAND_USE_PRESET_ORDER) {
      const p = REGION_PRESETS[id]
      expect(p.z).toBeGreaterThan(REGION_TYPE_Z.land)
      expect(p.z).toBeLessThan(0)
    }
    // typeIndex 唯一（zoneRank 排序稳定，不出现同序号随机叠序）
    const ranks = REGION_PRESET_ORDER.map(regionZoneRank)
    expect(new Set(ranks).size).toBe(ranks.length)
    // 单调递增，保证展示/叠放顺序可预期
    for (let i = 1; i < ranks.length; i++) expect(ranks[i]).toBeGreaterThan(ranks[i - 1])
  })

  it('用地均映射基础类型 land（供旧逻辑/图层回退）', () => {
    for (const id of LAND_USE_PRESET_ORDER) expect(baseTypeOf(id)).toBe('land')
    expect(isLandUse('school')).toBe(true)
    expect(isLandUse('water')).toBe(false)
  })

  it('未知预设回退陆地（防御脏数据）', () => {
    expect(getRegionPreset('nope').id).toBe('land')
    expect(resolveRegionPreset(undefined, 'water').id).toBe('water')
    expect(resolveRegionPreset(undefined, undefined).id).toBe('land')
    expect(resolveRegionPreset('hospital', 'water').id).toBe('hospital')
  })
})

describe('createRegion · 特殊用地落库', () => {
  it('林地在新的 5 种用地里已取消，未知预设按基础类型兜底', () => {
    // 旧存档若存了已取消的用地 id，normalizeMap 会回退到基础类型（此处验证解析函数兜底）
    expect(resolveRegionPreset('forest', 'land').kind).toBe('base')
  })

  it('preset=学校：fill 取指定浅色、type 归基础类型、z 为类型级（节点 z 全同步）', () => {
    const r = createRegion({ id: 'region_1', preset: 'school', points: mkPts([[0, 0], [1, 0], [1, 1]]) })
    expect(r.preset).toBe('school')
    expect(r.type).toBe('land')
    expect(r.fill).toBe('#EAF6FB')
    expect(r.z).toBe(REGION_PRESETS.school.z)
    // 全部节点 z = 类型 z（无逐块 Z 语义保持）
    for (let k = 2; k < r.points.length; k += 7) expect(r.points[k]).toBe(r.z)
  })

  it('不传 preset 时按 type 走基础预设（旧存档兼容）', () => {
    const r = createRegion({ id: 'region_3', type: 'water', points: mkPts([[0, 0], [1, 0], [1, 1]]) })
    expect(r.preset).toBe('water')
    expect(r.fill).toBe(REGION_PRESETS.water.fill)
  })

  it('自定义 fill 不被预设覆盖', () => {
    const r = createRegion({ id: 'region_4', preset: 'school', fill: '#123456', points: mkPts([[0, 0], [1, 0], [1, 1]]) })
    expect(r.fill).toBe('#123456')
  })
})

describe('纯净文字数据模型', () => {
  it('createText 缺省补全 + 坐标取整', () => {
    const t = createText({ id: 'text_1', x: 1.23456789, y: -2.5, text: '城东新区' })
    expect(t.text).toBe('城东新区')
    expect(t.size).toBe(28)
    expect(t.color).toBe('#3C4658')
    expect(t.stroke).toBe('#FFFFFF')
    expect(t.rotation).toBe(0)
    expect(t.align).toBe('center')
    expect(t.visible).toBe(true)
    expect(t.locked).toBe(false)
    expect(t.x).toBeCloseTo(1.234568, 6) // roundCoord 1mm
  })

  it('非法入参回退缺省（不产生 NaN 坐标/字号）', () => {
    const t = createText({ id: 'text_2', x: NaN, y: undefined, size: 0, rotation: NaN, align: 'bogus' })
    expect(t.x).toBe(0)
    expect(t.y).toBe(0)
    expect(t.size).toBe(28)
    expect(t.rotation).toBe(0)
    expect(t.align).toBe('bogus') // createText 不校验 align（normalizeMap 负责）
  })

  it('map.texts 初始为空数组（根结构包含）', () => {
    expect(createEmptyMap().texts).toEqual([])
  })
})

describe('名称语义（只显示编辑过的名称）', () => {
  it('cleanName：空白/非字符串 -> undefined；有值 -> trim', () => {
    expect(cleanName(' 人民路 ')).toBe('人民路')
    expect(cleanName('')).toBeUndefined()
    expect(cleanName('   ')).toBeUndefined()
    expect(cleanName(null)).toBeUndefined()
    expect(cleanName(123)).toBeUndefined()
  })

  it('hasCustomName：道路/区域/铁路看 name；POI 看 labelCustom', () => {
    expect(hasCustomName({ name: '人民路' })).toBe(true)
    expect(hasCustomName({ name: '' })).toBe(false)
    expect(hasCustomName({ id: 'road_1' })).toBe(false)
    expect(hasCustomName({ label: '未编辑', labelCustom: false })).toBe(false)
    expect(hasCustomName({ label: '我改过', labelCustom: true })).toBe(true)
  })
})
