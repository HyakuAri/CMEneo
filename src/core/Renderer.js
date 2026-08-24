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
fabric.Object.prototype.objectCaching = false
/** 渲染中间值上限（px）：GPU 浮点精度约 2^24，留 128 倍余量避免任何可见失真 */
const MAX_INTERMEDIATE = 131072 // 2^17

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
      stopContextMenu: false, // 右键事件需冒泡到容器供工具处理（自行 preventDefault）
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
   * 视口中心距基准点的渲染中间值 (viewCenter - base) * scale 超过上限时
   * 平移基准点，避免 GPU 浮点失真（大坐标高缩放下线条抖动）。
   */
  _maybeRebase() {
    const cam = this.camera
    const vb = cam.viewportWorldBounds(this.width, this.height)
    const cx = (vb.minX + vb.maxX) / 2
    const cy = (vb.minY + vb.maxY) / 2
    const limit = MAX_INTERMEDIATE / cam.scale
    if (Math.abs(cx - cam.baseX) > limit || Math.abs(cy - cam.baseY) > limit) {
      cam.rebaseTo(cx, cy)
    }
  }

  /**
   * 按给定顺序（z 升序道路 id 列表）重排画布对象栈，
   * 其余对象（标记/预览等）保持原相对顺序置于顶层。
   * 防止单路更新后对象跳到最顶层导致 z 序错乱。
   */
  sortObjects(order) {
    const byId = this.objects
    const sorted = []
    for (const id of order) {
      const o = byId.get(id)
      if (o) sorted.push(o)
    }
    const rest = this.canvas.getObjects().filter((o) => !o.data || !byId.has(o.data.worldId))
    this.canvas._objects = [...sorted, ...rest]
    this.canvas.requestRenderAll()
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
