/**
 * Camera：世界坐标（单位 km）与屏幕坐标（CSS 像素）的映射
 *
 * 约定：1 世界单位 = 1km；100% = BASE_SCALE = 1000 px/km；
 * 默认视图 20%（DEFAULT_SCALE = 200 px/km），可放大回 100%、缩小到 0.5%。
 * 变换公式：screen = (world - base) * scale + offset
 *   baseX/baseY 为渲染基准点（世界坐标）；offsetX/offsetY 为 base 在屏幕上的位置（px）
 *
 * 无损放大设计（参考真实地图引擎）：
 *   1. 数据为矢量（fabric.Path），每帧按当前相机变换重绘，不做位图缩放；
 *   2. 渲染中间值 = (world - base) * scale 保持小量级（rebase 跟随视口中心）；
 *   3. 对象几何相对当前基准重建，left/top 恒为 0，不累积大位移；
 *   4. 全部对象 objectCaching=false，矢量重绘消除缓存位图失真。
 * 对用户透明，不改变世界坐标语义。
 *
 * 纯逻辑类，不依赖 DOM。任何状态变更会通知订阅者（网格、渲染器、状态栏等）。
 */

export const BASE_SCALE = 1000 // px/km，100% 显示基准（缩放比例按此计算）
export const DEFAULT_ZOOM = 0.2 // 默认视图 20%（用户确认）
export const DEFAULT_SCALE = BASE_SCALE * DEFAULT_ZOOM // 200 px/km
export const MIN_SCALE = 5 // 最小缩放（px/km，0.5%）
export const MAX_ZOOM_X = 1 // 放大上限 = 100%（BASE_SCALE）
export const MAX_SCALE = BASE_SCALE * MAX_ZOOM_X // 1000 px/km

export class Camera {
  constructor({
    offsetX = 0,
    offsetY = 0,
    scale = DEFAULT_SCALE,
    baseX = 0,
    baseY = 0,
    pixelFactor = 1,
  } = {}) {
    this.baseX = baseX
    this.baseY = baseY
    this.offsetX = offsetX
    this.offsetY = offsetY
    this._scale = scale
    this._pixelFactor = pixelFactor > 0 ? pixelFactor : 1
    this._listeners = new Set()
  }

  get scale() {
    return this._scale
  }

  /**
   * 导出像素因子（渲染密度倍率，编辑态恒为 1）：
   * 渲染器把"屏幕像素语义"的常量（线宽/虚线间距/POI 尺寸/字号）除以 scale 折算成世界单位，
   * 使 1 屏幕像素 = 1 导出像素。导出倍率放大 scale 后，几何随之放大而像素常量若不乘本因子
   * 就会相对变细/变小——导出画面比例与编辑界面不一致（"倍率换算无效/内容缩在一起"）。
   * 故渲染时以 `constant * pixelFactor / scale` 折算：导出像素 = 编辑屏幕像素 × 倍率（WYSIWYG）。
   */
  get pixelFactor() {
    return this._pixelFactor
  }

  /** 订阅相机变化，返回取消订阅函数 */
  subscribe(fn) {
    this._listeners.add(fn)
    return () => this._listeners.delete(fn)
  }

  _notify() {
    for (const fn of this._listeners) fn(this)
  }

  worldToScreen(x, y) {
    return {
      x: (x - this.baseX) * this._scale + this.offsetX,
      y: (y - this.baseY) * this._scale + this.offsetY,
    }
  }

  screenToWorld(sx, sy) {
    return {
      x: (sx - this.offsetX) / this._scale + this.baseX,
      y: (sy - this.offsetY) / this._scale + this.baseY,
    }
  }

  /** 按屏幕像素平移 */
  panBy(dx, dy) {
    this.offsetX += dx
    this.offsetY += dy
    this._notify()
  }

  _clamp(scale) {
    return Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale))
  }

  /**
   * 设置缩放。anchor 为屏幕坐标（可选），
   * 缩放时保持 anchor 对应的世界点位置不动（光标处缩放）。
   */
  setScale(scale, anchor) {
    const next = this._clamp(scale)
    if (next === this._scale) return
    if (anchor) {
      const w = this.screenToWorld(anchor.x, anchor.y)
      this.offsetX = anchor.x - (w.x - this.baseX) * next
      this.offsetY = anchor.y - (w.y - this.baseY) * next
    }
    this._scale = next
    this._notify()
  }

  /** 按倍数缩放，factor > 1 放大 */
  zoomBy(factor, anchor) {
    this.setScale(this._scale * factor, anchor)
  }

  /** 重置视图：恢复默认缩放（20%）与基准点，并把世界原点置于屏幕 (centerX, centerY) */
  reset(centerX, centerY) {
    this.baseX = 0
    this.baseY = 0
    this._scale = DEFAULT_SCALE
    this.offsetX = centerX
    this.offsetY = centerY
    this._notify()
  }

  /**
   * 平移基准点（保持屏幕内容不动）。
   * 用于在大坐标高缩放下把渲染中间值拉回小量级，消除浮点失真。
   */
  rebaseTo(newBaseX, newBaseY) {
    const dx = newBaseX - this.baseX
    const dy = newBaseY - this.baseY
    if (dx === 0 && dy === 0) return
    this.offsetX += dx * this._scale
    this.offsetY += dy * this._scale
    this.baseX = newBaseX
    this.baseY = newBaseY
    this._notify()
  }

  /**
   * 适配到指定世界包围盒（图层面板"飞入"用）：
   * 以包围盒中心为视口中心，缩放到能容纳该盒（含边距），并遵守缩放上下限。
   * @param {{minX,minY,maxX,maxY}} b 世界包围盒
   * @param {{width:number, height:number, paddingPx?:number}} view 视口尺寸（CSS 像素）
   */
  focusBounds(b, view) {
    if (!b || !view || !(view.width > 0) || !(view.height > 0)) return
    const padPx = view.paddingPx ?? 80
    const w = Math.max(1e-9, b.maxX - b.minX)
    const h = Math.max(1e-9, b.maxY - b.minY)
    const availW = Math.max(40, view.width - padPx * 2)
    const availH = Math.max(40, view.height - padPx * 2)
    const next = this._clamp(Math.min(availW / w, availH / h))
    const cx = (b.minX + b.maxX) / 2
    const cy = (b.minY + b.maxY) / 2
    // 基准点跟随目标中心（避免大坐标下的浮点失真），offset 把中心放到视口中央
    this.baseX = cx
    this.baseY = cy
    this._scale = next
    this.offsetX = view.width / 2
    this.offsetY = view.height / 2
    this._notify()
  }

  /** 当前视口的世界包围盒（用于视口裁剪与网格绘制） */
  viewportWorldBounds(width, height) {
    const tl = this.screenToWorld(0, 0)
    const br = this.screenToWorld(width, height)
    return {
      minX: Math.min(tl.x, br.x),
      minY: Math.min(tl.y, br.y),
      maxX: Math.max(tl.x, br.x),
      maxY: Math.max(tl.y, br.y),
    }
  }
}
