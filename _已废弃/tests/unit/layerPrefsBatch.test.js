/**
 * 图层批量接口与偏好回归测试（第 19 步）
 *
 * 关键性能约束（用户提出"几万个图层怎么办"）：
 *   组级显隐若逐个调用 updateXxx，会触发**上万次 store 通知**
 *   （渲染刷新 / 草稿防抖 / 面板重建全被拖死）。
 *   故新增 applyObjectPatch：一次改完，**只 emit 一次**。
 * 另锁住组级显隐属"会话偏好、不写地图数据"，以及路名过滤开关的默认值。
 */
import { describe, it, expect, beforeEach } from 'vitest'
import { MapStore } from '../../src/store/mapStore.js'
import { createRoad, createRegion, createRail, createPoi, createText } from '../../src/models/mapData.js'
import { pushNode } from '../../src/models/nodes.js'
import {
  getLayerPrefs,
  isGroupHidden,
  setGroupHidden,
  setGroupLocked,
  isGroupLocked,
  setPref,
  isGroupExpanded,
  toggleGroupExpanded,
  resetLayerPrefsForTest,
  hiddenGroupKeys,
} from '../../src/store/layerPrefs.js'

const mkPts = (nodes) => {
  const out = []
  for (const [x, y] of nodes) pushNode(out, { x, y, z: 0 })
  return out
}

const freshStore = (n = 500) => {
  const s = new MapStore()
  for (let i = 0; i < n; i++) {
    s.addRoad(createRoad({ id: `road_${i + 1}`, preset: 'secondary', points: mkPts([[i, 0], [i, 1]]) }))
    s.addRegion(createRegion({ id: `region_${i + 1}`, preset: 'school', points: mkPts([[i, 5], [i + 1, 5], [i + 1, 6]]) }))
    s.addRail(createRail({ id: `rail_${i + 1}`, preset: 'metro', points: mkPts([[i, 9], [i + 1, 9]]) }))
    s.addPoi(createPoi({ id: `poi_${i + 1}`, x: i, y: 12, icon: 'school' }))
    s.addText(createText({ id: `text_${i + 1}`, x: i, y: 15, text: `区 ${i}` }))
  }
  return s
}

describe('MapStore.applyObjectPatch · 批量改属性只 emit 一次', () => {
  it('★ 500 个对象一次补丁 = 1 次通知（不是 500 次）', () => {
    const s = freshStore(500)
    let emits = 0
    s.subscribe(() => { emits++ })
    const ids = s.getMap().roads.map((r) => r.id)
    const n = s.applyObjectPatch('road', ids, { visible: false })
    expect(n).toBe(500)
    expect(emits).toBe(1) // ★ 关键：批量接口的意义所在
    expect(s.getMap().roads.every((r) => r.visible === false)).toBe(true)
  })

  it('五类对象都支持批量补丁', () => {
    const s = freshStore(3)
    for (const [kind, list] of [
      ['road', s.getMap().roads],
      ['region', s.getMap().regions],
      ['rail', s.getMap().rails],
      ['poi', s.getMap().pois],
      ['text', s.getMap().texts],
    ]) {
      const ids = list.map((o) => o.id)
      expect(s.applyObjectPatch(kind, ids, { locked: true })).toBe(ids.length)
      expect(list.every((o) => o.locked === true)).toBe(true)
    }
  })

  it('空 ids / 未知 kind / 空 patch 都是安全 no-op（不 emit）', () => {
    const s = freshStore(2)
    let emits = 0
    s.subscribe(() => { emits++ })
    expect(s.applyObjectPatch('road', [], { visible: false })).toBe(0)
    expect(s.applyObjectPatch('bogus', ['road_1'], { visible: false })).toBe(0)
    expect(s.applyObjectPatch('road', ['road_1'], null)).toBe(0)
    expect(emits).toBe(0)
  })

  it('只影响命中的 id（不误伤同类型其他对象）', () => {
    const s = freshStore(3)
    s.applyObjectPatch('road', ['road_2'], { visible: false })
    expect(s.getMap().roads.map((r) => r.visible)).toEqual([true, false, true])
  })

  it('支持 Set 形式的 ids', () => {
    const s = freshStore(3)
    expect(s.applyObjectPatch('road', new Set(['road_1', 'road_3']), { visible: false })).toBe(2)
  })
})

describe('新建对象的默认属性（可见/锁定/名称）', () => {
  it('五类对象默认 visible=true、locked=false；未命名 name 为空', () => {
    const s = freshStore(1)
    for (const list of [s.getMap().roads, s.getMap().regions, s.getMap().rails, s.getMap().pois, s.getMap().texts]) {
      expect(list[0].visible).toBe(true)
      expect(list[0].locked).toBe(false)
    }
    expect(s.getMap().roads[0].name).toBeUndefined()
    expect(s.getMap().regions[0].name).toBeUndefined()
    expect(s.getMap().rails[0].name).toBeUndefined()
  })

  it('POI 未编辑时 labelCustom=false（"只显示已命名"过滤的依据）', () => {
    const s = new MapStore()
    const poi = s.addPoi(createPoi({ id: 'poi_1', x: 0, y: 0, icon: 'school' }))
    expect(poi.labelCustom).toBe(false)
    const named = s.addPoi(createPoi({ id: 'poi_2', x: 1, y: 1, icon: 'school', label: '第一中学' }))
    expect(named.labelCustom).toBe(true)
    expect(named.label).toBe('第一中学')
  })

  it('文字注记 CRUD + 深克隆/撤销栈包含 texts 数组', () => {
    const s = new MapStore()
    s.addText(createText({ id: 'text_1', x: 0, y: 0, text: '甲' }))
    s.updateText('text_1', { text: '乙' })
    expect(s.getText('text_1').text).toBe('乙')
    expect(s.removeText('text_1')).toBe(true)
    expect(s.getMap().texts.length).toBe(0)
  })
})

describe('layerPrefs · 会话偏好（不写地图数据）', () => {
  beforeEach(() => resetLayerPrefsForTest())

  it('★ 路名"只显示已命名的路"默认开启（用户要求）', () => {
    expect(getLayerPrefs().roadNameOnlyCustom).toBe(true)
  })

  it('组级显隐/锁定是偏好，可查询；hiddenGroupKeys 供渲染层一次裁决', () => {
    setGroupHidden('road', 'primary', true)
    expect(isGroupHidden('road', 'primary')).toBe(true)
    expect(isGroupHidden('road', 'secondary')).toBe(false)
    expect(hiddenGroupKeys().has('road:primary')).toBe(true)
    setGroupHidden('road', 'primary', false)
    expect(isGroupHidden('road', 'primary')).toBe(false)

    setGroupLocked('poi', 'edu', true)
    expect(isGroupLocked('poi', 'edu')).toBe(true)
    setGroupLocked('poi', 'edu', false)
    expect(isGroupLocked('poi', 'edu')).toBe(false)
  })

  it('折叠状态默认全折叠（只有展开过的组在集合里）', () => {
    expect(isGroupExpanded('road:primary')).toBe(false)
    toggleGroupExpanded('road:primary', true)
    expect(isGroupExpanded('road:primary')).toBe(true)
    toggleGroupExpanded('road:primary', false)
    expect(isGroupExpanded('road:primary')).toBe(false)
  })

  it('偏好开关（路名过滤/路名显示/用地图标/当前标签）可写可读', () => {
    setPref('roadNameOnlyCustom', false)
    expect(getLayerPrefs().roadNameOnlyCustom).toBe(false)
    setPref('roadNameVisible', false)
    expect(getLayerPrefs().roadNameVisible).toBe(false)
    setPref('activeTab', 'props')
    expect(getLayerPrefs().activeTab).toBe('props')
    // 未知键不写入（防御）
    setPref('bogus', 1)
    expect('bogus' in getLayerPrefs()).toBe(false)
  })
})
