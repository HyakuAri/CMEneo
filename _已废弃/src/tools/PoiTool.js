/**
 * POI 工具（地图标记放置，第 11 步）
 *
 * 交互（仅当激活工具为 poi 时生效）：
 *   - 单击画布：在点击处放置水滴图钉（**尖端 = 点击点 = poi.x/poi.y**），
 *     icon/color = 当前放置样式（样式库 POI 卡片选择，无选择默认 "default"）；
 *   - 放置后立即弹出**内联重命名输入框**（预填默认文本并全选）：
 *       Enter / 失焦 -> 提交名称；Esc -> 取消保留默认文本（"若不做处理预览默认文本"）；
 *   - 放置后不自动选中（与钢笔/铁路一致）；可连续放置；
 *   - 后续改名：选择工具 -> 属性面板；拖动/删除由选择工具负责。
 */

import { getActiveTool, getActivePoiIconId } from '../ui/toolbar.js'
import { getPoiIcon } from '../models/poiPresets.js'
import { PIN_DESIGN, PIN_HEIGHT_PX, POI_FIXED_MIN_ZOOM, poiSizeFactor } from '../models/poiPresets.js'
import { BASE_SCALE } from '../core/Camera.js'
import { updateStatus } from '../ui/statusbar.js'

export class PoiTool {
  constructor({ container, camera, store, poiRenderer, renderer, selectTool }) {
    this.container = container
    this.camera = camera
    this.store = store
    this.poiRenderer = poiRenderer
    this.renderer = renderer
    this.selectTool = selectTool

    this.renameEl = null // 当前重命名输入框（DOM）
    this.renamePoi = null // 重命名目标 poi（live 引用）
    this._bind()
  }

  get active() {
    return getActiveTool() === 'poi'
  }

  _bind() {
    this.container.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return
      // 先提交尚未确认的重命名，再继续（放置新 POI / 切工具 / 点画布都会触发）
      this._commitRename()
      if (!this.active) return
      const p = this._pointer(e)
      const w = this.camera.screenToWorld(p.x, p.y)
      const iconId = getActivePoiIconId() || 'default'
      // 撤销事务：放置 = 一步（addPoi）
      this.store.beginTransaction()
      let poi
      try {
        poi = this.store.addPoi({ icon: iconId, x: w.x, y: w.y })
      } finally {
        this.store.commitTransaction()
      }
      this.selectTool.clearAllSelection() // 放置后不选中（与钢笔/铁路一致）
      this.openRename(poi, p)
      updateStatus({ message: `已放置 POI（${getPoiIcon(iconId).name}）——输入名称后回车确认，Esc 保留默认` })
    })

    // Esc：取消当前重命名（保留默认文本）
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !this.renameEl) return
      e.preventDefault()
      this._cancelRename()
    })
  }

  // ---------- 内联重命名浮层 ----------

  /**
   * 打开重命名输入框：定位到标签屏幕位置（水滴头部右侧，以 POI 尖端锚点为准），
   * 预填当前文本并全选。供放置后（PoiTool）与双击 POI（SelectTool）共用。
   * 焦点延迟到 pointer 事件序列结束后再设置（rAF），避免被画布默认行为抢焦点
   * 导致输入框一闪而过（bug 修复）。
   */
  openRename(poi, screenPt) {
    if (!poi) return
    const input = document.createElement('input')
    input.type = 'text'
    input.className = 'poi-rename-input'
    input.value = poi.label || ''
    input.maxLength = 40
    input.spellcheck = false

    const cam = this.camera
    // 尺寸因子：poi.fixed（固定大小）≥5% 恒满尺寸、<5% 才开始缩小（与渲染一致，输入框贴在标签处）；
    // 普通 POI 缩放 <30% 时随缩放缩小
    const s =
      poi.fixed === true
        ? poiSizeFactor(cam.scale / BASE_SCALE, POI_FIXED_MIN_ZOOM)
        : poiSizeFactor(cam.scale / BASE_SCALE)
    const k = (PIN_HEIGHT_PX / PIN_DESIGN.totalH) * s // 屏幕 px / 设计单位
    // 锚点屏幕位置（始终以 POI 尖端为准：放置点=锚点；双击改名时点击处可能在水滴/标签任意位置）
    const sp = cam.worldToScreen(poi.x, poi.y)
    const sx = sp.x
    const sy = sp.y
    // 标签位置 = 头部右侧垂直居中（与 PoiRenderer 一致；
    // headCy 为负值（尖端上方），直接相加；此前写成相减导致输入框偏到图标下方 ~60px）
    const labelLeft = sx + PIN_DESIGN.headR * k + 6
    const labelCenterY = sy + PIN_DESIGN.headCy * k
    input.style.left = `${Math.round(labelLeft)}px`
    input.style.top = `${Math.round(labelCenterY - 15)}px` // input 高约 30px，垂直居中
    input.style.width = `${Math.min(360, Math.max(120, (poi.label?.length || 4) * 32 + 28))}px`

    // 输入框聚焦时不触发画布事件
    input.addEventListener('pointerdown', (e) => e.stopPropagation())
    input.addEventListener('pointermove', (e) => e.stopPropagation())
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault()
        e.stopPropagation()
        this._commitRename()
      } else if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        this._cancelRename()
      }
    })
    input.addEventListener('blur', () => this._commitRename())

    this.renameEl = input
    this.renamePoi = poi
    this.container.appendChild(input)
    requestAnimationFrame(() => {
      if (this.renameEl === input) {
        input.focus({ preventScroll: true })
        input.select()
      }
    })
  }

  /** 提交重命名（写回 label）；无输入则保留默认文本（一个撤销事务，仅 label 变化才留痕） */
  _commitRename() {
    if (!this.renameEl) return
    const input = this.renameEl
    const poi = this.renamePoi
    this.renameEl = null
    this.renamePoi = null
    input.remove()
    if (!poi) return
    const label = input.value.trim()
    if (label && label !== poi.label) {
      this.store.beginTransaction()
      try {
        this.store.updatePoi(poi.id, { label })
      } finally {
        this.store.commitTransaction()
      }
    }
    this.poiRenderer.updatePoi(poi) // 标签宽度变化，刷新渲染（label 已 live 更新）
    updateStatus({ message: label ? `POI 名称 → ${label}` : 'POI 未命名（保留默认文本）' })
  }

  /** 取消重命名（不写回，保留默认文本） */
  _cancelRename() {
    if (!this.renameEl) return
    const input = this.renameEl
    const poi = this.renamePoi
    this.renameEl = null
    this.renamePoi = null
    input.remove()
    if (poi) {
      this.poiRenderer.updatePoi(poi)
      updateStatus({ message: '已取消命名（保留默认文本）' })
    }
  }

  /** 切出 POI 工具时调用：提交未完成的重命名（保留用户输入） */
  cancel() {
    if (this.renameEl) this._commitRename()
  }

  _pointer(e) {
    const r = this.container.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
}
