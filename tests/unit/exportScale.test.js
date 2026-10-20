/**
 * 导出像素因子（倍率语义）回归测试 —— 第 16 步修复的核心
 *
 * 用户验收定位："倍率换算无效 / 内容缩在一起"。
 * 根因：倍率只放大相机 scale，而渲染器把"屏幕像素语义"常量按 1/scale 折算，
 * 于是几何变大、线宽/字号/间距不变 —— 导出画面比例与编辑界面不一致。
 * 修复：Camera.pixelFactor = 导出缩放 / 编辑缩放，渲染器按 `常量 × pixelFactor / scale` 折算。
 *
 * 本测试断言的是**不变量**：任意倍率下，"世界线宽 × 导出缩放"（= 导出像素）与
 * "编辑屏幕像素 × 倍率" 相等 —— 即导出图 = 编辑界面同比例放大。
 * 另外锁住：POI 阈值/ LOD 判定用编辑缩放（否则固定 POI 在 4x 会突然变大）。
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { createCanvas } from '@napi-rs/canvas'
import { installDomStubs, clearDomStubs } from '../helpers/domStubs.mjs'
import { buildExportScene } from '../../src/core/exportScene.js'
import { resolveExportPlan } from '../../src/core/exportPlan.js'
import { Camera } from '../../src/core/Camera.js'
import { pushNode } from '../../src/models/nodes.js'

function wrapCanvas(c) {
  const attrs = {}
  c.setAttribute = (k, v) => { attrs[k] = String(v) }
  c.hasAttribute = (k) => Object.prototype.hasOwnProperty.call(attrs, k)
  c.removeAttribute = (k) => { delete attrs[k] }
  c.classList = { add() {}, remove() {} }
  c.style = { cssText: '' }
  return c
}

const mkPts = (nodes) => {
  const out = []
  for (const [x, y] of nodes) pushNode(out, { x, y, z: 0 })
  return out
}

const map = () => ({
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
  rails: [
    { id: 'rail_1', z: 0, preset: 'rail', width: 6, fill: '#ffffff', stroke: '#111111', dashed: false, points: mkPts([[0, 0.2], [0.8, 0.2]]) },
  ],
  pois: [
    { id: 'poi_1', x: 0.3, y: 0.3, icon: 'school', label: 'SCHOOL', color: '#2EC4D5', fixed: false },
    { id: 'poi_2', x: 0.6, y: 0.6, icon: 'school', label: 'FIXED', color: '#2EC4D5', fixed: true },
  ],
  styles: [],
  basemaps: [],
  poiIcons: [],
})

const EDIT_SCALE = 200 // 20% 编辑缩放
const cameraAt = (scale = EDIT_SCALE) => ({
  scale,
  viewportWorldBounds: (w, h) => ({ minX: 0, minY: 0, maxX: w / scale, maxY: h / scale }),
})
const VIEW = { width: 1200, height: 800 }

/** 按方案构建离屏场景，返回便于断言的对象 */
async function sceneFor(multiplier, { grid = true, scale = EDIT_SCALE } = {}) {
  const m = map()
  const plan = resolveExportPlan(m, cameraAt(scale), VIEW, { scope: 'view', multiplier, grid, background: false })
  const scene = await buildExportScene(m, {
    bounds: plan.bounds,
    scale: plan.planScale,
    includeGrid: plan.includeGrid,
    includeBackground: plan.includeBackground,
    pixelFactor: plan.pixelFactor,
  })
  const objs = scene.canvas.getObjects()
  const byWorld = (id) => objs.filter((o) => o.data && o.data.worldId === id)
  return { plan, scene, objs, byWorld }
}

describe('导出倍率 = 像素密度（画面比例与编辑界面一致）', () => {
  beforeAll(() => installDomStubs({ createCanvasElement: () => wrapCanvas(createCanvas(1400, 1400)) }))
  afterAll(clearDomStubs)

  it('尺寸随倍率线性；导出像素线宽 = 编辑像素 × 倍率（世界线宽恒定）', async () => {
    const one = await sceneFor(1)
    const four = await sceneFor(4)
    expect(four.plan.width).toBe(one.plan.width * 4)
    expect(four.plan.height).toBe(one.plan.height * 4)

    const road1 = one.byWorld('road_1')[0]
    const road4 = four.byWorld('road_1')[0]
    const px1 = road1.strokeWidth * one.plan.planScale // 导出像素
    const px4 = road4.strokeWidth * four.plan.planScale
    // ★ 关键不变量：导出像素 = 编辑像素 × 倍率（修复前 4x 与 1x 相等 -> "倍率无效/内容缩在一起"）
    expect(px4 / px1).toBeCloseTo(4, 6)
    // 世界线宽恒定：几何与像素常量同步放大，画面比例不随倍率变化
    expect(road4.strokeWidth / road1.strokeWidth).toBeCloseTo(1, 6)
    // 修复前的错误实现（pixelFactor 恒 1）会让世界线宽变成 1/4
    expect(road4.strokeWidth / road1.strokeWidth).not.toBeCloseTo(0.25, 3)
  })

  it('1x 导出像素 = 编辑屏幕像素（WYSIWYG 基线不被破坏）', async () => {
    const one = await sceneFor(1)
    // 次级路宽 8px + 轮廓 4px = 12 屏幕像素（road_1 的第一个对象是轮廓层）
    const outline = one.byWorld('road_1').find((o) => o.data.layerRank === 0)
    expect(outline.strokeWidth * one.plan.planScale).toBeCloseTo(12, 6)
    const surface = one.byWorld('road_1').find((o) => o.data.layerRank === 1)
    expect(surface.strokeWidth * one.plan.planScale).toBeCloseTo(8, 6)
  })

  it('铁路线宽与黑白相间虚线间距同比放大', async () => {
    const one = await sceneFor(1)
    const four = await sceneFor(4)
    const rail1 = one.byWorld('rail_1')[0] // 轮廓层
    const rail4 = four.byWorld('rail_1')[0]
    expect(rail4.strokeWidth * four.plan.planScale).toBeCloseTo(rail1.strokeWidth * one.plan.planScale * 4, 5)
    const inner1 = one.byWorld('rail_1').find((o) => o.data.layerRank === 1)
    const inner4 = four.byWorld('rail_1').find((o) => o.data.layerRank === 1)
    const dash1 = inner1.strokeDashArray[0] * one.plan.planScale
    const dash4 = inner4.strokeDashArray[0] * four.plan.planScale
    expect(dash4).toBeCloseTo(dash1 * 4, 5)
  })

  it('网格线随倍率放大（导出恒 1px×倍率），且网格开关如实控制对象数量', async () => {
    const withGrid = await sceneFor(2, { grid: true })
    const without = await sceneFor(2, { grid: false })
    const grid2 = withGrid.byWorld('grid')
    expect(grid2.length).toBeGreaterThan(0)
    expect(without.byWorld('grid').length).toBe(0) // "无法去掉网格"回归
    expect(grid2[0].strokeWidth * withGrid.plan.planScale).toBeCloseTo(2, 6) // 1px × 2x
  })

  it('POI 字号/图标随倍率放大，且尺寸因子仍按"编辑缩放"判定（固定 POI 不突变）', async () => {
    const one = await sceneFor(2)
    const two = await sceneFor(4)
    const text2 = one.byWorld('poi_1').filter((o) => o.type === 'text')
    const text4 = two.byWorld('poi_1').filter((o) => o.type === 'text')
    expect(text2.length).toBe(2) // 双层文字（白描边 + 填充）
    expect(text4.length).toBe(2)
    const f2 = text2[0].fontSize * one.plan.planScale
    const f4 = text4[0].fontSize * two.plan.planScale
    // 导出像素字号随倍率翻倍 = 编辑屏幕字号（24 × 编辑因子）× 倍率
    expect(f4).toBeCloseTo(f2 * 2, 4)
    // 编辑缩放 20% < 阈值 30% -> 因子 0.667；若误用导出缩放（≥30%）判定，因子会变 1 而偏大
    const wrong = 24 * 2 // 误判为"屏幕恒定 24px"时的导出字号
    expect(f2).toBeLessThan(wrong)

    // 固定 POI：编辑缩放 20% ≥ 5% -> 因子 1，屏幕恒 24px（× 倍率）
    const fix2 = one.byWorld('poi_2').filter((o) => o.type === 'text')[0]
    const fix4 = two.byWorld('poi_2').filter((o) => o.type === 'text')[0]
    expect((fix4.fontSize * two.plan.planScale) / (fix2.fontSize * one.plan.planScale)).toBeCloseTo(2, 4)
    expect(fix2.fontSize * one.plan.planScale).toBeCloseTo(48, 4) // 屏幕 24px × 2x
  })

  it('低缩放（<2%）普通 POI 仍不渲染，固定 POI 仍渲染（隐藏阈值按编辑缩放）', async () => {
    // 编辑缩放 5px/km = 0.5%（<2%）；2x 导出后相机缩放 = 10px/km（仍 <2% 判定须按编辑缩放）
    const one = await sceneFor(1, { scale: 5, grid: false })
    const two = await sceneFor(2, { scale: 5, grid: false })
    expect(one.byWorld('poi_1').length).toBe(0)
    expect(two.byWorld('poi_1').length).toBe(0)
    expect(one.byWorld('poi_2').length).toBeGreaterThan(0)
    expect(two.byWorld('poi_2').length).toBeGreaterThan(0)
  })

  it('编辑态相机不受影响：pixelFactor 缺省为 1（渲染零回归）', () => {
    const cam = new Camera({ scale: 200 })
    expect(cam.pixelFactor).toBe(1)
    // 负值/0 也回退 1（不产生 0 线宽）
    expect(new Camera({ scale: 200, pixelFactor: 0 }).pixelFactor).toBe(1)
    expect(new Camera({ scale: 200, pixelFactor: -3 }).pixelFactor).toBe(1)
    expect(new Camera({ scale: 200, pixelFactor: 2 }).pixelFactor).toBe(2)
  })
})
