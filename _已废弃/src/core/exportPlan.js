/**
 * 导出方案解析（第 16 步修复：导出选项唯一真源）
 *
 * 背景（用户验收定位的三条症状）：
 *   ①"内容缩在一起" ②"倍率换算无效" ③"无法去掉网格"
 * 根因与对策：
 *   ② 倍率只放大 scale → 几何变大而"屏幕像素语义"的线宽/字号不变 → 画面比例不变。
 *      修复 = 引入 pixelFactor（渲染密度），由本模块统一算好交给 buildExportScene。
 *   ① 漏设 viewportTransform（已修），本模块把 bounds/scale/尺寸集中计算，避免主流程再漏。
 *   ③ 选项解析分散在弹窗 + main.js 两处，任一处读不到就"开关无效"。
 *      修复 = 全部选项在这里算成一份 plan，弹窗预览与真正导出都读它（同一份数据）。
 *
 * 纯函数模块：不碰 DOM、不碰 fabric，可在 node 下直接单测。
 */

import { computeContentBounds, padBounds, MAX_EXPORT_PX, MAX_TILE_PX, estimatePngMemory } from './exportScene.js'

/** 选项缺省（与弹窗初始状态一致） */
export const DEFAULT_EXPORT_OPTIONS = {
  scope: 'view', // 'view' 当前视图（WYSIWYG）| 'content' 全部内容（包围盒 + 边距）
  multiplier: 1, // 1 | 2 | 4 —— 输出像素密度（画面比例与编辑界面一致）
  grid: true, // 包含网格层
  background: true, // 包含地图背景（transparent 背景无背景对象，PNG 保留透明通道）
  labels: true, // 包含地标注记（道路名称 + 纯净文字，第 19 步）
}

/** 分块数量（单边超 MAX_TILE_PX 时按块渲染再拼接） */
export function tileCount(width, height, tileMax = MAX_TILE_PX) {
  const cols = Math.max(1, Math.ceil(width / tileMax))
  const rows = Math.max(1, Math.ceil(height / tileMax))
  return { cols, rows, total: cols * rows }
}

/**
 * 解析导出方案（唯一真源）。
 * @param {object} map normalizeMap 后的地图数据
 * @param {{scale:number, viewportWorldBounds:(w:number,h:number)=>{minX,minY,maxX,maxY}}} camera 相机（只读使用）
 * @param {{width:number,height:number}} viewport 画布容器 CSS 像素尺寸
 * @param {object} options 导出选项（缺省见 DEFAULT_EXPORT_OPTIONS）
 * @returns {{
 *   ok:boolean, reason?:string, scope:string, multiplier:number,
 *   includeGrid:boolean, includeBackground:boolean,
 *   bounds:{minX,minY,maxX,maxY}|null, baseScale:number, planScale:number, pixelFactor:number,
 *   width:number, height:number, bytes:number, tiles:{cols,rows,total}, warnings:string[]
 * }}
 */
export function resolveExportPlan(map, camera, viewport, options = {}) {
  const o = { ...DEFAULT_EXPORT_OPTIONS, ...(options || {}) }
  const scope = o.scope === 'content' ? 'content' : 'view'
  const multRaw = Number(o.multiplier)
  const multiplier = Number.isFinite(multRaw) && multRaw > 0 ? multRaw : 1
  const includeGrid = !!o.grid
  const includeBackground = !!o.background
  const includeLabels = o.labels !== false

  const baseScale = Number(camera?.scale) > 0 ? Number(camera.scale) : 1
  const vw = Math.max(1, Number(viewport?.width) || 1)
  const vh = Math.max(1, Number(viewport?.height) || 1)

  let bounds = null
  let planScale = 0
  if (scope === 'view') {
    // 当前视图：所见即所得——范围 = 视口世界包围盒，缩放 = 相机缩放 × 倍率
    const vb = camera.viewportWorldBounds(vw, vh)
    bounds = { minX: vb.minX, minY: vb.minY, maxX: vb.maxX, maxY: vb.maxY }
    planScale = baseScale * multiplier
  } else {
    // 全部内容：内容包围盒并集 + 边距；基础缩放不超过浏览器单图硬上限
    const raw = computeContentBounds(map)
    if (!raw) {
      return {
        ok: false,
        reason: 'empty',
        scope,
        multiplier,
        includeGrid,
        includeBackground,
        includeLabels,
        bounds: null,
        baseScale,
        planScale: 0,
        pixelFactor: 1,
        width: 0,
        height: 0,
        bytes: 0,
        tiles: { cols: 0, rows: 0, total: 0 },
        warnings: [],
      }
    }
    bounds = padBounds(raw, baseScale)
    const maxSide = Math.max(bounds.maxX - bounds.minX, bounds.maxY - bounds.minY)
    const fit = maxSide > 0 ? MAX_EXPORT_PX / maxSide : baseScale
    planScale = Math.min(baseScale, fit) * multiplier
  }

  const width = Math.max(1, Math.ceil((bounds.maxX - bounds.minX) * planScale))
  const height = Math.max(1, Math.ceil((bounds.maxY - bounds.minY) * planScale))
  // 像素常量放大因子：几何用 planScale，像素常量须乘同一比例才与编辑界面同比例
  const pixelFactor = baseScale > 0 ? planScale / baseScale : multiplier
  const bytes = estimatePngMemory(width, height)
  const tiles = tileCount(width, height)

  const warnings = []
  if (width > MAX_EXPORT_PX || height > MAX_EXPORT_PX) {
    warnings.push(
      `图幅 ${width}×${height}px 超出浏览器单图上限（${MAX_EXPORT_PX}px）：请降低倍率或缩小范围`
    )
  }
  if (bytes > 1.5e9) {
    warnings.push(`预计占用约 ${(bytes / 1e9).toFixed(1)}GB 内存，可能失败`)
  }
  if (tiles.total > 1) {
    warnings.push(`图幅较大：将分 ${tiles.total} 块渲染后拼接（矢量重绘，不降倍率）`)
  }

  return {
    ok: true,
    scope,
    multiplier,
    includeGrid,
    includeBackground,
    includeLabels,
    bounds,
    baseScale,
    planScale,
    pixelFactor,
    width,
    height,
    bytes,
    tiles,
    warnings,
  }
}

/** 方案摘要（弹窗预览与状态栏共用，避免文案分叉） */
export function describeExportPlan(plan, kind = 'png') {
  if (!plan || !plan.ok) return '地图为空：没有可导出的内容'
  const parts = [
    `${kind.toUpperCase()} ${plan.width}×${plan.height}px`,
    plan.scope === 'view' ? '当前视图' : '全部内容',
    `${plan.multiplier}x`,
    plan.includeGrid ? '含网格' : '不含网格',
    plan.includeBackground ? '含背景' : '不含背景',
  ]
  if (plan.includeLabels === false) parts.push('不含注记')
  if (plan.bytes > 0) parts.push(`约 ${(plan.bytes / 1048576).toFixed(1)}MB`)
  return parts.join(' · ')
}
