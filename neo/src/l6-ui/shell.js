/**
 * l6-ui 外壳
 *
 * 只负责分区与挂载点，不持有任何业务状态。
 * 五个区域：文档条、工具列、选项栏、画布槽位、右栏、状态栏。
 * 尺寸全在 styles/app.css 的变量里，这里不写像素。
 */

function element(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

/**
 * @param {{mount: HTMLElement}} options
 */
export function createShell({ mount }) {
  if (!mount) throw new Error('[shell] 需要 mount')

  const doc = element('div', 'neo-doc')
  const mark = element('span', 'neo-doc__mark', 'Cardofex')
  const sep = element('span', 'neo-doc__sep')
  const name = element('span', 'neo-doc__name', '')
  const spacer = element('span', 'neo-doc__spacer')
  const scale = element('span', 'neo-doc__scale', '')
  doc.append(mark, sep, name, spacer, scale)

  const rail = element('div', 'neo-rail')
  rail.setAttribute('role', 'toolbar')
  rail.setAttribute('aria-label', '工具')

  const options = element('div', 'neo-options')
  options.setAttribute('role', 'toolbar')
  options.setAttribute('aria-label', '工具选项')

  const canvas = element('div', 'neo-canvas')

  const dock = element('div', 'neo-dock')
  dock.setAttribute('aria-label', '面板')

  const status = element('div', 'neo-status')
  status.setAttribute('role', 'status')
  status.setAttribute('aria-live', 'polite')

  mount.append(doc, rail, options, canvas, dock, status)

  // 外壳范围内不出现浏览器右键菜单；画布自己的菜单由工具发起。
  function onContextMenu(event) {
    event.preventDefault()
  }
  mount.addEventListener('contextmenu', onContextMenu)

  function setDoc(next = {}) {
    name.textContent = next.name ?? ''
    scale.textContent = typeof next.scale === 'number' ? `${Math.round(next.scale)}%` : ''
  }

  return {
    regions: { doc, rail, options, canvas, dock, status },
    setDoc,
    destroy() {
      mount.removeEventListener('contextmenu', onContextMenu)
      doc.remove()
      rail.remove()
      options.remove()
      canvas.remove()
      dock.remove()
      status.remove()
    },
  }
}
