/**
 * CameraControls：画布鼠标/滚轮交互 -> 相机
 *
 *   滚轮：光标处缩放（锚点不动）
 *   左键拖拽：仅当激活工具为 hand（抓手）时平移
 *   中键拖拽：始终平移
 *   移动：向订阅者回报光标世界坐标（供状态栏显示）
 */

import { getActiveTool } from '../ui/toolbar.js'

export class CameraControls {
  /**
   * @param {HTMLElement} container 画布容器
   * @param {Camera} camera
   * @param {{ onCursor?: (world:{x:number,y:number}) => void }} options
   */
  constructor(container, camera, { onCursor } = {}) {
    this.container = container
    this.camera = camera
    this.onCursor = onCursor
    this._pan = null
    this._bind()
  }

  _bind() {
    const el = this.container

    el.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault()
        // 钢笔模式锁定 100%（最高精度绘制），禁用缩放
        if (getActiveTool() === 'pen') return
        const p = this._pointer(e)
        // 指数缩放：滚动一格约 ×1.17
        const factor = Math.exp(-e.deltaY * 0.0016)
        this.camera.zoomBy(factor, p)
      },
      { passive: false }
    )

    el.addEventListener('pointerdown', (e) => {
      const panAllowed =
        e.button === 1 || (e.button === 0 && getActiveTool() === 'hand')
      if (!panAllowed) return
      this._pan = { startX: e.clientX, startY: e.clientY }
      el.setPointerCapture(e.pointerId)
      el.classList.add('panning')
      e.preventDefault()
    })

    el.addEventListener('pointermove', (e) => {
      if (this._pan) {
        const dx = e.clientX - this._pan.startX
        const dy = e.clientY - this._pan.startY
        this._pan.startX = e.clientX
        this._pan.startY = e.clientY
        this.camera.panBy(dx, dy)
      }
      if (this.onCursor) {
        const p = this._pointer(e)
        this.onCursor(this.camera.screenToWorld(p.x, p.y))
      }
    })

    const end = () => {
      if (this._pan) {
        this._pan = null
        el.classList.remove('panning')
      }
    }
    el.addEventListener('pointerup', end)
    el.addEventListener('pointercancel', end)
  }

  /** 容器内相对坐标（CSS 像素，与相机屏幕空间一致） */
  _pointer(e) {
    const r = this.container.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
}
