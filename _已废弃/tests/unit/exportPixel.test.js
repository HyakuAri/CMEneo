/**
 * 导出像素级回归测试（第 16 步修复验收，用户定位：导出内容被挤在左上角 <10px）
 *
 * 用 @napi-rs/canvas 真实渲染 fabric 场景并读像素，验证：
 *   1) viewport 变换已生效——内容铺满画布而非挤在左上角（根因回归防护）
 *   2) 分块裁剪按场景像素坐标映射——左块含内容、右块纯背景
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { createCanvas } from '@napi-rs/canvas'
import { installDomStubs, clearDomStubs } from '../helpers/domStubs.mjs'
import { buildExportScene } from '../../src/core/exportScene.js'
import { pushNode } from '../../src/models/nodes.js'

/** @napi-rs/canvas 元素补齐 fabric 需要的 DOM 方法 */
function wrapCanvas(c) {
  const attrs = {}
  c.setAttribute = (k, v) => {
    attrs[k] = String(v)
  }
  c.hasAttribute = (k) => Object.prototype.hasOwnProperty.call(attrs, k)
  c.removeAttribute = (k) => {
    delete attrs[k]
  }
  c.classList = { add() {}, remove() {} }
  c.style = { cssText: '' }
  return c
}

const mkPts = (nodes) => {
  const out = []
  for (const [x, y] of nodes) pushNode(out, { x, y, z: 0 })
  return out
}

const LANDBG = [241, 243, 249] // #F1F3F9

/** 统计画布中非背景像素的内容跨度 */
function contentSpan(ctx, width, height) {
  const { data } = ctx.getImageData(0, 0, width, height)
  let minX = Infinity
  let minY = Infinity
  let maxX = -1
  let maxY = -1
  let count = 0
  for (let y = 0; y < height; y += 2) {
    for (let x = 0; x < width; x += 2) {
      const i = (y * width + x) * 4
      const a = data[i + 3]
      if (a > 0) {
        const isBg = a === 255 && data[i] === LANDBG[0] && data[i + 1] === LANDBG[1] && data[i + 2] === LANDBG[2]
        if (!isBg) {
          count++
          if (x < minX) minX = x
          if (y < minY) minY = y
          if (x > maxX) maxX = x
          if (y > maxY) maxY = y
        }
      }
    }
  }
  return { minX, minY, maxX, maxY, count }
}

describe('导出像素级验证（真实 canvas）', () => {
  beforeAll(() => installDomStubs({ createCanvasElement: () => wrapCanvas(createCanvas(800, 600)) }))
  afterAll(clearDomStubs)

  it('★ viewport 变换生效：内容铺满画布（不再挤在左上角 <10px）', async () => {
    const map = {
      version: 1, crs: { type: 'local', scale: 1 }, background: 'land',
      roads: [
        { id: 'road_1', z: 0, preset: 'secondary', styleId: 'preset:secondary', width: 8, fill: '#ffffff', stroke: '#BBC3BF', closed: false, nodeStyles: [], points: mkPts([[0, 0], [0.9, 0], [0.9, 0.8]]) },
      ],
      regions: [],
      rails: [],
      pois: [{ id: 'poi_1', x: 0.5, y: 0.4, icon: 'school', label: '学校', color: '#2EC4D5', fixed: false }],
      styles: [], basemaps: [], poiIcons: [],
    }
    const r = await buildExportScene(map, { bounds: { minX: 0, minY: 0, maxX: 1, maxY: 1 }, scale: 300, includeGrid: false })
    const ctx = r.canvas.getContext('2d')
    const { minX, minY, maxX, maxY, count } = contentSpan(ctx, r.width, r.height)
    const spanX = maxX - minX
    const spanY = maxY - minY
    expect(count).toBeGreaterThan(0)
    expect(spanX).toBeGreaterThan(r.width * 0.5)
    expect(spanY).toBeGreaterThan(r.height * 0.5)
  })

  it('分块裁剪按场景像素坐标映射：左块含道路内容、右块纯背景', async () => {
    const map = {
      version: 1, crs: { type: 'local', scale: 1 }, background: 'land',
      roads: [
        { id: 'road_1', z: 0, preset: 'secondary', styleId: 'preset:secondary', width: 8, fill: '#ffffff', stroke: '#BBC3BF', closed: false, nodeStyles: [], points: mkPts([[0, 0.4], [0.9, 0.4]]) },
      ],
      regions: [], rails: [], pois: [], styles: [], basemaps: [], poiIcons: [],
    }
    const r = await buildExportScene(map, { bounds: { minX: 0, minY: 0, maxX: 2, maxY: 1 }, scale: 300, includeGrid: false })
    expect(r.width).toBe(600)
    expect(r.height).toBe(300)
    const { loadImage } = await import('@napi-rs/canvas')
    const chunk = async (left, top, w, h) => {
      const dataUrl = r.canvas.toDataURL({ format: 'png', left, top, width: w, height: h, multiplier: 1 })
      const img = await loadImage(dataUrl)
      expect(img.width).toBe(w)
      expect(img.height).toBe(h)
      const c = createCanvas(img.width, img.height)
      const ctx = c.getContext('2d')
      ctx.drawImage(img, 0, 0)
      return contentSpan(ctx, img.width, img.height)
    }
    const left = await chunk(0, 0, 300, 300) // 场景像素 [0,300] = 世界 [0,1]（含道路）
    const right = await chunk(300, 0, 300, 300) // 场景像素 [300,600] = 世界 [1,2]（空）
    expect(left.count).toBeGreaterThan(0)
    expect(right.count).toBe(0)
  })
})
