/**
 * 纯净文字注记工具（第 19 步：行政区划/地名等）
 *
 * 交互（仅当激活工具为 text 时生效）：
 *   - 单击画布：在点击处放置文字注记（锚点 = 点击点，align=center）；
 *   - 放置后立即弹出**内联输入框**（预填上次文本、全选）：Enter/失焦提交，Esc 取消并删除空注记；
 *   - 放置后不自动选中（与 POI/钢笔一致），可连续放置；
 *   - 后续改名：选择工具双击注记，或属性面板改文本；字号/颜色/旋转在属性面板调。
 *
 * 与 POI 的差别：本工具产出的注记没有水滴图钉，只有文字本身（"纯净文字"），
 * 渲染走 LabelRenderer 的双层 Text（白描边 + 填充），并参与统一的避让布局。
 */

import { getActiveTool } from '../ui/toolbar.js'
import { updateStatus } from '../ui/statusbar.js'

/** 新建文字的缺省样式（可在属性面板改） */
export const TEXT_DEFAULTS = { size: 28, color: '#3C4658', stroke: '#FFFFFF', align: 'center' }

export class TextTool {
  constructor({ container, camera, store, renderer, selectTool }) {
    this.container = container
    this.camera = camera
    this.store = store
    this.renderer = renderer
    this.selectTool = selectTool
    this.editEl = null
    this.editText = null // 编辑目标（live 引用）
    this.lastText = '' // 连续放置时预填
    this._bind()
  }

  get active() {
    return getActiveTool() === 'text'
  }

  _bind() {
    this.container.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return
      this._commitEdit()
      if (!this.active) return
      const p = this._pointer(e)
      const w = this.camera.screenToWorld(p.x, p.y)
      this.store.beginTransaction()
      let t
      try {
        t = this.store.addText({ x: w.x, y: w.y, text: '', ...TEXT_DEFAULTS })
      } finally {
        this.store.commitTransaction()
      }
      this.selectTool.clearAllSelection() // 放置后不选中（与 POI/钢笔一致）
      this.openEditor(t, p)
      updateStatus({ message: '已放置文字注记——输入内容后回车确认（Esc 取消）' })
    })

    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !this.editEl) return
      e.preventDefault()
      this._cancelEdit()
    })
  }

  /** 打开内联输入框（放置后 / 双击注记时调用；定位到锚点屏幕位置） */
  openEditor(textObj, screenPt) {
    if (!textObj) return
    const input = document.createElement('input')
    input.type = 'text'
    input.className = 'poi-rename-input text-edit-input'
    input.value = textObj.text || this.lastText || ''
    input.maxLength = 60
    input.spellcheck = false

    const sp = screenPt || this.camera.worldToScreen(textObj.x, textObj.y)
    input.style.left = `${Math.round(sp.x - 70)}px`
    input.style.top = `${Math.round(sp.y - 16)}px`
    input.style.width = `${Math.min(420, Math.max(140, (input.value.length || 4) * 18 + 40))}px`

    input.addEventListener('pointerdown', (e) => e.stopPropagation())
    input.addEventListener('pointermove', (e) => e.stopPropagation())
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault()
        e.stopPropagation()
        this._commitEdit()
      } else if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        this._cancelEdit()
      }
    })
    input.addEventListener('blur', () => this._commitEdit())

    this.editEl = input
    this.editText = textObj
    this.container.appendChild(input)
    requestAnimationFrame(() => {
      if (this.editEl === input) {
        input.focus({ preventScroll: true })
        input.select()
      }
    })
  }

  /** 提交文本；空文本 -> 删除该空注记（不留空对象） */
  _commitEdit() {
    if (!this.editEl) return
    const input = this.editEl
    const t = this.editText
    this.editEl = null
    this.editText = null
    input.remove()
    if (!t) return
    const value = input.value.trim()
    this.store.beginTransaction()
    try {
      if (!value) {
        // 空文本 = 放弃该注记（放置后没输入的情况）
        this.store.removeText(t.id)
        updateStatus({ message: '未输入内容，已取消该文字注记' })
      } else {
        this.lastText = value
        this.store.updateText(t.id, { text: value })
        updateStatus({ message: `文字注记「${value}」` })
      }
    } finally {
      this.store.commitTransaction()
    }
  }

  /** 取消编辑：空文本注记直接删除（避免留下看不见的空对象） */
  _cancelEdit() {
    if (!this.editEl) return
    const input = this.editEl
    const t = this.editText
    this.editEl = null
    this.editText = null
    input.remove()
    if (t) {
      const value = (t.text || '').trim()
      if (!value) {
        this.store.beginTransaction()
        try {
          this.store.removeText(t.id)
        } finally {
          this.store.commitTransaction()
        }
      }
    }
    updateStatus({ message: '已取消文字编辑' })
  }

  /** 切出工具时提交未完成的编辑 */
  cancel() {
    if (this.editEl) this._commitEdit()
  }

  _pointer(e) {
    const r = this.container.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }
}
