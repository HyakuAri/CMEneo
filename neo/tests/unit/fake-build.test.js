import { describe, expect, it } from 'vitest'
import { migrate } from '../../src/l0-model/schema.js'
import { buildFakeScene, edgeWidth, projectBounds } from '../../src/l2-scene/fake-build.js'
import { EDGE_REF_PX, scaledWidth } from '../../src/l1-style/width.js'
import { createCanvasBackend } from '../../src/l3-backend/canvas.js'

import empty from '../fixtures/001-empty.json'
import singleRoad from '../fixtures/002-single-road.json'
import crossroad from '../fixtures/003-crossroad.json'
import roundabout from '../fixtures/004-roundabout.json'
import bridge from '../fixtures/005-bridge-over-road.json'

const FIXTURES = {
  '001-empty': empty,
  '002-single-road': singleRoad,
  '003-crossroad': crossroad,
  '004-roundabout': roundabout,
  '005-bridge-over-road': bridge,
}

function makeView(over = {}) {
  return { scale: 100, baseX: 5, baseY: 5, offsetX: 300, offsetY: 200, width: 600, height: 400, dpr: 1, ...over }
}

function createFakeCanvas() {
  const calls = []
  const ctx = new Proxy(
    { calls },
    {
      get(target, prop) {
        if (prop in target) return target[prop]
        if (prop === 'calls') return calls
        if (typeof prop === 'symbol') return undefined
        // 任意方法：记录调用；任意属性：返回占位值
        return (...args) => {
          calls.push([prop, ...args])
          return undefined
        }
      },
      set(target, prop, value) {
        target[prop] = value
        return true
      },
    },
  )
  return { width: 0, height: 0, style: {}, ctx, getContext: () => ctx }
}

const load = (name) => migrate(structuredClone(FIXTURES[name]))
const kinds = (scene, kind) => scene.items.filter((i) => i.kind === kind)
const keys = (scene) => scene.items.map((i) => i.key)

describe('假 Scene：结构断言（第 8 章"三层判定"的第一层）', () => {
  it('001 空地图：零 item', () => {
    const scene = buildFakeScene(load('001-empty'), makeView())
    expect(scene.items).toEqual([])
    expect(scene.zoom).toBe(0.1) // scale/1000
    expect(scene.lodLevel).toBe(0)
  })

  it('002 单路：1 casing + 1 surface，顺序是 casing 在前', () => {
    const scene = buildFakeScene(load('002-single-road'), makeView())
    expect(keys(scene)).toEqual(['casing:road_1:0', 'surface:road_1:0'])
  })

  it('casing 宽度 = 路面宽 + 2 × edge（edge 与路宽无关，只随缩放）', () => {
    const view = makeView()
    const scene = buildFakeScene(load('002-single-road'), view)
    const [casing, surface] = scene.items
    // 决策 D4：参考宽度 8 px 在 scale=100（10% 缩放）下 = 8 × (100/200)^0.5
    const surfacePx = scaledWidth(8, view)
    expect(surfacePx).toBeCloseTo(8 * Math.SQRT1_2, 10)
    expect(surface.style.width).toBeCloseTo(surfacePx, 10)
    expect(edgeWidth(view)).toBeCloseTo(EDGE_REF_PX * Math.SQRT1_2, 10)
    expect(casing.style.width).toBeCloseTo(surfacePx + 2 * edgeWidth(view), 10)
    expect(casing.style.lineCap).toBe('round') // 断头 round（第 8 章 H 区）
  })

  it('D4：20% 缩放（scale=200）下参考宽度 1:1，100% 缩放放大 √5', () => {
    const at20 = buildFakeScene(load('002-single-road'), makeView({ scale: 200 }))
    expect(at20.items[1].style.width).toBeCloseTo(8, 10)
    expect(scaledWidth(8, { scale: 1000 })).toBeCloseTo(8 * Math.sqrt(5), 10)
    expect(scaledWidth(1, { scale: 5 })).toBeCloseTo(0.6, 10) // 下界钳制
    expect(scaledWidth(1000, { scale: 1000 })).toBe(64) // 上界钳制
  })

  it('edge 只受缩放影响，钳制在 [0.25, 4]（与路宽无关）', () => {
    expect(edgeWidth({ scale: 1 })).toBe(0.25) // 缩到最小 → 下限
    expect(edgeWidth({ scale: 200 })).toBeCloseTo(EDGE_REF_PX, 12) // 参考点
    expect(edgeWidth({ scale: 1000 })).toBe(4) // 100% 撞到上限
    expect(edgeWidth({ scale: 1e6 })).toBe(4) // 上限
  })

  it('003 十字：两条路各 2 个 item，共享节点不产生额外绘制单元', () => {
    const scene = buildFakeScene(load('003-crossroad'), makeView())
    expect(scene.items.length).toBe(4)
    expect(kinds(scene, 'casing').length).toBe(2)
    expect(kinds(scene, 'surface').length).toBe(2)
  })

  it('004 环岛：5 条路 = 10 个 item，环岛几何闭合且是 bezier 类型', () => {
    const scene = buildFakeScene(load('004-roundabout'), makeView())
    expect(scene.items.length).toBe(10)
    const ring = scene.items.find((i) => i.key === 'casing:road_ring:0')
    expect(ring.geometry.closed).toBe(true)
    expect(ring.geometry.type).toBe('bezier')
  })

  it('005 立体交叉：桥整条（casing+surface）都在地面路整条之后 —— 覆盖包括描边', () => {
    const scene = buildFakeScene(load('005-bridge-over-road'), makeView())
    const order = keys(scene)
    const gCasing = order.indexOf('casing:road_ground:0')
    const gSurface = order.indexOf('surface:road_ground:0')
    const bCasing = order.indexOf('casing:road_bridge:0')
    const bSurface = order.indexOf('surface:road_bridge:0')
    // 同层内 casing 先于 surface
    expect(gCasing).toBeLessThan(gSurface)
    expect(bCasing).toBeLessThan(bSurface)
    // 跨层：桥的 casing 也要盖住地面路的路面（否则地面路会把桥的描边切出一条缝）
    expect(bCasing).toBeGreaterThan(gSurface)
    expect(bSurface).toBeGreaterThan(bCasing)
  })

  it('排序是纯字典序：同组内 level 小的先画', () => {
    const scene = buildFakeScene(load('005-bridge-over-road'), makeView())
    const zs = scene.items.map((i) => i.z)
    for (let i = 1; i < zs.length; i++) {
      const a = zs[i - 1]
      const b = zs[i]
      let cmp = 0
      for (let k = 0; k < Math.min(a.length, b.length); k++) {
        if (a[k] !== b[k]) {
          cmp = a[k] - b[k]
          break
        }
      }
      expect(cmp).toBeLessThanOrEqual(0)
    }
  })

  it('区域：area item 常态无描边，洞走 subpaths', () => {
    const p = migrate({
      version: 7,
      roads: [],
      regions: [
        {
          id: 'region_1',
          type: 'water',
          points: [0, 0, 0, 4, 0, 0, 4, 4, 0, 0, 4, 0],
          pieces: [[5, 5, 0, 6, 5, 0, 6, 6, 0]],
          holes: [[[1, 1, 0, 2, 1, 0, 2, 2, 0]]],
        },
      ],
      rails: [],
      pois: [],
    })
    const scene = buildFakeScene(p, makeView())
    const area = scene.items.find((i) => i.kind === 'area')
    expect(area.style.stroke).toBe('none') // 第 2.4 节 E6
    expect(area.style.fill).toBe('#A1DAF3')
    expect(area.geometry.closed).toBe(true)
    expect(area.geometry.subpaths.length).toBe(2) // 1 个副块 + 1 个洞
  })

  it('铁路：dash 原样带进 style', () => {
    const p = migrate({
      version: 7,
      roads: [],
      regions: [],
      rails: [
        { id: 'rail_1', preset: 'air', z: 0, points: [0, 0, 0, 2, 0, 0] },
      ],
      pois: [],
    })
    const scene = buildFakeScene(p, makeView())
    const rail = scene.items[0]
    expect(rail.key).toBe('surface:rail_1:0')
    expect(rail.style.dash).toEqual([12, 8])
  })

  it('POI：icon item 用锚点坐标，没有图片时也有稳定 key', () => {
    const p = migrate({
      version: 7,
      roads: [],
      regions: [],
      rails: [],
      pois: [{ id: 'poi_1', x: 3, y: 4, icon: 'default' }],
    })
    const scene = buildFakeScene(p, makeView())
    expect(scene.items[0].key).toBe('icon:poi_1')
    expect(scene.items[0].geometry).toEqual({ type: 'point', points: [3, 4], closed: false })
  })
})

describe('假 Scene：端到端数字（迁移 -> Scene -> Canvas 后端）', () => {
  it.each(Object.keys(FIXTURES))('%s 能一路画到底，draw call 数与 item 数一致', (name) => {
    const project = load(name)
    const view = makeView()
    const scene = buildFakeScene(project, view)
    const canvas = createFakeCanvas()
    const stats = createCanvasBackend({ canvas }).render(scene)
    // 每个 item 恰好 1 次 save + 1 次绘制调用（casing/surface 各一次 stroke）
    expect(stats.items).toBe(scene.items.length)
    expect(stats.drawCalls).toBe(scene.items.length)
    expect(stats.skipped).toBe(0)
  })

  it('004 环岛在屏幕内：所有节点都落在视口里（"能看"的最小判据）', () => {
    const project = load('004-roundabout')
    // 与 main.js 的 fitView 同一算法：留 48px 边距后取最小缩放
    const scale = Math.min((600 - 96) / 8, (400 - 96) / 8)
    const view = makeView({ scale, baseX: 5, baseY: 5, offsetX: 300, offsetY: 200 })
    const scene = buildFakeScene(project, view)
    const toScreen = (x, y) => ({ x: (x - view.baseX) * view.scale + view.offsetX, y: (y - view.baseY) * view.scale + view.offsetY })
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const item of scene.items) {
      const pts = item.geometry.points
      for (let k = 0; k < pts.length; k += 7) {
        const s = toScreen(pts[k], pts[k + 1])
        minX = Math.min(minX, s.x)
        minY = Math.min(minY, s.y)
        maxX = Math.max(maxX, s.x)
        maxY = Math.max(maxY, s.y)
      }
    }
    expect(minX).toBeGreaterThanOrEqual(0)
    expect(minY).toBeGreaterThanOrEqual(0)
    expect(maxX).toBeLessThanOrEqual(view.width)
    expect(maxY).toBeLessThanOrEqual(view.height)
  })

  it('projectBounds 覆盖全部要素（适合画布的依据）', () => {
    const b = projectBounds(load('004-roundabout'))
    expect(b.minX).toBeCloseTo(1, 6)
    expect(b.maxX).toBeCloseTo(9, 6)
    expect(b.minY).toBeCloseTo(1, 6)
    expect(b.maxY).toBeCloseTo(9, 6)
    expect(projectBounds(load('001-empty'))).toBeNull()
  })
})
