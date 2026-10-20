/**
 * GridRenderer：网格层（画布内 fabric 对象层，第三阶段重做）
 *
 * 分层语义（用户确认：网格不被区域填充挡住，且不压道路）：
 *   单 fabric 画布内按排序键 (worldZ, typeRank, layerRank, …) 三层级：
 *     区域（worldZ 类型 z -3/-2/-1，typeRank 0）< 网格（worldZ 0，typeRank 0.5）< 道路（worldZ ≥0，typeRank 1）
 *   网格线注册为 fabric.Line 对象（typeRank 0.5、worldZ 0、layerRank 0）。
 *
 * 重建时机：相机基准点变化（rebase）或缩放变化（层级切换/线宽换算）时全量重建；
 * 平移（offset 变化）由 viewportTransform 自动跟随，无需重建。
 * 线宽 = 1/scale（屏幕恒定 1px），objectCaching=false 矢量重绘。
 * 可通过 setVisible(false) 关闭网格（移除全部网格对象）。
 *
 * 网格约定：1 世界单位 = 1km；十进阶梯（10km/1km/100m/10m）按屏幕间距阈值自动切换。
 */

import { Line as FabricLine } from 'fabric'

const LEVELS = [
  { spacing: 10, minPx: 16, color: 'rgba(90, 100, 122, 0.35)', name: '10km' },
  { spacing: 1, minPx: 8, color: 'rgba(90, 100, 122, 0.16)', name: '1km' },
  { spacing: 0.1, minPx: 8, color: 'rgba(90, 100, 122, 0.07)', name: '100m' },
  { spacing: 0.01, minPx: 8, color: 'rgba(90, 100, 122, 0.05)', name: '10m' },
]

const AXIS_COLOR = 'rgba(26, 115, 232, 0.30)' // 世界原点轴线（x=0、y=0）

export class GridRenderer {
  /**
   * @param {import('./Renderer.js').Renderer} renderer fabric 画布封装（网格对象注册其上）
   * @param {Camera} camera
   */
  constructor(renderer, camera) {
    this.renderer = renderer
    this.camera = camera
    this.visible = true
    this._width = 0
    this._height = 0
    this._baseX = camera.baseX
    this._baseY = camera.baseY
    this._lastScale = camera.scale
    this._rafId = 0
    this._built = null // 已生成网格的世界范围（含 margin，平移漂移判定用）
    camera.subscribe(() => this._onCamera())
  }

  /** 显示/隐藏网格 */
  setVisible(v) {
    this.visible = v
    this._rebuild()
  }

  /** 容器尺寸变化（ResizeObserver 驱动） */
  resize(width, height) {
    this._width = width
    this._height = height
    this._rebuild()
  }

  /** 当前缩放下应显示的网格层级（由屏幕间距阈值决定） */
  activeLevels() {
    const pxPerKm = this.camera.scale
    return LEVELS.filter((l) => l.spacing * pxPerKm >= l.minPx)
  }

  _onCamera() {
    const cam = this.camera
    const baseChanged = this._baseX !== cam.baseX || this._baseY !== cam.baseY
    const scaleChanged = this._lastScale !== cam.scale
    // 平移漂移检测（第 15 步）：视口移出已生成范围（内缩 margin/2）时重建——
    // 修复"网格只覆盖初始视口、平移后被截断"（rebase 阈值远大于视口，纯平移永不触发重建）
    const panNeedsRebuild = this._panDriftExceeded()
    if (!baseChanged && !scaleChanged && !panNeedsRebuild) return
    if (baseChanged) {
      if (this._rafId) {
        if (typeof cancelAnimationFrame !== 'undefined') cancelAnimationFrame(this._rafId)
        this._rafId = 0
      }
      this._rebuild()
    } else if (!this._rafId) {
      if (typeof requestAnimationFrame === 'undefined') {
        this._rebuild()
      } else {
        this._rafId = requestAnimationFrame(() => {
          this._rafId = 0
          this._rebuild()
        })
      }
    }
  }

  /** 视口是否已移出已生成范围（内缩 margin/2 的窗口）——纯平移也需重建网格 */
  _panDriftExceeded() {
    if (!this._built || !this._width || !this._height) return false
    const vb = this.camera.viewportWorldBounds(this._width, this._height)
    const b = this._built
    const mX = this._width / this.camera.scale / 2
    const mY = this._height / this.camera.scale / 2
    return vb.minX < b.minX + mX || vb.maxX > b.maxX - mX || vb.minY < b.minY + mY || vb.maxY > b.maxY - mY
  }

  /** 全量重建网格对象（相机基准/缩放变化、显隐切换、尺寸变化时调用） */
  _rebuild() {
    if (this._rafId) {
      if (typeof cancelAnimationFrame !== 'undefined') cancelAnimationFrame(this._rafId)
      this._rafId = 0
    }
    this.renderer.removeObject('grid')
    if (!this.visible || !this._width || !this._height) {
      this.renderer.canvas.requestRenderAll()
      return
    }
    const cam = this.camera
    this._baseX = cam.baseX
    this._baseY = cam.baseY
    this._lastScale = cam.scale
    const vbRaw = cam.viewportWorldBounds(this._width, this._height)
    // 第 15 步：生成范围 = 视口 ± 1 倍视口尺寸（网格"向外延伸一个屏幕"，配合平移漂移重建）
    const mX = this._width / cam.scale
    const mY = this._height / cam.scale
    const vb = {
      minX: vbRaw.minX - mX,
      minY: vbRaw.minY - mY,
      maxX: vbRaw.maxX + mX,
      maxY: vbRaw.maxY + mY,
    }
    this._built = { minX: vb.minX, minY: vb.minY, maxX: vb.maxX, maxY: vb.maxY }
    const bx = this._baseX
    const by = this._baseY
    // 屏幕恒定 1px（导出时乘像素因子：网格线随倍率保持屏幕恒定，与编辑界面所见一致）
    const strokeW = cam.pixelFactor / cam.scale
    const items = [] // { x1,y1,x2,y2,color,order }

    let order = 0
    for (const level of this.activeLevels()) {
      const s = level.spacing
      const k0 = Math.floor(vb.minX / s)
      const k1 = Math.ceil(vb.maxX / s)
      for (let k = k0; k <= k1; k++) {
        if (k === 0) continue // x=0 由轴线强调色绘制
        const x = k * s
        items.push({ x1: x - bx, y1: vb.minY - by, x2: x - bx, y2: vb.maxY - by, color: level.color, order: order++ })
      }
      const j0 = Math.floor(vb.minY / s)
      const j1 = Math.ceil(vb.maxY / s)
      for (let j = j0; j <= j1; j++) {
        if (j === 0) continue // y=0 由轴线强调色绘制
        const y = j * s
        items.push({ x1: vb.minX - bx, y1: y - by, x2: vb.maxX - bx, y2: y - by, color: level.color, order: order++ })
      }
    }
    // 世界原点轴线（x=0、y=0），置于网格线之上
    const axisItems = [
      { x1: 0 - bx, y1: vb.minY - by, x2: 0 - bx, y2: vb.maxY - by },
      { x1: vb.minX - bx, y1: 0 - by, x2: vb.maxX - bx, y2: 0 - by },
    ]
    for (const a of axisItems) {
      items.push({ ...a, color: AXIS_COLOR, order: order++ })
    }

    // 视口世界包围盒（供裁剪；网格线按视口生成，恒可见）
    const bounds = { x1: vb.minX, y1: vb.minY, x2: vb.maxX, y2: vb.maxY }
    for (const it of items) {
      const line = new FabricLine([it.x1, it.y1, it.x2, it.y2], {
        stroke: it.color,
        strokeWidth: strokeW,
        strokeLineCap: 'round',
        objectCaching: false, // ★ 矢量重绘
      })
      this.renderer.addLayerObject('grid', `grid:${it.order}`, line, bounds, 0, 0, {
        typeRank: 0.5, // 介于区域（0）与道路（1）之间
        roadOrder: 0,
        segOrder: it.order,
      })
    }
    this.renderer.sortObjects()
    this.renderer.canvas.requestRenderAll()
  }
}
