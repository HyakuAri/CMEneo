import { describe, expect, it } from 'vitest'
import { offsetPolyline } from '../../src/l0-geom/polyline.js'

const P = (x, y) => ({ x, y })
const near = (a, b, digits = 9) => expect(a).toBeCloseTo(b, digits)

describe('offsetPolyline：法线偏移（决策 D12 的平行线）', () => {
  it('正数 = 走向的右手侧（世界 y 向下时，+x 走向的右手侧是 +y）', () => {
    const out = offsetPolyline([P(0, 0), P(1, 0)], 0.5)
    near(out[0].y, 0.5)
    near(out[1].y, 0.5)
    near(out[0].x, 0)
    near(out[1].x, 1)
  })

  it('负数走左手侧', () => {
    const out = offsetPolyline([P(0, 0), P(1, 0)], -0.5)
    near(out[0].y, -0.5)
    near(out[1].y, -0.5)
  })

  it('长度与点数不变（要能回填 stride 7）', () => {
    const pts = [P(0, 0), P(1, 0), P(2, 1), P(3, 2)]
    const out = offsetPolyline(pts, 0.3)
    expect(out).toHaveLength(pts.length)
  })

  it('直角拐弯用角平分线：偏移后到两条边的距离都等于 |d|（miter）', () => {
    // 沿 +x 再转 +y（屏幕上向下）；正数偏移落在拐弯的内侧
    const pts = [P(0, 0), P(1, 0), P(1, 1)]
    const d = 0.2
    const inner = offsetPolyline(pts, d, { miterLimit: 10 })
    const outer = offsetPolyline(pts, -d, { miterLimit: 10 })
    // 内侧拐点 = (1 − d, 0 + d)，外侧拐点 = (1 + d, 0 − d)：两条边各让开恰好 d
    near(inner[1].x, 1 - d, 9)
    near(inner[1].y, 0 + d, 9)
    near(outer[1].x, 1 + d, 9)
    near(outer[1].y, 0 - d, 9)
    // 不变量：拐点到两条邻边的距离都 = |d|
    expect(Math.abs(inner[1].x - 1)).toBeCloseTo(d, 9)
    expect(Math.abs(inner[1].y - 0)).toBeCloseTo(d, 9)
    expect(Math.abs(outer[1].x - 1)).toBeCloseTo(d, 9)
    expect(Math.abs(outer[1].y - 0)).toBeCloseTo(d, 9)
  })

  it('miterLimit 夹紧尖角（不让它甩出长刺）', () => {
    // 近乎折返的尖角：角平分线长度 = d / cos(φ/2) 会发散
    const pts = [P(0, 0), P(1, 0), P(0.02, 0.001)]
    const d = 0.2
    const limited = offsetPolyline(pts, d, { miterLimit: 2 })
    const unlimited = offsetPolyline(pts, d, { miterLimit: 1e6 })
    const dist = (o) => Math.hypot(o[1].x - 1, o[1].y)
    // 夹紧后正好是 d × miterLimit
    near(dist(limited), d * 2, 9)
    // 不夹紧会远大于它（这就是"长刺"）
    expect(dist(unlimited)).toBeGreaterThan(dist(limited) * 10)
  })

  it('180° 折返不产生 NaN / Infinity', () => {
    const out = offsetPolyline([P(0, 0), P(1, 0), P(0, 0)], 0.2)
    for (const p of out) {
      expect(Number.isFinite(p.x)).toBe(true)
      expect(Number.isFinite(p.y)).toBe(true)
    }
  })

  it('零长段不产生方向 NaN', () => {
    const out = offsetPolyline([P(0, 0), P(0, 0), P(1, 0)], 0.5)
    for (const p of out) {
      expect(Number.isFinite(p.x)).toBe(true)
      expect(Number.isFinite(p.y)).toBe(true)
    }
    near(out[2].y, 0.5)
  })

  it('闭合环：正数偏移走向的右手侧（该环绕向决定它是内侧）', () => {
    // 环 (-1,-1)→(1,-1)→(1,1)→(-1,1) 在屏幕坐标（y 向下）里是顺时针，右手侧朝环内
    const ring = [P(-1, -1), P(1, -1), P(1, 1), P(-1, 1)]
    const inward = offsetPolyline(ring, 0.5, { closed: true })
    const outward = offsetPolyline(ring, -0.5, { closed: true })
    for (const p of inward) expect(Math.hypot(p.x, p.y)).toBeCloseTo(Math.SQRT1_2, 9) // 半边长 0.5
    for (const p of outward) expect(Math.hypot(p.x, p.y)).toBeCloseTo(1.5 * Math.SQRT2, 9) // 半边长 1.5
  })

  it('distance = 0 → 原样拷贝（且不是同一引用）', () => {
    const pts = [P(0, 0), P(1, 0)]
    const out = offsetPolyline(pts, 0)
    expect(out).toEqual(pts)
    expect(out).not.toBe(pts)
    expect(out[0]).not.toBe(pts[0])
  })

  it('空 / 单点 / 非法距离 → 空数组（不抛错）', () => {
    expect(offsetPolyline([], 1)).toEqual([])
    expect(offsetPolyline([P(0, 0)], 1)).toEqual([])
    expect(offsetPolyline(null, 1)).toEqual([])
    expect(offsetPolyline([P(0, 0), P(1, 0)], NaN)).toEqual([P(0, 0), P(1, 0)])
  })

  it('不修改入参', () => {
    const pts = [P(0, 0), P(1, 0)]
    offsetPolyline(pts, 1)
    expect(pts).toEqual([P(0, 0), P(1, 0)])
  })
})
