/**
 * 导出场景单元测试（第 16 步：导出与分享）
 * 覆盖：背景色解析、内容包围盒并集、边距、facade 排序（compareLayerData 语义）、
 * 离屏场景构建（尺寸/背景置底/PNG/SVG 输出/空地图）。
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { StaticCanvas, Rect as FabricRect } from 'fabric'
import { installDomStubs, clearDomStubs } from '../helpers/domStubs.mjs'
import {
  resolveBackground,
  computeContentBounds,
  padBounds,
  makeExportFacade,
  buildExportScene,
  tileRects,
  estimatePngMemory,
  MAX_EXPORT_PX,
  MAX_TILE_PX,
} from '../../src/core/exportScene.js'
import { pushNode } from '../../src/models/nodes.js'

const mkPts = (nodes) => {
  const out = []
  for (const [x, y] of nodes) pushNode(out, { x, y, z: 0 })
  return out
}

const baseMap = () => ({
  version: 1,
  crs: { type: 'local', scale: 1 },
  background: 'transparent',
  roads: [
    {
      id: 'road_1', z: 0, preset: 'secondary', styleId: 'preset:secondary', width: 8,
      fill: '#ffffff', stroke: '#BBC3BF', closed: false, nodeStyles: [],
      points: mkPts([[0, 0], [2, 0]]),
    },
  ],
  regions: [
    {
      id: 'region_1', type: 'land', z: -3, fill: '#F1F3F9', stroke: '#CDCFD4', opacity: 1, closed: true,
      points: mkPts([[-1, -1], [1, -1], [1, 1]]),
    },
  ],
  rails: [],
  pois: [{ id: 'poi_1', x: 1, y: 0.5, icon: 'school', label: '学校', color: '#2EC4D5', fixed: false }],
  styles: [],
  basemaps: [],
  poiIcons: [],
})

describe('resolveBackground', () => {
  it('transparent -> null（PNG 保留透明通道）', () => {
    expect(resolveBackground('transparent')).toBe(null)
    expect(resolveBackground(undefined)).toBe(null)
    expect(resolveBackground(null)).toBe(null)
  })
  it('hex 直接使用', () => {
    expect(resolveBackground('#a1b2c3')).toBe('#a1b2c3')
  })
  it('预设取类型填充色', () => {
    expect(resolveBackground('land')).toBe('#F1F3F9')
    expect(resolveBackground('green')).toBe('#CAEEC7')
    expect(resolveBackground('water')).toBe('#A1DAF3')
  })
  it('未知背景 -> null', () => {
    expect(resolveBackground('bogus')).toBe(null)
  })
})

describe('computeContentBounds', () => {
  it('道路/区域/POI/底图并集', () => {
    const m = baseMap()
    m.basemaps = [{ id: 'bm_1', src: 'data:x', x: 5, y: 5, worldWidth: 4, worldHeight: 3, visible: true }]
    const b = computeContentBounds(m)
    // 道路 0..2, 区域 -1..1, POI (1,0.5), 底图 5..9 x 5..8
    expect(b).toEqual({ minX: -1, minY: -1, maxX: 9, maxY: 8 })
  })
  it('不可见底图不计入', () => {
    const m = baseMap()
    m.basemaps = [{ id: 'bm_1', src: 'data:x', x: 100, y: 100, worldWidth: 4, worldHeight: 3, visible: false }]
    const b = computeContentBounds(m)
    expect(b.maxX).toBeLessThan(10)
  })
  it('空地图 -> null', () => {
    expect(computeContentBounds({ roads: [], regions: [], rails: [], pois: [], basemaps: [] })).toBe(null)
  })
})

describe('padBounds', () => {
  it('边距至少 48px 世界量', () => {
    const b = padBounds({ minX: 0, minY: 0, maxX: 1, maxY: 1 }, 200)
    expect(b.minX).toBeCloseTo(0 - 48 / 200, 9)
    expect(b.maxX).toBeCloseTo(1 + 48 / 200, 9)
  })
  it('大内容取最大边的 1%', () => {
    const b = padBounds({ minX: 0, minY: 0, maxX: 1000, maxY: 500 }, 200)
    const pad = 1000 * 0.01 // 10 > 48/200
    expect(b.minX).toBeCloseTo(-pad, 9)
    expect(b.maxX).toBeCloseTo(1000 + pad, 9)
    expect(b.maxY).toBeCloseTo(500 + pad, 9)
  })
})

describe('makeExportFacade.sortObjects', () => {
  beforeAll(() => installDomStubs())
  afterAll(clearDomStubs)

  it('按 compareLayerData 排序：背景 < 区域 < 网格 < 道路；同键稳定', () => {
    const sc = new StaticCanvas(document.createElement('canvas'))
    const facade = makeExportFacade(sc)
    const bounds = { x1: 0, y1: 0, x2: 1, y2: 1 }
    const mkRect = () => new FabricRect({ left: 0, top: 0, width: 1, height: 1, fill: '#fff', objectCaching: false })
    // 逆序添加，验证排序（含背景 -Infinity 恒置底）
    facade.addLayerObject('road_1', 'road_1:s0:o', mkRect(), bounds, 0, 0, { typeRank: 1 })
    facade.addLayerObject('grid', 'grid:0', mkRect(), bounds, 0, 0, { typeRank: 0.5 })
    facade.addLayerObject('region_1', 'region_1:fill', mkRect(), bounds, 0, -1, { typeRank: 0 })
    const bg = mkRect()
    bg.data = { worldId: '__bg__', worldZ: -Infinity, typeRank: 0, layerRank: 0, worldBounds: bounds }
    sc.add(bg)
    facade.sortObjects()
    const order = sc.getObjects().map((o) => o.data.worldId)
    expect(order).toEqual(['__bg__', 'region_1', 'grid', 'road_1'])
  })

  it('同排序键保持注册顺序（稳定）', () => {
    const sc = new StaticCanvas(document.createElement('canvas'))
    const facade = makeExportFacade(sc)
    const bounds = { x1: 0, y1: 0, x2: 1, y2: 1 }
    const mk = (id) => new FabricRect({ left: 0, top: 0, width: 1, height: 1, fill: '#fff', objectCaching: false })
    facade.addLayerObject('road_a', 'a', mk(), bounds, 1, 0, { typeRank: 1, roadOrder: 0 })
    facade.addLayerObject('road_b', 'b', mk(), bounds, 1, 0, { typeRank: 1, roadOrder: 1 })
    facade.addLayerObject('road_c', 'c', mk(), bounds, 1, 0, { typeRank: 1, roadOrder: 1 })
    facade.sortObjects()
    expect(sc.getObjects().map((o) => o.data.worldId)).toEqual(['road_a', 'road_b', 'road_c'])
  })
})

describe('buildExportScene', () => {
  beforeAll(() => installDomStubs())
  afterAll(clearDomStubs)

  it('★ viewport 变换已设置（内容不被挤在左上角；对象世界单位 × scale 映射到画布）', async () => {
    const r = await buildExportScene(baseMap(), { bounds: { minX: 0, minY: 0, maxX: 1, maxY: 1 }, scale: 200, includeGrid: false })
    expect(r.canvas.viewportTransform).toEqual([200, 0, 0, 200, 0, 0])
    expect(r.scale).toBe(200)
  })

  it('尺寸 = 边界 × 缩放（ceil）', async () => {
    const r = await buildExportScene(baseMap(), { bounds: { minX: 0, minY: 0, maxX: 1, maxY: 1 }, scale: 200, includeGrid: false })
    expect(r.width).toBe(200)
    expect(r.height).toBe(200)
  })

  it('负坐标内容：base 锚定范围原点，世界 (minX,minY) 映射屏幕 (0,0)', async () => {
    const r = await buildExportScene(baseMap(), { bounds: { minX: -5, minY: -5, maxX: -4, maxY: -4 }, scale: 100, includeGrid: false })
    // 对象坐标 = world - base，落在 [0, width/scale] 内；viewport scale 放大后占满画布
    expect(r.canvas.viewportTransform).toEqual([100, 0, 0, 100, 0, 0])
    expect(r.width).toBe(100)
    const objs = r.canvas.getObjects()
    // 道路段路径数据（世界坐标 - base）应在 [0, 1] 世界范围内（负世界坐标被锚定成正）
    const roadObj = objs.find((o) => o.data && o.data.worldId === 'road_1')
    expect(roadObj).toBeTruthy()
    const d = roadObj.path.map((p) => p.join(' ')).join(' ')
    expect(d).not.toContain('-5') // 不再出现原始负世界坐标（已转为 base 相对）
  })

  it('背景置底（worldId __bg__ 恒为第一个对象）', async () => {
    const r = await buildExportScene(
      { ...baseMap(), background: 'land' },
      { bounds: { minX: 0, minY: 0, maxX: 1, maxY: 1 }, scale: 200, includeGrid: false }
    )
    const objs = r.canvas.getObjects()
    expect(objs[0].data.worldId).toBe('__bg__')
    expect(objs[0].fill).toBe('#F1F3F9')
  })

  it('透明背景：无背景对象，道路/区域/POI 照常渲染', async () => {
    const r = await buildExportScene(baseMap(), { bounds: { minX: -2, minY: -2, maxX: 4, maxY: 4 }, scale: 200, includeGrid: false })
    const objs = r.canvas.getObjects()
    expect(objs.some((o) => o.data.worldId === '__bg__')).toBe(false)
    expect(objs.length).toBeGreaterThan(2) // 区域 + 道路描边/路面 + POI 部件
  })

  it('includeBackground=false：即使背景为 land 也不渲染背景（导出开/关背景选项）', async () => {
    const withBg = await buildExportScene(
      { ...baseMap(), background: 'land' },
      { bounds: { minX: 0, minY: 0, maxX: 1, maxY: 1 }, scale: 200, includeGrid: false, includeBackground: true }
    )
    expect(withBg.canvas.getObjects()[0].data.worldId).toBe('__bg__')
    const noBg = await buildExportScene(
      { ...baseMap(), background: 'land' },
      { bounds: { minX: 0, minY: 0, maxX: 1, maxY: 1 }, scale: 200, includeGrid: false, includeBackground: false }
    )
    expect(noBg.canvas.getObjects().some((o) => o.data.worldId === '__bg__')).toBe(false)
  })

  it('网格开关：includeGrid=true 对象更多', async () => {
    const bounds = { minX: 0, minY: 0, maxX: 1, maxY: 1 }
    const noGrid = await buildExportScene(baseMap(), { bounds, scale: 200, includeGrid: false })
    const withGrid = await buildExportScene(baseMap(), { bounds, scale: 200, includeGrid: true })
    expect(withGrid.canvas.getObjects().length).toBeGreaterThan(noGrid.canvas.getObjects().length)
  })

  it('PNG dataURL 与 SVG 输出（SVG viewBox = 世界范围，width/height = 像素 → 1 单位 = scale px）', async () => {
    const r = await buildExportScene(baseMap(), { bounds: { minX: 0, minY: 0, maxX: 1, maxY: 1 }, scale: 200, includeGrid: false })
    const png = r.canvas.toDataURL({ format: 'png' })
    expect(png.startsWith('data:image/png')).toBe(true)
    const svg = r.canvas.toSVG()
    expect(svg).toContain('<svg')
    // viewBox 是世界范围 1×1（width/scale = 200/200），width/height 是像素 200
    // → 渲染器把 1 世界单位缩放到 200px，等价于 viewport 矩阵（fabric 将变换烘焙进 viewBox）
    expect(svg).toContain('viewBox="0 0 1 1"')
    expect(svg).toContain('width="200"')
    expect(svg).toContain('height="200"')
  })

  it('fabric toDataURL 分块裁剪参数（left/top/width/height = 场景像素）可用', async () => {
    const r = await buildExportScene(baseMap(), { bounds: { minX: 0, minY: 0, maxX: 2, maxY: 2 }, scale: 200, includeGrid: false })
    const chunk = r.canvas.toDataURL({ format: 'png', left: 0, top: 0, width: 400, height: 400, multiplier: 1 })
    expect(chunk.startsWith('data:image/png')).toBe(true)
    const chunk2 = r.canvas.toDataURL({ format: 'png', left: 100, top: 100, width: 50, height: 50, multiplier: 1 })
    expect(chunk2.startsWith('data:image/png')).toBe(true)
  })

  it('空内容（透明背景、无网格）-> 0 对象仍可导出', async () => {
    const r = await buildExportScene(
      { ...baseMap(), roads: [], regions: [], rails: [], pois: [] },
      { bounds: { minX: 0, minY: 0, maxX: 1, maxY: 1 }, scale: 200, includeGrid: false }
    )
    expect(r.canvas.getObjects().length).toBe(0)
    expect(r.width).toBe(200)
  })
})

describe('分块导出（高精度：不再自动降倍）', () => {
  it('tileRects：单边不超限时 1 块', () => {
    expect(tileRects(8000, 6000)).toEqual([{ x: 0, y: 0, w: 8000, h: 6000 }])
  })

  it('tileRects：超过块上限时按 MAX_TILE_PX 切块（含边缘不满块）', () => {
    const rects = tileRects(9000, 17000)
    // x 方向：8192 + 808；y 方向：8192 + 8192 + 616
    expect(rects).toEqual([
      { x: 0, y: 0, w: 8192, h: 8192 },
      { x: 8192, y: 0, w: 808, h: 8192 },
      { x: 0, y: 8192, w: 8192, h: 8192 },
      { x: 8192, y: 8192, w: 808, h: 8192 },
      { x: 0, y: 16384, w: 8192, h: 616 },
      { x: 8192, y: 16384, w: 808, h: 616 },
    ])
  })

  it('tileRects：自定义块上限', () => {
    const rects = tileRects(100, 100, 60)
    expect(rects).toEqual([
      { x: 0, y: 0, w: 60, h: 60 },
      { x: 60, y: 0, w: 40, h: 60 },
      { x: 0, y: 60, w: 60, h: 40 },
      { x: 60, y: 60, w: 40, h: 40 },
    ])
  })

  it('estimatePngMemory：RGBA 4 字节/像素', () => {
    expect(estimatePngMemory(1000, 1000)).toBe(4000000)
    expect(estimatePngMemory(2000, 1500)).toBe(12000000)
  })

  it('导出上限常量：最终图 32767 / 单块 8192', () => {
    expect(MAX_EXPORT_PX).toBe(32767)
    expect(MAX_TILE_PX).toBe(8192)
  })
})
