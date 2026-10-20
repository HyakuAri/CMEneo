/**
 * 导出场景构建器（第 16 步：导出与分享）
 *
 * 核心思路：**离屏场景复用现有渲染器**——Road/Region/Rail/Poi/Grid 渲染器均以
 * (rendererFacade, camera) 构造，通过 addLayerObject/removeObject/sortObjects 与
 * Renderer 解耦。导出时用 StaticCanvas + 轻量 facade 复刻同一套对象生成代码，
 * 保证导出画面 = 编辑界面所见（WYSIWYG）：
 *   区域（worldZ 类型 z）< 网格（typeRank 0.5）< 道路 < 铁路 < POI，背景置底、
 *   底图置顶（与 DOM z-index 3 语义一致）。
 *
 * 导出范围：当前视图（WYSIWYG）或全部内容（computeContentBounds 并集 + 边距）。
 * 分辨率：倍率直接放大导出缩放与画布像素（矢量重绘不糊）；超 MAX_EXPORT_PX 自动钳制。
 *
 * PNG：StaticCanvas.toDataURL；SVG：StaticCanvas.toSVG（fabric 默认
 * svgViewportTransformation=true，输出已含 viewport 矩阵与 viewBox）。
 */

import { StaticCanvas, Rect as FabricRect, Image as FabricImage } from 'fabric'
import { Camera } from './Camera.js'
import { compareLayerData } from './Renderer.js'
import { GridRenderer } from './GridRenderer.js'
import { RoadRenderer } from './RoadRenderer.js'
import { RegionRenderer } from './RegionRenderer.js'
import { RailRenderer } from './RailRenderer.js'
import { PoiRenderer } from './PoiRenderer.js'
import { LabelRenderer } from './LabelRenderer.js'
import { computeRoadLabelPlacements, layoutTextAnnotations } from './labelLayout.js'
import { computeBounds } from '../models/nodes.js'
import { REGION_TYPES } from '../models/regionPresets.js'
import { isHexColor } from '../models/scaleUtils.js'

/** 最终图单边硬上限（桌面浏览器 canvas 单边上限 32767；超过无法在一张位图内容纳） */
export const MAX_EXPORT_PX = 32767
/** 分块拼接单块上限（Safari 单 canvas 上限 16384 内留余量；分块渲染可让最终图突破单 canvas 限制） */
export const MAX_TILE_PX = 8192

/** 背景色解析：transparent -> null（跳过，PNG 保留透明通道）；hex 直接用；预设取类型填充色 */
export function resolveBackground(bg) {
  if (!bg || bg === 'transparent') return null
  if (isHexColor(bg)) return bg
  const preset = REGION_TYPES[bg]
  return preset ? preset.fill : null
}

/** 区域的全部块（第 21 步：合并后的区域可能含多块） */
function regionPieces(r) {
  const out = [r.points]
  if (Array.isArray(r.pieces)) for (const p of r.pieces) if (Array.isArray(p) && p.length >= 21) out.push(p)
  return out
}

/** 全部内容世界包围盒并集（道路/区域/铁路节点 + POI 点 + 可见底图矩形）；空地图返回 null */
export function computeContentBounds(map) {
  const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
  let any = false
  const extend = (x1, y1, x2, y2) => {
    if (!(x1 <= x2 && y1 <= y2)) return
    any = true
    if (x1 < b.minX) b.minX = x1
    if (y1 < b.minY) b.minY = y1
    if (x2 > b.maxX) b.maxX = x2
    if (y2 > b.maxY) b.maxY = y2
  }
  for (const r of map.roads || []) {
    const bb = computeBounds(r.points)
    if (bb) extend(bb.x1, bb.y1, bb.x2, bb.y2)
  }
  for (const r of map.regions || []) {
    // 多块区域（第 21 步合并产物）：每块都要纳入包围盒
    for (const raw of regionPieces(r)) {
      const bb = computeBounds(raw)
      if (bb) extend(bb.x1, bb.y1, bb.x2, bb.y2)
    }
  }
  for (const r of map.rails || []) {
    const bb = computeBounds(r.points)
    if (bb) extend(bb.x1, bb.y1, bb.x2, bb.y2)
  }
  for (const p of map.pois || []) extend(p.x, p.y, p.x, p.y)
  for (const bm of map.basemaps || []) {
    if (bm.visible === false || !bm.src) continue
    const x = bm.x || 0
    const y = bm.y || 0
    extend(x, y, x + (bm.worldWidth || 0), y + (bm.worldHeight || 0))
  }
  return any ? b : null
}

/** 内容边界外扩边距：POI 图钉/标签、道路轮廓等不被裁切（取最大边的 1% 与 48px 世界量取大者） */
export function padBounds(b, scale) {
  const w = b.maxX - b.minX
  const h = b.maxY - b.minY
  const pad = Math.max(0.01 * Math.max(w, h), 48 / (scale > 0 ? scale : 200))
  return {
    minX: b.minX - pad,
    minY: b.minY - pad,
    maxX: b.maxX + pad,
    maxY: b.maxY + pad,
  }
}

/**
 * 离屏渲染器 facade：实现渲染器所需的全部方法（addLayerObject/removeObject/
 * sortObjects/requestSort/canvas/setWorldBounds/applyCulling）。
 * sortObjects 按现有 compareLayerData 稳定排序——背景（worldZ -Infinity）恒置底、
 * 底图/无 data 对象保持在其后（置顶）。
 */
export function makeExportFacade(staticCanvas) {
  return {
    canvas: staticCanvas,
    addLayerObject(id, key, obj, worldBounds, rank = 0, worldZ = 0, extra = {}) {
      obj.data = {
        ...(obj.data || {}),
        ...extra,
        worldId: id,
        layerKey: key,
        worldBounds,
        layerRank: rank,
        worldZ: worldZ ?? 0,
      }
      staticCanvas.add(obj)
    },
    removeObject() {
      /* 离屏场景一次性构建，无增量移除 */
    },
    requestSort() {
      /* 离屏场景总是全量排序，无需标记 */
    },
    sortObjects() {
      const objs = staticCanvas.getObjects()
      const registered = []
      const rest = []
      for (const o of objs) {
        if (o.data && o.data.worldId != null) registered.push(o)
        else rest.push(o)
      }
      const sorted = registered
        .map((o, i) => ({ o, i }))
        .sort((a, b) => compareLayerData(a.o.data, b.o.data) || a.i - b.i)
        .map((x) => x.o)
      staticCanvas._objects = [...sorted, ...rest]
    },
    setWorldBounds() {
      /* 一次性构建无需更新 */
    },
    applyCulling() {
      /* 导出渲染范围内全部对象 */
    },
  }
}

/** 加载底图 dataURL（node 测试环境无 Image 时返回 null，静默跳过底图） */
export async function loadExportImage(src) {
  if (typeof Image === 'undefined' || !src) return null
  try {
    const img = new Image()
    await new Promise((resolve, reject) => {
      img.onload = resolve
      img.onerror = () => reject(new Error('底图加载失败'))
      img.src = src
    })
    return img
  } catch {
    return null
  }
}

/**
 * 构建离屏导出场景（异步：底图需加载）。
 * @param {object} map 地图数据（normalizeMap 后的结构）
 * @param {object} opts
 *   bounds {minX,minY,maxX,maxY} 导出世界范围（含边距）
 *   scale 导出缩放（px/世界单位，已含倍率）
 *   includeGrid 是否包含网格层
 *   includeBackground 是否包含地图背景（透明背景 + 关闭时画布留透明）
 *   includeLabels 是否包含地标注记（道路名称 + 纯净文字；第 19 步）
 *   roadNameOnlyCustom 路名只显示已命名的路（默认 true，与编辑界面偏好一致）
 *   pixelFactor 导出像素密度（= scale / 编辑缩放）；渲染器的像素语义常量按它放大，
 *               保证任意倍率下导出画面与编辑界面同比例（缺省 1 = 与 scale 不额外放大）
 * @returns {Promise<{canvas: StaticCanvas, width: number, height: number, scale: number, pixelFactor: number}>}
 */
export async function buildExportScene(
  map,
  {
    bounds,
    scale,
    includeGrid = true,
    includeBackground = true,
    pixelFactor = 1,
    includeLabels = true,
    roadNameOnlyCustom = true,
  } = {}
) {
  const width = Math.max(1, Math.ceil((bounds.maxX - bounds.minX) * scale))
  const height = Math.max(1, Math.ceil((bounds.maxY - bounds.minY) * scale))
  const canvasEl = document.createElement('canvas')
  const staticCanvas = new StaticCanvas(canvasEl, {
    enableRetinaScaling: false, // 像素尺寸由导出倍率显式控制
    renderOnAddRemove: false,
  })
  staticCanvas.setDimensions({ width, height })
  // ★ 关键：必须设置 viewport 变换——渲染器生成的对象坐标是 base 相对的世界单位
  //   （小数），不放大则全部内容渲染在左上角不足 10px 的区域内（曾漏设导致导出
  //   内容全部挤在左上角）。base = 范围原点 => 世界 (minX,minY) 映射屏幕 (0,0)。
  staticCanvas.setViewportTransform([scale, 0, 0, scale, 0, 0])

  const facade = makeExportFacade(staticCanvas)

  // 背景置底（worldZ -Infinity 保证排序在最前；transparent 跳过 -> PNG 保留透明通道）
  const bg = includeBackground ? resolveBackground(map.background) : null
  if (bg) {
    const rect = new FabricRect({
      left: bounds.minX,
      top: bounds.minY,
      width: bounds.maxX - bounds.minX,
      height: bounds.maxY - bounds.minY,
      fill: bg,
      strokeWidth: 0,
      objectCaching: false,
      selectable: false,
    })
    rect.data = {
      worldId: '__bg__',
      worldZ: -Infinity,
      typeRank: 0,
      layerRank: 0,
      worldBounds: bounds,
    }
    staticCanvas.add(rect)
  }

  // 导出相机：base = 范围原点 -> 世界 (minX,minY) 落在屏幕 (0,0)，viewport 恒等缩放
  // pixelFactor：导出像素密度（= 导出缩放 / 编辑缩放）。渲染器的"屏幕像素语义"常量
  // （道路/铁路线宽、虚线间距、POI 尺寸与字号、网格线宽）都按 `常量 × pixelFactor / scale`
  // 折算——否则倍率只放大几何、像素常量不变，导出画面比例与编辑界面不一致
  //（用户验收定位："倍率换算无效 / 内容缩在一起"）。
  const cam = new Camera({
    scale,
    offsetX: 0,
    offsetY: 0,
    baseX: bounds.minX,
    baseY: bounds.minY,
    pixelFactor: pixelFactor > 0 ? pixelFactor : 1,
  })

  if (includeGrid) {
    const grid = new GridRenderer(facade, cam)
    grid.resize(width, height)
  }
  new RoadRenderer(facade, cam).sync(map.roads || [])
  new RegionRenderer(facade, cam).sync(map.regions || [])
  new RailRenderer(facade, cam).sync(map.rails || [])
  new PoiRenderer(facade, cam, { getPoiIcons: () => map.poiIcons || [] }).sync(map.pois || [])

  // 地标注记（第 19 步）：路名 + 纯净文字，与编辑界面同一套布局/避让引擎（WYSIWYG）。
  // 路名锚点 = **导出范围（画布）内这段路可见部分的中间**（与编辑界面口径一致）；
  // includeLabels=false 时跳过（用户可选"不要注记"的干净底图）。
  if (includeLabels) {
    const vb = { minX: bounds.minX, minY: bounds.minY, maxX: bounds.maxX, maxY: bounds.maxY }
    const textLabels = layoutTextAnnotations(map, cam, [])
    const roadLabels = computeRoadLabelPlacements(map, cam, {
      enabled: true,
      customNamesOnly: roadNameOnlyCustom !== false,
      viewportWorldBounds: vb, // ★ 必须传：锚点按"导出画布内可见部分的中点"计算
      poiRects: textLabels.map((t) => t.rect),
    })
    const lr = new LabelRenderer(facade, cam, { getTexts: () => map.texts || [] })
    lr.sync({ roadLabels, textLabels })
  }

  // 底图：覆盖全部要素之上（与 DOM z-index 3 参考层语义一致）；按旋转/透明度/尺寸渲染
  for (const b of map.basemaps || []) {
    if (!b.src || b.visible === false) continue
    const worldWidth = Number(b.worldWidth) || 0
    const worldHeight = Number(b.worldHeight) || 0
    if (!(worldWidth > 0) || !(worldHeight > 0)) continue
    const img = await loadExportImage(b.src)
    if (!img || !(img.naturalWidth > 0) || !(img.naturalHeight > 0)) continue
    const fi = new FabricImage(img, {
      left: b.x || 0,
      top: b.y || 0,
      scaleX: worldWidth / img.naturalWidth,
      scaleY: worldHeight / img.naturalHeight,
      angle: Number(b.rotation) || 0,
      opacity: b.opacity ?? 1,
      originX: 'left',
      originY: 'top',
      objectCaching: false,
      selectable: false,
      strokeWidth: 0,
    })
    staticCanvas.add(fi)
  }

  staticCanvas.renderAll()
  return { canvas: staticCanvas, width, height, scale, pixelFactor: cam.pixelFactor }
}

/**
 * 分块矩形列表（导出大图单边 > MAX_TILE_PX 时按块渲染再拼接，突破单 canvas 限制）
 * @param {number} width 最终图宽（px）
 * @param {number} height 最终图高（px）
 * @param {number} tileMax 单块上限（px）
 */
export function tileRects(width, height, tileMax = MAX_TILE_PX) {
  const rects = []
  for (let y = 0; y < height; y += tileMax) {
    for (let x = 0; x < width; x += tileMax) {
      rects.push({ x, y, w: Math.min(tileMax, width - x), h: Math.min(tileMax, height - y) })
    }
  }
  return rects
}

/** 导出 PNG 内存估算（RGBA 每像素 4 字节；最终拼接图内存 = 图幅面积 × 4） */
export function estimatePngMemory(width, height) {
  return width * height * 4
}

/**
 * 导出 PNG（高精度）：单边 ≤ MAX_TILE_PX 直接整图渲染；
 * 否则**分块拼接**——fabric toDataURL 支持按场景像素坐标裁剪渲染
 * （left/top/width/height 为场景像素，已实测验证），同一场景对每块导出 PNG，
 * 再 drawImage 拼到最终大图。
 * 分块使最终图突破浏览器单 canvas 上限（16384/32767），**不再自动降倍率**；
 * 最终内存 = estimatePngMemory，超限与否由调用方提示。
 *
 * 接缝防护（用户验收定位的"拼接处断线"）：每块渲染时向外多取 BLEED 像素画布再裁回，
 * 避免粗描边恰好压在块边界时被 fabric 裁剪成一条白缝。
 */
export const TILE_BLEED = 2 // 块边界外扩像素（防粗描边被切断）

export async function exportPng(scene, width, height, { onProgress, bleed = TILE_BLEED } = {}) {
  if (width <= MAX_TILE_PX && height <= MAX_TILE_PX) {
    return scene.canvas.toDataURL({ format: 'png' })
  }
  const final = document.createElement('canvas')
  final.width = width
  final.height = height
  const fctx = final.getContext('2d')
  const rects = tileRects(width, height)
  for (let i = 0; i < rects.length; i++) {
    const { x, y, w, h } = rects[i]
    // fabric toDataURL 的 left/top/width/height 为**场景像素坐标**（已实测）：
    // 像素 (x,y) 处 w×h 块对应世界 [x/scale, y/scale, w/scale, h/scale]
    const ex0 = Math.max(0, x - bleed)
    const ey0 = Math.max(0, y - bleed)
    const ex1 = Math.min(width, x + w + bleed)
    const ey1 = Math.min(height, y + h + bleed)
    const ew = ex1 - ex0
    const eh = ey1 - ey0
    const dataUrl = scene.canvas.toDataURL({
      format: 'png',
      left: ex0,
      top: ey0,
      width: ew,
      height: eh,
      multiplier: 1,
    })
    const img = await loadExportImage(dataUrl)
    if (!img) throw new Error(`分块渲染失败（块 ${i + 1}/${rects.length}）`)
    // 从外扩块中裁出目标区域（像素坐标），消除边界断线
    fctx.drawImage(img, x - ex0, y - ey0, w, h, x, y, w, h)
    if (onProgress) onProgress(i + 1, rects.length)
  }
  return final.toDataURL('image/png')
}

/** 下载 dataURL（PNG） */
export function downloadDataUrl(name, dataUrl) {
  const a = document.createElement('a')
  a.href = dataUrl
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
}

/** 下载文本文件（SVG/GeoJSON） */
export function downloadText(name, text, mime = 'text/plain') {
  const blob = new Blob([text], { type: mime })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  URL.revokeObjectURL(url)
}
