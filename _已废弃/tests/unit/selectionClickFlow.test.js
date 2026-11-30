/**
 * 选中高亮的**完整点击链路**回归（第 22 步）
 *
 * 用真实 Renderer + 真实 RailRenderer/PoiRenderer/RoadRenderer/RegionRenderer +
 * 真实 SelectTool，模拟容器上的 pointerdown/pointerup，断言"点一下之后画面上真的变强调色"。
 *
 * 这是用户最直接的抱怨（"铁路 POI 都没高亮，我都不知道选的是哪个"）对应的那条链路：
 *   容器 pointerdown -> getActiveTool()==='select' -> _hitTest -> selectRail/selectPoi
 *   -> railRenderer/poiRenderer.setHighlight -> fabric 对象 stroke 改变。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { installDomStubs, clearDomStubs } from '../helpers/domStubs.mjs'
import { Camera, BASE_SCALE } from '../../src/core/Camera.js'
import { Renderer } from '../../src/core/Renderer.js'
import { MapStore } from '../../src/store/mapStore.js'
import { createRail, createPoi, createRegion } from '../../src/models/mapData.js'
import { pushNode } from '../../src/models/nodes.js'

const ACCENT = '#1a73e8'

vi.mock('../../src/ui/toolbar.js', () => ({
  getActiveTool: () => 'select',
  getActiveRegionType: () => 'land',
  getActiveStyleId: () => 'preset:secondary',
  getActiveRailPresetId: () => 'rail',
  getActivePoiIconId: () => 'default',
  // 选择过滤（选择工具按类别过滤命中）：全开
  getSelectionFilter: () => ({ road: true, rail: true, poi: true, region: true, text: true }),
}))
vi.mock('../../src/ui/statusbar.js', () => ({ updateStatus: () => {} }))

const mkPts = (pts) => {
  const out = []
  for (const [x, y] of pts) pushNode(out, { x, y, z: 0 })
  return out
}

function objsOf(renderer, worldId) {
  const out = []
  for (const obj of renderer.canvas.getObjects()) {
    if (obj.data && obj.data.worldId === worldId) out.push(obj)
  }
  return out
}

/** 带事件分发能力的容器 */
function makeContainer() {
  const c = document.createElement('div')
  c.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1000, bottom: 700, width: 1000, height: 700 })
  c.clientWidth = 1000
  c.clientHeight = 700
  c.setPointerCapture = () => {}
  c.releasePointerCapture = () => {}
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

describe('选中高亮：真实点击链路（SelectTool -> 渲染器 -> fabric 对象）', () => {
  let container, camera, renderer, store, railRenderer, poiRenderer, regionRenderer, roadRenderer, tool

  beforeEach(async () => {
    installDomStubs()
    const { RailRenderer } = await import('../../src/core/RailRenderer.js')
    const { PoiRenderer } = await import('../../src/core/PoiRenderer.js')
    const { RegionRenderer } = await import('../../src/core/RegionRenderer.js')
    const { RoadRenderer } = await import('../../src/core/RoadRenderer.js')
    const { SelectTool } = await import('../../src/tools/SelectTool.js')

    container = makeContainer()
    // 世界原点放在视口中心：offset = 500,350，base = 0,0，scale = 1000
    camera = new Camera({ scale: BASE_SCALE, offsetX: 500, offsetY: 350, baseX: 0, baseY: 0 })
    renderer = new Renderer(container, camera)
    renderer.resize(1000, 700)
    store = new MapStore()
    railRenderer = new RailRenderer(renderer, camera)
    poiRenderer = new PoiRenderer(renderer, camera, { getPoiIcons: () => [] })
    regionRenderer = new RegionRenderer(renderer, camera)
    roadRenderer = new RoadRenderer(renderer, camera)
    tool = new SelectTool({
      container,
      camera,
      store,
      roadRenderer,
      regionRenderer,
      railRenderer,
      poiRenderer,
      labelRenderer: { setHighlight: () => {}, sync: () => {}, moveText: () => {} },
      renderer,
      onSelect: () => {},
    })
  })

  afterEach(() => {
    clearDomStubs()
  })

  const click = (wx, wy) => {
    // 世界 -> 屏幕
    const s = camera.worldToScreen(wx, wy)
    const ev = {
      type: 'pointerdown',
      button: 0,
      clientX: s.x,
      clientY: s.y,
      pointerId: 1,
      shiftKey: false,
      altKey: false,
      target: container,
      bubbles: true,
      preventDefault() {},
      stopPropagation() {},
    }
    container.dispatchEvent(ev)
    container.dispatchEvent({ ...ev, type: 'pointerup' })
  }

  it('★ 点地铁 -> 线变强调色（整条）', () => {
    store.setMap({
      version: 1,
      crs: { type: 'local', scale: 1 },
      background: 'transparent',
      roads: [],
      regions: [],
      rails: [
        createRail({ id: 'rail_m', preset: 'metro', width: 3, fill: '#4A5F70', points: mkPts([[0, 0], [0.4, 0]]) }),
      ],
      pois: [],
      texts: [],
      styles: [],
      basemaps: [],
      poiIcons: [],
    })
    railRenderer.sync(store.getMap().rails)
    expect(objsOf(renderer, 'rail_m').map((o) => o.stroke)).not.toContain(ACCENT)

    click(0.2, 0) // 点在线段上
    expect(tool.railSel?.id).toBe('rail_m')
    const strokes = objsOf(renderer, 'rail_m').map((o) => o.stroke)
    expect(strokes.length).toBeGreaterThan(0)
    expect(strokes.every((s) => s === ACCENT)).toBe(true)
  })

  it('★ 点铁路 -> 线变强调色', () => {
    store.setMap({
      version: 1,
      crs: { type: 'local', scale: 1 },
      background: 'transparent',
      roads: [],
      regions: [],
      rails: [
        createRail({ id: 'rail_r', preset: 'rail', width: 6, stroke: '#111111', points: mkPts([[0, 0], [0.4, 0]]) }),
      ],
      pois: [],
      texts: [],
      styles: [],
      basemaps: [],
      poiIcons: [],
    })
    railRenderer.sync(store.getMap().rails)
    click(0.2, 0)
    expect(tool.railSel?.id).toBe('rail_r')
    expect(objsOf(renderer, 'rail_r').map((o) => o.stroke)).toContain(ACCENT)
  })

  it('★ 点 POI -> 水滴出现强调描边 + 出现选中光圈', () => {
    store.setMap({
      version: 1,
      crs: { type: 'local', scale: 1 },
      background: 'transparent',
      roads: [],
      regions: [],
      rails: [],
      pois: [createPoi({ id: 'poi_1', icon: 'school', x: 0, y: 0, label: '一中' })],
      texts: [],
      styles: [],
      basemaps: [],
      poiIcons: [],
    })
    poiRenderer.sync(store.getMap().pois)
    expect(objsOf(renderer, 'poi_1:ring').length).toBe(0)

    click(0, 0) // 水滴尖端 = 锚点
    expect(tool.poiSel?.id).toBe('poi_1')
    const pins = objsOf(renderer, 'poi_1').filter((o) => o.type === 'path')
    expect(pins.some((p) => p.stroke === ACCENT)).toBe(true)
    expect(objsOf(renderer, 'poi_1:ring').length).toBe(1)
  })

  it('★ 点区域 -> 整块变强调色（对照：区域一直是好的）', () => {
    store.setMap({
      version: 1,
      crs: { type: 'local', scale: 1 },
      background: 'transparent',
      roads: [],
      regions: [
        createRegion({ id: 'reg_1', preset: 'land', type: 'land', points: mkPts([[0, 0], [0.4, 0], [0.4, 0.3], [0, 0.3]]) }),
      ],
      rails: [],
      pois: [],
      texts: [],
      styles: [],
      basemaps: [],
      poiIcons: [],
    })
    regionRenderer.sync(store.getMap().regions)
    click(0.2, 0.15)
    expect(tool.regionSel?.id).toBe('reg_1')
    expect(objsOf(renderer, 'reg_1').map((o) => o.stroke)).toContain(ACCENT)
  })
})
