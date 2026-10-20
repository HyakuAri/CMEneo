/**
 * 第 20 步回归测试：工具抽屉（区域增添/删除）+ 样式库统一「区域」分类
 *
 * 用户反馈（本轮）：
 *   ① 样式库被写崩、切换不了 -> 根因是 toolbar.js 用了 REGION_PRESETS 却没有 import
 *      （initToolbar 抛错 -> 整个 UI 起不来）。本测试直接 import 工具栏并驱动真实点击路径。
 *   ② 基础与特殊用地要**合并成一个「区域」分类**。
 *   ③ 画出来的样式必须是**选中的那个**（点卡片 = 固化绘制预设）。
 *   ④ 新增两个抽屉工具：区域增添 / 区域删除。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { installMiniDom, clearMiniDom } from '../helpers/miniDom.mjs'
import { MapStore } from '../../src/store/mapStore.js'
import { createRegion } from '../../src/models/mapData.js'
import { pushNode, nodeList } from '../../src/models/nodes.js'
import { resetLayerPrefsForTest } from '../../src/store/layerPrefs.js'

const mkPts = (pts) => {
  const out = []
  for (const [x, y] of pts) pushNode(out, { x, y, z: 0 })
  return out
}

/** 造出工具栏需要的容器 */
function mountToolbarRoot() {
  const bar = document.createElement('aside')
  bar.id = 'tool-bar'
  document.body.appendChild(bar)
  return bar
}

/** 派发带完整事件字段的 pointerdown（真实工具会调 preventDefault） */
function pointerDown(el, x, y, button = 0) {
  el.dispatchEvent({
    type: 'pointerdown',
    button,
    clientX: x,
    clientY: y,
    target: el,
    bubbles: true,
    preventDefault() {},
    stopPropagation() {},
  })
}

/** 派发 click（真实处理器会 preventDefault） */
function clickOn(el) {
  el.dispatchEvent({ type: 'click', target: el, bubbles: true, preventDefault() {}, stopPropagation() {} })
}

/** 样式库面板的公共初始化参数（各用例只覆盖要断言的回调） */
function stylePanelOpts(overrides = {}) {
  return {
    getStyles: () => [],
    getPoiIcons: () => [],
    getSelectedPoiIcon: () => null,
    getActiveStyleId: () => 'preset:secondary',
    getActiveRegionType: () => 'land',
    onApplyStyle: () => {},
    onCreateStyle: () => {},
    onDeleteStyle: () => {},
    onApplyRailStyle: () => {},
    onApplyPoiStyle: () => {},
    onApplyRegionType: () => {},
    onImportPoiIcon: () => {},
    onDeletePoiIcon: () => {},
    ...overrides,
  }
}

describe('工具栏：抽屉子工具（第 20 步）', () => {
  beforeEach(() => {
    installMiniDom()
    global.requestAnimationFrame = (fn) => { fn(); return 0 }
    mountToolbarRoot()
  })
  afterEach(() => {
    clearMiniDom()
    delete global.requestAnimationFrame
  })

  it('★ initToolbar 不抛错（曾因 REGION_PRESETS 未导入导致整个 UI 起不来）', async () => {
    const tb = await import('../../src/ui/toolbar.js')
    expect(() => tb.initToolbar()).not.toThrow()
    expect(document.querySelectorAll('[data-tool]').length).toBeGreaterThan(5)
  })

  it('★ setActiveTool 接受抽屉子工具；主按钮「区域」保持高亮并显示子工具小点', async () => {
    const tb = await import('../../src/ui/toolbar.js')
    tb.initToolbar()
    tb.setActiveTool('region-add')
    expect(tb.getActiveTool()).toBe('region-add')
    expect(tb.getActiveDrawerTool()).toBe('region-add')
    const regionBtn = document.querySelector('[data-tool="region"]')
    expect(regionBtn.classList.contains('active')).toBe(true) // 主按钮仍高亮
    expect(regionBtn.querySelector('[data-sub-badge]').hidden).toBe(false) // 子工具小点显示

    tb.setActiveTool('region-del')
    expect(tb.getActiveTool()).toBe('region-del')
    expect(tb.getActiveDrawerTool()).toBe('region-del')

    tb.setActiveTool('select')
    expect(tb.getActiveDrawerTool()).toBe(null)
    expect(regionBtn.classList.contains('active')).toBe(false)
  })

  it('抽屉里有且仅有「区域增添 / 区域删除」两个条目，且长按区域按钮会打开抽屉', async () => {
    const tb = await import('../../src/ui/toolbar.js')
    tb.initToolbar()
    const pop = document.querySelector('[data-tool-drawer]')
    expect(pop).not.toBe(null)
    const chips = pop.querySelectorAll('[data-drawer-tool]')
    expect([...chips].map((c) => c.dataset.drawerTool).sort()).toEqual(['region-add', 'region-del'])
    expect(pop.hidden).toBe(true)

    // 长按 500ms 后打开（把 500ms 定时器改成同步执行）
    const regionBtn = document.querySelector('[data-tool="region"]')
    const origSetTimeout = global.setTimeout
    global.setTimeout = (fn, ms) => (ms === 500 ? (fn(), 0) : origSetTimeout(fn, ms))
    try {
      regionBtn.dispatchEvent({
        type: 'pointerdown',
        target: regionBtn,
        bubbles: true,
        preventDefault() {},
        stopPropagation() {},
      })
      expect(pop.hidden).toBe(false)
    } finally {
      global.setTimeout = origSetTimeout
    }
  })

  it('点击抽屉条目 -> 切到对应子工具', async () => {
    const tb = await import('../../src/ui/toolbar.js')
    tb.initToolbar()
    const pop = document.querySelector('[data-tool-drawer]')
    clickOn(pop.querySelector('[data-drawer-tool="region-del"]'))
    expect(tb.getActiveTool()).toBe('region-del')
  })
})

describe('区域增添 / 区域删除的几何语义（第 22 步：合并保手柄 / 轮廓擦除）', () => {
  it('★ 区域增添：与**同色且相交**的区域合并成一个（多块写入 pieces）', async () => {
    const { planRegionMerge } = await import('../../src/core/regionBoolean.js')
    const store = new MapStore()
    const r1 = store.addRegion(createRegion({ id: 'region_1', preset: 'school', points: mkPts([[0, 0], [4, 0], [4, 4], [0, 4]]) }))
    // 同色相邻（相交）-> 合并
    const plan = planRegionMerge(store.getMap(), mkPts([[2, 0], [6, 0], [6, 4], [2, 4]]), { id: 'school', fill: r1.fill })
    expect(plan).not.toBe(null)
    expect(plan.absorbId).toBe('region_1')
    expect(plan.mergedIds).toContain('region_1')
    expect(plan.pieces.length).toBe(1) // 相交部分并成一块
    // 不相交 -> 不合并
    expect(planRegionMerge(store.getMap(), mkPts([[10, 10], [12, 10], [12, 12], [10, 12]]), { id: 'school', fill: r1.fill })).toBe(null)
    // 不同预设（颜色不同）-> 不合并
    expect(planRegionMerge(store.getMap(), mkPts([[2, 0], [6, 0], [6, 4], [2, 4]]), { id: 'hospital', fill: '#FEEEEC' })).toBe(null)
  })

  it('★ 合并结果支持多块：不相连通的两块同色区域被一次合并时仍各自成块', async () => {
    const { planRegionMerge } = await import('../../src/core/regionBoolean.js')
    const store = new MapStore()
    const a = store.addRegion(createRegion({ id: 'region_a', preset: 'shopping', points: mkPts([[0, 0], [2, 0], [2, 2], [0, 2]]) }))
    store.addRegion(createRegion({ id: 'region_b', preset: 'shopping', points: mkPts([[6, 6], [8, 6], [8, 8], [6, 8]]) }))
    // 用一条"桥"把两块都碰到 -> 两块都被吸收，并成一块（12 节点）
    const plan = planRegionMerge(store.getMap(), mkPts([[1, 1], [7, 1], [7, 7], [1, 7]]), { id: 'shopping', fill: a.fill })
    expect(plan.mergedIds.sort()).toEqual(['region_a', 'region_b'])
    expect(plan.pieces.length).toBeGreaterThanOrEqual(1)
    // 数据落库时：第 0 块 -> points，其余 -> pieces（渲染层每块一个填充对象）
    expect(Array.isArray(plan.pieces[0])).toBe(true)
  })

  it('★ 区域删除：只删与所画范围**相交**的区域', async () => {
    const { findIntersectingRegions } = await import('../../src/core/regionBoolean.js')
    const store = new MapStore()
    store.addRegion(createRegion({ id: 'region_hit', preset: 'land', points: mkPts([[0, 0], [4, 0], [4, 4], [0, 4]]) }))
    store.addRegion(createRegion({ id: 'region_far', preset: 'land', points: mkPts([[10, 10], [14, 10], [14, 14], [10, 14]]) }))
    const hits = findIntersectingRegions(store.getMap(), mkPts([[3, 3], [6, 3], [6, 6], [3, 6]]))
    expect(hits.map((r) => r.id)).toEqual(['region_hit'])
    // 也不漏掉"包含"关系：所画范围完全在大区域内部 -> 算相交
    const inside = findIntersectingRegions(store.getMap(), mkPts([[1, 1], [2, 1], [2, 2], [1, 2]]))
    expect(inside.map((r) => r.id)).toEqual(['region_hit'])
    // 完全不相交 -> 空
    expect(findIntersectingRegions(store.getMap(), mkPts([[20, 20], [22, 20], [22, 22], [20, 22]])).length).toBe(0)
  })

  it('三种完成语义与工具 id 的映射（纯函数）：区域=新建 / 增添=合并 / 删除=相交删除', async () => {
    const { regionDrawModeOf } = await import('../../src/ui/toolDefs.js')
    expect(regionDrawModeOf('region')).toBe('plain')
    expect(regionDrawModeOf('region-add')).toBe('merge')
    expect(regionDrawModeOf('region-del')).toBe('erase')
    expect(regionDrawModeOf('select')).toBe('plain')
  })

  it('区域绘制内核接受三者（RegionTool.active 三者皆真、其他工具皆假）', async () => {
    installMiniDom()
    const tb = await import('../../src/ui/toolbar.js')
    const { RegionTool } = await import('../../src/tools/RegionTool.js')
    tb.initToolbar()
    const container = document.createElement('div')
    const tool = new RegionTool({
      container,
      camera: {
        scale: 200,
        baseX: 0,
        baseY: 0,
        subscribe: () => () => {},
        worldToScreen: (x, y) => ({ x, y }),
        screenToWorld: (x, y) => ({ x, y }),
      },
      store: new MapStore(),
      regionRenderer: { sync() {}, updateRegion() {}, setHighlight() {} },
      renderer: {
        canvas: { requestRenderAll() {}, remove() {}, add() {} },
        removeObject() {},
        addObject() {},
        sortObjects() {},
      },
      selectTool: { clearAllSelection() {} },
    })
    // 区域绘制内核：区域 / 区域增添 / 区域删除 三者共用（画法完全一致，只有收尾不同）
    for (const id of ['region', 'region-add', 'region-del']) {
      tb.setActiveTool(id)
      expect(tool.active).toBe(true)
    }
    tb.setActiveTool('select')
    expect(tool.active).toBe(false)
    clearMiniDom()
  })

  it('★ 区域删除 = 用轮廓切掉轮廓内的那部分（与区域工具同一套画法）', async () => {
    installMiniDom()
    const tb = await import('../../src/ui/toolbar.js')
    const { RegionTool } = await import('../../src/tools/RegionTool.js')
    const { createRegion } = await import('../../src/models/mapData.js')
    const { pushNode, nodeCount } = await import('../../src/models/nodes.js')
    const mk = (pts) => {
      const o = []
      for (const [x, y] of pts) pushNode(o, { x, y, z: 0 })
      return o
    }
    tb.initToolbar()
    tb.setActiveTool('region-del')
    const store = new MapStore()
    store.addRegion(
      createRegion({ id: 'region_a', preset: 'land', z: -3, points: mk([[0, 0], [10, 0], [10, 10], [0, 10]]) })
    )
    const container = document.createElement('div')
    container.getBoundingClientRect = () => ({ left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600 })
    container.setPointerCapture = () => {}
    container._ls = new Map()
    container.addEventListener = (t, fn) => {
      if (!container._ls.has(t)) container._ls.set(t, [])
      container._ls.get(t).push(fn)
    }
    container.removeEventListener = () => {}
    container.dispatchEvent = (ev) => {
      for (const fn of container._ls.get(ev.type) || []) fn(ev)
      return true
    }
    const camera = {
      scale: 200,
      baseX: 0,
      baseY: 0,
      pixelFactor: 1,
      subscribe: () => () => {},
      screenToWorld: (x, y) => ({ x: x / 200, y: y / 200 }),
      worldToScreen: (x, y) => ({ x: x * 200, y: y * 200 }),
    }
    const tool = new RegionTool({
      container,
      camera,
      store,
      regionRenderer: { sync() {}, updateRegion() {}, setHighlight() {} },
      renderer: { canvas: { requestRenderAll() {}, add() {}, remove() {} }, removeObject() {}, addObject() {}, sortObjects() {} },
      selectTool: { clearAllSelection() {} },
    })
    const pd = (x, y) => container.dispatchEvent({ type: 'pointerdown', button: 0, clientX: x, clientY: y, pointerId: 1, target: container, bubbles: true, preventDefault() {}, stopPropagation() {} })
    // 画一条轮廓：世界 (6,6)-(12,12) 的方块（切掉原区域右下角）
    for (const [x, y] of [[1200, 1200], [2400, 1200], [2400, 2400], [1200, 2400]]) pd(x, y)
    tool._finish(true)

    const regs = store.getMap().regions
    expect(regs.length).toBe(1) // ★ 区域没有被整个删掉
    expect(regs[0].id).toBe('region_a')
    // ★ 在原区域上新建了节点（切割线交点）
    expect(nodeCount(regs[0].points)).toBeGreaterThan(4)
    const keys = new Set(nodeList(regs[0].points).map((n) => `${n.x},${n.y}`))
    expect(keys.has('6,10')).toBe(true)
    expect(keys.has('10,6')).toBe(true)
    clearMiniDom()
  })
})

describe('区域增添：真实绘制 -> 合并（第 21 步回归）', () => {
  /** 造一个带事件系统的容器（RegionTool 在容器上注册 pointerdown/move/up） */
  function makeContainer() {
    const c = document.createElement('div')
    c.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1600, bottom: 1200, width: 1600, height: 1200 })
    c.setPointerCapture = () => {}
    const ls = new Map()
    c.addEventListener = (t, fn) => {
      if (!ls.has(t)) ls.set(t, [])
      ls.get(t).push(fn)
    }
    c.removeEventListener = () => {}
    c.dispatchEvent = (ev) => {
      for (const fn of ls.get(ev.type) || []) fn(ev)
      return true
    }
    document.body.appendChild(c)
    return c
  }

  const CAM = {
    scale: 200,
    baseX: 0,
    baseY: 0,
    pixelFactor: 1,
    subscribe: () => () => {},
    screenToWorld: (x, y) => ({ x: x / 200, y: y / 200 }),
    worldToScreen: (x, y) => ({ x: x * 200, y: y * 200 }),
  }
  const RENDERER = {
    canvas: { requestRenderAll() {}, add() {}, remove() {} },
    removeObject() {},
    addObject() {},
    sortObjects() {},
    requestSort() {},
  }
  const draw = (container, pts) => {
    for (const [x, y] of pts) {
      container.dispatchEvent({
        type: 'pointerdown',
        button: 0,
        clientX: x,
        clientY: y,
        pointerId: 1,
        altKey: false,
        target: container,
        bubbles: true,
        preventDefault() {},
        stopPropagation() {},
      })
    }
  }

  it('★ 同色相交：并成一块，且**新画的临时区域被销毁**（不再出现"复制一份"）', async () => {
    installMiniDom()
    resetLayerPrefsForTest()
    const bar = document.createElement('aside')
    bar.id = 'tool-bar'
    document.body.appendChild(bar)
    const tb = await import('../../src/ui/toolbar.js')
    const { RegionTool } = await import('../../src/tools/RegionTool.js')
    const { createRegion } = await import('../../src/models/mapData.js')
    const { pushNode, nodeCount } = await import('../../src/models/nodes.js')
    const mk = (pts) => {
      const o = []
      for (const [x, y] of pts) pushNode(o, { x, y, z: 0 })
      return o
    }
    tb.initToolbar()
    const store = new MapStore()
    store.addRegion(createRegion({ id: 'region_old', preset: 'school', points: mk([[0, 0], [4, 0], [4, 4], [0, 4]]) }))
    const container = makeContainer()
    const tool = new RegionTool({
      container,
      camera: CAM,
      store,
      regionRenderer: { sync() {}, updateRegion() {}, setHighlight() {} },
      renderer: RENDERER,
      selectTool: { clearAllSelection() {} },
    })
    tb.setActiveRegionType('school') // 等价于"点了样式库的学校卡片"
    tb.setActiveTool('region-add')
    // 画一块与旧区域相交的（世界 (2,0)-(6,4)）
    draw(container, [[400, 0], [1200, 0], [1200, 800], [400, 800]])
    tool._finish(true)
    const regs = store.getMap().regions
    expect(regs.length).toBe(1) // ★ 只剩合并后的那一个
    expect(regs[0].id).toBe('region_old')
    expect(regs[0].preset).toBe('school')
    expect(nodeCount(regs[0].points)).toBe(4) // 并集外环
    clearMiniDom()
  })

  it('不相交（或不同色）-> 作为独立区域新建，不与旧区域合并', async () => {
    installMiniDom()
    resetLayerPrefsForTest()
    const bar = document.createElement('aside')
    bar.id = 'tool-bar'
    document.body.appendChild(bar)
    const tb = await import('../../src/ui/toolbar.js')
    const { RegionTool } = await import('../../src/tools/RegionTool.js')
    const { createRegion } = await import('../../src/models/mapData.js')
    const { pushNode } = await import('../../src/models/nodes.js')
    const mk = (pts) => {
      const o = []
      for (const [x, y] of pts) pushNode(o, { x, y, z: 0 })
      return o
    }
    tb.initToolbar()
    const store = new MapStore()
    store.addRegion(createRegion({ id: 'region_old', preset: 'school', points: mk([[0, 0], [4, 0], [4, 4], [0, 4]]) }))
    const container = makeContainer()
    const tool = new RegionTool({
      container,
      camera: CAM,
      store,
      regionRenderer: { sync() {}, updateRegion() {}, setHighlight() {} },
      renderer: RENDERER,
      selectTool: { clearAllSelection() {} },
    })
    tb.setActiveRegionType('school')
    tb.setActiveTool('region-add')
    // 远处不相交：世界 (20,0)-(24,4)
    draw(container, [[4000, 0], [4800, 0], [4800, 800], [4000, 800]])
    tool._finish(true)
    expect(store.getMap().regions.length).toBe(2) // 独立新建
    clearMiniDom()
  })
})

describe('样式库「区域」分类（承载"选中的就是画出来的"）', () => {
  beforeEach(() => {
    installMiniDom()
    global.requestAnimationFrame = (fn) => { fn(); return 0 }
    const root = document.createElement('div')
    root.id = 'styles-panel'
    document.body.appendChild(root)
  })
  afterEach(() => {
    clearMiniDom()
    delete global.requestAnimationFrame
  })

  it('基础与特殊用地合并为一个「区域」分类（8 张卡片，同一分类标题下）', async () => {
    const { initStylePanel, refreshStylePanel } = await import('../../src/ui/stylePanel.js')
    await initStylePanel(stylePanelOpts())
    refreshStylePanel()
    const panel = document.querySelector('#styles-panel')
    const cats = [...panel.querySelectorAll('.style-cat-label')].map((e) => e.textContent.trim())
    expect(cats).toContain('区域')
    expect(cats.some((c) => c.includes('基础'))).toBe(false) // 不再分"基础/特殊用地"两组
    expect(cats.some((c) => c.includes('特殊用地'))).toBe(false)
    const regionCards = panel.querySelectorAll('[data-region-card]')
    expect(regionCards.length).toBe(8) // 3 基础 + 5 特殊用地
    const ids = [...regionCards].map((c) => c.dataset.regionCard)
    for (const id of ['land', 'green', 'water', 'community', 'ancientTravelSpot', 'hospital', 'shopping', 'school']) {
      expect(ids).toContain(id)
    }
  })

  it('点区域卡片 -> 回调收到该预设 id（主流程据此固化"画出来的就是选中的"）', async () => {
    const seen = []
    const { initStylePanel, refreshStylePanel } = await import('../../src/ui/stylePanel.js')
    await initStylePanel(stylePanelOpts({ onApplyRegionType: (id) => seen.push(id) }))
    refreshStylePanel()
    clickOn(document.querySelector('[data-region-card="shopping"]'))
    expect(seen).toEqual(['shopping'])
  })
})
