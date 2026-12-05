/**
 * l6-ui 选项栏
 *
 * 当前工具的参数集中在这里：吸附开关、视图缩放，以及工具自己声明的参数
 * （`commands.toolOptions` 描述形状，控件由这里统一渲染，点击只向总线发 action）。
 */

import { TOOL_LABEL, toolOptions } from './commands.js'

function element(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

/**
 * @param {{mount: HTMLElement, bus: {emit:(type:string, payload:object)=>number}}} options
 */
export function createOptionsbar({ mount, bus }) {
  if (!mount) throw new Error('[optionsbar] 需要 mount')
  if (!bus) throw new Error('[optionsbar] 需要 bus')

  const title = element('span', 'neo-options__title', '')
  const snapButton = element('button', 'neo-btn', '吸附 开')
  snapButton.type = 'button'
  snapButton.dataset.action = 'toggle-snap'
  snapButton.title = '切换吸附'
  snapButton.addEventListener('click', () => {
    bus.emit('action', { action: 'toggle-snap' })
    snapButton.blur()
  })

  const spacer = element('span', 'neo-options__spacer')
  const zoomLabel = element('span', 'neo-options__label', '缩放')
  const zoomInput = element('input', 'neo-input')
  zoomInput.readOnly = true
  zoomInput.tabIndex = -1
  zoomInput.setAttribute('aria-label', '当前缩放')

  const fitButton = element('button', 'neo-btn', '适合画面')
  fitButton.type = 'button'
  fitButton.dataset.action = 'fit'
  fitButton.addEventListener('click', () => {
    bus.emit('action', { action: 'fit' })
    fitButton.blur()
  })

  mount.append(title, snapButton, spacer, zoomLabel, zoomInput, fitButton)

  let currentTool = ''
  /** @type {Map<string, {spec:object, nodes:HTMLElement[]}>} */
  const controls = new Map()

  function clearToolOptions() {
    for (const node of mount.querySelectorAll('[data-param]')) node.remove()
    for (const node of mount.querySelectorAll('[data-param-sep]')) node.remove()
    controls.clear()
  }

  /** 枚举参数 → 一排色块按钮（地块的层选择用这个） */
  function renderEnum(spec, anchor) {
    const label = element('span', 'neo-options__label', spec.label)
    label.dataset.param = spec.id
    anchor.after(label)
    let cursor = label
    const nodes = [label]
    for (const choice of spec.choices ?? []) {
      const button = element('button', 'neo-swatch')
      button.type = 'button'
      button.dataset.param = spec.id
      button.dataset.value = choice.id
      button.title = choice.label
      button.setAttribute('aria-label', choice.label)
      if (choice.swatch) button.style.background = choice.swatch
      button.addEventListener('click', () => {
        if (spec.action) bus.emit('action', { action: spec.action, value: choice.id })
        button.blur()
      })
      cursor.after(button)
      cursor = button
      nodes.push(button)
    }
    return nodes
  }

  function renderToolOptions(toolId) {
    if (toolId === currentTool) return
    currentTool = toolId
    clearToolOptions()
    const specs = toolOptions(toolId)
    if (!specs.length) return
    const separator = element('span', 'neo-options__sep')
    separator.dataset.paramSep = '1'
    title.after(separator)
    let anchor = separator
    for (const spec of specs) {
      const nodes = renderEnum(spec, anchor)
      anchor = nodes[nodes.length - 1]
      controls.set(spec.id, { spec, nodes })
    }
  }

  /** 把当前值刷到控件上（每帧都刷，切类型/切换工具都跟得上） */
  function refreshToolOptionValues(values) {
    for (const [id, entry] of controls) {
      const value = values?.[id]
      for (const node of entry.nodes) {
        if (!node.dataset.value) continue
        const on = node.dataset.value === value
        node.classList.toggle('is-active', on)
        node.setAttribute('aria-pressed', on ? 'true' : 'false')
      }
    }
  }

  /**
   * @param {{toolId?:string, state?:object, scale?:number, params?:object}} view
   */
  function update(view = {}) {
    const toolId = view.toolId ?? ''
    title.textContent = TOOL_LABEL[toolId] ?? ''
    renderToolOptions(toolId)
    refreshToolOptionValues(view.params ?? {})
    const on = view.state?.snap !== false
    snapButton.textContent = on ? '吸附 开' : '吸附 关'
    snapButton.classList.toggle('is-on', on)
    snapButton.setAttribute('aria-pressed', on ? 'true' : 'false')
    zoomInput.value = typeof view.scale === 'number' ? `${Math.round(view.scale)}%` : ''
  }

  return {
    el: mount,
    update,
    destroy() {
      mount.textContent = ''
    },
  }
}
