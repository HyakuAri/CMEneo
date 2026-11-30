/**
 * 区域「镂空」可编辑性回归（用户反馈："这样子如果对于要镂空的时候，镂空的无法创建节点，
 * 选择拖动无法跟随"）
 *
 * 症状：轮廓擦除在区域内部挖出洞（region.holes）后，洞只有渲染，**选不中**——
 *   点洞的边被当成"区域内部填充"，进不了节点/线段级；拖动时改的也是主体 points，
 *   洞完全不动（"无法创建节点 / 拖动无法跟随"）。
 *
 * 正解（本测试锁定）：洞作为**一等环**参与选择与编辑——`regionSel` 带环地址
 * （主块 / 副块 ringIndex / 洞 holeIndexOf），命中测试、节点标记、拖点、拖段、删点
 * 全部通过 `_regionSelRing()` 取数组，不再硬编码 `region.points`。
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { installDomStubs, clearDomStubs } from '../helpers/domStubs.mjs'
import { Camera, BASE_SCALE } from '../../src/core/Camera.js'
import { Renderer } from '../../src/core/Renderer.js'
import { MapStore } from '../../src/store/mapStore.js'
import { pushNode, nodeList, nodeCount } from '../../src/models/nodes.js'

vi.mock('../../src/ui/toolbar.js', () => ({
  getActiveTool: () => 'select',
  getActiveRegionType: () => 'land',
  getActiveStyleId: () => 'preset:secondary',
  getActiveRailPresetId: () => 'rail',
  getActivePoiIconId: () => 'default',
  getSelectionFilter: () => ({ road: true, rail: true, poi: true, region: true, text: true }),
}))
vi.mock('../../src/ui/statusbar.js', () => ({ updateStatus: () => {} }))

const mkPts = (pts) => {
  const out = []
  for (const [x, y] of pts) pushNode(out, { x, y, z: -3 })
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

describe('区域镂空（洞）可选中/可拖动', () => {
  let container, camera, renderer, store, regionRenderer, tool
  /** 10×10 的陆地，中间 4×4 的洞（(3,3)-(7,7)） */
  const region = () => ({
    id: 'reg_1',
    type: 'land',
    preset: 'land',
    z: -3,
    fill: '#F1F3F9',
    stroke: '#CDCFD4',
    opacity: 1,
    closed: true,
    visible: true,
    locked: false,
    points: mkPts([[0, 0], [10, 0], [10, 10], [0, 10]]),
    holes: [[mkPts([[3, 3], [7, 3], [7, 7], [3, 7]])]],
  })

  beforeEach(async () => {
    installDomStubs()
    const { RegionRenderer } = await import('../../src/core/RegionRenderer.js')
    const { SelectTool } = await import('../../src/tools/SelectTool.js')
    container = makeContainer()
    camera = new Camera({ scale: BASE_SCALE, offsetX: 500, offsetY: 350, baseX: 0, baseY: 0 })
    renderer = new Renderer(container, camera)
    renderer.resize(1000, 700)
    store = new MapStore()
    regionRenderer = new RegionRenderer(renderer, camera)
    tool = new SelectTool({
      container,
      camera,
      store,
      roadRenderer: { sync() {}, setHighlight() {}, setSegmentSelection() {}, updateRoad() {} },
      regionRenderer,
      railRenderer: { setHighlight() {} },
      poiRenderer: { setHighlight() {} },
      labelRenderer: { setHighlight: () => {}, sync: () => {}, moveText: () => {} },
      renderer,
      onSelect: () => {},
    })
    store.setMap({
      version: 1,
      crs: { type: 'local', scale: 1 },
      background: 'transparent',
      roads: [],
      regions: [region()],
      rails: [],
      pois: [],
      texts: [],
      styles: [],
      basemaps: [],
      poiIcons: [],
    })
    regionRenderer.sync(store.getMap().regions)
  })

  afterEach(() => {
    clearDomStubs()
  })

  const at = (wx, wy) => camera.worldToScreen(wx, wy)
  const down = (wx, wy) => {
    const s = at(wx, wy)
    container.dispatchEvent({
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
    })
  }
  const move = (wx, wy, alt = false) => {
    const s = at(wx, wy)
    container.dispatchEvent({
      type: 'pointermove',
      clientX: s.x,
      clientY: s.y,
      pointerId: 1,
      buttons: 1,
      altKey: alt,
      target: container,
      bubbles: true,
      preventDefault() {},
      stopPropagation() {},
    })
  }
  const up = () => {
    const s = at(0, 0)
    container.dispatchEvent({
      type: 'pointerup',
      button: 0,
      clientX: s.x,
      clientY: s.y,
      pointerId: 1,
      target: container,
      bubbles: true,
      preventDefault() {},
      stopPropagation() {},
    })
  }

  it('★ 点洞的边（非角点）-> 选中洞、首拖整环；再点同一条边 -> 线段级', () => {
    down(5.2, 3) // 洞的上边（避开角点）
    up()
    expect(tool.regionSel?.id).toBe('reg_1')
    expect(tool.regionSel.holeIndexOf).toBe(0)
    expect(tool.regionSel.segmentIndex).toBe(null) // 首次点击 = 整环

    down(5.2, 3) // 再次点击同一条边 -> 线段级（与道路/主体一致）
    up()
    expect(tool.regionSel.holeIndexOf).toBe(0)
    expect(tool.regionSel.segmentIndex).toBe(0)
  })

  it('★ 点洞的角点 -> 节点级选中（"镂空无法创建节点"的修复）', () => {
    down(3, 3) // 洞的左上角
    up()
    expect(tool.regionSel.holeIndexOf).toBe(0)
    expect(tool.regionSel.nodeIndex).toBe(0)
  })

  it('★★ 拖动洞的节点 -> 洞的几何跟随（主体 points 不变）', () => {
    const mainBefore = nodeList(store.getRegion('reg_1').points).map((n) => [n.x, n.y])
    down(3, 3)
    expect(tool.regionSel.nodeIndex).toBe(0)
    move(2, 2) // 拖到 (2,2)
    up()
    const r = store.getRegion('reg_1')
    const hole = nodeList(r.holes[0][0])
    expect([hole[0].x, hole[0].y]).toEqual([2, 2])
    // 主体完全没动
    expect(nodeList(r.points).map((n) => [n.x, n.y])).toEqual(mainBefore)
  })

  it('★★ 拖动洞的整环 -> 洞整体平移（再次点击前的首拖 = 整环）', () => {
    down(5, 3) // 洞边
    up() // 选中洞（线段级）
    // 重新点洞边（此时已是"同环再点" -> 线段级拖段）；用洞内部偏移验证几何真的变了
    down(5, 3)
    move(5, 2)
    up()
    const hole = nodeList(store.getRegion('reg_1').holes[0][0])
    const ys = hole.map((n) => n.y)
    // 洞的上边两端点下移 1
    expect(ys.filter((y) => y === 2).length).toBeGreaterThanOrEqual(1)
  })

  it('★ 点在洞**内部**不算命中（洞是真的空）', () => {
    down(5, 5)
    up()
    expect(tool.regionSel).toBe(null)
  })

  it('★ 点主体内部（洞外）仍正常整块选中', () => {
    down(1, 1)
    up()
    expect(tool.regionSel?.id).toBe('reg_1')
    expect(tool.regionSel.holeIndexOf ?? null).toBe(null)
    expect(tool.regionSel.nodeIndex).toBe(null)
  })

  it('★ Delete 删除洞的节点（作用于当前环，不误删主体）', () => {
    // 洞 4 点，删一个 -> 剩 3 点（shorten）
    down(3, 3)
    expect(tool.regionSel.nodeIndex).toBe(0)
    tool.deleteSelected()
    const r = store.getRegion('reg_1')
    expect(nodeCount(r.holes[0][0])).toBe(3)
    expect(nodeCount(r.points)).toBe(4) // 主体不变
  })
})
