/**
 * l6-ui · 工具栏（本轮只要"最小可操作"：选择 / 钢笔 / 撤销 / 重做 / 放大 / 缩小 / 适合画面）
 *
 * 规范 §0.6 把界面设计排除在操作层之外，所以这里**不做面板、不做样式库**；
 * 按钮只向总线发 `action`，不直接改 store / view（面板只读状态，动作由装配层执行）。
 *
 * **E-4.1 A1**：撤掉独立的「节点」工具 —— 节点编辑是选择工具的子级行为（§0.5）。
 */

const BUTTONS = [
  { action: 'select', label: '选择', title: '选择工具（内置节点编辑：拖手柄 / 右键插删点 / C·S 切点型）' },
  { action: 'pen', label: '钢笔', title: '钢笔：单击放点（拖动拉手柄）· Enter 提交 · 按住 R 画弧' },
  { action: 'undo', label: '撤销', title: '撤销（Ctrl+Z）', needsUndo: true },
  { action: 'redo', label: '重做', title: '重做（Ctrl+Y）', needsRedo: true },
  { action: 'zoom-in', label: '＋', title: '放大' },
  { action: 'zoom-out', label: '－', title: '缩小' },
  { action: 'fit', label: '适合画面', title: '缩放到全部内容' },
  { action: 'debug', label: '调试', title: '调试可见性（F2）：画布编号 + 右侧面板 + 事件流（与 ?debug=1 相同）' },
]

/** action → 工具 id（工具栏高亮用） */
const TOOL_ACTIONS = new Set(['select', 'pen'])

/**
 * 挂载工具栏。
 * @param {{mount: HTMLElement, bus: {emit:(type:string, payload:object)=>number}}} options
 */
export function createToolbar({ mount, bus }) {
  if (!mount) throw new Error('[toolbar] 需要 mount')
  if (!bus) throw new Error('[toolbar] 需要 bus')
  const el = document.createElement('div')
  el.className = 'neo-toolbar'
  el.setAttribute('role', 'toolbar')
  mount.appendChild(el)

  /** @type {Map<string, HTMLButtonElement>} */
  const buttons = new Map()
  for (const spec of BUTTONS) {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'neo-toolbar__btn'
    button.textContent = spec.label
    button.title = spec.title
    button.dataset.action = spec.action
    button.addEventListener('click', () => {
      bus.emit('action', { action: spec.action })
      button.blur() // 别让按钮抢走焦点（空格 / Tab / Delete 仍归画布）
    })
    el.appendChild(button)
    buttons.set(spec.action, button)
  }

  /**
   * 只读状态：撤销/重做可用性 + 当前工具高亮。
   * @param {object} state store.getState()
   * @param {{toolId?:string}} [toolStatus]
   */
  function update(state, toolStatus = {}) {
    const undo = buttons.get('undo')
    const redo = buttons.get('redo')
    if (undo) undo.disabled = !state?.canUndo
    if (redo) redo.disabled = !state?.canRedo
    for (const action of TOOL_ACTIONS) {
      const button = buttons.get(action)
      if (button) button.classList.toggle('is-active', toolStatus.toolId === action)
    }
    const debug = buttons.get('debug')
    if (debug) {
      const on = toolStatus.debug === true || state?.debug === true
      debug.classList.toggle('is-active', on)
      debug.setAttribute('aria-pressed', on ? 'true' : 'false')
    }
  }

  function destroy() {
    el.remove()
  }

  return { el, buttons, update, destroy }
}
