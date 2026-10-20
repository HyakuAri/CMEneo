/**
 * 样式库卡片高亮 = **跟随选择**（用户反馈："右边样式里面的卡片无法高亮展示选择内容，包括道路在内"）
 *
 * 历史缺陷（两类）：
 *   ① 道路卡片判据是 `getActiveStyleId()`（= **当前绘制样式**），选中一条主路后
 *      卡片仍高亮"绘制样式"，看起来"选中了但卡片不动"；
 *   ② 铁路/区域/POI 卡片的高亮**粘滞**：`onSelect` 里 `setActiveRailPresetId(obj.preset)`
 *      之后从不复位，于是选中道路时，之前高亮的铁路/区域卡片仍然亮着。
 *
 * 正解（本测试锁定）：
 *   - `getSelectedCardIds()` 给出各类别**当前选中对象**的样式 id（无选择 = null）；
 *   - `resolveActiveCardIds()` 做唯一裁决：**选择优先，无选择回落绘制预设**；
 *   - 选中道路时，铁路/区域/POI 分类不高亮"选择"，而是各自回落到绘制预设。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { installMiniDom, clearMiniDom } from '../helpers/miniDom.mjs'
import { resolveActiveCardIds, initStylePanel, refreshStylePanel } from '../../src/ui/stylePanel.js'

const baseOpts = (over = {}) => ({
  getStyles: () => [],
  getPoiIcons: () => [],
  getSelectedPoiIcon: () => null,
  getActiveStyleId: () => 'preset:secondary',
  getActiveRegionType: () => 'land',
  getActiveRailPresetId: () => 'rail',
  getActivePoiIconId: () => 'default',
  getSelectedCardIds: () => ({ road: null, rail: null, region: null, poi: null }),
  onApplyStyle: () => {},
  onCreateStyle: () => {},
  onDeleteStyle: () => {},
  onApplyRailStyle: () => {},
  onApplyPoiStyle: () => {},
  onApplyRegionType: () => {},
  onImportPoiIcon: () => {},
  onDeletePoiIcon: () => {},
  ...over,
})

function mountPanel() {
  const root = document.createElement('div')
  root.id = 'styles-panel'
  document.body.appendChild(root)
  return root
}

const activeOf = (sel) => [...document.querySelectorAll(sel)].filter((c) => c.classList.contains('active')).map((c) => c.dataset)

describe('resolveActiveCardIds（纯函数：选择优先，无选择回落绘制预设）', () => {
  it('无选择 -> 四类都回落绘制预设', () => {
    const a = resolveActiveCardIds({})
    expect(a.road).toBe('preset:secondary')
    expect(a.rail).toBe('rail')
    expect(a.region).toBe('land')
    expect(a.poi).toBe('default')
  })

  it('★ 选中道路 -> 道路卡片=该道路样式（含自定义样式 id / 预设 id）', () => {
    expect(resolveActiveCardIds({ road: 'preset:primary' }).road).toBe('preset:primary')
    expect(resolveActiveCardIds({ road: 'style_abc' }).road).toBe('style_abc')
  })

  it('★ 选中铁路/区域/POI -> 对应分类按选择高亮，其余回落绘制预设', () => {
    const a = resolveActiveCardIds({ rail: 'metro', region: 'school', poi: 'hospital' })
    expect(a.rail).toBe('metro')
    expect(a.region).toBe('school')
    expect(a.poi).toBe('hospital')
    expect(a.road).toBe('preset:secondary') // 道路无选择 -> 绘制预设
  })
})

describe('样式库卡片 DOM 高亮（真实面板渲染 + 点击）', () => {
  beforeEach(() => {
    installMiniDom()
    mountPanel()
  })
  afterEach(() => {
    clearMiniDom()
  })

  it('★ 选中道路（主路）-> 道路分类里「主路」卡片 active，其余道路卡片不 active', () => {
    initStylePanel(baseOpts({ getSelectedCardIds: () => ({ road: 'preset:primary' }) }))
    refreshStylePanel()
    const active = activeOf('[data-style-card]')
    expect(active.map((d) => d.styleCard)).toEqual(['preset:primary'])
    expect(document.querySelector('[data-style-card="preset:primary"]').classList.contains('active')).toBe(true)
    expect(document.querySelector('[data-style-card="preset:secondary"]').classList.contains('active')).toBe(false)
  })

  it('★ 选中自定义样式的道路 -> 该自定义样式卡片 active', () => {
    const custom = { id: 'style_x', name: '我的路', preset: 'branch', width: 4, fill: '#fff', stroke: '#000', builtin: false }
    initStylePanel(
      baseOpts({
        getStyles: () => [custom],
        getSelectedCardIds: () => ({ road: 'style_x' }),
      })
    )
    refreshStylePanel()
    expect(document.querySelector('[data-style-card="style_x"]').classList.contains('active')).toBe(true)
  })

  it('★ 选中学校区域 -> 「学校」卡片 active（不是「陆地」）', () => {
    initStylePanel(baseOpts({ getSelectedCardIds: () => ({ region: 'school' }) }))
    refreshStylePanel()
    const active = activeOf('[data-region-card]')
    expect(active.map((d) => d.regionCard)).toEqual(['school'])
  })

  it('★ 选中地铁 -> 「地铁」铁路卡片 active；选中航线 -> 「航线」active', () => {
    initStylePanel(baseOpts({ getSelectedCardIds: () => ({ rail: 'metro' }) }))
    refreshStylePanel()
    expect(activeOf('[data-rail-card]').map((d) => d.railCard)).toEqual(['metro'])

    initStylePanel(baseOpts({ getSelectedCardIds: () => ({ rail: 'air' }) }))
    refreshStylePanel()
    expect(activeOf('[data-rail-card]').map((d) => d.railCard)).toEqual(['air'])
  })

  it('★ 选中医院 POI -> 「医院」POI 卡片 active', () => {
    initStylePanel(baseOpts({ getSelectedCardIds: () => ({ poi: 'hospital' }) }))
    refreshStylePanel()
    expect(activeOf('[data-poi-card]').map((d) => d.poiCard)).toEqual(['hospital'])
  })

  it('★★ 无选择的分类回落绘制预设（选中铁路时，区域卡片高亮"当前绘制预设"而非残留）', () => {
    // 场景：绘制预设 = 商场；当前选中了一条地铁（区域无选择）
    let sel = { rail: 'metro' }
    initStylePanel(
      baseOpts({
        getActiveRegionType: () => 'shopping',
        getActiveStyleId: () => 'preset:branch',
        getSelectedCardIds: () => sel,
      })
    )
    refreshStylePanel()
    expect(activeOf('[data-rail-card]').map((d) => d.railCard)).toEqual(['metro'])
    expect(activeOf('[data-region-card]').map((d) => d.regionCard)).toEqual(['shopping'])
    expect(activeOf('[data-style-card]').map((d) => d.styleCard)).toEqual(['preset:branch'])

    // 改为选中一条主路：铁路分类不再按"选择"高亮（回落到绘制预设 rail）
    sel = { road: 'preset:primary' }
    refreshStylePanel()
    expect(activeOf('[data-style-card]').map((d) => d.styleCard)).toEqual(['preset:primary'])
    expect(activeOf('[data-rail-card]').map((d) => d.railCard)).toEqual(['rail'])
    expect(activeOf('[data-region-card]').map((d) => d.regionCard)).toEqual(['shopping'])
  })

  it('★ 点击卡片仍触发对应回调（高亮改造不影响应用语义）', async () => {
    const seen = []
    initStylePanel(
      baseOpts({
        onApplyStyle: (id) => seen.push(['road', id]),
        onApplyRailStyle: (id) => seen.push(['rail', id]),
        onApplyRegionType: (id) => seen.push(['region', id]),
        onApplyPoiStyle: (id) => seen.push(['poi', id]),
      })
    )
    refreshStylePanel()
    for (const [attr, value] of [
      ['data-style-card', 'preset:primary'],
      ['data-rail-card', 'metro'],
      ['data-region-card', 'school'],
      ['data-poi-card', 'hospital'],
    ]) {
      const el = document.querySelector(`[${attr}="${value}"]`)
      el.dispatchEvent({ type: 'click', target: el, bubbles: true })
    }
    expect(seen).toEqual([
      ['road', 'preset:primary'],
      ['rail', 'metro'],
      ['region', 'school'],
      ['poi', 'hospital'],
    ])
  })
})
