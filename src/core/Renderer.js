/**
 * Renderer：fabric 画布封装
 *
 * 职责：
 *   1. 初始化 fabric.Canvas（禁用默认交互，数据渲染分离）
 *   2. 相机联动：每次相机变化时同步 viewportTransform
 *   3. 对象注册表 + 视口裁剪：仅渲染与当前视口相交的对象
 *
 * 对象以世界坐标（km）放置，缩放由 viewportTransform 统一完成；
 * 每个对象需在注册时提供世界包围盒 {x1, y1, x2, y2}（由数据模型计算）。
 */

import { Canvas as FabricCanvas } from 'fabric'

export class Renderer {
  constructor(container, camera) {
    this.camera = camera

    this.canvasEl = document.createElement('canvas')
    this.canvasEl.className = 'fabric-canvas'
    container.appendChild(this.canvasEl)

    this.canvas = new FabricCanvas(this.canvasEl, {
      selection: false,
      preserveObjectStacking: true,
      skipTargetFind: true,
      stopContextMenu: true,
      renderOnAddRemove: false,
      enableRetinaScaling: true,
    })

    this.objects = new Map() // id -> fabric 对象
    camera.subscribe(() => this.syncViewport())
    this.syncViewport()
  }

  get width() {
    return this.canvas.getWidth()
  }

  get height() {
    return this.canvas.getHeight()
  }

  /** 调整画布尺寸（配合 ResizeObserver） */
  resize(width, height) {
    this.canvas.setDimensions({ width, height })
    this.syncViewport()
  }

  /** 相机 -> fabric viewportTransform：世界坐标整体缩放平移（相对基准点） */
  syncViewport() {
    const { scale, offsetX, offsetY } = this.camera
    this.canvas.setViewportTransform([scale, 0, 0, scale, offsetX, offsetY])
    this.applyCulling()
    this.canvas.requestRenderAll()
    this._maybeRebase()
  }

  /**
   * 视口中心距基准点超过 2 个视口宽度时平移基准点，
   * 把渲染中间值 (world - base) * scale 限制在小量级，避免 GPU 浮点失真。
   */
  _maybeRebase() {
    const cam = this.camera
    const vb = cam.viewportWorldBounds(this.width, this.height)
    const cx = (vb.minX + vb.maxX) / 2
    const cy = (vb.minY + vb.maxY) / 2
    const rangeX = vb.maxX - vb.minX
    const rangeY = vb.maxY - vb.minY
    if (
      Math.abs(cx - cam.baseX) > rangeX * 2 ||
      Math.abs(cy - cam.baseY) > rangeY * 2
    ) {
      cam.rebaseTo(cx, cy)
    }
  }

  /** 注册对象（worldBounds 为其世界包围盒，用于裁剪） */
  addObject(id, obj, worldBounds) {
    obj.data = { ...(obj.data || {}), worldId: id, worldBounds }
    this.objects.set(id, obj)
    this.canvas.add(obj)
    this.applyCulling()
  }

  removeObject(id) {
    const obj = this.objects.get(id)
    if (obj) {
      this.canvas.remove(obj)
      this.objects.delete(id)
    }
  }

  /** 对象移动/变形后更新其世界包围盒 */
  setWorldBounds(id, worldBounds) {
    const obj = this.objects.get(id)
    if (obj) {
      obj.data.worldBounds = worldBounds
      this.applyCulling()
    }
  }

  /** 视口裁剪：视口外的对象标记为不可见（不参与渲染） */
  applyCulling() {
    const vb = this.camera.viewportWorldBounds(this.width, this.height)
    for (const obj of this.objects.values()) {
      const b = obj.data && obj.data.worldBounds
      obj.visible = b ? intersects(b, vb) : true
    }
    this.canvas.requestRenderAll()
  }
}

function intersects(a, b) {
  return a.x1 <= b.maxX && a.x2 >= b.minX && a.y1 <= b.maxY && a.y2 >= b.minY
}
