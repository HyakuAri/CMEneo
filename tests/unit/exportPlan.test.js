/**
 * 导出方案解析单元测试（第 16 步修复）
 *
 * 用户验收定位的三条症状：内容缩在一起 / 倍率换算无效 / 无法去掉网格。
 * 倍率的根因是"几何按 scale 放大、像素语义常量不放大"——本测试锁住：
 *   1. 尺寸随倍率线性变化（倍率真的是像素密度）；
 *   2. 像素因子 pixelFactor = planScale / 编辑缩放（供渲染器放大线宽/字号）；
 *   3. 选项（网格/背景/范围）逐项进入方案，缺一不可。
 */
import { describe, it, expect } from 'vitest'
import { resolveExportPlan, describeExportPlan, tileCount, DEFAULT_EXPORT_OPTIONS } from '../../src/core/exportPlan.js'
import { pushNode } from '../../src/models/nodes.js'
import { MAX_EXPORT_PX } from '../../src/core/exportScene.js'

const mkPts = (nodes) => {
  const out = []
  for (const [x, y] of nodes) pushNode(out, { x, y, z: 0 })
  return out
}

const testMap = () => ({
  version: 1,
  crs: { type: 'local', scale: 1 },
  background: 'land',
  roads: [
    {
      id: 'road_1', z: 0, preset: 'secondary', styleId: 'preset:secondary', width: 8,
      fill: '#ffffff', stroke: '#BBC3BF', closed: false, nodeStyles: [],
      points: mkPts([[0, 0], [0.9, 0], [0.9, 0.8]]),
    },
  ],
  regions: [],
  rails: [],
  pois: [{ id: 'poi_1', x: 0.3, y: 0.3, icon: 'school', label: '学校', color: '#2EC4D5', fixed: false }],
  styles: [],
  basemaps: [],
  poiIcons: [],
})

/** 相机桩：编辑缩放 200px/km（20%），视口 WxH 映射为 W/200 × H/200 世界单位 */
const cameraAt = (scale = 200) => ({
  scale,
  viewportWorldBounds: (w, h) => ({ minX: 0, minY: 0, maxX: w / scale, maxY: h / scale }),
})

const VIEW = { width: 1200, height: 800 }

describe('resolveExportPlan · 倍率 = 像素密度', () => {
  it('当前视图：尺寸 = 视口 × 倍率', () => {
    for (const m of [1, 2, 4]) {
      const p = resolveExportPlan(testMap(), cameraAt(), VIEW, { scope: 'view', multiplier: m })
      expect(p.ok).toBe(true)
      expect(p.width).toBe(1200 * m)
      expect(p.height).toBe(800 * m)
    }
  })

  it('pixelFactor = 导出缩放 / 编辑缩放（渲染器据此放大线宽/字号）', () => {
    for (const m of [1, 2, 4]) {
      const p = resolveExportPlan(testMap(), cameraAt(), VIEW, { scope: 'view', multiplier: m })
      expect(p.pixelFactor).toBeCloseTo(m, 10)
    }
  })

  it('编辑缩放越小，倍率仍保证像素因子 = 倍率（不随编辑缩放漂移）', () => {
    const p = resolveExportPlan(testMap(), cameraAt(5), VIEW, { scope: 'view', multiplier: 2 })
    expect(p.pixelFactor).toBeCloseTo(2, 10)
    expect(p.planScale).toBeCloseTo(10, 10)
  })

  it('全部内容：范围覆盖全部要素 + 边距，尺寸随倍率线性', () => {
    const a = resolveExportPlan(testMap(), cameraAt(), VIEW, { scope: 'content', multiplier: 1 })
    const b = resolveExportPlan(testMap(), cameraAt(), VIEW, { scope: 'content', multiplier: 4 })
    expect(a.ok).toBe(true)
    // 要素 x ∈ [0, 0.9]、y ∈ [0, 0.8]；边距后范围必须包含它
    expect(a.bounds.minX).toBeLessThanOrEqual(0)
    expect(a.bounds.maxX).toBeGreaterThanOrEqual(0.9)
    expect(a.bounds.minY).toBeLessThanOrEqual(0)
    expect(a.bounds.maxY).toBeGreaterThanOrEqual(0.8)
    expect(b.width).toBe(a.width * 4)
    expect(b.height).toBe(a.height * 4)
  })
})

describe('resolveExportPlan · 选项逐项生效（无法去掉网格的历史缺陷）', () => {
  it('grid/background 开关如实进入方案（缺省 = 包含）', () => {
    const on = resolveExportPlan(testMap(), cameraAt(), VIEW, { scope: 'view', multiplier: 1, grid: true, background: true })
    expect(on.includeGrid).toBe(true)
    expect(on.includeBackground).toBe(true)
    const off = resolveExportPlan(testMap(), cameraAt(), VIEW, { scope: 'view', multiplier: 1, grid: false, background: false })
    expect(off.includeGrid).toBe(false)
    expect(off.includeBackground).toBe(false)
  })

  it('缺省选项来自 DEFAULT_EXPORT_OPTIONS（弹窗与主流程同一份缺省）', () => {
    const p = resolveExportPlan(testMap(), cameraAt(), VIEW, {})
    expect(p.scope).toBe(DEFAULT_EXPORT_OPTIONS.scope)
    expect(p.multiplier).toBe(DEFAULT_EXPORT_OPTIONS.multiplier)
    expect(p.includeGrid).toBe(DEFAULT_EXPORT_OPTIONS.grid)
    expect(p.includeBackground).toBe(DEFAULT_EXPORT_OPTIONS.background)
  })

  it('非法倍率回退 1（不产生 0/NaN 尺寸）', () => {
    for (const bad of [0, -2, NaN, 'x', undefined]) {
      const p = resolveExportPlan(testMap(), cameraAt(), VIEW, { scope: 'view', multiplier: bad })
      expect(p.multiplier).toBe(1)
      expect(p.width).toBe(1200)
    }
  })

  it('超出单图上限 / 内存过大 / 分块各自给出警告', () => {
    // 极低缩放（0.1%）视口即超大世界范围：30000 世界单位 × 2x = 60000px（超 32767）
    const over = resolveExportPlan(testMap(), cameraAt(1), { width: 15000, height: 4000 }, { scope: 'view', multiplier: 4 })
    expect(over.width).toBe(60000)
    expect(over.warnings.some((w) => w.includes('浏览器单图上限'))).toBe(true)

    // 全部内容 + 极大编辑缩放：基础缩放被单图上限钳制（planScale < 编辑缩放），尺寸不越界
    const clamped = resolveExportPlan(testMap(), cameraAt(100000), { width: 13000, height: 4000 }, { scope: 'content', multiplier: 1 })
    expect(clamped.planScale).toBeLessThan(clamped.baseScale) // 被 MAX_EXPORT_PX 钳制
    expect(Math.max(clamped.width, clamped.height)).toBeLessThanOrEqual(MAX_EXPORT_PX)

    // 内存警告：单边未越界（32000×12000）但面积 ≈1.54GB
    const big = resolveExportPlan(testMap(), cameraAt(200), { width: 8000, height: 3000 }, { scope: 'view', multiplier: 4 })
    expect(big.width).toBe(32000)
    expect(big.height).toBe(12000)
    expect(big.width).toBeLessThanOrEqual(MAX_EXPORT_PX)
    expect(big.bytes).toBeGreaterThan(1.5e9)
    expect(big.warnings.some((w) => w.includes('GB'))).toBe(true)
    expect(big.warnings.some((w) => w.includes('浏览器单图上限'))).toBe(false)

    // 分块：16000×16000（未越界、未超内存）-> 2×2=4 块
    const tiled = resolveExportPlan(testMap(), cameraAt(200), { width: 4000, height: 4000 }, { scope: 'view', multiplier: 4 })
    expect(tiled.width).toBe(16000)
    expect(tiled.tiles.total).toBe(4)
    expect(tiled.bytes).toBeLessThan(1.5e9)
    // 分块提示文案："图幅较大：将分 N 块渲染后拼接…"（N 在中间，故匹配完整片段）
    expect(tiled.warnings.some((w) => w.includes('块渲染后拼接'))).toBe(true)
    expect(tiled.warnings.some((w) => w.includes('浏览器单图上限'))).toBe(false)
  })

  it('空地图：ok=false，不产出尺寸', () => {
    const empty = { ...testMap(), roads: [], regions: [], rails: [], pois: [], basemaps: [] }
    const p = resolveExportPlan(empty, cameraAt(), VIEW, { scope: 'content' })
    expect(p.ok).toBe(false)
    expect(p.reason).toBe('empty')
    expect(p.width).toBe(0)
  })
})

describe('tileCount / describeExportPlan', () => {
  it('分块数量按 MAX_TILE_PX 计算', () => {
    expect(tileCount(100, 100)).toEqual({ cols: 1, rows: 1, total: 1 })
    expect(tileCount(8192, 8192)).toEqual({ cols: 1, rows: 1, total: 1 })
    expect(tileCount(8193, 8192)).toEqual({ cols: 2, rows: 1, total: 2 })
    expect(tileCount(20000, 9000)).toEqual({ cols: 3, rows: 2, total: 6 })
  })

  it('摘要含尺寸/范围/倍率/网格/背景（状态栏与弹窗共用文案）', () => {
    const p = resolveExportPlan(testMap(), cameraAt(), VIEW, { scope: 'view', multiplier: 2, grid: false, background: true })
    const s = describeExportPlan(p, 'png')
    expect(s).toContain('2400×1600px')
    expect(s).toContain('2x')
    expect(s).toContain('不含网格')
    expect(s).toContain('含背景')
  })

  it('空方案摘要给出可读提示', () => {
    expect(describeExportPlan({ ok: false })).toContain('地图为空')
  })
})
