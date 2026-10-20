/**
 * 选中高亮真渲染回归（用户反馈：铁路/POI 选中后"没有高亮、不知道选的是哪个"）
 *
 * 关键：这里用 **真实 Renderer（fabric.Canvas）+ 真实 RailRenderer/PoiRenderer/RoadRenderer**，
 * 不用假渲染器 —— 之前的假渲染器探针掩盖了真实路径上的缺陷，
 * "测试全绿但用户屏幕上没变化"。
 * 判定方式：选中后直接读 fabric 对象的 stroke（真实渲染读取的属性）。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { installDomStubs, clearDomStubs } from '../helpers/domStubs.mjs'
import { Camera, BASE_SCALE } from '../../src/core/Camera.js'
import { Renderer } from '../../src/core/Renderer.js'
import { MapStore } from '../../src/store/mapStore.js'
import { createRail, createPoi, createRoad, createRegion } from '../../src/models/mapData.js'
import { pushNode } from '../../src/models/nodes.js'

const ACCENT = '#1a73e8'

const mkRail = (id, preset, pts) => {
  const points = []
  for (const [x, y] of pts) pushNode(points, { x, y, z: 0 })
  return createRail({ id, preset, points })
}

/** 收集某 worldId 的全部 fabric 对象 */
function objsOf(renderer, worldId) {
  const out = []
  for (const obj of renderer.canvas.getObjects()) {
    if (obj.data && obj.data.worldId === worldId) out.push(obj)
  }
  return out
}

describe('选中高亮（真实 Renderer + 真实渲染器）', () => {
  let container, camera, renderer, store, railRenderer, poiRenderer, roadRenderer

  beforeEach(async () => {
    installDomStubs()
    const { RailRenderer } = await import('../../src/core/RailRenderer.js')
    const { PoiRenderer } = await import('../../src/core/PoiRenderer.js')
    const { RoadRenderer } = await import('../../src/core/RoadRenderer.js')
    container = document.createElement('div')
    container.clientWidth = 1000
    container.clientHeight = 700
    document.body.appendChild(container)
    camera = new Camera({ scale: BASE_SCALE, offsetX: 500, offsetY: 350, baseX: 0, baseY: 0 })
    renderer = new Renderer(container, camera)
    renderer.resize(1000, 700)
    store = new MapStore()
    railRenderer = new RailRenderer(renderer, camera)
    poiRenderer = new PoiRenderer(renderer, camera, { getPoiIcons: () => [] })
    roadRenderer = new RoadRenderer(renderer, camera)
  })

  afterEach(() => {
    clearDomStubs()
  })

  it('地铁（单层 rank1）选中后 stroke 变强调色', () => {
    const metro = mkRail('rail_m', 'metro', [[0, 0], [2, 0], [4, 0]])
    railRenderer.sync([metro])
    const before = objsOf(renderer, 'rail_m').map((o) => o.stroke)
    expect(before.length).toBeGreaterThan(0)
    expect(before.every((s) => s !== ACCENT)).toBe(true)

    railRenderer.setHighlight('rail_m')
    const after = objsOf(renderer, 'rail_m').map((o) => o.stroke)
    expect(after).toContain(ACCENT)
  })

  it('铁路（双层）选中后 stroke 变强调色', () => {
    const rail = mkRail('rail_r', 'rail', [[0, 0], [2, 0], [4, 0]])
    railRenderer.sync([rail])
    expect(objsOf(renderer, 'rail_r').map((o) => o.stroke)).toEqual(
      expect.arrayContaining(['#111111', '#ffffff'])
    )
    railRenderer.setHighlight('rail_r')
    const strokes = objsOf(renderer, 'rail_r').map((o) => o.stroke)
    expect(strokes).toContain(ACCENT)
  })

  it('航线（单层虚线）选中后 stroke 变强调色', () => {
    const air = mkRail('rail_a', 'air', [[0, 0], [2, 0], [4, 0]])
    railRenderer.sync([air])
    railRenderer.setHighlight('rail_a')
    const strokes = objsOf(renderer, 'rail_a').map((o) => o.stroke)
    expect(strokes).toContain(ACCENT)
  })

  it('POI 选中后水滴出现强调描边 + 注册选中光圈', () => {
    const poi = createPoi({ id: 'poi_1', icon: 'school', x: 0, y: 0, label: '一中' })
    poiRenderer.sync([poi])
    const pins = objsOf(renderer, 'poi_1').filter((o) => o.type === 'path')
    expect(pins.length).toBeGreaterThan(0)
    expect(pins.every((p) => p.stroke !== ACCENT)).toBe(true)

    poiRenderer.setHighlight('poi_1')
    const pinsAfter = objsOf(renderer, 'poi_1').filter((o) => o.type === 'path')
    expect(pinsAfter.some((p) => p.stroke === ACCENT)).toBe(true)
    // 光圈：worldId = poi_1:ring
    expect(objsOf(renderer, 'poi_1:ring').length).toBe(1)
  })

  it('道路选中后轮廓层与路面层都变强调色', () => {
    const points = []
    for (const [x, y] of [[0, 0], [2, 0], [4, 0]]) pushNode(points, { x, y, z: 0 })
    const r = createRoad({ id: 'road_1', preset: 'primary', points })
    roadRenderer.sync([r])
    const strokes = objsOf(renderer, 'road_1').map((o) => o.stroke)
    expect(strokes.length).toBeGreaterThan(0)
    expect(strokes.every((s) => s !== ACCENT)).toBe(true)

    roadRenderer.setHighlight(['road_1'])
    const hot = objsOf(renderer, 'road_1').map((o) => o.stroke)
    expect(hot.length).toBeGreaterThan(0)
    expect(hot.every((s) => s === ACCENT)).toBe(true)
  })

  it('★ 数据层 store 变更（订阅里全量 sync）后高亮仍在（真实 app 每次编辑都走这条路）', () => {
    const metro = mkRail('rail_m', 'metro', [[0, 0], [2, 0], [4, 0]])
    const poi = createPoi({ id: 'poi_1', icon: 'school', x: 0, y: 0, label: '一中' })
    railRenderer.sync([metro])
    poiRenderer.sync([poi])
    railRenderer.setHighlight('rail_m')
    poiRenderer.setHighlight('poi_1')

    // 模拟 main.js 的 store.subscribe：任何数据变更 -> 四个渲染器全量 sync
    railRenderer.sync([metro])
    poiRenderer.sync([poi])

    expect(objsOf(renderer, 'rail_m').map((o) => o.stroke)).toContain(ACCENT)
    expect(
      objsOf(renderer, 'poi_1')
        .filter((o) => o.type === 'path')
        .some((p) => p.stroke === ACCENT)
    ).toBe(true)
  })

  it('★ 带洞的区域渲染：一个 path 内含外环 + 洞环，fillRule=evenodd（镂空）', async () => {
    const { RegionRenderer } = await import('../../src/core/RegionRenderer.js')
    const regionRenderer = new RegionRenderer(renderer, camera)
    const region = createRegion({
      id: 'reg_hole',
      preset: 'land',
      type: 'land',
      points: mkRailPoints([[0, 0], [1, 0], [1, 1], [0, 1]]),
    })
    region.holes = [[mkRailPoints([[0.3, 0.3], [0.7, 0.3], [0.7, 0.7], [0.3, 0.7]])]]
    regionRenderer.sync([region])

    const objs = objsOf(renderer, 'reg_hole')
    expect(objs.length).toBe(1)
    const o = objs[0]
    expect(o.fillRule).toBe('evenodd')
    // 路径里应有 2 个 M 子路径（外环 + 洞环）
    const d = o.path ? o.path.map((c) => c.join(' ')).join(' ') : ''
    expect((d.match(/\bM\b/g) || []).length).toBeGreaterThanOrEqual(2)
  })
})

/** 世界坐标点列 -> 扁平节点数组（区域测试用） */
function mkRailPoints(pts) {
  const out = []
  for (const [x, y] of pts) pushNode(out, { x, y, z: -3 })
  return out
}
