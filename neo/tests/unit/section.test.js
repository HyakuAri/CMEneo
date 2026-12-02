import { describe, expect, it } from 'vitest'
import {
  attachOffset,
  expandSection,
  interpolateSection,
  sectionOf,
  sectionSteps,
  shiftPath,
} from '../../src/l1-profile/section.js'
import { classifyTransition, mergeLanes, resolveLanes, suggestLanes, LANE_WARNINGS } from '../../src/l1-profile/lanes.js'

/** 便捷构造 */
const spec = (width, count, divided = false, separator = 0) => ({ width, count, divided, separator })

describe('expandSection：D12 · 12.2 的四个公式', () => {
  it('未分离：total = count × width，delta = 0', () => {
    const s = expandSection(spec(4, 2))
    expect(s.total).toBe(8)
    expect(s.delta).toBe(0)
    expect(s.sep).toBe(0)
    expect(s.carriagewayCount).toBe(1)
    expect(s.carriageways).toEqual([{ side: 'C', offset: 0, width: 8 }])
  })

  it('分离偶数字道：cwL = cwR，total = count × width + sep', () => {
    const s = expandSection(spec(3.25, 4, true, 3))
    expect(s.cwL).toBeCloseTo(6.5, 12)
    expect(s.cwR).toBeCloseTo(6.5, 12)
    expect(s.total).toBeCloseTo(16, 12)
    expect(s.delta).toBeCloseTo(0, 12)
  })

  it('分离奇数字道：左边多一条 → cwL − cwR = width，delta = −width/2', () => {
    const s = expandSection(spec(3, 3, true, 2))
    expect(s.cwL).toBeCloseTo(6, 12)
    expect(s.cwR).toBeCloseTo(3, 12)
    expect(s.total).toBeCloseTo(11, 12)
    expect(s.delta).toBeCloseTo(-1.5, 12)
  })

  it('每类的 5 种组合逐条对表（catalog 的缺省值）', () => {
    const table = [
      { id: 'expressway', count: 4, divided: true, separator: 3, width: 3.25, total: 16 },
      { id: 'trunk', count: 4, divided: true, separator: 2, width: 3.0, total: 14 },
      { id: 'primary', count: 4, divided: true, separator: 2, width: 2.5, total: 12 },
      { id: 'secondary', count: 2, divided: false, separator: 0, width: 4.0, total: 8 },
      { id: 'tertiary', count: 2, divided: false, separator: 0, width: 3.0, total: 6 },
    ]
    for (const row of table) {
      const s = expandSection(spec(row.width, row.count, row.divided, row.separator))
      expect(s.total).toBeCloseTo(row.total, 12)
    }
  })
})

describe('expandSection：锚点与不变量（D12 · 12.12）', () => {
  it('左边界 = −sep/2 − cwL，右边界 = +sep/2 + cwR（整条带以 C+delta 为中心）', () => {
    for (const s of [expandSection(spec(3, 3, true, 2)), expandSection(spec(2, 4, true, 5)), expandSection(spec(4, 7, true, 1))]) {
      const left = s.delta - s.total / 2
      const right = s.delta + s.total / 2
      expect(left).toBeCloseTo(-s.sep / 2 - s.cwL, 12)
      expect(right).toBeCloseTo(s.sep / 2 + s.cwR, 12)
    }
  })

  it('隔离带永远在中线：|delta| + sep/2 ≤ total/2（背景色不会盖住车行道）', () => {
    for (let count = 1; count <= 12; count++) {
      for (const sep of [0, 0.5, 2, 8, 1e6]) {
        const s = expandSection(spec(3.5, count, true, sep))
        expect(Math.abs(s.delta) + s.sep / 2).toBeLessThanOrEqual(s.total / 2 + 1e-9)
      }
    }
  })

  it('车行道位置：L 在左、R 在右，且内沿贴住隔离带边', () => {
    const s = expandSection(spec(3, 4, true, 2))
    const L = s.carriageways.find((c) => c.side === 'L')
    const R = s.carriageways.find((c) => c.side === 'R')
    expect(L.offset).toBeCloseTo(-(1 + 3), 12) // −(sep/2 + cwL/2), cwL = 6
    expect(R.offset).toBeCloseTo(+(1 + 3), 12)
    expect(L.offset + L.width / 2).toBeCloseTo(-s.sep / 2, 12) // 内沿
    expect(R.offset - R.width / 2).toBeCloseTo(s.sep / 2, 12)
  })
})

describe('expandSection：极端输入', () => {
  it('divided 且 count=1 → 强制 2（不允许零宽车行道）', () => {
    const s = expandSection(spec(3.5, 1, true, 2))
    expect(s.count).toBe(2)
    expect(s.cwR).toBeGreaterThan(0)
    expect(s.carriageways.every((c) => c.width > 0)).toBe(true)
  })

  it('separator=1e6 → 夹到 cwL+cwR，画面仍是一条路（不是一条空白带）', () => {
    const s = expandSection(spec(3, 2, true, 1e6))
    expect(s.sep).toBeCloseTo(6, 12)
    expect(s.total).toBeCloseTo(12, 12)
    // 两条车行道各 3，隔离带 6 —— 仍然是"路 + 缝 + 路"
    expect(s.cwL).toBeGreaterThan(0)
    expect(s.cwR).toBeGreaterThan(0)
  })

  it('count 巨大 / width 为 0：不抛错、不产生 NaN', () => {
    const big = expandSection(spec(3, 1e9, true, 2))
    expect(Number.isFinite(big.total)).toBe(true)
    expect(big.cwL).toBeGreaterThan(0)
    const zero = expandSection(spec(0, 2))
    expect(zero.total).toBe(0)
    expect(Number.isNaN(zero.delta)).toBe(false)
  })

  it('负 separator → 0（不产生负宽）', () => {
    const s = expandSection(spec(3, 2, true, -5))
    expect(s.sep).toBe(0)
    expect(s.total).toBeCloseTo(6, 12)
  })
})

describe('sectionSteps：变宽过渡该切几段（凸弧）', () => {
  it('宽度差越大段数越多，且首尾就是两端', () => {
    const a = expandSection(spec(3, 2, true, 0))
    const b = expandSection(spec(3, 2, true, 6))
    const steps = sectionSteps(a, b)
    expect(steps[0].total).toBeCloseTo(a.total, 12)
    expect(steps[steps.length - 1].total).toBeCloseTo(b.total, 12)
    // 6 px 的 total 变化 → ≥ 12 段（步长 0.5 px）
    expect(steps.length - 1).toBeGreaterThanOrEqual(12)
  })

  it('两端相同时至少也有 1 段（不产生空数组）', () => {
    const a = expandSection(spec(3, 2, true, 0))
    expect(sectionSteps(a, a).length).toBe(2)
  })

  it('段数由"屏幕 px"决定：步长放宽到 2 px 时段数约减到 1/4', () => {
    const a = expandSection(spec(3, 2, true, 0))
    const b = expandSection(spec(3, 2, true, 8))
    const fine = sectionSteps(a, b, { stepPx: 0.5 }).length
    const coarse = sectionSteps(a, b, { stepPx: 2 }).length
    expect(coarse).toBeLessThan(fine / 3)
  })
})

describe('interpolateSection：在绘制量上插值（不在车道数上）', () => {
  it('t=0 / t=1 还原两端；中间是线性的', () => {
    const a = expandSection(spec(3, 2, true, 0))
    const b = expandSection(spec(3, 4, true, 2))
    const mid = interpolateSection(a, b, 0.5)
    expect(mid.total).toBeCloseTo((a.total + b.total) / 2, 12)
    expect(mid.cwL).toBeCloseTo((a.cwL + b.cwL) / 2, 12)
    expect(interpolateSection(a, b, 0).total).toBeCloseTo(a.total, 12)
    expect(interpolateSection(a, b, 1).total).toBeCloseTo(b.total, 12)
  })

  it('count 只能是整数：取最近的端点，绝不出现 2.5 车道', () => {
    const a = expandSection(spec(3, 2, true, 0))
    const b = expandSection(spec(3, 4, true, 2))
    for (const t of [0.1, 0.49, 0.51, 0.9]) {
      const s = interpolateSection(a, b, t)
      expect(Number.isInteger(s.count)).toBe(true)
    }
  })
})

describe('attachOffset：单行道接到哪条车行道（D12 · 12.6）', () => {
  it('分离路：L 为负、R 为正，绝对值 = sep/2 + 车行道宽/2', () => {
    const s = expandSection(spec(3, 4, true, 2))
    expect(attachOffset(s, 'L')).toBeCloseTo(-(1 + 3), 12)
    expect(attachOffset(s, 'R')).toBeCloseTo(+(1 + 3), 12)
  })

  it('未分离路 / 非法 side → 0（不偏移）', () => {
    const s = expandSection(spec(4, 2))
    expect(attachOffset(s, 'L')).toBe(0)
    expect(attachOffset(s, 'R')).toBe(0)
    expect(attachOffset(s, null)).toBe(0)
    expect(attachOffset(null, 'L')).toBe(0)
  })

  it('奇数车道的两侧不对称（这是 attach 落点最容易被"对称"假设坑的地方）', () => {
    const s = expandSection(spec(3, 3, true, 2))
    expect(attachOffset(s, 'L')).toBeCloseTo(-(1 + 3), 12) // cwL = 6
    expect(attachOffset(s, 'R')).toBeCloseTo(+(1 + 1.5), 12) // cwR = 3
  })
})

describe('shiftPath：整体沿法线平移（stride 7）', () => {
  const line = [0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 1, 0]

  it('正数 = 走向的右手侧（+x 走向时右手侧是 +y，因为世界 y 向下）', () => {
    const out = shiftPath(line, 0.001)
    expect(out[1]).toBeCloseTo(0.001, 9)
    expect(out[8]).toBeCloseTo(0.001, 9)
    expect(out[0]).toBeCloseTo(0, 12)
    expect(out[7]).toBeCloseTo(1, 12)
  })

  it('直线段的手柄仍然等于自身（"手柄 == 自身 = 直线"的约定不破）', () => {
    const out = shiftPath(line, 0.001)
    expect(out[3]).toBeCloseTo(out[0], 12)
    expect(out[4]).toBeCloseTo(out[1], 12)
    expect(out[5]).toBeCloseTo(out[0], 12)
    expect(out[6]).toBeCloseTo(out[1], 12)
  })

  it('z 不被改动', () => {
    const withZ = [0, 0, 0.5, 0, 0, 0, 0, 1, 0, 0.008, 1, 0, 1, 0]
    const out = shiftPath(withZ, 0.002)
    expect(out[2]).toBe(0.5)
    expect(out[9]).toBe(0.008)
  })

  it('distance = 0 / 非法 → 原样拷贝（不是同一引用）', () => {
    expect(shiftPath(line, 0)).toEqual(line)
    expect(shiftPath(line, 0)).not.toBe(line)
    expect(shiftPath(line, NaN)).toEqual(line)
    expect(shiftPath([], 1)).toEqual([])
  })
})

describe('resolveLanes / suggestLanes / mergeLanes / classifyTransition', () => {
  const road = (over = {}) => ({ category: 'primary', style: { width: 2.5 }, lanes: { count: 4, divided: true, separator: 2 }, ...over })

  it('resolveLanes 读 road.lanes 与 style.width', () => {
    expect(resolveLanes(road())).toMatchObject({ width: 2.5, count: 4, divided: true, separator: 2 })
  })

  it('没有 lanes 的路按"一条带子"算（与迁移口径一致，绝不悄悄乘车道数）', () => {
    const r = resolveLanes({ category: 'primary', style: { width: 12 } })
    expect(r.count).toBe(1)
    expect(r.divided).toBe(false)
  })

  it('width 非法 → 退回类别缺省 + 告警', () => {
    const r = resolveLanes({ category: 'expressway', style: { width: 0 } })
    expect(r.width).toBeCloseTo(3.25, 12)
    expect(r.warnings).toContain(LANE_WARNINGS.widthClamped)
  })

  it('width 超界 → 夹到 [0.6, 64]', () => {
    expect(resolveLanes(road({ style: { width: 1e9 } })).width).toBe(64)
    expect(resolveLanes(road({ style: { width: 1e-9 } })).width).toBe(0.6)
  })

  it('区间覆盖只改写了的那一个字段', () => {
    const r = resolveLanes(road(), { lanes: { count: 6 } })
    expect(r.count).toBe(6)
    expect(r.separator).toBe(2) // 继承
  })

  it('suggestLanes 给新建道路用（与迁移缺省不同：这里是"主干路 4 车道"）', () => {
    expect(suggestLanes('primary')).toEqual({ width: 2.5, lanes: { count: 4, divided: true, separator: 2 } })
    expect(suggestLanes('nonsense').lanes.count).toBe(2) // 回落 secondary
  })

  it('mergeLanes 不修改入参', () => {
    const base = { count: 2, divided: false, separator: 0 }
    const out = mergeLanes(base, { count: 4 })
    expect(base.count).toBe(2)
    expect(out.count).toBe(4)
  })

  it('classifyTransition：0 ↔ 非0 是分岔，非0 之间才是变宽', () => {
    expect(classifyTransition({ separator: 0 }, { separator: 10 })).toBe('fork')
    expect(classifyTransition({ separator: 10 }, { separator: 0 })).toBe('fork')
    expect(classifyTransition({ separator: 3 }, { separator: 10 })).toBe('widen')
    expect(classifyTransition({ separator: 3 }, { separator: 3 })).toBe('none')
  })
})

describe('sectionOf：一条路 → 绘制规格', () => {
  it('分离路走完整链路，并带出 lanes 的告警', () => {
    const { section, warnings } = sectionOf({ category: 'primary', style: { width: 3 }, lanes: { count: 1, divided: true, separator: 2 } })
    expect(section.count).toBe(2)
    expect(warnings).toContain('lanesCountForcedTwo')
  })
})
