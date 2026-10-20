/**
 * 地标注记布局回归测试（第 19 步，含用户复验后的口径修正）
 *
 * 用户确认的最终口径：
 *   ① 锚点 = **当前画布内这段路可见部分的中间**（不是整条路中点、不是节点、不是点击点）；
 *   ② **屏幕外忽略**（不参与"中间"计算、不占避让位置）；
 *   ③ **可见路屏幕长度 < 20px 才不显示**（与整段世界长度无关：
 *      把一段路放大到占满画布，名字照样显示）；
 *   ④ 缩放到 **5% 以下**才取消显示；字号要够大（≥17px）；
 *   ⑤ 只显示编辑过的名称；与手工文字注记统一避让。
 */
import { describe, it, expect } from 'vitest'
import { computeRoadLabelPlacements, layoutTextAnnotations, LABEL_DEFAULTS } from '../../src/core/labelLayout.js'
import { createEmptyMap, createRoad, createText } from '../../src/models/mapData.js'
import { pushNode } from '../../src/models/nodes.js'

const mkPts = (nodes) => {
  const out = []
  for (const [x, y] of nodes) pushNode(out, { x, y, z: 0 })
  return out
}

const named = (id, name, pts, preset = 'primary') => ({
  ...createRoad({ id, preset, points: mkPts(pts) }),
  name,
})

const CAM = { scale: 200 } // 20% 编辑缩放
/** 默认视口：宽 6km × 高 4km（屏幕 1200×800 @200px/km） */
const VIEW = { minX: 0, minY: -2, maxX: 6, maxY: 2 }
const NB = { minX: -1e6, minY: -1e6, maxX: 1e6, maxY: 1e6 } // "无边界"视口（用于不关心裁剪的用例）
const shown = (m, o = {}) =>
  computeRoadLabelPlacements(m, CAM, {
    customNamesOnly: true,
    viewportWorldBounds: NB,
    ...o,
  }).filter((x) => !x.dropped)

describe('computeRoadLabelPlacements · 可见部分的中点（用户要求：画布内这段路的中间）', () => {
  it('★ 整段都在画布内：标签落在该段中点', () => {
    const m = createEmptyMap()
    m.roads.push(named('road_1', '人民路', [[0, 0], [6, 0]]))
    const a = shown(m, { viewportWorldBounds: VIEW })
    expect(a.length).toBe(1)
    expect(a[0].x).toBeCloseTo(3, 6)
    expect(a[0].y).toBeCloseTo(0, 6)
    expect(a[0].angle).toBeCloseTo(0, 6)
  })

  it('★ 路很长但只有中间可见 -> 标签在**可见部分**的中间', () => {
    const m = createEmptyMap()
    m.roads.push(named('road_1', '人民路', [[-10, 0], [20, 0]]))
    const a = shown(m, { viewportWorldBounds: VIEW })
    expect(a.length).toBe(1)
    expect(a[0].x).toBeCloseTo(3, 6) // 可见部分 = [0,6]，中点 3（不是整条路中点 5）
  })

  it('★ 只有一部分进入画布 -> 标签在进入部分的中间', () => {
    const m = createEmptyMap()
    m.roads.push(named('road_1', '人民路', [[-10, 0], [1, 0]]))
    const a = shown(m, { viewportWorldBounds: VIEW })
    expect(a.length).toBe(1)
    expect(a[0].x).toBeCloseTo(0.5, 6) // 可见 = [0,1]
  })

  it('★ 完全在画布外 -> 忽略（不产出、不占位）', () => {
    const m = createEmptyMap()
    m.roads.push(named('road_1', '人民路', [[7, 0], [20, 0]]))
    expect(shown(m, { viewportWorldBounds: VIEW }).length).toBe(0)
    const m2 = createEmptyMap()
    m2.roads.push(named('road_1', '人民路', [[-10, 5], [20, 5]]))
    expect(shown(m2, { viewportWorldBounds: VIEW }).length).toBe(0)
  })

  it('★ 放大的单段路（可见部分很长）一定显示名字（不再按整段长度卡）', () => {
    const m = createEmptyMap()
    // 0.5km 的短段（100px）——但若把它放大到画布内可见很长，就应显示
    m.roads.push(named('road_1', '小路', [[0, 0], [0.5, 0]]))
    // 缩放大 10 倍（scale=2000）：可见长度 1000px，远超 20px 下限
    const big = { scale: 2000 }
    const a = computeRoadLabelPlacements(m, big, {
      customNamesOnly: true,
      viewportWorldBounds: { minX: -1, minY: -1, maxX: 1, maxY: 1 },
    }).filter((x) => !x.dropped)
    expect(a.length).toBe(1)
    expect(a[0].x).toBeCloseTo(0.25, 6)
  })

  it('★ 可见部分 < 20px 才不显示（阈值可调，来自用户指定）', () => {
    const m = createEmptyMap()
    m.roads.push(named('road_1', '人民路', [[2.99, 0], [3.01, 0]])) // 0.02km = 4px
    expect(shown(m, { viewportWorldBounds: VIEW }).length).toBe(0)
    // 稍长一点：0.11km ≈ 22px > 20px -> 显示
    const m2 = createEmptyMap()
    m2.roads.push(named('road_1', '人民路', [[2.95, 0], [3.06, 0]]))
    expect(shown(m2, { viewportWorldBounds: VIEW }).length).toBe(1)
  })

  it('同一条路的相邻两段（同一对象）-> 只出一个名字（可见部分中间）', () => {
    const m = createEmptyMap()
    m.roads.push(named('road_1', '人民路', [[0, 0], [3, 0], [6, 0]]))
    const a = shown(m, { viewportWorldBounds: VIEW })
    expect(a.length).toBe(1)
    expect(a[0].x).toBeCloseTo(3, 6)
  })

  it('同一个位置两条同名路（重复绘制/复制）-> 只出一个名字，保留两条 id', () => {
    const m = createEmptyMap()
    m.roads.push(named('road_1', '人民路', [[0, 0], [6, 0]]))
    m.roads.push(named('road_2', '人民路', [[0.01, 0.01], [6, 0.01]]))
    const a = shown(m, { viewportWorldBounds: VIEW })
    expect(a.length).toBe(1)
    expect(a[0].roadIds.sort()).toEqual(['road_1', 'road_2'])
  })

  it('一个屏幕内的路（=1 屏）-> 只出一个名字（在可见部分中间）', () => {
    const m = createEmptyMap()
    m.roads.push(named('road_1', '中街', [[0, 0], [6, 0]]))
    const a = shown(m, { viewportWorldBounds: VIEW }) // 可见 6km = 1 屏
    expect(a.length).toBe(1)
    expect(a[0].x).toBeCloseTo(3, 6)
  })

  it('曲线段：中点沿弧长取（不是直线中点、不是端点）', () => {
    const m = createEmptyMap()
    const road = createRoad({ id: 'road_1', preset: 'primary', points: mkPts([[0, 0], [4, 0]]) })
    // 对称手柄：起点出向 (2,-3)、末点入向 (2,3) —— 三次贝塞尔中点 = (2, -0.75)
    //（若是"直线中点/端点平均"，这里会得到 y=0；实际必须明显偏向曲线内侧）
    road.points[5] = 2
    road.points[6] = -3
    road.points[3] = 2
    road.points[4] = 3
    road.name = '弯道'
    m.roads.push(road)
    const a = shown(m)
    expect(a.length).toBe(1)
    expect(a[0].x).toBeCloseTo(2, 1)
    expect(a[0].y).toBeLessThan(-0.3) // 偏向曲线内侧（y ≈ -0.75）
  })
})

describe('computeRoadLabelPlacements · 同名道路的融合与远离', () => {
  it('相邻同名的两个分段（各自独立对象）各自显示名字（不吞名字）', () => {
    const m = createEmptyMap()
    m.roads.push(named('road_1', '人民路', [[0, 0], [3, 0]]))
    m.roads.push(named('road_2', '人民路', [[3.02, 0], [6, 0]]))
    const a = shown(m)
    expect(a.length).toBe(2) // 两个名字分别在各自路段的中间（1.5 / 4.51）
    expect(a.map((p) => p.x).sort((x, y) => x - y)).toEqual([1.5, 4.51].sort((x, y) => x - y))
  })

  it('同名且名字会互相压住（几乎同一个位置）-> 合并成一个（保留两条路 id）', () => {
    const m = createEmptyMap()
    // 两条完全重叠的同名路（模拟多次绘制/复制）-> 名字位置几乎相同，合并为一个
    m.roads.push(named('road_1', '人民路', [[0, 0], [3, 0]]))
    m.roads.push(named('road_2', '人民路', [[0.01, 0.01], [3, 0.01]]))
    const a = shown(m)
    expect(a.length).toBe(1)
    expect(a[0].roadIds.sort()).toEqual(['road_1', 'road_2'])
  })

  it('同名但相距很远 -> 各自保留标签（不成一个）', () => {
    const m = createEmptyMap()
    m.roads.push(named('road_1', '人民路', [[0, 0], [3, 0]]))
    m.roads.push(named('road_2', '人民路', [[20, 20], [23, 20]]))
    expect(shown(m).length).toBe(2)
  })

  it('不同名的路各自出标签，互不融合', () => {
    const m = createEmptyMap()
    m.roads.push(named('road_1', '人民路', [[0, 0], [3, 0]]))
    m.roads.push(named('road_2', '解放路', [[3.02, 0], [6, 0]]))
    expect(shown(m).map((x) => x.name).sort()).toEqual(['人民路', '解放路'])
  })
})

describe('computeRoadLabelPlacements · 只显示编辑过的名称（用户要求）', () => {
  it('未命名道路零标签（customNamesOnly 默认开启）', () => {
    const m = createEmptyMap()
    m.roads.push(createRoad({ id: 'road_1', points: mkPts([[0, 0], [6, 0]]) })) // 没有 name
    expect(computeRoadLabelPlacements(m, CAM, {}).length).toBe(0)
    expect(computeRoadLabelPlacements(m, CAM, { customNamesOnly: true }).length).toBe(0)
  })

  it('关闭该开关后，未命名道路用默认名显示（便于通盘看路网）', () => {
    const m = createEmptyMap()
    m.roads.push(createRoad({ id: 'road_7', points: mkPts([[0, 0], [6, 0]]) }))
    const a = computeRoadLabelPlacements(m, CAM, { customNamesOnly: false })
    expect(a.filter((x) => !x.dropped).map((x) => x.name)).toEqual(['道路 7'])
  })

  it('混合场景：只有已命名的路出标签', () => {
    const m = createEmptyMap()
    m.roads.push(named('road_1', '人民路', [[0, 0], [3, 0]]))
    m.roads.push(createRoad({ id: 'road_2', points: mkPts([[0, 10], [3, 10]]) }))
    const a = computeRoadLabelPlacements(m, CAM, { customNamesOnly: true })
    expect(a.filter((x) => !x.dropped).map((x) => x.name)).toEqual(['人民路'])
  })

  it('名称为空白字符串视为未命名', () => {
    const m = createEmptyMap()
    m.roads.push(named('road_1', '   ', [[0, 0], [3, 0]]))
    expect(computeRoadLabelPlacements(m, CAM, { customNamesOnly: true }).length).toBe(0)
  })

  it('总开关关闭 -> 零标签', () => {
    const m = createEmptyMap()
    m.roads.push(named('road_1', '人民路', [[0, 0], [3, 0]]))
    expect(computeRoadLabelPlacements(m, CAM, { enabled: false }).length).toBe(0)
  })
})

describe('computeRoadLabelPlacements · 门槛与避让', () => {
  it('可见部分 <20px 才不放标签（无边界视口下按世界长度判定）', () => {
    const m = createEmptyMap()
    // 0.05km = 10px < 20px 下限
    m.roads.push(named('road_1', '小路', [[0, 0], [0.05, 0]]))
    expect(shown(m).length).toBe(0)
    // 0.2km = 40px > 20px -> 显示
    const m2 = createEmptyMap()
    m2.roads.push(named('road_1', '小路', [[0, 0], [0.2, 0]]))
    expect(shown(m2).length).toBe(1)
  })

  it('★ 缩放门槛 = 5%：5% 以上正常显示，5% 以下只显示选中对象', () => {
    const m = createEmptyMap()
    m.roads.push(named('road_1', '人民路', [[0, 0], [3, 0]]))
    m.roads.push(named('road_2', '解放路', [[0, 20], [3, 20]]))
    const at6 = { scale: 60 } // 6% > 5% -> 正常显示
    const r6 = computeRoadLabelPlacements(m, at6, { customNamesOnly: true, viewportWorldBounds: NB }).filter((x) => !x.dropped)
    expect(r6.length).toBe(2)
    const at4 = { scale: 40 } // 4% < 5% -> 只显示选中
    const r4 = computeRoadLabelPlacements(m, at4, { customNamesOnly: true, viewportWorldBounds: NB }).filter((x) => !x.dropped)
    expect(r4.length).toBe(0)
    const r4sel = computeRoadLabelPlacements(m, at4, {
      customNamesOnly: true,
      viewportWorldBounds: NB,
      selectedRoadIds: ['road_2'],
    }).filter((x) => !x.dropped)
    expect(r4sel.map((x) => x.name)).toEqual(['解放路'])
  })

  it('与已占用矩形（用户文字注记）冲突的路名被丢弃，选中对象优先保留', () => {
    const m = createEmptyMap()
    // 2km 的路：路名落在中点 x≈1
    m.roads.push(named('road_1', '人民路', [[0, 0], [2, 0]]))
    const blocker = [{ minX: 0.9, maxX: 1.1, minY: -0.1, maxY: 0.1 }]
    const a = computeRoadLabelPlacements(m, CAM, { customNamesOnly: true, viewportWorldBounds: NB, poiRects: blocker })
    expect(a.filter((x) => !x.dropped).length).toBe(0)
    expect(a.some((x) => x.dropped)).toBe(true)
    // 选中该路 -> 优先级提升（PRIORITY.selected）：即使与占用矩形冲突也照常显示
    const b = computeRoadLabelPlacements(m, CAM, {
      customNamesOnly: true,
      viewportWorldBounds: NB,
      poiRects: blocker,
      selectedRoadIds: ['road_1'],
    })
    expect(b.filter((x) => !x.dropped).length).toBe(1)
  })

  it('视口裁剪：视口外的路名不参与计算（大图性能 + 屏幕外忽略）', () => {
    const m = createEmptyMap()
    m.roads.push(named('road_1', '人民路', [[0, 0], [3, 0]]))
    m.roads.push(named('road_2', '远处路', [[100, 100], [103, 100]]))
    const a = computeRoadLabelPlacements(m, CAM, {
      customNamesOnly: true,
      viewportWorldBounds: { minX: -1, minY: -1, maxX: 5, maxY: 5 },
    })
    expect(a.map((x) => x.name)).toEqual(['人民路'])
  })

  it('标签矩形统一用世界单位（历史 bug 回归：混用像素会让标签全被丢弃）', () => {
    const m = createEmptyMap()
    m.roads.push(named('road_1', '人民路', [[0, 0], [3, 0]]))
    const a = computeRoadLabelPlacements(m, CAM, { customNamesOnly: true, viewportWorldBounds: NB })
    // 3 字 × 17px = 51px；@200px/km -> 0.255 世界单位宽（含 2px 外扩 ≈ 0.02）
    const w = a[0].rect.maxX - a[0].rect.minX
    expect(w).toBeGreaterThan(0.2)
    expect(w).toBeLessThan(0.4)
  })
})

describe('layoutTextAnnotations · 纯净文字注记', () => {
  it('手工文字始终显示（不被自动注记吞掉），并带出旋转/字号', () => {
    const m = createEmptyMap()
    m.texts.push(createText({ id: 'text_1', x: 1, y: 2, text: '城东新区', size: 28, rotation: 30 }))
    const t = layoutTextAnnotations(m, CAM, [])
    expect(t.length).toBe(1)
    expect(t[0]).toMatchObject({ text: '城东新区', x: 1, y: 2, angle: 30, dropped: false })
  })

  it('空文本/不可见 注记不产出', () => {
    const m = createEmptyMap()
    m.texts.push(createText({ id: 'text_1', x: 0, y: 0, text: '   ' }))
    m.texts.push(createText({ id: 'text_2', x: 0, y: 0, text: '隐藏', visible: false }))
    expect(layoutTextAnnotations(m, CAM, [])).toEqual([])
  })

  it('文字矩形与路名矩形均在世界坐标可比（供统一避让）', () => {
    const m = createEmptyMap()
    m.texts.push(createText({ id: 'text_1', x: 0, y: 0, text: 'ABCD', size: 40 }))
    const [t] = layoutTextAnnotations(m, CAM, [])
    // 4 字 × 40px = 160px；@200px/km = 0.8 世界单位（含外扩略大）
    expect(t.rect.maxX).toBeGreaterThan(0.4)
    expect(t.rect.maxX).toBeLessThan(0.7)
  })
})

describe('LABEL_DEFAULTS（用户确认的阈值）', () => {
  it('可见长度下限 = 20px；缩放下限 = 5%；字号 ≥ 17px', () => {
    expect(LABEL_DEFAULTS.minVisiblePx).toBe(20)
    expect(LABEL_DEFAULTS.hideBelowZoom).toBe(0.05)
    expect(LABEL_DEFAULTS.fontSizePx).toBeGreaterThanOrEqual(17)
  })
  it('长路多点显示阈值 ≥ 1 屏（一个屏幕内的路只出一个名字）', () => {
    expect(LABEL_DEFAULTS.labelSpanRatio).toBeGreaterThanOrEqual(1)
  })
  it('同名合并容差远小于一屏（不吞掉相邻分段的名字）', () => {
    expect(LABEL_DEFAULTS.splitPx).toBeLessThan(200)
  })
})
