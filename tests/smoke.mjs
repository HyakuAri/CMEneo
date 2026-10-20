/**
 * 冒烟测试：核心纯逻辑（无浏览器依赖）
 * 运行：npm run test:smoke
 * 覆盖：Camera 数学、网格层级阈值与开关、数据模型、MapStore
 */
import assert from 'node:assert/strict'

// ---------- Camera ----------
const { Camera, BASE_SCALE, MIN_SCALE, MAX_SCALE, DEFAULT_SCALE, DEFAULT_ZOOM } = await import('../src/core/Camera.js')

assert.equal(MAX_SCALE, BASE_SCALE, '放大上限 100%')
assert.equal(DEFAULT_ZOOM, 0.2, '默认视图 20%')
assert.equal(DEFAULT_SCALE, BASE_SCALE * 0.2, '默认缩放 = 200 px/km')
assert.equal(DEFAULT_SCALE, 200, '默认缩放数值')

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

// ---------- GridRenderer（画布内 fabric 网格层：typeRank 0.5） ----------
const { GridRenderer } = await import('../src/core/GridRenderer.js')
const gridCam = new Camera({ scale: BASE_SCALE })
const gridRegistered = []
const fakeGridRenderer = {
  removeObject() {},
  addLayerObject(id, key, obj, bounds, rank, z, extra) {
    gridRegistered.push({ id, key, z, typeRank: extra.typeRank })
  },
  sortObjects() {},
  requestSort() {},
  canvas: { requestRenderAll() {} },
}
const grid = new GridRenderer(fakeGridRenderer, gridCam)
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

// 网格对象注册为 typeRank 0.5（介于区域 0 与道路 1 之间），worldZ 0
gridCam.setScale(BASE_SCALE, undefined)
gridRegistered.length = 0
grid.resize(1000, 600) // 触发重建
assert.ok(gridRegistered.length > 0, '网格对象已注册')
for (const r of gridRegistered) {
  assert.equal(r.typeRank, 0.5, `网格 typeRank 0.5（${r.key}）`)
  assert.equal(r.z, 0, `网格 worldZ 0（${r.key}）`)
}
// 网格关闭：移除对象（无新注册）
gridRegistered.length = 0
grid.setVisible(false)
assert.equal(gridRegistered.length, 0, '网格隐藏：无对象注册')
grid.setVisible(true)
assert.ok(gridRegistered.length > 0, '网格显示：对象重新注册')

// 第 15 步：平移漂移 -> 网格重建（"无限延伸"：网格不只覆盖初始视口）
// 当前 scale = BASE_SCALE(1000)，视口 1000×600px = 1×0.6 世界单位
gridRegistered.length = 0
grid.resize(1000, 600)
assert.ok(grid._built, '重建后记录已生成范围 _built')
const builtBefore = { ...grid._built }
// 阈值内平移：不重建
gridRegistered.length = 0
gridCam.panBy(100, 0) // 0.1 世界单位，在 margin/2 阈值内
assert.equal(gridRegistered.length, 0, '阈值内平移不重建（网格已覆盖视口+外延）')
// 大平移：视口移出已生成范围 -> 自动重建（新范围跟随视口）
gridCam.panBy(1500, 0) // 累计 1.6 世界单位，超出阈值
assert.ok(gridRegistered.length > 0, '平移漂移触发网格重建（新范围生成）')
assert.ok(
  grid._built.minX !== builtBefore.minX && grid._built.maxX !== builtBefore.maxX,
  '网格生成范围随平移刷新（无限延伸，不再截断）'
)
assert.equal(grid._panDriftExceeded(), false, '重建后视口回到范围内')

// ---------- 数据模型 ----------
const { ROAD_PRESETS, getRoadPreset, getGradeRank } = await import('../src/models/roadPresets.js')
assert.deepEqual(
  {
    w: ROAD_PRESETS.primary.width,
    f: ROAD_PRESETS.primary.fill,
    s: ROAD_PRESETS.primary.stroke,
  },
  { w: 12, f: '#FBEDC0', s: '#F7CF91' },
  '主路预设'
)
assert.equal(ROAD_PRESETS.secondary.width, 8, '次路宽度')
assert.equal(ROAD_PRESETS.branch.width, 4, '支路宽度')
assert.equal(ROAD_PRESETS.expressway.width, 16, '快速路宽度')
assert.equal(ROAD_PRESETS.expressway.label, '快速路', '快速路标签')
assert.equal(getRoadPreset('unknown').id, 'secondary', '未知预设回退')
assert.equal(getGradeRank('expressway'), 3, '快速路等级权重最高')
assert.equal(getGradeRank('branch'), 0, '支路等级权重最低')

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
// NaN 防御：历史 bug 可能写入 NaN 假节点，载入时应过滤/归零
assert.equal(nodes.roundCoord(NaN), 0, 'roundCoord NaN 归零')
assert.equal(nodes.roundCoord(Infinity), 0, 'roundCoord Infinity 归零')
const withNan = nodes.normalizePoints([0, 0, 0, 0, 0, 0, 0, NaN, NaN, 0, NaN, NaN, NaN, NaN, 1, 1, 0, 1, 1, 1, 1])
assert.equal(nodes.nodeCount(withNan), 2, 'normalizePoints 过滤 NaN 节点')

// ---------- 节点删除语义 ----------
const del = nodes.deleteNode
const roadPts = [0, 0, 0, 0, 0, 0, 0, 10, 0, 0, 10, 0, 10, 0, 20, 5, 0, 20, 5, 20, 5]
assert.equal(del(roadPts, 1).action, 'remove', '中间节点删除整条')
assert.equal(del(roadPts, 0).action, 'shorten', '端点删除缩短')
assert.equal(nodes.nodeCount(del(roadPts, 0).points), 2, '缩短后节点数')
assert.equal(del([0, 0, 0, 0, 0, 0, 0, 5, 5, 0, 5, 5, 5, 5], 0).action, 'remove', '剩余不足 2 节点删整条')
assert.equal(del(roadPts, 9).action, 'none', '越界索引')

const { createEmptyMap, createRoad, createRegion, createBasemap } = await import('../src/models/mapData.js')
const m = createEmptyMap()
assert.deepEqual(
  Object.keys(m),
  ['version', 'crs', 'background', 'roads', 'regions', 'rails', 'pois', 'texts', 'styles', 'basemaps', 'poiIcons'],
  '根结构字段'
)
assert.equal(m.background, 'transparent', 'background 缺省透明')
assert.deepEqual(m.styles, [], 'styles 初始为空数组')
assert.deepEqual(m.basemaps, [], 'basemaps 初始无底图（多图数组）')
assert.deepEqual(m.crs, { type: 'local', scale: 1 }, 'crs 缺省 1 世界单位 = 1km')
const bm = createBasemap({ id: 'bm_1', src: 'data:x', x: 1, y: 2, worldWidth: 5, worldHeight: 3 })
assert.equal(bm.worldWidth, 5, 'createBasemap 世界宽')
assert.equal(bm.rotation, 0, 'createBasemap 旋转缺省 0')
assert.equal(bm.opacity, 1, 'createBasemap 透明度缺省 1')
assert.equal(bm.visible, true, 'createBasemap 缺省可见')

// ---------- 单位换算 / nice 距离 / 校准（第 11 步纯函数） ----------
const su = await import('../src/models/scaleUtils.js')
assert.equal(su.toKm(1, 'km'), 1, '1 km')
assert.equal(su.toKm(500, 'm'), 0.5, '500 m = 0.5 km')
assert.equal(su.toKm(1, 'li'), 0.5, '1 里 = 0.5 km')
assert.ok(Math.abs(su.toKm(1, 'mile') - 1.609344) < 1e-9, '1 英里 = 1.609344 km')
assert.equal(su.toKm(2, 'custom', 30), 0.06, '2 × 30m 自定义 = 0.06 km')
assert.equal(su.toKm(0, 'km'), 0, '非法距离返回 0')
assert.equal(su.kmToWorld(2, 1), 2, '1 单位=1km：2km = 2 世界单位')
assert.equal(su.kmToWorld(1, 0.5), 2, '1 单位=0.5km：1km = 2 世界单位')
assert.equal(su.worldToKm(2, 0.5), 1, 'worldToKm 反向')
const nd1 = su.niceDistance(0.001) // 100% 缩放，1px = 0.001km
assert.ok(nd1.px >= 60 && nd1.px <= 120, `nice 距离在 60~120px（实际 ${nd1.px}px / ${nd1.km}km）`)
const nd2 = su.niceDistance(0.2) // 20% 缩放
assert.ok(nd2.px >= 60 && nd2.px <= 120, `20% 缩放 nice 距离（${nd2.px}px / ${nd2.km}km）`)
assert.equal(su.formatKm(0.5), '500 m', 'formatKm 亚千米用米')
assert.equal(su.formatKm(2), '2 km', 'formatKm 千米')
assert.equal(su.calibrateWorldWidth(2000, 100, 1, 1), 20, '校准：2000px 宽、100px=1km -> 宽 20 世界单位')
assert.equal(su.calibrateWorldWidth(2000, 100, 0.5, 0.5), 20, '校准换算：0.5km 距离 + 0.5km/单位')
assert.equal(su.isHexColor('#abc'), true, '3 位 hex')
assert.equal(su.isHexColor('#a1b2c3'), true, '6 位 hex')
assert.equal(su.isHexColor('red'), false, '非 hex 拒绝')
const r = createRoad({ id: 'r1', preset: 'primary', points: [1, 2, 0] })
assert.equal(r.width, 12, 'createRoad 填充预设')
assert.equal(r.fill, '#FBEDC0', 'createRoad 填充颜色')
assert.equal(r.stroke, '#F7CF91', 'createRoad 描边颜色')
assert.equal(r.points.length, 7, 'createRoad 归一化到 stride 7')

// ---------- 引桥遮盖（端点外"多画一段"，主曲线原样不拉伸） ----------
const { ptsToPath, segPathDWithAppend } = await import('../src/core/RoadRenderer.js')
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

// ---------- 引桥遮盖（端点外"多画一段"，主曲线原样不拉伸） ----------
// 直线段：起点前加 M a' L a，终点后加 L b'（world 坐标，bx/by=0）
const segLine = {
  a: { x: 0, y: 0, ox: 0, oy: 0, ix: 0, iy: 0 },
  b: { x: 10, y: 0, ox: 10, oy: 0, ix: 10, iy: 0 },
  c1: { x: 0, y: 0 },
  c2: { x: 10, y: 0 },
}
assert.equal(segPathDWithAppend(segLine, 0, 0, 1, 2), 'M -1 0 L 0 0 L 10 0 L 12 0', '直线段两端追加（主路径原样）')
assert.equal(segPathDWithAppend(segLine, 0, 0, 0, 0), 'M 0 0 L 10 0', '追加量为 0 时与原路径一致')
// 贝塞尔段：起点前加 M a' L a（沿曲线走向），主曲线 C 原样；终点后加 L b'
const segCurve = {
  a: { x: 0, y: 0, ox: 2, oy: 0, ix: 0, iy: 0 },
  b: { x: 10, y: 0, ox: 10, oy: 0, ix: 8, iy: 0 },
  c1: { x: 2, y: 0 },
  c2: { x: 8, y: 0 },
}
assert.equal(segPathDWithAppend(segCurve, 0, 0, 1, 0), 'M -1 0 L 0 0 C 2 0, 8 0, 10 0', '贝塞尔段起点追加、主曲线原样')
assert.equal(segPathDWithAppend(segCurve, 0, 0, 0, 1), 'M 0 0 C 2 0, 8 0, 10 0 L 11 0', '贝塞尔段终点追加、主曲线原样')
// 退化切线（角点 + 单侧手柄）：追加方向 = 路径实际走向（曲线弯曲方向），而非段直线方向
const segDeg = {
  a: { x: 0, y: 0, ox: 0, oy: 0, ix: 0, iy: 0 },
  b: { x: 20, y: 0, ox: 20, oy: 0, ix: 16, iy: 8 },
  c1: { x: 0, y: 0 },
  c2: { x: 16, y: 8 },
}
const degOut = segPathDWithAppend(segDeg, 0, 0, 1, 0)
assert.ok(degOut.startsWith('M -0.895'), `退化切线沿曲线走向追加（实际 ${degOut}，非直线 -1 0）`)
// 直角拐角：高段（垂直）起点在上桥端，前一段（水平）从左侧进入——
// 起点追加应沿前一段走向（水平），"学"路径的直角弯折，而非当前段切线（垂直）
const segV = {
  a: { x: 10, y: 0, ox: 10, oy: 0, ix: 10, iy: 0 },
  b: { x: 10, y: 10, ox: 10, oy: 10, ix: 10, iy: 10 },
  c1: { x: 10, y: 0 },
  c2: { x: 10, y: 10 },
}
assert.equal(
  segPathDWithAppend(segV, 0, 0, 1, 0, { x: 1, y: 0 }, null),
  'M 9 0 L 10 0 L 10 10',
  '拐角处起点追加沿前一段方向（水平），学路径直角弯折'
)
// 无相邻段（首段）时回落自身切线（垂直）
assert.equal(segPathDWithAppend(segV, 0, 0, 1, 0), 'M 10 -1 L 10 0 L 10 10', '无相邻段时起点追加沿自身切线（垂直）')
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

// ---------- 元老级 bug：setMap 恢复 id 计数（曾清零导致新 id 与存档重复） ----------
const storeSeq = new MapStore()
storeSeq.setMap({
  version: 1,
  crs: { type: 'local', scale: 1 },
  background: 'transparent',
  roads: [
    { id: 'road_1', z: 0, points: [0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 1, 0], closed: false },
    { id: 'road_2', z: 0, points: [0, 0, 0, 0, 0, 0, 0, 1, 1, 0, 1, 1, 1, 1], closed: false },
  ],
  regions: [{ id: 'region_7', type: 'land', points: [0, 0, 0, 1, 0, 0, 1, 1, 0] }],
  rails: [],
  pois: [],
})
const newRoad = storeSeq.addRoad({ preset: 'branch', points: [0, 0, 0, 5, 5, 0] })
assert.equal(newRoad.id, 'road_8', 'setMap 后新 id 从存档最大编号继续（region_7 抬高共享计数器，不重复）')
const newRegion = storeSeq.addRegion({ type: 'water', points: [0, 0, 0, 1, 0, 0, 1, 1, 0] })
assert.equal(newRegion.id, 'region_9', '区域 id 与既有 region_7 不重复（共享同一计数器）')

// ---------- normalizeMap：重复 id 去重（修复历史 bug 污染存档） ----------
const persDup = await import('../src/store/persistence.js')
const dedup = persDup.normalizeMap({
  version: 1,
  roads: [
    { id: 'road_1', z: 0, points: [0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 1, 0], closed: false },
    { id: 'road_1', z: 0, points: [2, 2, 0, 2, 2, 0, 2, 2, 3, 2, 0, 3, 2, 3], closed: false },
    { id: 'road_3', z: 0, points: [4, 4, 0, 4, 4, 0, 4, 4, 5, 4, 0, 5, 4, 5], closed: false },
  ],
  regions: [],
  rails: [],
  pois: [],
})
const dupIds = dedup.roads.map((r) => r.id)
assert.equal(new Set(dupIds).size, dupIds.length, 'normalizeMap 去重后 id 唯一')
assert.equal(dupIds[0], 'road_1', '第一条重复 id 保留原名')
assert.equal(dupIds[1], 'road_4', '第二条重复 id 重编（接最大编号之后，不与 road_3 冲突）')
assert.equal(dupIds[2], 'road_3', '未冲突 id 不变')

// ---------- 第 11 步：store 新能力（背景自定义色 / 地图单位 / 底图） ----------
const storeBg = new MapStore()
assert.equal(storeBg.setBackground('#f5f5f5'), '#f5f5f5', '背景支持自定义 hex')
assert.equal(storeBg.getMap().background, '#f5f5f5', 'hex 背景已写入')
assert.equal(storeBg.setBackground('bogus'), undefined, '非法背景拒绝')
assert.equal(storeBg.setMapUnit(0.5), 0.5, '地图单位 0.5km/世界单位')
assert.equal(storeBg.getMap().crs.scale, 0.5, 'crs.scale 已更新')
assert.equal(storeBg.setMapUnit(-1), undefined, '非法单位拒绝')
storeBg.addBasemap({ src: 'data:x', worldWidth: 8, worldHeight: 6, x: 1, y: 1 })
const bm1 = storeBg.getMap().basemaps[0]
assert.ok(bm1.id.startsWith('bm_'), 'addBasemap 自动 id')
assert.equal(bm1.worldWidth, 8, 'addBasemap 写入')
assert.equal(storeBg.updateBasemap(bm1.id, { opacity: 0.6 }).opacity, 0.6, 'updateBasemap 更新字段')
assert.equal(storeBg.getBasemap(bm1.id).opacity, 0.6, 'getBasemap 按 id 查')
assert.equal(storeBg.addBasemap({ src: 'data:x', worldWidth: 4, worldHeight: 3 }).id, 'bm_2', '多图 id 递增')
assert.equal(storeBg.removeBasemap(bm1.id), true, 'removeBasemap 成功')
assert.equal(storeBg.getMap().basemaps.length, 1, '删除后剩 1 张')

// ---------- 第 11 步：normalizeMap 底图/crs 缺省 + 旧单图迁移 ----------
const pers11 = await import('../src/store/persistence.js')
const bmNorm = pers11.normalizeMap({
  version: 1,
  roads: [],
  regions: [],
  rails: [],
  pois: [],
  basemap: { src: 'data:x', x: 1, y: 2, worldWidth: 10, worldHeight: 5 },
})
assert.equal(bmNorm.basemaps.length, 1, '旧单图 basemap 迁移为 basemaps 数组')
assert.equal(bmNorm.basemap, undefined, '旧 basemap 字段移除')
assert.equal(bmNorm.basemaps[0].visible, true, '底图 visible 缺省 true')
assert.equal(bmNorm.basemaps[0].opacity, 1, '底图 opacity 缺省 1')
assert.equal(bmNorm.basemaps[0].rotation, 0, '底图 rotation 缺省 0')
assert.equal(bmNorm.crs.scale, 1, 'crs.scale 缺省 1')
const bmNoBasemap = pers11.normalizeMap({ version: 1, roads: [], regions: [], rails: [], pois: [] })
assert.deepEqual(bmNoBasemap.basemaps, [], '无底图字段 -> 空数组')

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

// ---------- 共享路口判定（自动加点已取消） ----------
const ri = await import('../src/core/roadIntersections.js')
const sharedA = createRoad({ id: 'sa', z: 0, points: [0, 0, 0, 5, 0, 0] })
const sharedB = createRoad({ id: 'sb', z: 0, points: [0, 0, 0, 0, 5, 0] }) // 与 A 共享端点 (0,0)
assert.equal(ri.isSharedIntersection([sharedA, sharedB], 'sa', 0), true, '共享路口判定')
assert.equal(ri.isSharedIntersection([sharedA, sharedB], 'sa', 1), false, '非共享节点')

// ---------- 节点工具 ----------
assert.equal(nodes.nodeCount(nodes.removeVertex(roadPts, 1).points), 2, 'removeVertex 中间节点')
// 右键删点保留相邻贝塞尔手柄（不清成角点）
const bezierPts = nodes.normalizePoints([0, 0, 0, 0, 0, 2, 0, 10, 0, 0, 8, -1, 10, 0, 20, 0, 0, 18, 1, 20, 0])
// 节点0出向=(2,0)，节点2入向=(18,1)，删中间节点后应保留
const delBez = nodes.removeVertex(bezierPts, 1)
assert.equal(delBez.action, 'vertex', 'removeVertex 中间节点动作')
const db0 = nodes.getNode(delBez.points, 0)
const db1 = nodes.getNode(delBez.points, 1)
assert.equal(db0.ox, 2, '删点保留前节点出向手柄 x')
assert.equal(db0.oy, 0, '删点保留前节点出向手柄 y')
assert.equal(db1.ix, 18, '删点保留后节点入向手柄 x')
assert.equal(db1.iy, 1, '删点保留后节点入向手柄 y')
assert.equal(nodes.nodeCount(nodes.insertNode(roadPts, 1, { x: 5, y: 5 })), 4, 'insertNode')
const closedRoad = createRoad({ id: 'r2', preset: 'primary', points: [1, 2, 0, 3, 4, 0], closed: true })
assert.equal(closedRoad.closed, true, 'closed 标记')

// ---------- 反转路径（钢笔端点续绘） ----------
const revPts = nodes.normalizePoints([0, 0, 0, 0, 0, 2, 0, 10, 0, 0, 8, -1, 10, 0])
const reversed = nodes.reversePoints(revPts)
assert.equal(nodes.nodeCount(reversed), 2, 'reversePoints 节点数不变')
assert.equal(reversed[0], 10, '反转后首节点 = 原末节点 x')
const r0 = nodes.getNode(reversed, 0)
assert.deepEqual(
  { x: r0.x, y: r0.y, ix: r0.ix, iy: r0.iy, ox: r0.ox, oy: r0.oy },
  { x: 10, y: 0, ix: 10, iy: 0, ox: 8, oy: -1 },
  'reversePoints 手柄角色互换（旧入向 8,-1 -> 新出向；旧出向 10,0 -> 新入向）'
)
const rr = nodes.reversePoints(reversed)
assert.equal(rr.length, revPts.length, '反转两次长度不变')
for (let i = 0; i < rr.length; i++) assert.equal(rr[i], revPts[i], `反转两次 = 原样（第 ${i} 值）`)
const revOne = nodes.reversePoints(nodes.normalizePoints([1, 2, 0]))
assert.equal(nodes.nodeCount(revOne), 1, '单节点反转节点数不变')
assert.equal(revOne[0], 1, '单节点反转坐标保留')
assert.equal(revOne[3], 1, '单节点反转手柄保留')

// ---------- 节点级样式辅助 ----------
assert.deepEqual(nodes.normalizeNodeStyles(null, 3), [null, null, null], 'normalizeNodeStyles 补 null')
assert.deepEqual(
  nodes.normalizeNodeStyles([{ fill: '#f00' }, null, { width: 5 }, 'x'], 3),
  [{ fill: '#f00' }, null, { width: 5 }],
  'normalizeNodeStyles 对齐/截断'
)
assert.deepEqual(nodes.insertNodeStyleAt([null, null], 1, 2), [null, null, null], 'insertNodeStyleAt 插入 null')
assert.deepEqual(nodes.deleteNodeStyleAt([{ fill: '#f00' }, null, null], 0, 3), [null, null], 'deleteNodeStyleAt 删除')
assert.deepEqual(
  nodes.reverseNodeStyles([{ fill: '#f00' }, null, { width: 5 }]),
  [{ width: 5 }, null, { fill: '#f00' }],
  'reverseNodeStyles 反转'
)

// ---------- 旧样式字段迁移（color -> fill / outlineColor -> stroke） ----------
const pers2 = await import('../src/store/persistence.js')
const migrated = pers2.normalizeMap({
  version: 1,
  roads: [
    {
      id: 'r',
      z: 0,
      color: '#FFFFFF',
      outlineColor: '#000000',
      width: 4,
      points: [0, 0, 0, 0, 0, 0, 0, 1, 1, 0, 1, 1, 1, 1],
      closed: false,
    },
  ],
  regions: [],
  rails: [],
  pois: [],
})
assert.equal(migrated.roads[0].fill, '#FFFFFF', '旧 color 迁移 fill')
assert.equal(migrated.roads[0].stroke, '#000000', '旧 outlineColor 迁移 stroke')
assert.equal(migrated.roads[0].color, undefined, '旧 color 字段移除')
assert.equal(migrated.roads[0].outlineColor, undefined, '旧 outlineColor 字段移除')
assert.deepEqual(migrated.roads[0].nodeStyles, [null, null], '载入后 nodeStyles 对齐')

// ---------- 旧版 Z 数据迁移（道路级编辑只改 road.z，节点 z 保持 0） ----------
const zMig = pers2.normalizeMap({
  version: 1,
  roads: [
    { id: 'r', z: 2, points: [0, 0, 0, 0, 0, 0, 0, 5, 5, 0, 5, 5, 5, 5], closed: false },
    { id: 'rn', z: -1, points: [0, 0, 0, 0, 0, 0, 0, 5, 5, 0, 5, 5, 5, 5], closed: false },
  ],
  regions: [],
  rails: [],
  pois: [],
})
assert.equal(zMig.roads[0].points[2], 2, '旧数据 road.z=2 -> 节点 z 同步为 2')
assert.equal(zMig.roads[0].points[9], 2, '旧数据全部节点同步')
assert.equal(zMig.roads[1].points[2], -1, '旧数据 road.z=-1 -> 节点 z 同步为 -1（负 Z 生效）')

// ---------- 区域类型预设（用户确认色板 + 类型级共享 Z） ----------
const rp = await import('../src/models/regionPresets.js')
assert.deepEqual(
  {
    land: rp.REGION_TYPES.land.fill,
    green: rp.REGION_TYPES.green.fill,
    water: rp.REGION_TYPES.water.fill,
  },
  { land: '#F1F3F9', green: '#CAEEC7', water: '#A1DAF3' },
  '区域预设色板（用户确认）'
)
assert.deepEqual(rp.REGION_TYPE_Z, { land: -3, green: -2, water: -1 }, '类型级共享 Z：陆地 < 绿地 < 水域')
assert.equal(rp.darken('#F1F3F9', 0.15), '#CDCFD4', '描边默认 = 填充压暗 15%')
assert.equal(rp.darken('#CAEEC7', 0.15), '#ACCAA9', '绿地描边推导')
assert.equal(rp.darken('#A1DAF3', 0.15), '#89B9CF', '水域描边推导')
assert.equal(rp.getRegionType('unknown'), rp.REGION_TYPES.land, '未知类型回退陆地')
assert.equal(rp.getRegionTypeZ('water'), -1, '类型 z 查询')

// ---------- createRegion（fill/stroke 缺省 + 节点 z 同步类型 z） ----------
const reg = createRegion({ id: 'rg1', type: 'water', points: [0, 0, 0, 1, 0, 0, 1, 1, 0] })
assert.equal(reg.type, 'water', 'createRegion 类型')
assert.equal(reg.z, -1, 'createRegion z = 类型 z')
assert.equal(reg.fill, '#A1DAF3', 'createRegion 缺省 fill 取类型预设')
assert.equal(reg.stroke, '#89B9CF', 'createRegion 缺省 stroke = 压暗 15%')
assert.equal(reg.closed, true, '区域恒闭合')
assert.equal(nodes.getNode(reg.points, 0).z, -1, '节点 z 同步类型 z')
assert.equal(nodes.getNode(reg.points, 2).z, -1, '末节点 z 同步')
assert.equal(reg.opacity, 1, 'opacity 缺省 1')

// ---------- pointInPolygon（射线法，凹多边形/边界） ----------
const pip = geo.pointInPolygon
const square = [
  { x: 0, y: 0 },
  { x: 2, y: 0 },
  { x: 2, y: 2 },
  { x: 0, y: 2 },
]
assert.equal(pip(1, 1, square), true, '正方形内部')
assert.equal(pip(3, 1, square), false, '正方形外部')
assert.equal(pip(2, 1, square), true, '边界点视为在内')
assert.equal(pip(0, 0, square), true, '顶点视为在内')
const concave = [
  { x: 0, y: 0 },
  { x: 3, y: 0 },
  { x: 3, y: 3 },
  { x: 1.5, y: 1 },
  { x: 0, y: 3 },
]
assert.equal(pip(1.5, 0.5, concave), true, '凹多边形主体内部')
assert.equal(pip(1.5, 2, concave), false, '凹多边形 V 形切口外')
assert.equal(pip(0, 0, []), false, '空多边形')
assert.equal(pip(1, 1, [{ x: 0, y: 0 }]), false, '少于 3 点返回 false')

// ---------- normalizeMap：区域默认 + background ----------
const pers3 = await import('../src/store/persistence.js')
const rNorm = pers3.normalizeMap({
  version: 1,
  roads: [],
  regions: [{ id: 'rg', type: 'water', points: [0, 0, 0, 1, 0, 0, 1, 1, 0] }],
  rails: [],
  pois: [],
})
assert.equal(rNorm.background, 'transparent', 'background 缺省透明')
assert.equal(rNorm.regions[0].fill, '#A1DAF3', 'normalize 补 fill')
assert.equal(rNorm.regions[0].stroke, '#89B9CF', 'normalize 补 stroke')
assert.equal(rNorm.regions[0].z, -1, 'normalize 补 z（类型级）')
assert.equal(nodes.getNode(rNorm.regions[0].points, 1).z, -1, 'normalize 节点 z 同步类型 z')
const rNorm2 = pers3.normalizeMap({
  version: 1,
  roads: [],
  regions: [{ id: 'rg', type: 'bogus', points: [0, 0, 0, 1, 0, 0, 1, 1, 0] }],
  rails: [],
  pois: [],
})
assert.equal(rNorm2.regions[0].type, 'land', '未知类型回退陆地')
assert.equal(rNorm2.regions[0].z, -3, '未知类型 z 回退 -3')

// ---------- 铁路预设（数值由用户自行调整，仅断言代码不变量：id 结构 / 预设保留） ----------
const railP = await import('../src/models/railPresets.js')
assert.equal(railP.RAIL_PRESETS.rail.id, 'rail', '铁路预设自带 id')
assert.equal(railP.RAIL_PRESETS.metro.id, 'metro', '地铁预设自带 id')
assert.equal(railP.RAIL_PRESETS.air.id, 'air', '航线预设自带 id')
assert.equal(railP.getRailPreset('metro').id, 'metro', 'getRailPreset 返回带 id 预设')
assert.equal(railP.getRailPreset('bogus').id, 'rail', '未知预设回退铁路')
assert.ok(railP.describeRailPreset('rail').includes('黑白相间'), '铁路形态描述')
assert.ok(railP.describeRailPreset('air').includes('虚线'), '航线形态描述')
const { createRail } = await import('../src/models/mapData.js')
assert.equal(createRail({ id: 'm1', preset: 'metro', points: [0, 0, 0, 1, 0, 0] }).preset, 'metro', 'createRail 保留地铁 preset')
assert.equal(createRail({ id: 'a1', preset: 'air', points: [0, 0, 0, 1, 0, 0] }).preset, 'air', 'createRail 保留航线 preset')
assert.equal(createRail({ id: 'r1', preset: 'rail', points: [0, 0, 0, 1, 0, 0] }).preset, 'rail', 'createRail 保留铁路 preset')
// 载入旧存档：rail 缺省预设补齐为 'rail'
const persRail = await import('../src/store/persistence.js')
const railNorm = persRail.normalizeMap({
  version: 1,
  roads: [],
  regions: [],
  rails: [{ id: 'x', points: [0, 0, 0, 1, 0, 0], closed: false }],
  pois: [],
})
assert.equal(railNorm.rails[0].preset, 'rail', '旧存档 rail 缺省预设')

// ---------- 渲染层级排序键（typeRank 扩展） ----------
const { compareLayerData } = await import('../src/core/Renderer.js')
assert.ok(compareLayerData({ worldZ: 0, typeRank: 0 }, { worldZ: 0, typeRank: 1 }) < 0, '同 z：区域在道路下')
assert.ok(compareLayerData({ worldZ: -1, typeRank: 0 }, { worldZ: 0, typeRank: 0.5 }) < 0, '区域（-1, 0）在网格（0, 0.5）下')
assert.ok(compareLayerData({ worldZ: 0, typeRank: 0.5 }, { worldZ: 0, typeRank: 1 }) < 0, '网格（0, 0.5）在道路（0, 1）下')
assert.ok(compareLayerData({ worldZ: 0, typeRank: 1 }, { worldZ: 0, typeRank: 2 }) < 0, '同 z：道路在铁路下')
assert.ok(compareLayerData({ worldZ: 1, typeRank: 0 }, { worldZ: 0, typeRank: 1 }) > 0, 'worldZ 优先：z=1 区域高于 z=0 道路')
assert.ok(
  compareLayerData({ worldZ: 0, typeRank: 0, layerRank: 0 }, { worldZ: 0, typeRank: 0, layerRank: 1 }) < 0,
  '同类型：填充（rank0）在描边（rank1）下'
)
assert.ok(
  compareLayerData(
    { worldZ: 0, typeRank: 1, layerRank: 1, gradeRank: 2 },
    { worldZ: 0, typeRank: 1, layerRank: 1, gradeRank: 3 }
  ) < 0,
  '道路同层按等级：主路（grade2）在快速路（grade3）下'
)

// ---------- 自定义样式删除（removeStyle） ----------
const store2 = new MapStore()
const st1 = store2.addStyle({ id: 's1', name: '样式一' })
store2.addStyle({ id: 's2', name: '样式二' })
assert.equal(store2.getMap().styles.length, 2, 'addStyle 入栈')
assert.equal(store2.removeStyle('s1'), true, 'removeStyle 删除存在样式')
assert.equal(store2.getMap().styles.length, 1, '删除后数量')
assert.equal(store2.getMap().styles[0].id, 's2', '删除后保留其余')
assert.equal(store2.removeStyle('nope'), false, '删除不存在返回 false')
assert.equal(store2.removeStyle('s1'), false, '重复删除返回 false')

// ---------- 第 11 步：SVG path 变换（transformPathD） ----------
const { transformPathD } = await import('../src/utils/svgPath.js')
assert.equal(transformPathD('M 0 0 L 10 0', { sx: 2, sy: 2, tx: 1, ty: 1 }), 'M 1,1 L 21,1', '绝对坐标变换')
assert.equal(transformPathD('m 5 5 l 10 0', {}), 'M 5,5 L 15,5', '相对命令转绝对')
assert.equal(transformPathD('m 0 0 c 5 0 10 5 10 10', { tx: 100, ty: 200 }), 'M 100,200 C 105,200 115,205 125,215', '相对 C 链式累加')
assert.equal(transformPathD('M 1 1 h 5 v 5', {}), 'M 1,1 L 6,1 L 6,6', 'H/V 转 L')
assert.equal(transformPathD('M 0 0 Q 5 0 10 0 T 20 0', {}), 'M 0,0 Q 5,0 10,0 Q 15,0 20,0', 'T 反射控制点')
assert.equal(transformPathD('M 0 0 C 5 0 10 5 15 0 S 20 0 25 0', {}), 'M 0,0 C 5,0 10,5 15,0 C 20,-5 20,0 25,0', 'S 反射控制点')
assert.equal(transformPathD('M 0 0 L 5 5 Z', {}), 'M 0,0 L 5,5 Z', 'Z 保留')
assert.equal(transformPathD('', {}), '', '空输入返回空')
assert.equal(transformPathD('M 0 0 A 5 5 0 1 0 10 0', {}), 'M 0,0 A 5,5 0 1 0 10,0', 'A 弧线命令保留')

// ---------- 第 11 步：POI 预设（Remix Icon，26 图标 + 用户配色分组） ----------
const poiP = await import('../src/models/poiPresets.js')
assert.equal(Object.keys(poiP.POI_ICONS).length, 26, '内置 26 个图标')
for (const [id, icon] of Object.entries(poiP.POI_ICONS)) {
  assert.ok(icon.name && typeof icon.name === 'string', `图标 ${id} 有名称`)
  assert.ok(typeof icon.path === 'string' && icon.path.length > 10, `图标 ${id} 有 path 数据`)
}
assert.equal(poiP.POI_ICON_ORDER.length, 26, '图标顺序 26 项')
assert.equal(poiP.getPoiIcon('bogus').id, 'default', '未知图标回退默认')
assert.equal(poiP.getPoiIconColor('school'), '#2EC4D5', '教育/体育/默认组色')
assert.equal(poiP.getPoiIconColor('bus'), '#4677E8', '公共交通组色（含加油站/停车场）')
assert.equal(poiP.getPoiIconColor('gasStation'), '#4677E8', '加油站归公共交通组')
assert.equal(poiP.getPoiIconColor('parking'), '#4677E8', '停车场归公共交通组')
assert.equal(poiP.getPoiIconColor('community'), '#6981BB', 'community/office 组色')
assert.equal(poiP.getPoiIconColor('hotel'), '#A269E7', '娱乐购物酒店组色')
assert.equal(poiP.getPoiIconColor('hospital'), '#F45B6A', '医疗政府公安组色')
assert.equal(poiP.getPoiIconColor('forest'), '#33B977', '山林组色')
assert.equal(poiP.getPoiIconColor('museum'), '#CE603F', '文化古迹组色')
assert.equal(poiP.getPoiIconColor('restaurant'), '#FE7301', '餐饮银行组色')
assert.equal(poiP.getPoiIconColor('bank'), '#FE7301', '银行归餐饮组')
assert.equal(poiP.getPoiIconColor('custom:x'), poiP.POI_DEFAULT_COLOR, '自定义图标默认组色')
const grouped = new Set(poiP.POI_COLOR_GROUPS.flatMap((g) => g.icons))
assert.equal(grouped.size, 26, '配色分组覆盖全部图标')
for (const id of poiP.POI_ICON_ORDER) assert.ok(grouped.has(id), `图标 ${id} 已分组`)

// ---------- 第 11 步：水滴几何（尖端 = 锚点，屏幕恒定 k 折算） ----------
const pin1 = poiP.pinPathD(0, 0, 5, 3, 1)
assert.ok(pin1.startsWith('M 5,-25.5'), '水滴顶部在尖端上方（5, 3-28.5）')
assert.ok(pin1.includes('5,3'), '尖端 = 锚点 (5,3) 出现在路径中')
assert.ok(pin1.endsWith('Z'), '水滴闭合')
const pin2 = poiP.pinPathD(10, 20, 11, 22, 2)
assert.ok(pin2.startsWith('M 1,-55'), 'k 缩放：tip-base + 设计×k（11-10+0×2, 22-20-28.5×2=-55）')
assert.ok(pin2.includes('1,2'), '尖端 (tip-base) = (1,2) 出现在路径中')
const iconD = poiP.pinIconPathD(poiP.POI_ICONS.school.path)
assert.equal(iconD.startsWith('M 5.5,-14'), true, '图标中心对齐头部圆心（24→12 缩放 + 平移 -6,-23.5）')
assert.equal(poiP.PIN_ICON_FIT.scale, 1 / 2, 'svg 图标占头部 1/2（用户指定）')
const svgStr = poiP.poiIconSvg('school', '#2EC4D5')
assert.ok(svgStr.startsWith('<svg'), 'POI 预览 SVG 生成')
assert.ok(svgStr.includes('#2EC4D5'), '水滴填充组色')
assert.ok(svgStr.includes('#ffffff'), '图标白色')

// ---------- 第 11 步：createPoi 缺省字段 ----------
const { createPoi } = await import('../src/models/mapData.js')
const pp1 = createPoi({ id: 'poi_x', x: 1.2345678, y: -2.5 })
assert.equal(pp1.icon, 'default', 'icon 缺省 default')
assert.equal(pp1.label, '地点', 'label 缺省图标名')
assert.equal(pp1.color, '#2EC4D5', 'color 缺省默认组色')
assert.equal(pp1.x, 1.234568, 'x roundCoord 1mm 精度')
assert.equal(pp1.fixed, false, 'fixed 缺省 false（随缩放）')
const ppF = createPoi({ id: 'poi_f', icon: 'school', x: 0, y: 0, fixed: true })
assert.equal(ppF.fixed, true, 'createPoi 保存 fixed=true')
const pp2 = createPoi({ id: 'poi_y', x: 0, y: 0, icon: 'restaurant', label: '  ' })
assert.equal(pp2.label, '餐厅', '空白 label 回退默认名')
const pp3 = createPoi({ id: 'poi_z', icon: 'bogus', x: 1, y: 1 })
assert.equal(pp3.label, '地点', '未知图标默认名回退')
assert.equal(pp3.color, '#2EC4D5', '未知图标默认色')

// ---------- 第 11 步：MapStore POI / poiIcons CRUD ----------
const storeP = new MapStore()
const pa = storeP.addPoi({ x: 1, y: 2, icon: 'school' })
assert.ok(pa.id.startsWith('poi_'), 'addPoi 自动 id')
assert.equal(storeP.getPoi(pa.id).icon, 'school', 'getPoi')
storeP.updatePoi(pa.id, { label: '一中' })
assert.equal(storeP.getPoi(pa.id).label, '一中', 'updatePoi')
assert.equal(storeP.removePoi(pa.id), true, 'removePoi')
assert.equal(storeP.getPoi(pa.id), undefined, '删除后不存在')
const pic = storeP.addPoiIcon({ name: '我的', svg: '<svg><path d="M0 0"/></svg>' })
assert.ok(pic.id.startsWith('picon_'), 'addPoiIcon 自动 id')
assert.equal(storeP.getMap().poiIcons.length, 1, 'poiIcons 入栈')
assert.equal(storeP.removePoiIcon(pic.id), true, 'removePoiIcon')
// setMap 恢复计数器含 poiIcons（延续 id 复用修复纪律）
const storeSeqP = new MapStore()
storeSeqP.setMap({
  version: 1,
  crs: { type: 'local', scale: 1 },
  background: 'transparent',
  roads: [],
  regions: [],
  rails: [],
  pois: [{ id: 'poi_3', x: 0, y: 0 }],
  poiIcons: [{ id: 'picon_7', name: 'x', svg: '<svg/>' }],
})
const np = storeSeqP.addPoi({ x: 0, y: 0 })
assert.equal(np.id, 'poi_8', 'setMap 后 poi id 从最大编号继续（picon_7 抬高共享计数器）')

// ---------- 第 11 步：normalizeMap POI / poiIcons 补齐迁移 ----------
const persP = await import('../src/store/persistence.js')
const pNorm = persP.normalizeMap({
  version: 1,
  roads: [],
  regions: [],
  rails: [],
  pois: [
    { id: 'poi_1', x: '1.5', y: '2.5', icon: 'bogus', label: '地点甲' },
    { id: 'poi_2', x: 3, y: 4, icon: 'custom:missing' },
    { id: 'poi_3', x: 5, y: 6, icon: '<svg><path d="M0 0"/></svg>', label: '旧SVG' },
    { id: 'poi_4', x: 7, y: 8, icon: 'school' },
    { id: 'poi_5', x: 9, y: 10, icon: 'custom:picon_1' },
  ],
  poiIcons: [{ id: 'picon_1', name: '已有', svg: '<svg><path d="M0 0"/></svg>' }],
})
assert.equal(pNorm.pois[0].icon, 'default', '未知内置图标回退 default')
assert.equal(pNorm.pois[0].x, 1.5, '字符串坐标转数字')
assert.equal(pNorm.pois[0].color, '#2EC4D5', '缺省色补默认组色')
assert.equal(pNorm.pois[1].icon, 'default', 'custom 引用缺失回退 default')
assert.equal(pNorm.pois[2].icon, 'custom:picon_2', '旧 SVG 字符串迁移为 custom 引用（编号接续现有最大）')
assert.equal(pNorm.pois[2].label, '旧SVG', '旧格式 label 保留')
assert.equal(pNorm.poiIcons.length, 2, '迁移新增 poiIcons 项')
assert.equal(pNorm.pois[3].label, '学校', '内置图标 label 缺省取默认名')
assert.equal(pNorm.pois[3].color, '#2EC4D5', '内置图标 color 缺省取组色')
assert.equal(pNorm.pois[4].icon, 'custom:picon_1', '有效 custom 引用保留')
assert.equal(pNorm.pois[4].color, '#2EC4D5', 'custom 图标缺省色默认组色')
assert.equal(pNorm.pois[0].fixed, false, '旧存档 fixed 缺省 false（补齐）')
assert.equal(pNorm.pois[3].fixed, false, '无 fixed 字段补齐 false')

// ---------- 第 11 步：渲染层级（POI typeRank=3 恒最上；**整体分块**：groupKey=插入序优先，
//   后放置者整体在上——poi2 背景盖住 poi1 图标；部件内：背景0=文字0 < 图标1） ----------
assert.ok(compareLayerData({ worldZ: 0, typeRank: 2 }, { worldZ: 0, typeRank: 3 }) < 0, '同 z：铁路(2)在 POI(3) 下')
assert.ok(compareLayerData({ worldZ: 0, typeRank: 1 }, { worldZ: 0, typeRank: 3 }) < 0, '同 z：道路(1)在 POI(3) 下')
assert.ok(
  compareLayerData({ typeRank: 3, groupKey: 1, layerRank: 0 }, { typeRank: 3, groupKey: 0, layerRank: 1 }) > 0,
  'POI 整体分块：poi2 背景（groupKey1）在 poi1 图标（groupKey0）之上'
)
assert.ok(
  compareLayerData({ typeRank: 3, groupKey: 0, layerRank: 0 }, { typeRank: 3, groupKey: 0, layerRank: 1 }) < 0,
  'POI 部件内：背景(0) < 图标(1)'
)
assert.ok(
  compareLayerData({ typeRank: 3, groupKey: 0, layerRank: 0, segOrder: 0 }, { typeRank: 3, groupKey: 0, layerRank: 0, segOrder: 2 }) < 0,
  'POI 部件内：背景(seg0) < 文字(seg2)，文字与背景同层'
)

// ---------- 第 11 步：POI 尺寸随缩放因子（<30% 随缩放缩小；fixed 5% 阈值；<2% 隐藏阈值） ----------
assert.equal(poiP.poiSizeFactor(1), 1, '100% 缩放：满尺寸')
assert.equal(poiP.poiSizeFactor(0.5), 1, '50% 缩放：满尺寸')
assert.equal(poiP.poiSizeFactor(0.3), 1, '30% 边界：满尺寸（连续）')
assert.equal(poiP.poiSizeFactor(0.15), 0.5, '15% 缩放：半尺寸')
assert.equal(poiP.poiSizeFactor(0.06), 0.2, '6% 缩放：1/5 尺寸')
assert.equal(poiP.poiSizeFactor(0.02), 0.02 / 0.3, '2% 缩放：继续缩小（由渲染层隐藏）')
assert.equal(poiP.poiSizeFactor(0.1, poiP.POI_FIXED_MIN_ZOOM), 1, 'fixed：10% 缩放仍满尺寸（5% 阈值）')
assert.equal(poiP.poiSizeFactor(0.05, poiP.POI_FIXED_MIN_ZOOM), 1, 'fixed：5% 边界满尺寸')
assert.equal(poiP.poiSizeFactor(0.025, poiP.POI_FIXED_MIN_ZOOM), 0.5, 'fixed：2.5% 开始缩小（半尺寸）')
assert.equal(poiP.POI_MIN_ZOOM, 0.3, '缩放阈值 30%')
assert.equal(poiP.POI_FIXED_MIN_ZOOM, 0.05, 'fixed 缩放阈值 5%')
assert.equal(poiP.POI_HIDE_ZOOM, 0.02, '2% 自动隐藏阈值（fixed 除外）')

// ---------- 第 11 步：真实 PoiRenderer 标签渲染回归（fill 必须 = 水滴颜色，防白字回归） ----------
{
  function makeFakeCanvas() {
    const calls = []
    const ctx = {
      fillStyle: '',
      strokeStyle: '',
      calls,
      save() {},
      restore() {},
      translate() {},
      rotate() {},
      scale() {},
      setTransform() {},
      transform() {},
      beginPath() {},
      moveTo() {},
      lineTo() {},
      bezierCurveTo() {},
      quadraticCurveTo() {},
      closePath() {},
      fill() {},
      stroke() {},
      rect() {},
      arc() {},
      clip() {},
      fillRect() {},
      strokeRect() {},
      clearRect() {},
      setLineDash() {},
      fillText(t, x, y) {
        calls.push({ op: 'fill', style: ctx.fillStyle, text: t, font: ctx.font })
      },
      strokeText(t, x, y) {
        calls.push({ op: 'stroke', style: ctx.strokeStyle, text: t, font: ctx.font })
      },
      measureText(t) {
        return { width: String(t).length * 10 }
      },
      createLinearGradient() {
        return { addColorStop() {} }
      },
      createRadialGradient() {
        return { addColorStop() {} }
      },
      createPattern() {
        return {}
      },
      getImageData() {
        return { data: new Uint8ClampedArray(4) }
      },
      putImageData() {},
      drawImage() {},
    }
    const canvas = {
      getContext: () => ctx,
      width: 1200,
      height: 800,
      style: { cssText: '' },
      setAttribute() {},
      getAttribute: () => null,
      hasAttribute: () => false,
      removeAttribute() {},
      classList: { add() {}, remove() {} },
      addEventListener() {},
      removeEventListener() {},
      toDataURL: () => 'data:image/png;base64,',
    }
    ctx.canvas = canvas
    ctx.direction = 'ltr'
    ctx.textAlign = 'left'
    return { canvas, ctx }
  }
  const main = makeFakeCanvas()
  global.window = global
  global.requestAnimationFrame = (fn) => setTimeout(fn, 0)
  global.cancelAnimationFrame = (id) => clearTimeout(id)
  global.document = {
    createElement: (tag) => (tag === 'canvas' ? makeFakeCanvas().canvas : { style: {}, appendChild() {} }),
    getElementById: () => null,
    body: { appendChild() {} },
    addEventListener() {},
    removeEventListener() {},
  }
  global.DOMParser = class {
    parseFromString() {
      return { querySelector: () => null, querySelectorAll: () => [] }
    }
  }
  const { StaticCanvas } = await import('fabric')
  const { Camera } = await import('../src/core/Camera.js')
  const { PoiRenderer } = await import('../src/core/PoiRenderer.js')
  const { createPoi } = await import('../src/models/mapData.js')
  const sc = new StaticCanvas(main.canvas)
  // 30% 缩放（新阈值边界，s=1）：世界字号 = 24/300 = 0.08px，屏幕 = 0.08×300 = 24px
  const camera = new Camera({ scale: 300, offsetX: 600, offsetY: 400, baseX: 0, baseY: 0 })
  sc.setViewportTransform([300, 0, 0, 300, 600, 400])
  const fakeRenderer = {
    canvas: sc,
    addLayerObject(id, key, obj, bounds, rank, z, extra) {
      obj.data = { ...(obj.data || {}), ...extra, worldId: id, layerKey: key, worldBounds: bounds, layerRank: rank, worldZ: z }
      registeredRanks.push({ key, rank })
      sc.add(obj)
    },
    removeObject() {},
    sortObjects() {},
    requestSort() {},
    requestRenderAll() {},
  }
  const registeredRanks = []
  const poiRenderer = new PoiRenderer(fakeRenderer, camera, { getPoiIcons: () => [] })
  const poi = createPoi({ id: 'poi_1', icon: 'school', x: 0, y: 0 })
  poiRenderer.sync([poi])
  sc.renderAll()
  const labelFills = main.ctx.calls.filter((c) => c.op === 'fill' && typeof c.text === 'string' && c.text.trim())
  const labelStrokes = main.ctx.calls.filter((c) => c.op === 'stroke' && typeof c.text === 'string' && c.text.trim())
  // P4 双层 Text：上层填充 = 水滴色；下层描边 = 白色
  assert.ok(
    labelFills.some((c) => c.style === '#2EC4D5'),
    `P4 上层填充 Text fill = 水滴色 #2EC4D5（实际 ${labelFills.map((c) => c.style).join(',')}）`
  )
  assert.ok(
    labelFills.some((c) => c.style === 'transparent'),
    'P4 下层轮廓 Text fill = transparent（仅描边可见）'
  )
  assert.ok(
    labelStrokes.some((c) => c.style === '#ffffff'),
    'P4 下层轮廓 Text stroke = #ffffff'
  )
  // 字号：30% 缩放（s=1）世界字号 = 24/scale = 0.08px；屏幕 = 0.08×300 = 24px 恒定
  const fontUsed = [...new Set(main.ctx.calls.filter((c) => c.op === 'fill' || c.op === 'stroke').map((c) => c.font))]
  const fontNums = fontUsed.map((f) => {
    const m = /([\d.]+)px/.exec(f || '')
    return m ? Number(m[1]) : NaN
  })
  assert.ok(
    fontNums.length > 0 && fontNums.every((n) => Math.abs(n - 24 / 300) < 1e-6),
    `标签世界字号 = 24/scale（scale=300 → 0.08px，实际 ${fontNums.join(',')}）`
  )
  // 图层排序（用户确认）：下层轮廓 rank 0（与背景同层）、上层填充 rank 1（图标层）
  const outlineRank = registeredRanks.find((r) => r.key.endsWith(':p2'))
  const bodyRank = registeredRanks.find((r) => r.key.endsWith(':p3'))
  assert.ok(outlineRank && outlineRank.rank === 0, '下层描边轮廓 Text rank=0（与背景同层）')
  assert.ok(bodyRank && bodyRank.rank === 1, '上层填充 Text rank=1（图标层）')
  assert.ok(
    compareLayerData({ typeRank: 3, groupKey: 0, layerRank: 0 }, { typeRank: 3, groupKey: 0, layerRank: 1 }) < 0,
    '下层描边轮廓(rank0) 在 上层填充(rank1) 之下'
  )
  delete global.document
  delete global.window
  delete global.DOMParser
}

// ---------- 第 14 步回归：道路曲线渲染（贝塞尔圆弧不失效）+ LOD 门控 ----------
{
  const makeFakeCanvas = () => {
    const calls = []
    const ctx = new Proxy(
      {},
      {
        get(_, prop) {
          if (prop === 'canvas') return canvas
          if (prop === 'measureText') return () => ({ width: 10 })
          if (prop === 'createLinearGradient') return () => ({ addColorStop() {} })
          if (prop === 'getImageData') return () => ({ data: new Uint8ClampedArray(4) })
          return (...args) => {
            calls.push({ op: prop, args })
          }
        },
        set() {
          return true
        },
      }
    )
    const canvas = {
      getContext: () => ctx,
      width: 800,
      height: 600,
      style: { cssText: '' },
      setAttribute() {},
      getAttribute: () => null,
      hasAttribute: () => false,
      removeAttribute() {},
      classList: { add() {}, remove() {} },
      addEventListener() {},
      removeEventListener() {},
      toDataURL: () => 'data:image/png;base64,',
    }
    ctx.canvas = canvas
    return { canvas, ctx, calls }
  }
  const main = makeFakeCanvas()
  global.window = global
  global.requestAnimationFrame = (fn) => setTimeout(fn, 0)
  global.cancelAnimationFrame = (id) => clearTimeout(id)
  global.document = {
    createElement: (tag) => (tag === 'canvas' ? makeFakeCanvas().canvas : { style: {}, appendChild() {} }),
    getElementById: () => null,
    body: { appendChild() {} },
    addEventListener() {},
    removeEventListener() {},
  }
  const { StaticCanvas } = await import('fabric')
  const { Camera } = await import('../src/core/Camera.js')
  const { RoadRenderer } = await import('../src/core/RoadRenderer.js')
  const { RailRenderer } = await import('../src/core/RailRenderer.js')
  const { pushNode } = await import('../src/models/nodes.js')
  const sc = new StaticCanvas(main.canvas)
  const camera = new Camera({ scale: 200, offsetX: 400, offsetY: 300, baseX: 0, baseY: 0 }) // 20% 默认视图
  const created = []
  const fakeRenderer = {
    canvas: sc,
    addLayerObject(id, key, obj, bounds, rank, z, extra) {
      obj.data = { ...(obj.data || {}), ...extra, worldId: id, layerKey: key, worldBounds: bounds, layerRank: rank, worldZ: z }
      created.push(obj)
      sc.add(obj)
    },
    removeObject() {},
    sortObjects() {},
    requestSort() {},
    requestRenderAll() {},
  }
  // 平滑点道路（贝塞尔）：节点 (0,0) 出向手柄 (1,1)，节点 (2,0) 入向手柄 (1,-1) -> 曲线段
  const roadPts = []
  pushNode(roadPts, { x: 0, y: 0, z: 0, ox: 1, oy: 1, ix: 0, iy: 0 })
  pushNode(roadPts, { x: 2, y: 0, z: 0, ox: 2, oy: 0, ix: 1, iy: -1 })
  const rr = new RoadRenderer(fakeRenderer, camera)
  rr.sync([
    {
      id: 'road_c1', z: 0, preset: 'secondary', styleId: 'preset:secondary', width: 8,
      fill: '#ffffff', stroke: '#BBC3BF', closed: false, nodeStyles: [], points: roadPts,
    },
  ])
  const pathD = created.map((o) => JSON.stringify(o.path)).join(' ')
  assert.ok(pathD.includes('"C"'), `20% 缩放曲线段渲染为贝塞尔 C 命令（实际：${pathD.slice(0, 80)}…）`)
  assert.ok(!pathD.includes('M 0 0 L 2 0'), '曲线段不是直线')
  // 角点道路 -> 直线
  const cornerPts = []
  pushNode(cornerPts, { x: 0, y: 0, z: 0 })
  pushNode(cornerPts, { x: 2, y: 0, z: 0 })
  created.length = 0
  rr.sync([
    {
      id: 'road_c2', z: 0, preset: 'secondary', styleId: 'preset:secondary', width: 8,
      fill: '#ffffff', stroke: '#BBC3BF', closed: false, nodeStyles: [], points: cornerPts,
    },
  ])
  const cornerD = created.map((o) => JSON.stringify(o.path)).join(' ')
  assert.ok(cornerD.includes('"L"') && !cornerD.includes('"C"'), '角点道路渲染为直线')
  // LOD 门控：20% 缩放下大节点道路不抽稀（仍是逐段渲染、含曲线）
  const bigPts = []
  for (let i = 0; i <= 250; i++) {
    pushNode(bigPts, { x: i * 0.1, y: Math.sin(i * 0.1) * 0.3, z: 0, ox: i * 0.1 + 0.05, oy: Math.sin(i * 0.1) * 0.3, ix: i * 0.1 - 0.05, iy: Math.sin(i * 0.1) * 0.3 })
  }
  created.length = 0
  rr.sync([
    {
      id: 'road_big', z: 0, preset: 'secondary', styleId: 'preset:secondary', width: 8,
      fill: '#ffffff', stroke: '#BBC3BF', closed: false, nodeStyles: [], points: bigPts,
    },
  ])
  const bigD = created.map((o) => JSON.stringify(o.path)).join(' ')
  assert.ok(bigD.includes('"C"'), '20% 缩放 250 节点道路不触发 LOD（曲线保留）')
  assert.ok(created.length > 4, '20% 缩放仍逐段渲染（对象数多）')
  // 0.5% 缩放 + 大节点 -> LOD 抽稀（M/L 直线折线，对象数骤减）
  camera.setScale(5, undefined) // 0.5%（触发 rAF 节流路径 -> node 环境同步重建）
  const rrLow = new RoadRenderer(fakeRenderer, camera)
  created.length = 0
  rrLow.sync([
    {
      id: 'road_big2', z: 0, preset: 'secondary', styleId: 'preset:secondary', width: 8,
      fill: '#ffffff', stroke: '#BBC3BF', closed: false, nodeStyles: [], points: bigPts,
    },
  ])
  const lowD = created.map((o) => JSON.stringify(o.path)).join(' ')
  assert.ok(created.length <= 2, `LOD：0.5% 缩放大道路仅 1 组描边+路面（对象 ${created.length}）`)
  assert.ok(!lowD.includes('"C"'), 'LOD 输出直线折线（低缩放细节不可辨）')
  delete global.document
  delete global.window
}

// ---------- 样式库面板同步初始化（回归防护：initStylePanel 会同步渲染卡片并读取
//   getSelectedPoiIcon/getPoiIcons——提供方不得引用未初始化的模块级 const（TDZ 崩溃）） ----------
{
  const gridStub = { innerHTML: '' }
  const panelStub = {
    innerHTML: '',
    querySelector(sel) {
      return sel === '[data-style-card-grid]' ? gridStub : null
    },
    querySelectorAll() {
      return []
    },
    addEventListener() {},
  }
  global.document = {
    querySelector: (sel) => (sel === '#styles-panel' ? panelStub : null),
  }
  global.DOMParser = class {
    parseFromString() {
      return { querySelector: () => null, querySelectorAll: () => [] }
    }
  }
  const { initStylePanel } = await import('../src/ui/stylePanel.js')
  let selectedCalls = 0
  initStylePanel({
    getStyles: () => [],
    getPoiIcons: () => [{ id: 'picon_1', name: '自定义', svg: '<svg><path d="M0 0"/></svg>' }],
    getSelectedPoiIcon: () => {
      selectedCalls++
      return 'school'
    },
    onApplyStyle: null,
    onCreateStyle: null,
    onDeleteStyle: null,
    onApplyRailStyle: null,
    onApplyPoiStyle: null,
    onImportPoiIcon: null,
    onDeletePoiIcon: null,
  })
  assert.ok(selectedCalls >= 1, 'getSelectedPoiIcon 在初始化同步阶段被安全调用（提供方不得 TDZ）')
  assert.ok(gridStub.innerHTML.includes('data-poi-card="school"'), '样式库 POI 卡片渲染（含高亮匹配）')
  assert.ok(gridStub.innerHTML.includes('poi-card active'), '选中 POI 图标卡片高亮')
  assert.ok(gridStub.innerHTML.includes('data-poi-card="custom:picon_1"'), '自定义图标卡片渲染')
  assert.ok(gridStub.innerHTML.includes('data-poi-import'), '导入入口渲染')
  assert.ok(!gridStub.innerHTML.includes('>公共交通<'), 'POI 无次级分类标题（单一分类堆叠）')
  assert.ok(!gridStub.innerHTML.includes('style-cat-label" style="color:'), '无配色分组标题')
  delete global.document
  delete global.DOMParser
}

// ---------- 第 13 步：道路拆分（段级删除 / 断点删除，纯函数） ----------
{
  const { splitRoadBySegments, breakRoadAtNode, segmentsAroundNode, sliceNodeStyles } = await import(
    '../src/models/roadSplit.js'
  )
  const { nodeList, pushNode, nodeCount, getNode } = await import('../src/models/nodes.js')
  const mk = (coords) => {
    const pts = []
    for (const [x, y] of coords) pushNode(pts, { x, y, z: 0 })
    return pts
  }
  // 三段路 A-B-C-D，删中间段 B-C -> 左右两段（A-B 与 C-D）
  const road = mk([[0, 0], [1, 0], [2, 0], [3, 0]])
  const r1 = splitRoadBySegments(road, false, [1])
  assert.equal(r1.fragments.length, 2, '删中段 -> 两片段')
  assert.deepEqual(
    r1.fragments.map((f) => nodeList(f.points).map((n) => [n.x, n.y])),
    [[[0, 0], [1, 0]], [[2, 0], [3, 0]]],
    '片段节点序列正确（A-B / C-D）'
  )
  assert.deepEqual(r1.fragments[0].nodeIdx, [0, 1], '片段 1 源节点下标')
  assert.deepEqual(r1.fragments[1].nodeIdx, [2, 3], '片段 2 源节点下标')
  // ★ 贝塞尔手柄随片段保留（拆分后曲线不失效）：4 节点曲线路删中间段
  const curve = []
  pushNode(curve, { x: 0, y: 0, z: 0, ix: -1, iy: 1, ox: 1, oy: 1 })
  pushNode(curve, { x: 2, y: 0, z: 0, ix: 1, iy: -1, ox: 3, oy: 1 })
  pushNode(curve, { x: 4, y: 0, z: 0, ix: 3, iy: -1, ox: 5, oy: 1 })
  pushNode(curve, { x: 6, y: 0, z: 0, ix: 5, iy: -1, ox: 6, oy: 0 })
  const rc = splitRoadBySegments(curve, false, [1])
  assert.equal(rc.fragments.length, 2, '曲线路删中段 -> 两片段')
  const fc0 = getNode(rc.fragments[0].points, 0)
  const fc1 = getNode(rc.fragments[0].points, 1)
  assert.deepEqual([fc0.ox, fc0.oy], [1, 1], '片段 1 首节点出向手柄保留')
  assert.deepEqual([fc1.ix, fc1.iy], [1, -1], '片段 1 末节点入向手柄保留（贝塞尔不失效）')
  const fc2 = getNode(rc.fragments[1].points, 1)
  assert.deepEqual([fc2.ox, fc2.oy], [6, 0], '片段 2 末节点手柄保留')
  // 删多段：A-B-C-D-E 删 B-C 与 C-D -> A-B / D-E，孤立节点 C 剔除
  const road5 = mk([[0, 0], [1, 0], [2, 0], [3, 0], [4, 0]])
  const r2 = splitRoadBySegments(road5, false, [1, 2])
  assert.equal(r2.fragments.length, 2, '删两段 -> 两片段')
  assert.deepEqual(
    r2.fragments.map((f) => nodeList(f.points).map((n) => [n.x, n.y])),
    [[[0, 0], [1, 0]], [[3, 0], [4, 0]]],
    '多段删除孤立节点剔除（C 不保留）'
  )
  // 全删 -> 无片段
  assert.equal(splitRoadBySegments(road, false, [0, 1, 2]).fragments.length, 0, '全删无片段')
  // 片段 <2 节点丢弃：两点路删唯一段
  const road2 = mk([[0, 0], [1, 0]])
  assert.equal(splitRoadBySegments(road2, false, [0]).fragments.length, 0, '两点路删段 -> 无片段')
  // ★ 闭环删一段 -> 剩余段 wrap 邻接合并为【一条开环】（用户确认：闭合路线删片段不拆成两条）
  const quad = mk([[0, 0], [1, 0], [1, 1], [0, 1]])
  const r3 = splitRoadBySegments(quad, true, [2])
  assert.equal(r3.fragments.length, 1, '闭环删一段 -> 一条开环（wrap 合并）')
  const r3pts = r3.fragments.map((f) => nodeList(f.points).map((n) => [n.x, n.y]))
  // 段 2（C-D）删除后，剩余段 3(D-A)、0(A-B)、1(B-C) 连成路径 -> 节点 D-A-B-C
  assert.deepEqual(r3pts, [[[0, 1], [0, 0], [1, 0], [1, 1]]], '闭环删一段剩余连成一条开环（D-A-B-C）')
  // 闭环删相邻两段 -> 一条开环（剩余段连成路径）
  const pent = mk([[0, 0], [2, 0], [2, 2], [0, 2], [-1, 1]])
  const r5 = splitRoadBySegments(pent, true, [1, 2])
  assert.equal(r5.fragments.length, 1, '闭环删相邻两段 -> 一条开环')
  assert.equal(nodeCount(r5.fragments[0].points), 4, '闭环删两段剩余 4 节点连成一条')
  // 断点删除：开环中间节点 B（A-B-C-D）-> 删节点 B 及相邻两段 -> A / C-D（A 单节点丢弃）
  const br = breakRoadAtNode(road, false, 1)
  assert.equal(br.action, 'break', '中间节点 -> break')
  assert.deepEqual(
    br.fragments.map((f) => nodeList(f.points).map((n) => [n.x, n.y])),
    [[[2, 0], [3, 0]]],
    '断点删除：剩余片段 C-D（A 单节点丢弃）'
  )
  // ★ 断点删除必须删【节点 + 两条相邻段】（用户确认：·-·（-·-）·）：
  //   四节点删第 3 个节点（index 2）-> 节点 3 与 B-C/C-D 两段全移除，仅剩片段 A-B
  const road4 = mk([[0, 0], [1, 0], [2, 0], [3, 0]])
  const br4 = breakRoadAtNode(road4, false, 2)
  assert.equal(br4.action, 'break', '中间节点(2) -> break')
  assert.deepEqual(
    br4.fragments.map((f) => nodeList(f.points).map((n) => [n.x, n.y])),
    [[[0, 0], [1, 0]]],
    '断点删除删节点+相邻两段：剩余 A-B（节点 2 及其相邻两段全移除）'
  )
  // 端点 -> shorten
  const br2 = breakRoadAtNode(road, false, 0)
  assert.equal(br2.action, 'shorten', '端点节点 -> shorten')
  assert.equal(nodeCount(br2.points), 3, '端点删除缩短为 3 节点')
  // 闭环任意节点 -> break（删除节点及环绕相邻两段，剩余连成一条开环）
  const br3 = breakRoadAtNode(quad, true, 1)
  assert.equal(br3.action, 'break', '闭环节点 -> break')
  assert.equal(br3.fragments.length, 1, '四边形删节点 -> 一条开环')
  assert.equal(nodeCount(br3.fragments[0].points), 3, '四边形删节点剩余 3 节点连成一条')
  // 闭环五边形断点删除：节点 2 及其相邻两段移除 -> 一条 4 节点开环
  const br5 = breakRoadAtNode(pent, true, 2)
  assert.equal(br5.action, 'break', '闭环中间节点 -> break')
  assert.equal(br5.fragments.length, 1, '闭环断点删除 -> 一条开环')
  assert.equal(nodeCount(br5.fragments[0].points), 4, '闭环断点删除剩余 4 节点连成一条')
  // segmentsAroundNode
  assert.deepEqual(segmentsAroundNode(4, true, 0), [3, 0], '闭环节点 0 相邻段 (3,0)')
  assert.deepEqual(segmentsAroundNode(4, false, 2), [1, 2], '开环中间节点相邻段')
  // nodeStyles 切片
  const styles = [{ fill: '#a' }, null, { fill: '#c' }, null]
  assert.deepEqual(sliceNodeStyles(styles, [0, 1]), [{ fill: '#a' }, null], '样式切片 1')
  assert.deepEqual(sliceNodeStyles(styles, [2, 3]), [{ fill: '#c' }, null], '样式切片 2')
  assert.deepEqual(sliceNodeStyles(null, [0, 1]), [null, null], '无样式补 null')
}

// ---------- 第 14 步：道格拉斯-普克抽稀（LOD） ----------
{
  const { douglasPeucker } = await import('../src/utils/geometry.js')
  const line = []
  for (let i = 0; i <= 20; i++) line.push({ x: i * 0.1, y: 0 })
  assert.deepEqual(douglasPeucker(line, 1), [0, 20], '直线全抽稀（保留首尾）')
  const zigzag = [
    { x: 0, y: 0 }, { x: 1, y: 1 }, { x: 2, y: 0 }, { x: 3, y: 1 }, { x: 4, y: 0 },
  ]
  const kept = douglasPeucker(zigzag, 0.5)
  assert.ok(kept.includes(0) && kept.includes(4), '折线保留首尾')
  assert.ok(kept.includes(1), '显著转角保留')
  const small = douglasPeucker([{ x: 0, y: 0 }, { x: 1, y: 1 }], 0.1)
  assert.deepEqual(small, [0, 1], '2 点原样返回')
}

// ---------- 第 13 步：拖拽增量纯几何（贝塞尔不跟手回归防护） ----------
{
  const { applyDragDelta, translateNode, segNodeIndices } = await import('../src/utils/dragDelta.js')
  const { nodeList, pushNode, getNode } = await import('../src/models/nodes.js')
  const mkSmooth = () => {
    const pts = []
    // 平滑点：节点 (0,0)，出向 (1,1)，入向 (-1,-1)（镜像）
    pushNode(pts, { x: 0, y: 0, ix: -1, iy: -1, ox: 1, oy: 1 })
    pushNode(pts, { x: 2, y: 2, ix: 1, iy: 1, ox: 3, oy: 3 })
    return pts
  }
  // 节点拖拽：节点与双手柄同增量（增量 = 传入 dx/dy）
  const pts = mkSmooth()
  applyDragDelta(pts, 'node', 0, 0.5, -0.25)
  const n0 = getNode(pts, 0)
  assert.deepEqual([n0.x, n0.y, n0.ix, n0.iy, n0.ox, n0.oy], [0.5, -0.25, -0.5, -1.25, 1.5, 0.75], '节点+双手柄严格按增量平移')
  // 手柄拖拽（镜像）：出向 +dx，入向 -dx，镜像关系 in+out = 2*node 保持
  const pts2 = mkSmooth()
  const before = getNode(pts2, 0)
  applyDragDelta(pts2, 'out', 0, 0.2, 0.1)
  const after = getNode(pts2, 0)
  assert.deepEqual([after.ox, after.oy], [before.ox + 0.2, before.oy + 0.1], '出向手柄按增量推进')
  assert.ok(
    Math.abs(after.ix + after.ox - 2 * after.x) < 1e-9 && Math.abs(after.iy + after.oy - 2 * after.y) < 1e-9,
    '镜像关系保持（in+out = 2*node）'
  )
  // 段拖拽：两端点同增量
  const pts3 = mkSmooth()
  applyDragDelta(pts3, 'segment', 0, 0.3, 0.3)
  const a0 = getNode(pts3, 0)
  const a1 = getNode(pts3, 1)
  assert.deepEqual([a0.x, a0.y], [0.3, 0.3], '段起点端点平移')
  assert.deepEqual([a1.x, a1.y], [2.3, 2.3], '段终点端点平移')
  // 整条平移
  const pts4 = mkSmooth()
  applyDragDelta(pts4, 'road', 0, 1, 1)
  assert.deepEqual([getNode(pts4, 1).x, getNode(pts4, 1).y], [3, 3], '整条路平移')
  // 共享节点一起动（Alt 分离）
  const ptsA = mkSmooth()
  const partner = mkSmooth()
  applyDragDelta(ptsA, 'node', 0, 1, 0, false, [{ points: partner, index: 0 }])
  assert.deepEqual([getNode(partner, 0).x, getNode(partner, 0).y], [1, 0], '共享节点伙伴一起动')
  const ptsB = mkSmooth()
  const partner2 = mkSmooth()
  applyDragDelta(ptsB, 'node', 0, 1, 0, true, [{ points: partner2, index: 0 }])
  assert.deepEqual([getNode(partner2, 0).x, getNode(partner2, 0).y], [0, 0], 'Alt 分离：伙伴不动')
  // 零增量不产生位移
  const pts5 = mkSmooth()
  const r = applyDragDelta(pts5, 'node', 0, 0, 0)
  assert.equal(r, false, '零增量返回 false')
  // ★ 远古 bug 根因：相邻段共享端点去重（段 i 终点 = 段 i+1 起点，只平移一次）
  assert.deepEqual([...segNodeIndices(4, false, [0, 1])].sort((a, b) => a - b), [0, 1, 2], '相邻段共享端点去重（节点 1 只出现一次）')
  assert.deepEqual([...segNodeIndices(4, true, [3, 0])].sort((a, b) => a - b), [0, 1, 3], '闭环 wrap 段 n-1 与段 0 共享首点去重')
  assert.deepEqual([...segNodeIndices(4, false, [0])].sort((a, b) => a - b), [0, 1], '单段两端点')
  void translateNode
}

// ---------- 第 13 步：MapStore 撤销/重做（快照式事务） ----------
{
  const { MapStore, cloneMap } = await import('../src/store/mapStore.js')
  const { nodeList } = await import('../src/models/nodes.js')
  const mkRoadPts = () => [0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 1, 0]
  const s = new MapStore()
  assert.equal(s.canUndo(), false, '初始无撤销')
  // 空事务不留痕
  s.beginTransaction()
  s.commitTransaction()
  assert.equal(s.canUndo(), false, '空操作不留历史')
  // addRoad -> undo/redo
  s.beginTransaction()
  const road = s.addRoad({ points: mkRoadPts() })
  s.commitTransaction()
  assert.equal(s.canUndo(), true, '编辑后可撤销')
  const rid = road.id
  s.undo()
  assert.equal(s.getRoad(rid), undefined, '撤销后道路移除')
  assert.equal(s.canRedo(), true, '可重做')
  s.redo()
  assert.ok(s.getRoad(rid), '重做后道路恢复')
  // 重做被新操作清空
  s.undo()
  s.beginTransaction()
  s.addRoad({ points: mkRoadPts() })
  s.commitTransaction()
  assert.equal(s.canRedo(), false, '新操作清空 redo')
  // 撤销到"仍有其他路"的状态后新建：id 不得与现存路冲突（计数器随历史恢复）
  const s3 = new MapStore()
  s3.beginTransaction()
  const ra = s3.addRoad({ points: mkRoadPts() }) // road_1
  const rb = s3.addRoad({ points: mkRoadPts() }) // road_2
  s3.commitTransaction()
  s3.beginTransaction()
  const rc = s3.addRoad({ points: mkRoadPts() }) // road_3
  s3.commitTransaction()
  s3.undo() // 回到只有 ra/rb 的状态（_seq 恢复为 2）
  assert.equal(s3.getMap().roads.length, 2, '撤销后地图剩 2 条路')
  s3.beginTransaction()
  const rd = s3.addRoad({ points: mkRoadPts() })
  s3.commitTransaction()
  assert.equal(rd.id, 'road_3', '撤销后新建 id 继续递增（不与现存 road_1/road_2 冲突）')
  const ids3 = new Set(s3.getMap().roads.map((r) => r.id))
  assert.equal(ids3.size, s3.getMap().roads.length, '当前地图无重复 id')
  // setMap 清历史
  s.setMap({ version: 1, crs: { type: 'local', scale: 1 }, background: 'transparent', roads: [], regions: [], rails: [], pois: [], styles: [], basemaps: [], poiIcons: [] })
  assert.equal(s.canUndo(), false, 'setMap 清空历史')
  assert.equal(s.canRedo(), false, 'setMap 清空 redo')
  // 事务打开时 undo 拒绝
  s.beginTransaction()
  assert.equal(s.undo(), false, '事务打开时 undo 拒绝')
  s.commitTransaction()
  // rollback 恢复 pre 态且不留历史
  const s2 = new MapStore()
  s2.beginTransaction()
  s2.addRoad({ points: mkRoadPts() })
  assert.equal(s2.getMap().roads.length, 1, '事务内已变更')
  s2.rollbackTransaction()
  assert.equal(s2.getMap().roads.length, 0, 'rollback 恢复 pre 态')
  assert.equal(s2.canUndo(), false, 'rollback 不留历史')
  // cloneMap 深拷贝独立 + basemap src 共享引用
  const m = { version: 1, crs: { type: 'local', scale: 1 }, background: 'transparent', roads: [], regions: [], rails: [], pois: [], styles: [], basemaps: [], poiIcons: [] }
  m.roads = [{ id: 'road_1', points: [1, 2, 0, 1, 2, 1, 2], nodeStyles: [{ fill: '#f00' }, null] }]
  const SRC = 'data:image/png;base64,AAAA'
  m.basemaps = [{ id: 'bm_1', src: SRC }]
  const c = cloneMap(m)
  assert.notEqual(c.roads[0].points, m.roads[0].points, 'points 数组独立')
  assert.notEqual(c.roads[0].nodeStyles[0], m.roads[0].nodeStyles[0], 'nodeStyles 元素独立')
  c.roads[0].points[0] = 999
  assert.equal(m.roads[0].points[0], 1, '克隆修改不影响原图')
  assert.equal(c.basemaps[0].src, SRC, 'basemap src 保留')
}

// ---------- 第 13 步：剪贴板（复制/剪切/粘贴，id 纪律） ----------
{
  const { MapStore } = await import('../src/store/mapStore.js')
  const { collectSelection, copySelection, pasteClipboard, hasClipboard, clearClipboard, hasSelection } = await import(
    '../src/store/clipboard.js'
  )
  const { Camera } = await import('../src/core/Camera.js')
  const { nodeCount, STRIDE } = await import('../src/models/nodes.js')
  const mkRoadPts = () => [0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 1, 0]
  const store = new MapStore()
  store.beginTransaction()
  const road = store.addRoad({ points: mkRoadPts(), styleId: 'preset:primary', width: 12 })
  const poi = store.addPoi({ icon: 'school', x: 5, y: 5, label: '学校' })
  store.commitTransaction()
  // 轻量选择判断
  const selStub = (fields) => ({ multiRoads: new Set(), multiSegs: new Map(), multiPois: new Set(), poiSel: null, regionSel: null, railSel: null, ...fields })
  assert.equal(hasSelection(selStub({})), false, '无选择')
  assert.equal(hasSelection(selStub({ selectedId: road.id })), true, '有选择')
  // 复制：收集道路 + POI（混合集）
  clearClipboard()
  const c = copySelection(selStub({ selectedId: road.id, poiSel: { id: poi.id } }), store)
  assert.ok(c, '复制收集成功')
  assert.equal(c.roads.length, 1, '复制道路')
  assert.equal(c.pois.length, 1, '复制 POI')
  assert.equal(hasClipboard(), true, '剪贴板非空')
  // 粘贴：新 id + 参数保留 + 偏移
  const cam = new Camera({ scale: 200 })
  const results = pasteClipboard(store, cam)
  assert.ok(results, '粘贴成功')
  assert.equal(results.roads.length, 1, '粘贴道路数量')
  assert.notEqual(results.roads[0].id, road.id, '粘贴道路 id 全新')
  assert.equal(results.roads[0].styleId, 'preset:primary', '样式参数保留')
  assert.equal(results.roads[0].width, 12, '宽度参数保留')
  const origPts = store.getRoad(road.id).points
  const newPts = results.roads[0].points
  assert.notEqual(newPts, origPts, '粘贴 points 独立数组')
  const offset = 60 / cam.scale
  assert.ok(Math.abs(newPts[0] - (origPts[0] + offset)) < 1e-9, '粘贴偏移 60px/scale 应用（x）')
  assert.notEqual(results.pois[0].id, poi.id, '粘贴 POI id 全新')
  assert.equal(results.pois[0].label, '学校', 'POI 标签保留')
  // 空剪贴板粘贴忽略
  clearClipboard()
  assert.equal(pasteClipboard(store, cam), null, '空剪贴板粘贴返回 null')
  // 收集 null（无选择）
  assert.equal(collectSelection(selStub({}), store), null, '空选择收集 null')
  // ★ 多选线段（框选产物）复制 -> 复制所属全部道路（修复"只复制 id 最小的一条"）
  store.beginTransaction()
  const road2 = store.addRoad({ points: mkRoadPts(), styleId: 'preset:secondary' })
  store.commitTransaction()
  clearClipboard()
  const c2 = copySelection(selStub({ multiSegs: new Map([[road.id, new Set([0])], [road2.id, new Set([0])]]) }), store)
  assert.ok(c2 && c2.roads.length === 2, '多选线段复制所属全部道路（2 条）')
  assert.deepEqual(
    new Set(c2.roads.map((r) => r.id)),
    new Set([road.id, road2.id]),
    '复制包含框选触及的全部道路'
  )
  // 单选线段（segmentIndex）-> 复制整条路
  clearClipboard()
  const c3 = copySelection(selStub({ selectedId: road.id, segmentIndex: 0 }), store)
  assert.ok(c3 && c3.roads.length === 1 && c3.roads[0].id === road.id, '单选线段复制整条路')
  // ★ 粘贴目标点：内容中心平移到目标（鼠标处）；单 POI 尖端落在目标点
  clearClipboard()
  copySelection(selStub({ poiSel: { id: poi.id } }), store)
  const rAt = pasteClipboard(store, cam, { x: 42, y: 42 })
  assert.ok(rAt && rAt.pois.length === 1, '粘贴到目标点成功')
  const np2 = rAt.pois[0]
  assert.ok(Math.abs(np2.x - 42) < 1e-9 && Math.abs(np2.y - 42) < 1e-9, 'POI 尖端落在鼠标目标点')
  // 道路内容中心对齐目标点
  clearClipboard()
  copySelection(selStub({ selectedId: road.id }), store)
  const rR = pasteClipboard(store, cam, { x: 100, y: 0 })
  assert.ok(rR && rR.roads.length === 1, '道路粘贴到目标点成功')
  const npR = rR.roads[0]
  const n = nodeCount(npR.points)
  const cx = (npR.points[0] + npR.points[(n - 1) * STRIDE]) / 2
  assert.ok(Math.abs(cx - 100) < 1e-9, '道路中心对齐目标点 x')
  clearClipboard()
}

// ---------- 第 13 步回归：SelectTool._hitTest 不抛异常（曾因移除 roads 变量 ReferenceError，
//   空白点击即崩 -> 框选/取消选择失效 + 事务残留锁死撤销/重做） ----------
{
  // 最小 DOM stub：container/document（SelectTool 构造会 appendChild boxOverlay + addEventListener）
  const noop = () => {}
  const fakeContainer = {
    addEventListener: noop,
    appendChild: noop,
    setPointerCapture: noop,
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    clientWidth: 800,
    clientHeight: 600,
  }
  global.document = { addEventListener: noop, createElement: () => ({ style: {}, id: '' }) }
  const { SelectTool } = await import('../src/tools/SelectTool.js')
  const { MapStore } = await import('../src/store/mapStore.js')
  const { Camera } = await import('../src/core/Camera.js')
  const { pushNode } = await import('../src/models/nodes.js')
  const store = new MapStore()
  const pts = []
  pushNode(pts, { x: 0, y: 0, z: 0 })
  pushNode(pts, { x: 1, y: 0, z: 0 })
  store.setMap({
    version: 1,
    crs: { type: 'local', scale: 1 },
    background: 'transparent',
    roads: [{ id: 'road_1', z: 0, preset: 'secondary', styleId: 'preset:secondary', width: 8, fill: '#fff', stroke: '#BBC3BF', closed: false, nodeStyles: [], points: pts }],
    regions: [],
    rails: [],
    pois: [],
    styles: [],
    basemaps: [],
    poiIcons: [],
  })
  const camera = new Camera({ offsetX: 0, offsetY: 0, scale: 200, baseX: 0, baseY: 0 })
  const tool = new SelectTool({
    container: fakeContainer,
    camera,
    store,
    roadRenderer: null,
    regionRenderer: null,
    railRenderer: null,
    poiRenderer: null,
    renderer: { canvas: { requestRenderAll: noop } },
    onSelect: noop,
  })
  // 点击道路上（世界 (0.5, 0) -> 屏幕 (100, 0)）-> 命中道路（曲线感知 + 空间哈希）
  const hit = tool._hitTest({ x: 100, y: 0 })
  assert.ok(hit && hit.type === 'road' && hit.id === 'road_1', '_hitTest 命中道路（无异常）')
  // 点击空白 -> null（回归：曾抛 ReferenceError: roads is not defined）
  const miss = tool._hitTest({ x: 100, y: 100 })
  assert.equal(miss, null, '_hitTest 空白点击返回 null（不再抛异常）')
  // 多次空白点击 + 道路点击交替（事务闭合路径压力）
  for (let i = 0; i < 5; i++) {
    assert.equal(tool._hitTest({ x: 300 + i, y: 300 }), null, `空白点击 ${i} 无异常`)
  }
  delete global.document
}

// ---------- 第 13 步回归：完整拖拽周期 -> 撤销可用（曾因 _hitTest 抛异常残留事务，
//   undo/redo 永久被锁 -> 撤销/重做/复制/剪切/粘贴全部失效） ----------
{
  const noop = () => {}
  const handlers = {}
  const fakeContainer = {
    addEventListener: (type, fn) => {
      handlers[type] = fn
    },
    removeEventListener: noop,
    appendChild: noop,
    setPointerCapture: noop,
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    clientWidth: 800,
    clientHeight: 600,
  }
  global.document = { addEventListener: noop, createElement: () => ({ style: {}, id: '' }) }
  const { SelectTool } = await import('../src/tools/SelectTool.js')
  const { MapStore } = await import('../src/store/mapStore.js')
  const { Camera } = await import('../src/core/Camera.js')
  const { pushNode, getNode } = await import('../src/models/nodes.js')
  const store = new MapStore()
  const pts = []
  pushNode(pts, { x: 0, y: 0, z: 0 })
  pushNode(pts, { x: 1, y: 0, z: 0 })
  pushNode(pts, { x: 2, y: 0, z: 0 })
  store.setMap({
    version: 1,
    crs: { type: 'local', scale: 1 },
    background: 'transparent',
    roads: [{ id: 'road_1', z: 0, preset: 'secondary', styleId: 'preset:secondary', width: 8, fill: '#fff', stroke: '#BBC3BF', closed: false, nodeStyles: [], points: pts }],
    regions: [],
    rails: [],
    pois: [],
    styles: [],
    basemaps: [],
    poiIcons: [],
  })
  const camera = new Camera({ offsetX: 0, offsetY: 0, scale: 200, baseX: 0, baseY: 0 })
  const rStub = { setHighlight: noop, setSegmentSelection: noop, flash: noop, updateRoad: noop, updateRegion: noop, updateRail: noop, updatePoi: noop }
  const tool = new SelectTool({
    container: fakeContainer,
    camera,
    store,
    roadRenderer: rStub,
    regionRenderer: { setHighlight: noop },
    railRenderer: { setHighlight: noop },
    poiRenderer: { setHighlight: noop, updatePoi: noop },
    renderer: { canvas: { requestRenderAll: noop, add: noop, remove: noop, getObjects: () => [] } },
    onSelect: noop,
  })
  const ev = (type, x, y) => handlers[type]({ button: 0, pointerId: 1, shiftKey: false, altKey: false, clientX: x, clientY: y, preventDefault: noop })
  // 1) 空白点击（纯点击清空选择）-> 不留空历史
  assert.equal(store.canUndo(), false, '初始无历史')
  ev('pointerdown', 500, 400)
  ev('pointerup', 500, 400)
  assert.equal(store.canUndo(), false, '空白纯点击不留空历史')
  // 2) 拖拽节点：按下（node (1,0) 屏幕 (200,0)）-> 移动 +0.3 -> 松开
  ev('pointerdown', 200, 0)
  ev('pointermove', 260, 0)
  ev('pointerup', 260, 0)
  assert.equal(store.canUndo(), true, '拖拽提交后撤销可用（事务未残留）')
  const moved = getNode(store.getRoad('road_1').points, 1)
  assert.ok(Math.abs(moved.x - 1.3) < 1e-9, `节点拖拽生效（x=${moved.x}）`)
  // 3) 连续空白点击 -> 撤销仍可用（无事务残留、无空历史）
  for (let i = 0; i < 3; i++) {
    ev('pointerdown', 600 + i, 400)
    ev('pointerup', 600 + i, 400)
  }
  assert.equal(store.canUndo(), true, '连续空白点击后撤销仍可用（无事务残留）')
  // 4) 撤销 -> 节点回到原位
  assert.equal(store.undo(), true, 'undo 成功')
  const back = getNode(store.getRoad('road_1').points, 1)
  assert.ok(Math.abs(back.x - 1) < 1e-9, '撤销后节点回到原位')
  assert.equal(store.canUndo(), false, '撤销后无更多历史')
  // 5) 重做 -> 节点再次移动
  assert.equal(store.redo(), true, 'redo 成功')
  const redone = getNode(store.getRoad('road_1').points, 1)
  assert.ok(Math.abs(redone.x - 1.3) < 1e-9, '重做后节点回到移动后位置')
  // 6) ★ 粘贴后首拖 = 整条移动（不进入二击线段模式）：等效 selectObjects 后的状态
  tool.selectObjects([store.getRoad('road_1')], [], [], [])
  assert.equal(tool._pasteDrag, true, '粘贴组标志已设置')
  ev('pointerdown', 100, 0) // 道路中间（非节点处）
  assert.equal(tool.drag && tool.drag.type, 'road', '粘贴后首拖 = 整条移动（非二击线段）')
  ev('pointermove', 160, 0)
  ev('pointerup', 160, 0)
  assert.equal(tool._pasteDrag, false, '首拖后粘贴标志复位')
  // 7) 首拖后再次点击已选道路 -> 常规二击线段模式恢复
  ev('pointerdown', 160, 0) // 道路已平移 +0.3，段 0 仍在 (0.3..1.3,0) -> 屏幕 (60..260,0)
  assert.equal(tool.drag && tool.drag.type, 'segment', '首拖后再次点击进入线段模式（常规语义恢复）')
  ev('pointerup', 160, 0)
  delete global.document
}

// ---------- 第 13 步回归：框选显示全部选中段的贝塞尔手柄 ----------
{
  const noop = () => {}
  const fakeContainer = {
    addEventListener: noop,
    appendChild: noop,
    setPointerCapture: noop,
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    clientWidth: 800,
    clientHeight: 600,
  }
  global.document = { addEventListener: noop, createElement: () => ({ style: {}, id: '' }) }
  const { SelectTool } = await import('../src/tools/SelectTool.js')
  const { MapStore } = await import('../src/store/mapStore.js')
  const { Camera } = await import('../src/core/Camera.js')
  const { pushNode } = await import('../src/models/nodes.js')
  const store = new MapStore()
  // 平滑节点路：4 节点 3 段（节点 0/1/2 平滑，节点 3 角点）
  const pts = []
  pushNode(pts, { x: 0, y: 0, z: 0, ix: -1, iy: 1, ox: 1, oy: 1 })
  pushNode(pts, { x: 2, y: 0, z: 0, ix: 1, iy: -1, ox: 3, oy: 1 })
  pushNode(pts, { x: 4, y: 0, z: 0, ix: 3, iy: -1, ox: 5, oy: 1 })
  pushNode(pts, { x: 6, y: 0, z: 0 })
  store.setMap({
    version: 1,
    crs: { type: 'local', scale: 1 },
    background: 'transparent',
    roads: [{ id: 'road_1', z: 0, preset: 'secondary', styleId: 'preset:secondary', width: 8, fill: '#fff', stroke: '#BBC3BF', closed: false, nodeStyles: [], points: pts }],
    regions: [],
    rails: [],
    pois: [],
    styles: [],
    basemaps: [],
    poiIcons: [],
  })
  const camera = new Camera({ offsetX: 0, offsetY: 0, scale: 200, baseX: 0, baseY: 0 })
  const tool = new SelectTool({
    container: fakeContainer,
    camera,
    store,
    roadRenderer: { setHighlight: noop, setSegmentSelection: noop, flash: noop },
    regionRenderer: { setHighlight: noop },
    railRenderer: { setHighlight: noop },
    poiRenderer: { setHighlight: noop, updatePoi: noop },
    renderer: { canvas: { requestRenderAll: noop, add: noop, remove: noop, getObjects: () => [] } },
    onSelect: noop,
  })
  // 框选 2 段（段 0 与段 1）：共享节点 1 去重 -> 平滑端点 = 节点 0、1、2 -> 3 点 × 2 手柄 = 6 手柄点
  tool.multiSegs = new Map([['road_1', new Set([0, 1])]])
  tool.select('road_1', null, 0)
  tool._rebuildMarkers()
  assert.equal(tool.handleMarkers.length, 6, '框选 2 段显示全部曲线手柄（3 平滑端点 × 2，共享去重）')
  assert.ok(tool.connectors, '手柄连接线存在')
  // 单段：段 2（节点 2 平滑 + 节点 3 角点）-> 仅 1 平滑端点 = 2 手柄点
  tool.multiSegs = new Map([['road_1', new Set([2])]])
  tool._rebuildMarkers()
  assert.equal(tool.handleMarkers.length, 2, '单段仅显示该段平滑端点手柄')
  // 清除后复位
  tool._clearMarkers()
  assert.equal(tool.handleMarkers.length, 0, '清除标记后手柄复位')
  delete global.document
}

// ---------- 第 15 步回归：右键空白取消创建（道路/区域/铁路） ----------
{
  const noop = () => {}
  const fakeContainer = {
    addEventListener: noop,
    appendChild: noop,
    setPointerCapture: noop,
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    clientWidth: 800,
    clientHeight: 600,
  }
  global.document = { addEventListener: noop, createElement: () => ({ style: {} }) }
  const { PenTool } = await import('../src/tools/PenTool.js')
  const { MapStore } = await import('../src/store/mapStore.js')
  const { Camera } = await import('../src/core/Camera.js')
  const { pushNode, nodeCount } = await import('../src/models/nodes.js')
  const store = new MapStore()
  const camera = new Camera({ offsetX: 0, offsetY: 0, scale: 200, baseX: 0, baseY: 0 })
  const pen = new PenTool({
    container: fakeContainer,
    camera,
    store,
    roadRenderer: { flash: noop, updateRoad: noop },
    renderer: { canvas: { add: noop, remove: noop, requestRenderAll: noop } },
    selectTool: { clearAllSelection: noop },
  })
  const pts = []
  pushNode(pts, { x: 0, y: 0, z: 0 })
  pushNode(pts, { x: 1, y: 0, z: 0 })
  store.beginTransaction() // 模拟绘制中的事务（_startDraft 已开）
  pen.draft = { points: pts, z: 0 }
  // 右键空白（远离草稿点）-> cancel + rollback（不留历史）
  pen._deleteNodeAt({ clientX: 500, clientY: 300 })
  assert.equal(pen.draft, null, '右键空白 -> 取消本次创建（草稿清除）')
  assert.equal(store.canUndo(), false, '右键空白取消不留历史（rollback 弹出快照）')
  // 右键草稿点 -> 仍删点（不取消）
  pen.draft = { points: pts, z: 0 }
  pen._deleteNodeAt({ clientX: 0, clientY: 0 }) // 节点 (0,0) 屏幕 (0,0)
  assert.ok(pen.draft && nodeCount(pen.draft.points) === 1, '右键草稿点仍删点（不取消创建）')
  delete global.document
}

// ---------- 第 15 步回归：选择分类过滤 + 框选区域 ----------
{
  const noop = () => {}
  const fakeContainer = {
    addEventListener: noop,
    appendChild: noop,
    setPointerCapture: noop,
    getBoundingClientRect: () => ({ left: 0, top: 0 }),
    clientWidth: 800,
    clientHeight: 600,
  }
  global.document = { addEventListener: noop, createElement: () => ({ style: {}, id: '' }), querySelectorAll: () => [], querySelector: () => null }
  const { SelectTool } = await import('../src/tools/SelectTool.js')
  const { MapStore } = await import('../src/store/mapStore.js')
  const { Camera } = await import('../src/core/Camera.js')
  const { pushNode } = await import('../src/models/nodes.js')
  const { setSelectionFilter, getSelectionFilter } = await import('../src/ui/toolbar.js')
  const store = new MapStore()
  const roadPts = []
  pushNode(roadPts, { x: 0, y: 0, z: 0 })
  pushNode(roadPts, { x: 1, y: 0, z: 0 })
  const regPts = []
  pushNode(regPts, { x: 2, y: 2, z: -3 })
  pushNode(regPts, { x: 4, y: 2, z: -3 })
  pushNode(regPts, { x: 4, y: 4, z: -3 })
  pushNode(regPts, { x: 2, y: 4, z: -3 })
  store.setMap({
    version: 1,
    crs: { type: 'local', scale: 1 },
    background: 'transparent',
    roads: [{ id: 'road_1', z: 0, preset: 'secondary', styleId: 'preset:secondary', width: 8, fill: '#fff', stroke: '#BBC3BF', closed: false, nodeStyles: [], points: roadPts }],
    regions: [{ id: 'region_1', type: 'land', z: -3, fill: '#F1F3F9', stroke: '#CDCFD4', opacity: 1, closed: true, points: regPts }],
    rails: [],
    pois: [],
    styles: [],
    basemaps: [],
    poiIcons: [],
  })
  const camera = new Camera({ offsetX: 0, offsetY: 0, scale: 200, baseX: 0, baseY: 0 })
  const rStub = { setHighlight: noop, setSegmentSelection: noop, flash: noop }
  const tool = new SelectTool({
    container: fakeContainer,
    camera,
    store,
    roadRenderer: rStub,
    regionRenderer: { setHighlight: noop },
    railRenderer: { setHighlight: noop },
    poiRenderer: { setHighlight: noop, updatePoi: noop },
    renderer: { canvas: { requestRenderAll: noop, add: noop, remove: noop, getObjects: () => [] } },
    onSelect: noop,
  })
  // 默认全开：道路命中正常
  assert.ok(getSelectionFilter().road === true, '默认道路过滤开启')
  let hit = tool._hitTest({ x: 100, y: 0 }) // 世界 (0.5, 0) 在道路上
  assert.ok(hit && hit.type === 'road', '道路过滤开启时命中道路')
  // 关闭"道路" -> 道路点击无效；区域仍可命中（矩形 [2,2]-[4,4] 内世界 (3,3) -> 屏幕 (600,600)）
  setSelectionFilter('road', false)
  hit = tool._hitTest({ x: 100, y: 0 })
  assert.equal(hit, null, '关闭道路过滤后道路点击无效')
  hit = tool._hitTest({ x: 600, y: 600 })
  assert.ok(hit && hit.kind === 'region', '关闭道路过滤后区域仍可选中')
  // 恢复道路、关闭区域 -> 道路命中、区域无效
  setSelectionFilter('road', true)
  setSelectionFilter('region', false)
  hit = tool._hitTest({ x: 100, y: 0 })
  assert.ok(hit && hit.type === 'road', '恢复道路过滤后道路可选中')
  hit = tool._hitTest({ x: 600, y: 600 })
  assert.equal(hit, null, '关闭区域过滤后区域点击无效')
  setSelectionFilter('region', true)
  // ★ 框选区域（遵循框选逻辑）：矩形覆盖区域 -> 入选
  const regions = tool._boxSelectRegions({ minX: 2.5, minY: 2.5, maxX: 3.5, maxY: 3.5 })
  assert.equal(regions.length, 1, '框选矩形覆盖区域 -> 入选')
  assert.equal(regions[0].id, 'region_1', '框选区域对象正确')
  // 框选区域过滤关闭 -> 不入选
  setSelectionFilter('region', false)
  assert.equal(tool._boxSelectRegions({ minX: 2.5, minY: 2.5, maxX: 3.5, maxY: 3.5 }).length, 0, '关闭区域过滤后框选区域不入选')
  setSelectionFilter('region', true)
  // 框选线段（道路）过滤门控
  assert.equal(tool._boxSelectSegments({ minX: 0.2, minY: -0.2, maxX: 0.8, maxY: 0.2 }).length, 1, '框选道路线段入选')
  setSelectionFilter('road', false)
  assert.equal(tool._boxSelectSegments({ minX: 0.2, minY: -0.2, maxX: 0.8, maxY: 0.2 }).length, 0, '关闭道路过滤后框选线段不入选')
  setSelectionFilter('road', true)
  delete global.document
}

console.log('smoke: ALL PASS')
