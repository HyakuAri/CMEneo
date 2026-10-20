/**
 * 区域布尔运算回归（第 22 步）：**贝塞尔手柄保留** + **轮廓擦除语义**
 *
 * 用户反馈（逐字）：
 *   ① "合并之后为什么贝塞尔的点消失了？你难道不考虑贝塞尔吗？"
 *   ② "我要的是用钢笔工具的像区域那样的按照这个轮廓删除轮廓内的。
 *       就是让你新建一堆点在原来区域"
 *
 * 本文件直接断言这两条：
 *   - 合并/擦除后，**未被切割的曲线顶点仍带着原来的入向/出向手柄**；
 *   - 擦除 = 区域 − 轮廓（不是删掉整个区域），切割处生成新节点、多块进 pieces。
 */
import { describe, it, expect } from 'vitest'
import {
  planRegionMerge,
  planRegionErase,
  buildNodeLookup,
  ringToNodeArray,
  regionToMultiPolygon,
  regionHolesOf,
  multiPolygonToRings,
  pointsToMultiPolygon,
  areaOf,
} from '../../src/core/regionBoolean.js'
import { nodeList, pushNode, nodeCount } from '../../src/models/nodes.js'
import { createRegion } from '../../src/models/mapData.js'

/** 由 [x, y, ox, oy] 形式的曲线节点构造扁平数组（入向 = 镜像出向，平滑点） */
function curvePoints(spec) {
  const arr = []
  for (const [x, y, ox, oy] of spec) {
    const hasHandle = ox !== undefined && (ox !== x || oy !== y)
    pushNode(arr, {
      x,
      y,
      z: -3,
      ix: hasHandle ? 2 * x - ox : x,
      iy: hasHandle ? 2 * y - oy : y,
      ox: hasHandle ? ox : x,
      oy: hasHandle ? oy : y,
    })
  }
  return arr
}

/** 直角矩形（4 角点） */
function rectPoints(x1, y1, x2, y2) {
  const arr = []
  for (const [x, y] of [
    [x1, y1],
    [x2, y1],
    [x2, y2],
    [x1, y2],
  ]) {
    pushNode(arr, { x, y, z: -3 })
  }
  return arr
}

const roundRect = (region) => ({
  id: region.id,
  preset: region.preset ?? region.type,
  fill: region.fill,
  regions: [region],
})

describe('区域合并：保留贝塞尔手柄', () => {
  it('★ 未被动过的曲线顶点合并后仍带原手柄（历史 bug：手柄全被清成角点）', () => {
    // 左侧直边 + 右侧外凸曲线（节点 1/2 是平滑点），无自交
    const curved = curvePoints([
      [0, 0, 0, 0], // 左下角点
      [8, 0, 8, 0], // （角点占位，稍后改手柄）
      [8, 10, 8, 10],
      [0, 10, 0, 10],
    ])
    // 把节点 1 / 2 变成外凸平滑点（右凸）
    const setHandle = (arr, i, ox, oy) => {
      const k = i * 7
      arr[k + 3] = 2 * arr[k] - ox
      arr[k + 4] = 2 * arr[k + 1] - oy
      arr[k + 5] = ox
      arr[k + 6] = oy
    }
    setHandle(curved, 1, 9, 1)
    setHandle(curved, 2, 9, 9)

    const region = createRegion({ id: 'reg_1', preset: 'land', type: 'land', points: curved })
    // 新画一块与**左下方直边**相交的矩形（远离两个曲线顶点）
    const add = rectPoints(-2, -2, 2, 2)
    const plan = planRegionMerge({ regions: [region] }, add, { id: 'land', fill: region.fill })
    expect(plan).not.toBe(null)
    expect(plan.absorbId).toBe('reg_1')

    const merged = nodeList(plan.pieces[0])
    const byKey = new Map(merged.map((n) => [`${n.x},${n.y}`, n]))
    // 两个曲线顶点必须仍在，且手柄逐值保留
    for (const src of [nodeList(curved)[1], nodeList(curved)[2]]) {
      const got = byKey.get(`${src.x},${src.y}`)
      expect(got, `曲线顶点 (${src.x},${src.y}) 应在合并结果中`).toBeTruthy()
      expect([got.ix, got.iy, got.ox, got.oy]).toEqual([src.ix, src.iy, src.ox, src.oy])
    }
    // 被吞进新块的角点 (0,0) 可以消失（几何上确实不在结果里）；未被吞的角点 (0,10) 必须保留
    const corner = byKey.get('0,10')
    expect(corner).toBeTruthy()
    expect([corner.ix, corner.oy]).toEqual([0, 10])
  })

  it('不相交时返回 null（不合并）', () => {
    const region = createRegion({ id: 'reg_1', preset: 'land', type: 'land', points: rectPoints(0, 0, 1, 1) })
    expect(planRegionMerge({ regions: [region] }, rectPoints(5, 5, 6, 6), { id: 'land', fill: region.fill })).toBe(null)
  })

  it('不同预设即使相交也不合并', () => {
    const region = createRegion({ id: 'reg_1', preset: 'water', type: 'water', points: rectPoints(0, 0, 4, 4) })
    expect(planRegionMerge({ regions: [region] }, rectPoints(1, 1, 2, 2), { id: 'land', fill: '#F1F3F9' })).toBe(null)
  })
})

describe('区域删除：按轮廓切掉轮廓内的部分（不是删整个区域）', () => {
  it('★ 轮廓切掉一角：区域保留（不删除），切割处新增节点', () => {
    const region = createRegion({ id: 'reg_1', preset: 'land', type: 'land', points: rectPoints(0, 0, 10, 10) })
    const before = nodeCount(region.points)
    // 轮廓 = 覆盖右下角的方块
    const outline = rectPoints(6, 6, 12, 12)
    const plan = planRegionErase({ regions: [region] }, outline)
    expect(plan.remove).toEqual([]) // 区域**没有**被整个删掉
    expect(plan.patches.length).toBe(1)
    const p = plan.patches[0]
    expect(p.id).toBe('reg_1')
    const after = nodeList(p.points)
    expect(after.length).toBeGreaterThan(before) // 切割处**新建了节点**
    // 结果面积 = 100 - 16 = 84
    const mp = pointsToMultiPolygon(p.points)
    expect(Math.abs(areaOf(mp) - 84)).toBeLessThan(1e-6)
    // 原区域未被切掉的顶点仍在
    const keys = new Set(after.map((n) => `${n.x},${n.y}`))
    expect(keys.has('0,0')).toBe(true)
    expect(keys.has('10,0')).toBe(true)
    expect(keys.has('0,10')).toBe(true)
    // 新节点 = 切割线交点
    expect(keys.has('6,10')).toBe(true)
    expect(keys.has('10,6')).toBe(true)
  })

  it('★ 轮廓从中间横切：区域被切成两块 -> pieces', () => {
    const region = createRegion({ id: 'reg_1', preset: 'land', type: 'land', points: rectPoints(0, 0, 10, 10) })
    const outline = rectPoints(-1, 4, 11, 6) // 横贯整块的带子
    const plan = planRegionErase({ regions: [region] }, outline)
    expect(plan.remove).toEqual([])
    const p = plan.patches[0]
    expect(p.pieces.length).toBe(1) // 主体 + 1 块附加
    const mainArea = areaOf(pointsToMultiPolygon(p.points))
    const pieceArea = areaOf(pointsToMultiPolygon(p.pieces[0]))
    expect(mainArea + pieceArea).toBeCloseTo(80, 6) // 100 - 20
  })

  it('轮廓完全盖住区域 -> 整体删除', () => {
    const region = createRegion({ id: 'reg_1', preset: 'land', type: 'land', points: rectPoints(0, 0, 2, 2) })
    const plan = planRegionErase({ regions: [region] }, rectPoints(-1, -1, 3, 3))
    expect(plan.remove).toEqual(['reg_1'])
    expect(plan.patches).toEqual([])
  })

  it('轮廓没碰到任何区域 -> 什么都不做', () => {
    const region = createRegion({ id: 'reg_1', preset: 'land', type: 'land', points: rectPoints(0, 0, 2, 2) })
    const plan = planRegionErase({ regions: [region] }, rectPoints(5, 5, 6, 6))
    expect(plan.remove).toEqual([])
    expect(plan.patches).toEqual([])
  })

  it('★ 曲线区域被切开后，未切到的曲线顶点手柄仍保留', () => {
    const curved = curvePoints([
      [0, 0, 1, -1],
      [10, 0, 11, 1],
      [10, 10, 9, 11],
      [0, 10, -1, 9],
    ])
    const region = createRegion({ id: 'reg_1', preset: 'land', type: 'land', points: curved })
    const plan = planRegionErase({ regions: [region] }, rectPoints(6, 6, 12, 12))
    expect(plan.patches.length).toBe(1)
    const after = new Map(nodeList(plan.patches[0].points).map((n) => [`${n.x},${n.y}`, n]))
    const src0 = nodeList(curved)[0]
    const got0 = after.get('0,0')
    expect(got0).toBeTruthy()
    expect([got0.ix, got0.iy, got0.ox, got0.oy]).toEqual([src0.ix, src0.iy, src0.ox, src0.oy])
  })

  it('多块区域（pieces）也会被轮廓切到', () => {
    const region = createRegion({ id: 'reg_1', preset: 'land', type: 'land', points: rectPoints(0, 0, 4, 4) })
    region.pieces = [rectPoints(10, 10, 14, 14)]
    const plan = planRegionErase({ regions: [region] }, rectPoints(12, 12, 16, 16))
    expect(plan.patches.length).toBe(1)
    const p = plan.patches[0]
    // 主块完好，第二块被切掉一角
    expect(areaOf(pointsToMultiPolygon(p.points))).toBeCloseTo(16, 6)
    const rest = p.pieces.length ? p.pieces[0] : null
    expect(rest).toBeTruthy()
    expect(areaOf(pointsToMultiPolygon(rest))).toBeCloseTo(12, 6)
  })

  it('★★ 轮廓完全落在区域内部 -> 挖出一个**洞**（holes），区域面积不变但几何变空', () => {
    const region = createRegion({ id: 'reg_1', preset: 'land', type: 'land', points: rectPoints(0, 0, 10, 10) })
    const plan = planRegionErase({ regions: [region] }, rectPoints(3, 3, 7, 7))
    expect(plan.remove).toEqual([]) // 不是整体删除
    expect(plan.patches.length).toBe(1)
    const p = plan.patches[0]
    // 外环不变
    expect(areaOf(pointsToMultiPolygon(p.points))).toBeCloseTo(100, 6)
    // 洞：一个环，面积 16
    expect(p.holes.length).toBe(1)
    expect(p.holes[0].length).toBe(1)
    const holeArea = areaOf(pointsToMultiPolygon(p.holes[0][0]))
    expect(holeArea).toBeCloseTo(16, 6)

    // 写回数据后 regionToMultiPolygon 应带回洞环（2 个环）
    const stored = { ...region, points: p.points, pieces: p.pieces, holes: p.holes }
    const mp = regionToMultiPolygon(stored)
    expect(mp.length).toBe(1)
    expect(mp[0].length).toBe(2) // 外环 + 洞环
    // 净面积 = 100 - 16
    expect(Math.abs(areaOf(mp))).toBeCloseTo(84, 6)
  })

  it('已有洞的区域再被切 -> 洞与新切口都保留', () => {
    const region = createRegion({ id: 'reg_1', preset: 'land', type: 'land', points: rectPoints(0, 0, 10, 10) })
    const first = planRegionErase({ regions: [region] }, rectPoints(3, 3, 7, 7))
    const withHole = { ...region, points: first.patches[0].points, pieces: [], holes: first.patches[0].holes }
    // 再切掉右下角
    const second = planRegionErase({ regions: [withHole] }, rectPoints(8, 8, 12, 12))
    expect(second.patches.length).toBe(1)
    const mp = regionToMultiPolygon({ ...withHole, ...second.patches[0] })
    // 外环 + 1 个洞
    expect(mp[0].length).toBe(2)
    expect(Math.abs(areaOf(mp))).toBeCloseTo(100 - 16 - 4, 5)
  })
})

describe('顶点回溯工具（手柄保留的底层机制）', () => {
  it('ringToNodeArray 命中回溯表 -> 搬回 z 与双手柄', () => {
    const src = curvePoints([
      [0, 0, 2, 0],
      [5, 0, 5, 0],
    ])
    const lookup = buildNodeLookup([src])
    const out = ringToNodeArray([[0, 0], [5, 0]], lookup, -99)
    const n = nodeList(out)
    expect(n[0].z).toBe(-3)
    expect(n[0].ox).toBe(2)
    // 未命中 -> 角点 + zFallback
    const out2 = ringToNodeArray([[1, 1], [5, 0]], lookup, -99)
    expect(nodeList(out2)[0].z).toBe(-99)
    expect(nodeList(out2)[0].ox).toBe(1)
  })

  it('★ 环与来源**同向**：手柄原样（out 指向下一个点）', () => {
    // 方形 + 每个点带 out 手柄（指向下一点方向）
    const src = curvePoints([
      [0, 0, 1, 0],
      [4, 0, 4, 1],
      [4, 4, 3, 4],
      [0, 4, 0, 3],
    ])
    // 输出环同向（逆时针，与 src 相同）
    const same = ringToNodeArray([[0, 0], [4, 0], [4, 4], [0, 4]], [src], -3)
    const n0 = nodeList(same)[0]
    expect([n0.ox, n0.oy]).toEqual([1, 0]) // 原样
  })

  it('★★ 环与来源**反向**：in/out 必须互换（防"手柄路径相反"扭结）', () => {
    const src = curvePoints([
      [0, 0, 1, 0],
      [4, 0, 4, 1],
      [4, 4, 3, 4],
      [0, 4, 0, 3],
    ])
    const srcNodes = nodeList(src)
    // 输出环反向（顺时针）
    const rev = ringToNodeArray([[0, 0], [0, 4], [4, 4], [4, 0]], [src], -3)
    const out = nodeList(rev)
    const idx = (x, y) => out.findIndex((p) => p.x === x && p.y === y)
    // 对每个顶点：反向遍历时它的 out 手柄应等于原节点的 **in** 手柄
    for (const s of srcNodes) {
      const got = out[idx(s.x, s.y)]
      expect([got.ox, got.oy], `顶点 (${s.x},${s.y}) 反向遍历后 out 应取原 in`).toEqual([s.ix, s.iy])
      expect([got.ix, got.iy], `顶点 (${s.x},${s.y}) 反向遍历后 in 应取原 out`).toEqual([s.ox, s.oy])
    }
  })

  it('★ 环上插入新交点：绕向相同 -> 未动过的顶点手柄保留（不会因为"相邻点变了"就拉直）', () => {
    const src = curvePoints([
      [0, 0, 1, 0],
      [4, 0, 4, 1],
      [4, 4, 3, 4],
    ])
    // 输出环：(0,0) -> 新交点(2,-1) -> (4,0) -> (4,4)
    const out = ringToNodeArray([[0, 0], [2, -1], [4, 0], [4, 4]], [src], -3)
    const p00 = nodeList(out).find((p) => p.x === 0 && p.y === 0)
    expect(p00).toBeTruthy()
    // 绕向一致（都逆时针）-> 手柄原样保留
    expect([p00.ox, p00.oy]).toEqual([1, 0])
    // 新交点退化为角点
    const pNew = nodeList(out).find((p) => p.x === 2 && p.y === -1)
    expect([pNew.ix, pNew.iy, pNew.ox, pNew.oy]).toEqual([2, -1, 2, -1])
  })

  it('★ 绕向不可判定（来源块退化）-> 保守按同向处理（原样搬手柄，不破坏形状）', () => {
    // 来源 A：正常四边形（绕向可判定）；来源 B：**全部共线**（有符号面积 0，绕向不可判定）
    const ok = curvePoints([
      [0, 0, 1, 0],
      [4, 0, 4, 1],
      [4, 4, 3, 4],
      [0, 4, 0, 3],
    ])
    const degenerate = []
    for (const [x, y] of [
      [10, 0],
      [12, 0],
      [14, 0],
      [16, 0],
    ]) {
      pushNode(degenerate, { x, y, z: -3, ox: x + 1, oy: y })
    }
    // (10,0) 只属于退化块 -> 无法判定 -> 保守保留原手柄
    const out = ringToNodeArray([[10, 0], [12, 0], [14, 0]], [ok, degenerate], -3)
    const p = nodeList(out).find((n) => n.x === 10 && n.y === 0)
    expect([p.ix, p.iy, p.ox, p.oy]).toEqual([10, 0, 11, 0])
  })

  it('★ 顶点不属于任何来源块 -> 角点 + zFallback', () => {
    const src = curvePoints([
      [0, 0, 1, 0],
      [4, 0, 4, 1],
      [4, 4, 3, 4],
    ])
    const out = ringToNodeArray([[0, 0], [7, 7], [4, 0]], [src], -42)
    const p = nodeList(out).find((n) => n.x === 7 && n.y === 7)
    expect([p.ix, p.iy, p.ox, p.oy]).toEqual([7, 7, 7, 7])
    expect(p.z).toBe(-42)
  })

  it('regionToMultiPolygon 覆盖 pieces', () => {
    const region = createRegion({ id: 'r', preset: 'land', type: 'land', points: rectPoints(0, 0, 1, 1) })
    region.pieces = [rectPoints(2, 2, 3, 3)]
    const mp = regionToMultiPolygon(region)
    expect(mp.length).toBe(2)
    expect(areaOf(mp)).toBeCloseTo(2, 6)
  })
})
