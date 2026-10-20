/**
 * BasemapLayer：底图渲染层（第 11 步，多图）
 *
 * 每张底图 = DOM 包裹容器（z-index 3：**覆盖在全部图层上方**——参考用途，用户确认），
 * 内部 <img> 铺满容器；旋转经容器 transform（围绕中心），保持纵横比。
 * 相机同步：left/top = worldToScreen(x,y)，width/height = 世界尺寸 × scale（rebase 天然安全）；
 * 视口裁剪：与世界包围盒相交才可见。
 *
 * 交互（「底图」工具激活时，选择语义）：
 *   - 点击某张底图 -> 选中（虚线描边 + 右下角手柄）；拖动移动（不破坏校准比例）；
 *   - 点空白 -> 取消选中（onSelect(null)，面板展示已保存图片列表：打开/删除——解决隐藏后找不到图）；
 *   - 调整大小模式（属性面板开关，开启时警告比例尺失效）-> 手柄可拖，左上角锚定等比缩放；
 *   - 旋转/透明度经属性面板（rotation/opacity 字段，按选中图 id 更新）。
 * 松手提交 onCommit({...basemap})（写回 store，持久化）。
 */

import { roundCoord } from '../models/nodes.js'

export class BasemapLayer {
  constructor(container, camera, { getMap, isAdjustActive, onCommit, onSelect, onTxStart, onTxEnd }) {
    this.container = container
    this.camera = camera
    this.getMap = getMap
    this.isAdjustActive = isAdjustActive || (() => false)
    this.onCommit = onCommit || null
    this.onSelect = onSelect || null
    this.onTxStart = onTxStart || null // 撤销事务：拖动开始（pre 态快照）
    this.onTxEnd = onTxEnd || null // 拖动结束提交

    this.entries = new Map() // id -> { wrap, img, border, handle, aspect }
    this.selectedId = null
    this.resizeMode = false
    this._drag = null

    camera.subscribe(() => this.sync())
    this._bind()
  }

  get basemaps() {
    return this.getMap().basemaps || []
  }

  get selectedBasemap() {
    return this.selectedId ? this.basemaps.find((b) => b.id === this.selectedId) || null : null
  }

  /** store 变更 / 相机变化时刷新渲染 */
  sync() {
    const bms = this.basemaps
    // 移除已删除的条目
    for (const [id, e] of [...this.entries]) {
      if (!bms.some((b) => b.id === id)) {
        e.wrap.remove()
        this.entries.delete(id)
      }
    }
    // 新增/更新条目
    for (const b of bms) {
      let e = this.entries.get(b.id)
      if (!e) {
        e = this._createEntry(b)
        this.entries.set(b.id, e)
      }
      this._updateEntry(e, b)
    }
    if (this.selectedId && !this.entries.has(this.selectedId)) this.select(null)
    this._syncChrome()
  }

  _createEntry(b) {
    const id = b.id
    const wrap = document.createElement('div')
    wrap.className = 'basemap-wrap'
    wrap.dataset.bmId = id
    const img = document.createElement('img')
    img.draggable = false
    img.alt = ''
    const border = document.createElement('div')
    border.className = 'basemap-border'
    const handle = document.createElement('div')
    handle.className = 'basemap-handle'
    handle.title = '拖拽等比缩放底图'
    wrap.append(img, border, handle)
    this.container.appendChild(wrap)

    const e = { wrap, img, border, handle, aspect: null }
    img.addEventListener('load', () => {
      if (img.naturalWidth > 0) e.aspect = img.naturalHeight / img.naturalWidth
    })
    handle.addEventListener('pointerdown', (ev) => {
      if (!this.isAdjustActive() || this.selectedId !== id || !this.resizeMode) return
      ev.preventDefault()
      ev.stopPropagation()
      this.container.setPointerCapture(ev.pointerId)
      if (this.onTxStart) this.onTxStart()
      this._drag = {
        entry: e,
        type: 'scale',
        changed: false,
        aspect: e.aspect || (b.worldHeight > 0 && b.worldWidth > 0 ? b.worldHeight / b.worldWidth : 1),
      }
    })
    return e
  }

  _updateEntry(e, b) {
    const show = !!b.src && b.visible
    if (!show) {
      e.wrap.style.display = 'none'
      return
    }
    if (e.img.src !== b.src) {
      e.img.src = b.src
      e.aspect = null
    }
    e.wrap.style.display = 'block'
    e.wrap.style.opacity = String(b.opacity ?? 1)
    const cam = this.camera
    const s = cam.worldToScreen(b.x, b.y)
    e.wrap.style.left = `${s.x}px`
    e.wrap.style.top = `${s.y}px`
    e.wrap.style.width = `${b.worldWidth * cam.scale}px`
    e.wrap.style.height = `${b.worldHeight * cam.scale}px`
    e.wrap.style.transform = `rotate(${b.rotation ?? 0}deg)`
    // 视口裁剪（轴对齐包裹矩形，保守）
    const vb = cam.viewportWorldBounds(this.container.clientWidth, this.container.clientHeight)
    const off =
      b.x + b.worldWidth <= vb.minX ||
      b.x >= vb.maxX ||
      b.y + b.worldHeight <= vb.minY ||
      b.y >= vb.maxY
    e.wrap.style.visibility = off ? 'hidden' : 'visible'
  }

  _syncChrome() {
    for (const [id, e] of this.entries) {
      const sel = this.isAdjustActive() && id === this.selectedId
      e.border.style.display = sel ? 'block' : 'none'
      e.handle.style.display = sel && this.resizeMode ? 'block' : 'none'
    }
  }

  /** 选中某张底图（id 或 null 取消） */
  select(id) {
    const next = id ?? null
    if (this.selectedId === next) return
    this.selectedId = next
    this._syncChrome()
    if (this.onSelect) this.onSelect(next ? this.selectedBasemap : null)
  }

  /** 调整大小开关（属性面板；开启即破坏校准比例） */
  setResizeMode(on) {
    this.resizeMode = !!on
    this._syncChrome()
  }

  startAdjust() {
    this._syncChrome()
  }

  endAdjust() {
    this._drag = null
    this.select(null)
  }

  _bind() {
    // 底图矩形内按下：选中（最上层命中）+ 整体移动；空白：取消选中
    this.container.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !this.isAdjustActive() || this._drag) return
      const p = this._pointer(e)
      const hit = this._hitEntryAt(p)
      if (!hit) {
        this.select(null)
        return
      }
      this.select(hit.b.id)
      e.preventDefault()
      this.container.setPointerCapture(e.pointerId)
      if (this.onTxStart) this.onTxStart() // 撤销事务：拖动开始（pre 态快照，覆盖就地改 b.x/b.y）
      const w = this.camera.screenToWorld(p.x, p.y)
      this._drag = { entry: hit.e, b: hit.b, type: 'move', lastWx: w.x, lastWy: w.y, changed: false }
    })

    this.container.addEventListener('pointermove', (e) => {
      if (!this._drag) return
      const { b } = this._drag
      if (!b) return
      const p = this._pointer(e)
      const w = this.camera.screenToWorld(p.x, p.y)
      if (this._drag.type === 'move') {
        const dx = w.x - this._drag.lastWx
        const dy = w.y - this._drag.lastWy
        if (dx !== 0 || dy !== 0) {
          this._drag.changed = true
          b.x = roundCoord(b.x + dx)
          b.y = roundCoord(b.y + dy)
        }
        this._drag.lastWx = w.x
        this._drag.lastWy = w.y
      } else {
        // 缩放：宽度 = 指针世界 x - 左上角 x（锚定左上角），高度按纵横比
        const nw = Math.max(0.05, w.x - b.x)
        this._drag.changed = this._drag.changed || Math.abs(nw - b.worldWidth) > 1e-9
        b.worldWidth = roundCoord(nw)
        b.worldHeight = roundCoord(nw * this._drag.aspect)
      }
      this.sync()
    })

    const end = () => {
      if (!this._drag) return
      const changed = this._drag.changed
      const b = this._drag.b
      this._drag = null
      if (changed && b && this.onCommit) {
        this.onCommit({ ...b })
      }
      if (this.onTxEnd) this.onTxEnd() // 撤销事务：拖动结束提交（空操作自动弹出快照）
    }
    this.container.addEventListener('pointerup', end)
    this.container.addEventListener('pointercancel', end)
  }

  /** 屏幕点命中的最上层可见底图（后添加者更上层） */
  _hitEntryAt(p) {
    for (const [id, e] of [...this.entries].reverse()) {
      const b = this.basemaps.find((x) => x.id === id)
      if (!b || !b.src || !b.visible) continue
      const s = this.camera.worldToScreen(b.x, b.y)
      const wPx = b.worldWidth * this.camera.scale
      const hPx = b.worldHeight * this.camera.scale
      if (p.x >= s.x - 6 && p.x <= s.x + wPx + 6 && p.y >= s.y - 6 && p.y <= s.y + hPx + 6) {
        return { e, b }
      }
    }
    return null
  }

  _pointer(e) {
    const r = this.container.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
}
