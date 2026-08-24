/**
 * Camera：世界坐标（单位 km）与屏幕坐标（CSS 像素）的映射
 *
 * 约定：1 世界单位 = 1km；初始缩放即最大（BASE_SCALE = 1000 px/km = 100%，
 * 显示基准因子 1.0，只能缩小，无法放大——保证渲染始终在最高精度下进行，
 * 消除缩放引起的精度失真）。
 * 变换公式：screen = (world - base) * scale + offset
 *   baseX/baseY 为渲染基准点（世界坐标）；offsetX/offsetY 为 base 在屏幕上的位置（px）
 *
 * 无损放大设计（参考真实地图引擎）：
 *   1. 数据为矢量（fabric.Path），每帧按当前相机变换重绘，不做位图缩放；
 *   2. 渲染中间值 = (world - base) * scale 保持小量级（rebase 跟随视口中心）；
 *   3. 对象几何相对当前基准重建，left/top 恒为 0，不累积大位移；
 *   4. 初始视图即最大缩放，只缩不放，坐标跨度始终在浮点安全范围内。
 * 对用户透明，不改变世界坐标语义。
 *
 * 纯逻辑类，不依赖 DOM。任何状态变更会通知订阅者（网格、渲染器、状态栏等）。
 */

export const BASE_SCALE = 1000 // px/km，初始缩放 = 100% = 显示基准因子 1.0（此前 2000%）
export const MIN_SCALE = 5 // 最小缩放（px/km，0.5%）：只能缩小
export const MAX_ZOOM_X = 1 // 初始即最大，无法继续放大
export const MAX_SCALE = BASE_SCALE * MAX_ZOOM_X // 1000 px/km

export class Camera {
  constructor({
    offsetX = 0,
    offsetY = 0,
    scale = BASE_SCALE,
    baseX = 0,
    baseY = 0,
  } = {}) {
    this.baseX = baseX
    this.baseY = baseY
    this.offsetX = offsetX
    this.offsetY = offsetY
    this._scale = scale
    this._listeners = new Set()
  }

  get scale() {
    return this._scale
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

  /** 重置视图：恢复初始缩放与基准点，并把世界原点置于屏幕 (centerX, centerY) */
  reset(centerX, centerY) {
    this.baseX = 0
    this.baseY = 0
    this._scale = BASE_SCALE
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
