/**
 * l6-ui 工具列
 *
 * 从命令表渲染成单列图标按钮，组间一条分隔线。
 * 按钮只向总线发 action，不直接改 store 与视图。
 */

import { RAIL, commandById } from './commands.js'
import { icon } from './icons.js'

/**
 * @param {{mount: HTMLElement, bus: {emit:(type:string, payload:object)=>number}}} options
 */
export function createRail({ mount, bus }) {
  if (!mount) throw new Error('[rail] 需要 mount')
  if (!bus) throw new Error('[rail] 需要 bus')

  /** @type {Map<string, HTMLButtonElement>} */
  const buttons = new Map()

  RAIL.forEach((group, index) => {
    if (index > 0) {
      const separator = document.createElement('div')
      separator.className = 'neo-rail__sep'
      mount.appendChild(separator)
    }
    for (const id of group) {
      const command = commandById(id)
      if (!command) continue
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'neo-toolbar__btn'
      button.dataset.action = command.action
      button.title = command.title
      button.setAttribute('aria-label', command.label)
      const glyph = icon(command.icon)
      if (glyph) button.appendChild(glyph)
      else button.textContent = command.label
      button.addEventListener('click', () => {
        bus.emit('action', { action: command.action })
        button.blur()
      })
      mount.appendChild(button)
      buttons.set(command.action, button)
    }
  })

  const TOOL_ACTIONS = new Set(['select', 'pen', 'region'])

  /**
   * @param {object} state store.getState()
   * @param {{toolId?:string, debug?:boolean}} [toolStatus]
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

  return {
    el: mount,
    buttons,
    update,
    destroy() {
      mount.textContent = ''
    },
  }
}
