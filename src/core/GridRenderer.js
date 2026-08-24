/**
 * GridRenderer：网格辅助层（独立原生 2D 画布，位于 fabric 画布之下）
 *
 * 网格约定：1 世界单位 = 1km，1 小格 = 1km
 * 十进阶梯层级，随缩放按屏幕间距阈值自动切换（放大出现更细网格）：
 *   100km  间距 100    世界单位，屏幕间距 ≥ 16px（scale ≥ 0.16）
 *   10km   间距 10     世界单位，屏幕间距 ≥ 16px（scale ≥ 1.6）
 *   1km    间距 1      世界单位，屏幕间距 ≥  8px（scale ≥ 8）
 *   100m   间距 0.1    世界单位，屏幕间距 ≥  8px（scale ≥ 80）
 *   10m    间距 0.01   世界单位，屏幕间距 ≥  8px（scale ≥ 800）
 *   1m     间距 0.001  世界单位，屏幕间距 ≥  8px（scale ≥ 8000）
 * 最大缩放 5000x（scale 100000）时 1m 网格间距为 100px，始终有可用层级。
 * 可通过 setVisible(false) 关闭网格。
 */

const LEVELS = [
  { spacing: 100, minPx: 16, color: 'rgba(90, 100, 122, 0.28)', name: '100km' },
  { spacing: 10, minPx: 16, color: 'rgba(90, 100, 122, 0.35)', name: '10km' },
  { spacing: 1, minPx: 8, color: 'rgba(90, 100, 122, 0.16)', name: '1km' },
  { spacing: 0.1, minPx: 8, color: 'rgba(90, 100, 122, 0.07)', name: '100m' },
  { spacing: 0.01, minPx: 8, color: 'rgba(90, 100, 122, 0.05)', name: '10m' },
  { spacing: 0.001, minPx: 8, color: 'rgba(90, 100, 122, 0.04)', name: '1m' },
]

const AXIS_COLOR = 'rgba(26, 115, 232, 0.30)' // 世界原点轴线（x=0、y=0）

export class GridRenderer {
  constructor(container, camera) {
    this.canvas = document.createElement('canvas')
    this.canvas.id = 'grid-canvas'
    container.prepend(this.canvas)
    this.ctx = this.canvas.getContext('2d')
    this.camera = camera
    this.width = 0
    this.height = 0
    this.visible = true
    camera.subscribe(() => this.render())
  }

  /** 显示/隐藏网格 */
  setVisible(v) {
    this.visible = v
    this.render()
  }

  resize(width, height) {
    this.width = width
    this.height = height
    const dpr = window.devicePixelRatio || 1
    this.canvas.width = Math.round(width * dpr)
    this.canvas.height = Math.round(height * dpr)
    this.canvas.style.width = width + 'px'
    this.canvas.style.height = height + 'px'
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    this.render()
  }

  /** 当前缩放下应显示的网格层级（由屏幕间距阈值决定） */
  activeLevels() {
    const pxPerKm = this.camera.scale
    return LEVELS.filter((l) => l.spacing * pxPerKm >= l.minPx)
  }

  render() {
    const { ctx, width, height } = this
    if (!width || !height) return
    ctx.clearRect(0, 0, width, height)
    if (!this.visible) return // 网格关闭：只清空
    const vb = this.camera.viewportWorldBounds(width, height)
    // 先画粗网格，再画细网格（细线叠加在粗线上）
    for (const level of this.activeLevels()) this._drawLevel(level, vb)
    this._drawAxes(vb)
  }

  _drawLevel(level, vb) {
    const { ctx, width, height } = this
    const cam = this.camera
    const s = level.spacing
    ctx.strokeStyle = level.color
    ctx.lineWidth = 1
    ctx.beginPath()
    // 垂直网格线（用整数下标避免浮点累积误差）
    const k0 = Math.floor(vb.minX / s)
    const k1 = Math.ceil(vb.maxX / s)
    for (let k = k0; k <= k1; k++) {
      const sx = Math.round(cam.worldToScreen(k * s, 0).x) + 0.5
      ctx.moveTo(sx, 0)
      ctx.lineTo(sx, height)
    }
    // 水平网格线
    const j0 = Math.floor(vb.minY / s)
    const j1 = Math.ceil(vb.maxY / s)
    for (let j = j0; j <= j1; j++) {
      const sy = Math.round(cam.worldToScreen(0, j * s).y) + 0.5
      ctx.moveTo(0, sy)
      ctx.lineTo(width, sy)
    }
    ctx.stroke()
  }

  /** 世界原点轴线，便于定位方向 */
  _drawAxes(vb) {
    if (vb.minX > 0 || vb.maxX < 0 || vb.minY > 0 || vb.maxY < 0) return
    const { ctx, width, height } = this
    const cam = this.camera
    const ox = cam.worldToScreen(0, 0).x
    const oy = cam.worldToScreen(0, 0).y
    ctx.strokeStyle = AXIS_COLOR
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.moveTo(ox, 0)
    ctx.lineTo(ox, height)
    ctx.moveTo(0, oy)
    ctx.lineTo(width, oy)
    ctx.stroke()
  }
}
