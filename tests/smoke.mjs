/**
 * 冒烟测试：核心纯逻辑（无浏览器依赖）
 * 运行：npm run test:smoke
 * 覆盖：Camera 数学、网格层级阈值与开关、数据模型、MapStore
 */
import assert from 'node:assert/strict'

// ---------- Camera ----------
const { Camera, BASE_SCALE, MIN_SCALE, MAX_SCALE } = await import('../src/core/Camera.js')

assert.equal(MAX_SCALE, BASE_SCALE * 5000, 'max zoom = 5000x')

const cam = new Camera({ offsetX: 120, offsetY: -40, scale: 20 })
const s = cam.worldToScreen(3.5, -2)
const w2 = cam.screenToWorld(s.x, s.y)
assert.ok(Math.abs(w2.x - 3.5) < 1e-9 && Math.abs(w2.y + 2) < 1e-9, 'world/screen roundtrip')

const anchor = { x: 300, y: 400 }
const before = cam.screenToWorld(anchor.x, anchor.y)
cam.zoomBy(2, anchor)
const after = cam.screenToWorld(anchor.x, anchor.y)
assert.ok(Math.abs(before.x - after.x) < 1e-9, 'zoom keeps anchor fixed (x)')
assert.ok(Math.abs(before.y - after.y) < 1e-9, 'zoom keeps anchor fixed (y)')

cam.setScale(1e9, anchor)
assert.equal(cam.scale, MAX_SCALE, 'clamp max')
cam.setScale(1e-9, anchor)
assert.equal(cam.scale, MIN_SCALE, 'clamp min')

const c2 = new Camera({ offsetX: 500, offsetY: 300, scale: BASE_SCALE })
const vb = c2.viewportWorldBounds(1000, 600)
assert.equal(vb.minX, -1000 / (2 * BASE_SCALE), 'bounds minX')
assert.equal(vb.maxX, 1000 / (2 * BASE_SCALE), 'bounds maxX')
assert.equal(vb.minY, -600 / (2 * BASE_SCALE), 'bounds minY')
assert.equal(vb.maxY, 600 / (2 * BASE_SCALE), 'bounds maxY')

let notified = 0
const unsub = c2.subscribe(() => notified++)
c2.panBy(10, 0)
assert.equal(notified, 1, 'notify on pan')
unsub()
c2.panBy(10, 0)
assert.equal(notified, 1, 'unsubscribe works')

// ---------- GridRenderer（DOM 桩） ----------
const strokes = []
const ctxStub = {
  setTransform() {},
  clearRect() {},
  beginPath() {},
  moveTo() {},
  lineTo() {},
  stroke() {
    strokes.push(1)
  },
}
globalThis.document = {
  createElement: () => ({ style: {}, getContext: () => ctxStub }),
}
globalThis.window = { devicePixelRatio: 1 }

const { GridRenderer } = await import('../src/core/GridRenderer.js')
const gridCam = new Camera({ scale: BASE_SCALE })
const grid = new GridRenderer({ prepend() {} }, gridCam)
grid.resize(1000, 600)

const names = (levels) => levels.map((l) => l.name).join('+')
const table = [
  [0.2, '100km'],
  [1.6, '100km+10km'],
  [8, '100km+10km+1km'],
  [80, '100km+10km+1km+100m'],
  [800, '100km+10km+1km+100m+10m'],
  [8000, '100km+10km+1km+100m+10m+1m'],
  [100000, '100km+10km+1km+100m+10m+1m'],
]
for (const [scale, expect] of table) {
  gridCam.setScale(scale, undefined)
  assert.equal(names(grid.activeLevels()), expect, `grid levels at scale ${scale}`)
}

strokes.length = 0
grid.setVisible(false)
assert.equal(strokes.length, 0, 'grid hidden: no lines drawn')
grid.setVisible(true)
assert.ok(strokes.length > 0, 'grid shown: lines drawn')

// ---------- 数据模型 ----------
const { ROAD_PRESETS, getRoadPreset } = await import('../src/models/roadPresets.js')
assert.deepEqual(
  {
    w: ROAD_PRESETS.primary.width,
    c: ROAD_PRESETS.primary.color,
    o: ROAD_PRESETS.primary.outlineColor,
  },
  { w: 12, c: '#FBEDC0', o: '#F7CF91' },
  '主路预设'
)
assert.equal(ROAD_PRESETS.secondary.width, 8, '次路宽度')
assert.equal(ROAD_PRESETS.branch.width, 4, '支路宽度')
assert.equal(getRoadPreset('unknown').id, 'secondary', '未知预设回退')

const nodes = await import('../src/models/nodes.js')
assert.equal(nodes.roundCoord(3.14159), 3.142, '坐标 1m 精度归一化')
assert.equal(nodes.roundCoord(-0.0004), 0, '负零归一化')
const arr = []
nodes.pushNode(arr, { x: 1.23456, y: -2.5, z: 3 })
nodes.pushNode(arr, { x: 10, y: 0.0004, z: 0, hx: 11.5, hy: 1.25 })
assert.equal(nodes.nodeCount(arr), 2, 'node count')
assert.deepEqual(nodes.getNode(arr, 0), { x: 1.235, y: -2.5, z: 3, hx: 1.235, hy: -2.5 }, 'getNode 默认直线手柄')
assert.deepEqual(nodes.getNode(arr, 1), { x: 10, y: 0, z: 0, hx: 11.5, hy: 1.25 }, 'getNode 曲线手柄')
assert.equal(nodes.isStraight(nodes.getNode(arr, 0)), true, '手柄=自身为直线')
assert.equal(nodes.isStraight(nodes.getNode(arr, 1)), false, '手柄!=自身为曲线')
const b = nodes.computeBounds(arr)
assert.deepEqual(b, { x1: 1.235, y1: -2.5, x2: 10, y2: 0 }, 'computeBounds')
assert.equal(nodes.computeBounds([]), null, '空节点无包围盒')
assert.equal(nodes.nodeList(arr).length, 2, 'nodeList')
// 旧版 stride 3 数据迁移
const migrated = nodes.normalizePoints([1, 2, 0, 3, 4, 0])
assert.equal(nodes.nodeCount(migrated), 2, '迁移后节点数')
assert.deepEqual(nodes.getNode(migrated, 0), { x: 1, y: 2, z: 0, hx: 1, hy: 2 }, '迁移：手柄=节点坐标')
assert.equal(nodes.normalizePoints('bad').length, 0, '非法输入返回空')

const { createEmptyMap, createRoad } = await import('../src/models/mapData.js')
const m = createEmptyMap()
assert.deepEqual(Object.keys(m), ['version', 'crs', 'roads', 'regions', 'rails', 'pois'], '根结构字段')
const r = createRoad({ id: 'r1', preset: 'primary', points: [1, 2, 0] })
assert.equal(r.width, 12, 'createRoad 填充预设')
assert.equal(r.color, '#FBEDC0', 'createRoad 填充颜色')
assert.equal(r.points.length, 5, 'createRoad 归一化到 stride 5')

// ---------- 贝塞尔路径生成 ----------
const { ptsToPath } = await import('../src/core/RoadLayer.js')
const straight = [
  { x: 0, y: 0, hx: 0, hy: 0 },
  { x: 5, y: 0, hx: 5, hy: 0 },
  { x: 5, y: 3, hx: 5, hy: 3 },
]
assert.equal(ptsToPath(straight), 'M 0 0 L 5 0 L 5 3', '直线段路径')
const curved = [
  { x: 0, y: 0, hx: 2, hy: -3 },
  { x: 5, y: 0, hx: 5, hy: 0 },
]
assert.equal(ptsToPath(curved), 'M 0 0 Q 2 -3 5 0', '贝塞尔段路径')

// ---------- MapStore ----------
const { MapStore } = await import('../src/store/mapStore.js')
const store = new MapStore()
let events = 0
store.subscribe(() => events++)
const road = store.addRoad({ preset: 'branch', points: [0, 0, 0, 5, 5, 0] })
assert.ok(road.id.startsWith('road_'), '自动 id')
assert.equal(store.getRoad(road.id).preset, 'branch', 'getRoad')
store.updateRoad(road.id, { z: 2 })
assert.equal(store.getRoad(road.id).z, 2, 'updateRoad')
assert.ok(store.removeRoad(road.id), 'removeRoad')
assert.equal(store.getRoad(road.id), undefined, 'remove 后不存在')
assert.equal(events, 3, '变更事件触发（增/改/删各一次）')

// ---------- 几何工具 ----------
const geo = await import('../src/utils/geometry.js')
assert.equal(geo.distToPolyline(5, 0, [{ x: 0, y: 0 }, { x: 10, y: 0 }]), 0, '点在线上')
assert.equal(geo.distToPolyline(5, 3, [{ x: 0, y: 0 }, { x: 10, y: 0 }]), 3, '点到线段距离')
assert.equal(geo.distToPolyline(20, 0, [{ x: 0, y: 0 }, { x: 10, y: 0 }]), 10, '端点外距离')
assert.equal(geo.distToPolyline(5, 0, [{ x: 0, y: 0 }]), Infinity, '单点无距离')
assert.equal(
  geo.distToPolyline(2, 1, [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 1 },
  ]),
  1,
  '折线最近段'
)

// ---------- 持久化校验 ----------
const pers = await import('../src/store/persistence.js')
assert.equal(pers.validateMap({ version: 1, roads: [], regions: [], rails: [], pois: [] }), true, '合法存档')
assert.equal(pers.validateMap({ version: 1, roads: [] }), false, '缺字段存档非法')
assert.equal(pers.validateMap(null), false, 'null 存档非法')

console.log('smoke: ALL PASS')
