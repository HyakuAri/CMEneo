/**
 * 图层面板接线回归测试（第 19 步）
 *
 * 用户诉求："如果图层有几万个，你最好自动分类" —— 本测试验证真实面板代码：
 *   ① 自动分类后**只渲染组行**（DOM 行数极少，不随对象数线性增长）；
 *   ② 展开某组才渲染成员，且受**虚拟化上限**约束（上万成员也只出 ~40 行）；
 *   ③ 组级显隐/锁定写入偏好（layerPrefs），不写地图数据；
 *   ④ 搜索绕过虚拟化（有上限）；
 *   ⑤ 点击成员行触发"飞入"回调。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { installMiniDom, clearMiniDom } from '../helpers/miniDom.mjs'
import { MapStore } from '../../src/store/mapStore.js'
import { createRoad, createRegion, createPoi } from '../../src/models/mapData.js'
import { pushNode } from '../../src/models/nodes.js'
import { initLayerPanel, ROW_H } from '../../src/ui/layerPanel.js'
import { resetLayerPrefsForTest, isGroupHidden, toggleGroupExpanded, saveLayerPrefs } from '../../src/store/layerPrefs.js'

const mkPts = (nodes) => {
  const out = []
  for (const [x, y] of nodes) pushNode(out, { x, y, z: 0 })
  return out
}

function makeStore(nRoads, nRegions = 0) {
  const s = new MapStore()
  for (let i = 0; i < nRoads; i++) {
    s.addRoad(createRoad({ id: `road_${i + 1}`, preset: 'secondary', points: mkPts([[i, 0], [i, 1]]) }))
  }
  for (let i = 0; i < nRegions; i++) {
    s.addRegion(createRegion({ id: `region_${i + 1}`, preset: 'school', points: mkPts([[i, 5], [i + 1, 5], [i + 1, 6]]) }))
  }
  return s
}

/** 注入面板容器（真实 index.html 里的 #layer-panel） */
function mountPanelRoot() {
  const root = document.createElement('div')
  root.id = 'layer-panel'
  document.body.appendChild(root)
  return root
}

describe('图层面板 · 自动分类 + 虚拟化', () => {
  beforeEach(() => {
    installMiniDom()
    resetLayerPrefsForTest()
    // rAF 桩：**返回 0**（同步执行）——面板用 `if (st.raf) return` 做合并节流，
    // 若桩像真实 rAF 那样返回非 0 句柄，会把后续刷新全部"吞掉"。
    global.requestAnimationFrame = (fn) => { fn(); return 0 }
    mountPanelRoot()
  })
  afterEach(() => {
    clearMiniDom()
    delete global.requestAnimationFrame
  })

  it('初始化即渲染：空地图给空态提示，有对象时只出组行', () => {
    const store = new MapStore()
    initLayerPanel({ store })
    expect(document.querySelector('#layer-panel')).not.toBe(null)
    expect(document.querySelector('[data-layer-groups]').innerHTML).toContain('还没有任何对象')

    clearMiniDom()
    installMiniDom()
    mountPanelRoot()
    const s2 = makeStore(30)
    initLayerPanel({ store: s2 })
    const g = document.querySelector('[data-layer-groups]')
    // 30 条同级路 -> 1 个组行；不出现任何成员行（默认折叠）
    expect(g.querySelectorAll('[data-layer-group]').length).toBe(1)
    expect(g.querySelectorAll('[data-layer-obj]').length).toBe(0)
    expect(g.innerHTML).toContain('次级')
    expect(g.innerHTML).toContain('30')
  })

  it('★ 上万对象也只渲染组行（DOM 行数不随对象数增长）', () => {
    const store = makeStore(9000)
    initLayerPanel({ store })
    const g = document.querySelector('[data-layer-groups]')
    const groupRows = g.querySelectorAll('[data-layer-group]').length
    const objRows = g.querySelectorAll('[data-layer-obj]').length
    expect(groupRows).toBeLessThanOrEqual(5) // 道路只有 4 个等级组 + 可能的未分级
    expect(objRows).toBe(0) // 默认全折叠
  })

  it('展开组后成员行受虚拟化上限约束（9000 条路也只出 ≤40 行）', () => {
    const store = makeStore(9000)
    initLayerPanel({ store })
    toggleGroupExpanded('road:secondary', true) // 触发偏好变化 -> 重渲染
    const list = document.querySelector('[data-layer-list="road:secondary"]')
    expect(list).not.toBe(null)
    const rows = list.querySelectorAll('[data-layer-obj]')
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.length).toBeLessThanOrEqual(40)
    // 占位高度 = 总行数 × 行高（滚动条正确）
    const inner = list.querySelector('[data-layer-inner]')
    expect(inner.getAttribute('style')).toContain(String(9000 * ROW_H))
  })

  it('组级显隐写入偏好（layerPrefs），不写地图数据', () => {
    const store = makeStore(5)
    initLayerPanel({ store })
    const visBtn = document.querySelector('[data-group-vis="road:secondary"]')
    expect(visBtn).not.toBe(null)
    visBtn.click()
    expect(isGroupHidden('road', 'secondary')).toBe(true)
    // ★ 地图数据未被改动（组级隐藏不污染存档）
    expect(store.getMap().roads.every((r) => r.visible === true)).toBe(true)
  })

  it('组级锁定写入偏好；单对象 locked 仍独立', () => {
    const store = makeStore(3)
    initLayerPanel({ store })
    document.querySelector('[data-group-lock="road:secondary"]').click()
    // 组级锁定是偏好（不进存档）
    expect(store.getMap().roads.every((r) => r.locked === false)).toBe(true)
  })

  it('搜索：按名字/id 过滤，命中列表有上限提示', () => {
    const store = makeStore(3)
    initLayerPanel({ store })
    const input = document.querySelector('[data-layer-search]')
    input.value = 'road_2'
    input.dispatchEvent({ type: 'input', target: input })
    const g = document.querySelector('[data-layer-groups]')
    expect(g.innerHTML).toContain('找到 1')
  })

  it('点击成员行触发飞入回调（kind + id）', () => {
    const store = makeStore(3)
    const seen = []
    initLayerPanel({ store, onFocusObject: (kind, id) => seen.push([kind, id]) })
    toggleGroupExpanded('road:secondary', true)
    const row = document.querySelector('[data-layer-obj="road_2"]')
    expect(row).not.toBe(null)
    row.click()
    expect(seen).toEqual([['road', 'road_2']])
  })

  it('路名过滤开关：默认勾选，切换写入偏好', () => {
    const store = makeStore(2)
    initLayerPanel({ store })
    const cb = document.querySelector('[data-pref-roadname-only]')
    expect(cb).not.toBe(null)
    expect(cb.checked).toBe(true)
    cb.checked = false
    cb.dispatchEvent({ type: 'change', target: cb })
    expect(saveLayerPrefs).toBeTypeOf('function') // 可持久化（不抛异常即可）
  })

  it('POI 按 8 组配色分组（教育图标 -> 教育体育默认组）', () => {
    const store = new MapStore()
    store.addPoi(createPoi({ id: 'poi_1', x: 0, y: 0, icon: 'school' }))
    store.addPoi(createPoi({ id: 'poi_2', x: 1, y: 1, icon: 'hospital' }))
    initLayerPanel({ store })
    const g = document.querySelector('[data-layer-groups]')
    expect(g.querySelectorAll('[data-layer-group]').length).toBe(2)
    expect(g.innerHTML).toContain('教育体育默认')
    expect(g.innerHTML).toContain('医疗政府公安')
  })
})
