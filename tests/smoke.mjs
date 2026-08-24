/**
 * 冒烟测试：核心纯逻辑（无浏览器依赖）
 * 运行：npm run test:smoke
 * 覆盖：Camera 数学、网格层级阈值与开关、数据模型、MapStore
 */
import assert from 'node:assert/strict'

// ---------- Camera ----------
const { Camera, BASE_SCALE, MIN_SCALE, MAX_SCALE } = await import('../src/core/Camera.js')

assert.equal(MAX_SCALE, BASE_SCALE, '初始即最大，无法放大')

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

// ---------- 基准点（rebase）机制 ----------
const cb = new Camera({ offsetX: 700, offsetY: 500, scale: 20 })
const before1 = cb.worldToScreen(10, -5)
cb.rebaseTo(10, -5)
const after1 = cb.worldToScreen(10, -5)
assert.ok(
  Math.abs(before1.x - after1.x) < 1e-9 && Math.abs(before1.y - after1.y) < 1e-9,
  'rebase 保持屏幕位置不变'
)
assert.equal(cb.baseX, 10, 'rebase 更新基准点')
const w2b = cb.screenToWorld(before1.x, before1.y)
assert.ok(Math.abs(w2b.x - 10) < 1e-9 && Math.abs(w2b.y + 5) < 1e-9, 'rebase 后往返一致')
assert.ok(Math.abs((10 - cb.baseX) * cb.scale) < 1e-9, 'rebase 后渲染中间值接近 0')
// 带基准点的锚点缩放不变性
const anchor2 = { x: 300, y: 400 }
const bw = cb.screenToWorld(anchor2.x, anchor2.y)
cb.zoomBy(2, anchor2)
const aw = cb.screenToWorld(anchor2.x, anchor2.y)
assert.ok(Math.abs(bw.x - aw.x) < 1e-9 && Math.abs(bw.y - aw.y) < 1e-9, '带基准点缩放锚点固定')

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
  [5, '10km'],
  [8, '10km+1km'],
  [80, '10km+1km+100m'],
  [800, '10km+1km+100m+10m'],
  [1000, '10km+1km+100m+10m'],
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
assert.equal(nodes.roundCoord(3.14159265), 3.141593, '坐标 1mm 精度归一化')
assert.equal(nodes.roundCoord(-0.0000004), 0, '负零归一化')
const arr = []
nodes.pushNode(arr, { x: 1.23456789, y: -2.5, z: 3 })
nodes.pushNode(arr, { x: 10, y: 0.0004, z: 0, ox: 11.5, oy: 1.25 })
assert.equal(nodes.nodeCount(arr), 2, 'node count')
assert.deepEqual(
  nodes.getNode(arr, 0),
  { x: 1.234568, y: -2.5, z: 3, ix: 1.234568, iy: -2.5, ox: 1.234568, oy: -2.5 },
  'getNode 默认角点（双手柄=自身）'
)
assert.deepEqual(
  nodes.getNode(arr, 1),
  { x: 10, y: 0.0004, z: 0, ix: 10, iy: 0.0004, ox: 11.5, oy: 1.25 },
  'getNode 出向手柄'
)
assert.equal(nodes.isCorner(nodes.getNode(arr, 0)), true, '角点判定')
assert.equal(nodes.isCorner(nodes.getNode(arr, 1)), false, '平滑点判定')
const b = nodes.computeBounds(arr)
assert.deepEqual(b, { x1: 1.234568, y1: -2.5, x2: 10, y2: 0.0004 }, 'computeBounds')
assert.equal(nodes.computeBounds([]), null, '空节点无包围盒')
assert.equal(nodes.nodeList(arr).length, 2, 'nodeList')
// 旧版数据迁移：stride 3 / stride 5 -> 7
const m3 = nodes.normalizePoints([1, 2, 0, 3, 4, 0])
assert.equal(nodes.nodeCount(m3), 2, 'stride3 迁移后节点数')
assert.deepEqual(
  nodes.getNode(m3, 0),
  { x: 1, y: 2, z: 0, ix: 1, iy: 2, ox: 1, oy: 2 },
  'stride3 迁移：角点'
)
const m5 = nodes.normalizePoints([1, 2, 0, 5, 6])
assert.deepEqual(
  nodes.getNode(m5, 0),
  { x: 1, y: 2, z: 0, ix: 1, iy: 2, ox: 5, oy: 6 },
  'stride5 迁移：出向保留旧手柄'
)
assert.equal(nodes.normalizePoints('bad').length, 0, '非法输入返回空')

// ---------- 节点删除语义 ----------
const del = nodes.deleteNode
const roadPts = [0, 0, 0, 0, 0, 0, 0, 10, 0, 0, 10, 0, 10, 0, 20, 5, 0, 20, 5, 20, 5]
assert.equal(del(roadPts, 1).action, 'remove', '中间节点删除整条')
assert.equal(del(roadPts, 0).action, 'shorten', '端点删除缩短')
assert.equal(nodes.nodeCount(del(roadPts, 0).points), 2, '缩短后节点数')
assert.equal(del([0, 0, 0, 0, 0, 0, 0, 5, 5, 0, 5, 5, 5, 5], 0).action, 'remove', '剩余不足 2 节点删整条')
assert.equal(del(roadPts, 9).action, 'none', '越界索引')

const { createEmptyMap, createRoad } = await import('../src/models/mapData.js')
const m = createEmptyMap()
assert.deepEqual(Object.keys(m), ['version', 'crs', 'roads', 'regions', 'rails', 'pois'], '根结构字段')
const r = createRoad({ id: 'r1', preset: 'primary', points: [1, 2, 0] })
assert.equal(r.width, 12, 'createRoad 填充预设')
assert.equal(r.color, '#FBEDC0', 'createRoad 填充颜色')
assert.equal(r.points.length, 7, 'createRoad 归一化到 stride 7')

// ---------- 三次贝塞尔路径生成 ----------
const { ptsToPath } = await import('../src/core/RoadLayer.js')
const straight = [
  { x: 0, y: 0, ix: 0, iy: 0, ox: 0, oy: 0 },
  { x: 5, y: 0, ix: 5, iy: 0, ox: 5, oy: 0 },
  { x: 5, y: 3, ix: 5, iy: 3, ox: 5, oy: 3 },
]
assert.equal(ptsToPath(straight), 'M 0 0 L 5 0 L 5 3', '直线段路径')
const curved = [
  { x: 0, y: 0, ix: 0, iy: 0, ox: 2, oy: -3 },
  { x: 5, y: 0, ix: 4, iy: 1, ox: 5, oy: 0 },
]
assert.equal(ptsToPath(curved), 'M 0 0 C 2 -3, 4 1, 5 0', '三次贝塞尔段路径')
// 单侧手柄（起点直线、终点平滑）也应输出 C
const oneSide = [
  { x: 0, y: 0, ix: 0, iy: 0, ox: 0, oy: 0 },
  { x: 5, y: 0, ix: 6, iy: 2, ox: 5, oy: 0 },
]
assert.equal(ptsToPath(oneSide), 'M 0 0 C 0 0, 6 2, 5 0', '单侧手柄段路径')
// 闭合段贝塞尔
const closed = [
  { x: 0, y: 0, ix: 0, iy: 0, ox: 0, oy: 0 },
  { x: 5, y: 0, ix: 5, iy: 0, ox: 3, oy: 2 },
  { x: 4, y: 3, ix: 4, iy: 3, ox: 4, oy: 3 },
]
assert.equal(ptsToPath(closed, true), 'M 0 0 L 5 0 C 3 2, 4 3, 4 3 Z', '闭合段直线（角点）')
const closedCurve = [
  { x: 0, y: 0, ix: 0, iy: 0, ox: 1, oy: -1 },
  { x: 5, y: 0, ix: 5, iy: 0, ox: 6, oy: 1 },
]
assert.equal(
  ptsToPath(closedCurve, true),
  'M 0 0 C 1 -1, 5 0, 5 0 C 6 1, 0 0, 0 0 Z',
  '闭合段贝塞尔'
)

// ---------- MapStore ----------
const { MapStore } = await import('../src/store/mapStore.js')
const store = new MapStore()
let events = 0
store.subscribe(() => events++)
const road = store.addRoad({ preset: 'branch', points: [0, 0, 0, 5, 5, 0] })
assert.ok(road.id.startsWith('road_'), '自动 id')
assert.equal(store.getRoad(road.id).preset, 'branch', 'getRoad')
const zRoad = store.addRoad({ preset: 'branch', points: [0, 0, 0, 5, 5, 0], z: 7, closed: false })
assert.equal(zRoad.z, 7, 'addRoad 保存 z')
assert.equal(nodes.getNode(zRoad.points, 0).z, 0, '节点 z 初始 0（钢笔完成时写入）')
store.updateRoad(road.id, { z: 2 })
assert.equal(store.getRoad(road.id).z, 2, 'updateRoad')
assert.ok(store.removeRoad(road.id), 'removeRoad')
assert.equal(store.getRoad(road.id), undefined, 'remove 后不存在')
assert.equal(events, 4, '变更事件触发（增/增/改/删各一次）')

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

// ---------- 贝塞尔 / 相交 / 插值 ----------
const P0 = { x: 0, y: 0 }
const P1 = { x: 1, y: 0 }
const P2 = { x: 1, y: 1 }
const P3 = { x: 0, y: 1 }
const midP = geo.cubicPoint(P0, P1, P2, P3, 0.5)
assert.ok(Math.abs(midP.x - 0.75) < 1e-9 && Math.abs(midP.y - 0.5) < 1e-9, 'cubicPoint 中点')
const sp2 = geo.cubicSplit(P0, P1, P2, P3, 0.5)
const lEnd = geo.cubicPoint(...sp2.left, 1)
const rStart = geo.cubicPoint(...sp2.right, 0)
assert.ok(Math.abs(lEnd.x - midP.x) < 1e-9 && Math.abs(rStart.x - midP.x) < 1e-9, 'cubicSplit 连续性')
const lMid = geo.cubicPoint(...sp2.left, 0.5)
const origQ = geo.cubicPoint(P0, P1, P2, P3, 0.25)
assert.ok(Math.abs(lMid.x - origQ.x) < 1e-9 && Math.abs(lMid.y - origQ.y) < 1e-9, 'cubicSplit 形状保持')
const isect = geo.segmentIntersection({ x: 0, y: 0 }, { x: 2, y: 2 }, { x: 0, y: 2 }, { x: 2, y: 0 })
assert.ok(isect && Math.abs(isect.x - 1) < 1e-9 && Math.abs(isect.y - 1) < 1e-9, '线段相交')
assert.equal(geo.segmentIntersection({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }), null, '平行不相交')
assert.ok(geo.nearestOnCurve(P0, P1, P2, P3, 0.75, 0.5).dist < 1e-9, 'nearestOnCurve 线上点')

// ---------- 道路几何：插值 ----------
const rg = await import('../src/core/roadGeometry.js')
const straightPts = nodes.normalizePoints([0, 0, 0, 10, 0, 0])
const split1 = rg.splitRoadAt(straightPts, 0, 0.5, 5, 0)
assert.equal(nodes.nodeCount(split1), 3, '直线段插值节点数')
assert.equal(nodes.isCorner(nodes.getNode(split1, 1)), true, '直线段插入角点')
const curvePts = nodes.normalizePoints([0, 0, 0, 0, 0, 2, 0, 10, 0, 0, 8, -1, 10, 0])
const split2 = rg.splitRoadAt(curvePts, 0, 0.5, 5, -0.25)
assert.equal(nodes.nodeCount(split2), 3, '曲线段插值节点数')
const cn1 = nodes.getNode(split2, 1)
assert.ok(Math.abs(cn1.x - 5) < 1e-6 && Math.abs(cn1.y + 0.25) < 1e-6, '曲线插值点位置（传入坐标，两路共享）')
const c0 = nodes.getNode(split2, 0)
const c2n = nodes.getNode(split2, 2)
// 分裂手柄正确（左段控制点1 = L0，右段控制点2 = L2）
const sp3 = geo.cubicSplit({ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 8, y: -1 }, { x: 10, y: 0 }, 0.5)
assert.ok(Math.abs(c0.ox - sp3.left[1].x) < 1e-6 && Math.abs(c2n.ix - sp3.right[2].x) < 1e-6, '曲线插值手柄正确')
// 形状偏移有界（节点置于传入交点坐标，偏移不超过输入偏移量级）
const leftMid = geo.cubicPoint({ x: c0.x, y: c0.y }, { x: c0.ox, y: c0.oy }, { x: cn1.ix, y: cn1.iy }, { x: cn1.x, y: cn1.y }, 0.5)
const origQ2 = geo.cubicPoint({ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 8, y: -1 }, { x: 10, y: 0 }, 0.25)
assert.ok(Math.hypot(leftMid.x - origQ2.x, leftMid.y - origQ2.y) < 0.2, '曲线插值形状偏移有界')
const nr = rg.nearestOnRoad(straightPts, 5, 0.5)
assert.ok(Math.abs(nr.x - 5) < 1e-9 && Math.abs(nr.t - 0.5) < 1e-9, 'nearestOnRoad')
assert.equal(rg.samePoint({ x: 0, y: 0 }, { x: 0.0004, y: 0 }), true, 'samePoint 共享判定')

// ---------- 闭合道路几何 ----------
const closedPts = nodes.normalizePoints([0, 0, 0, 10, 0, 0, 10, 10, 0, 0, 10, 0])
const closedRoadObj = createRoad({ id: 'cr', z: 0, points: closedPts, closed: true })
// 闭合段命中：点 (-1, 5) 靠近闭合段（末点 (0,10) -> 首点 (0,0)，即 x=0 竖边）
const cNear = rg.nearestOnRoad(closedRoadObj.points, -1, 5, true)
assert.equal(cNear.segIndex, 3, '闭合段可命中')
assert.ok(Math.abs(cNear.x - 0) < 1e-9 && Math.abs(cNear.y - 5) < 1e-9, '闭合段命中位置')
// 非闭合时不包含闭合段
const cNearOpen = rg.nearestOnRoad(closedRoadObj.points, -1, 5, false)
assert.ok(!cNearOpen || cNearOpen.segIndex !== 3, '非闭合不含闭合段')
// 闭合段插值（直线）：追加节点
const splitC = rg.splitRoadAt(closedRoadObj.points, 3, 0.5, 0, 5, true)
assert.equal(nodes.nodeCount(splitC), 5, '闭合段直线插值追加节点')

// ---------- 相交检测 ----------
const ri = await import('../src/core/roadIntersections.js')
const rA = createRoad({ id: 'a', z: 0, points: [-5, 0, 0, 5, 0, 0] })
const rB = createRoad({ id: 'b', z: 0, points: [0, -5, 0, 0, 5, 0] })
const roads2 = [rA, rB]
assert.equal(ri.applyIntersections(roads2), true, '同 z 相交检测')
assert.equal(nodes.nodeCount(rA.points), 3, '路 A 插入共享节点')
assert.equal(nodes.nodeCount(rB.points), 3, '路 B 插入共享节点')
const ia = nodes.getNode(rA.points, 1)
const ib = nodes.getNode(rB.points, 1)
assert.ok(Math.abs(ia.x - ib.x) < 1e-9 && Math.abs(ia.y - ib.y) < 1e-9, '共享交点重合')
assert.equal(ri.applyIntersections(roads2), false, '再次检测无变化')
const rC = createRoad({ id: 'c', z: 1, points: [0, -5, 0, 0, 5, 0] })
assert.equal(ri.applyIntersections([rA, rC]), false, 'z 不一致不设路口')
assert.equal(ri.isSharedIntersection(roads2, 'a', 1), true, '共享路口判定')

// ---------- 同段多交点（错误连线回归） ----------
const mA = createRoad({ id: 'mA', z: 0, points: [-1, 0.3, 0, 1, 0.3, 0] })
const mB = createRoad({
  id: 'mB',
  z: 0,
  points: [0, -0.5, 0, 0, -0.5, 0.2, 1, 1, -0.5, 0, 0.8, 1, 1, -0.5],
})
const roads3 = [mA, mB]
assert.equal(ri.applyIntersections(roads3), true, '同段多交点检测')
assert.equal(nodes.nodeCount(mA.points), 4, 'A 插入两个交点')
const aMids = nodes
  .nodeList(mA.points)
  .filter((n) => Math.abs(n.y - 0.3) < 0.001 && Math.abs(n.x) < 0.99) // 排除端点
assert.equal(aMids.length, 2, '两个交点在 A 线上')
// 采样 B 求 y=0.3 的真实交点 x
const b0 = { x: 0, y: -0.5 }
const b1 = { x: 0.2, y: 1 }
const b2 = { x: 0.8, y: 1 }
const b3 = { x: 1, y: -0.5 }
const crossings = []
let prevP = geo.cubicPoint(b0, b1, b2, b3, 0)
for (let i = 1; i <= 2000; i++) {
  const p = geo.cubicPoint(b0, b1, b2, b3, i / 2000)
  if ((prevP.y - 0.3) * (p.y - 0.3) < 0) {
    const t = (0.3 - prevP.y) / (p.y - prevP.y)
    crossings.push(prevP.x + t * (p.x - prevP.x))
  }
  prevP = p
}
assert.equal(crossings.length, 2, 'B 与 y=0.3 有两次交叉')
for (const cx of crossings) {
  assert.ok(aMids.some((n) => Math.abs(n.x - cx) < 0.01), `交点 x≈${cx.toFixed(4)} 落在 A 插入节点上`)
}

// ---------- 节点工具 ----------
assert.equal(nodes.nodeCount(nodes.removeVertex(roadPts, 1).points), 2, 'removeVertex 中间节点')
assert.equal(nodes.nodeCount(nodes.insertNode(roadPts, 1, { x: 5, y: 5 })), 4, 'insertNode')
const closedRoad = createRoad({ id: 'r2', preset: 'primary', points: [1, 2, 0, 3, 4, 0], closed: true })
assert.equal(closedRoad.closed, true, 'closed 标记')

console.log('smoke: ALL PASS')
