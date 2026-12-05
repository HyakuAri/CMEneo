/**
 * l6-ui 右栏
 *
 * 分组可折叠，组内只摆键值行。取值由装配层格式化后传入，这里不算数据。
 * 调试组只在调试开启时出现，承载调试面板本身。
 */

import { icon } from './icons.js'

function element(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

function createGroup(title) {
  const group = element('section', 'neo-group')
  const head = element('button', 'neo-group__head')
  head.type = 'button'
  head.setAttribute('aria-expanded', 'true')
  const label = element('span', 'neo-group__title', title)
  const chevron = icon('chevron')
  if (chevron) {
    chevron.classList.add('neo-group__chevron')
    head.append(label, chevron)
  } else {
    head.appendChild(label)
  }
  const body = element('div', 'neo-group__body')
  head.addEventListener('click', () => {
    const collapsed = group.classList.toggle('is-collapsed')
    head.setAttribute('aria-expanded', collapsed ? 'false' : 'true')
  })
  group.append(head, body)
  return { group, body }
}

function renderRows(body, rows) {
  body.textContent = ''
  if (!rows.length) {
    body.appendChild(element('div', 'neo-empty', '无'))
    return
  }
  for (const [key, value] of rows) {
    const row = element('div', 'neo-kv')
    row.append(element('span', 'neo-kv__k', key), element('span', 'neo-kv__v', String(value)))
    body.appendChild(row)
  }
}

/**
 * @param {{mount: HTMLElement}} options
 */
export function createDock({ mount }) {
  if (!mount) throw new Error('[dock] 需要 mount')

  const head = element('div', 'neo-dock__head', '面板')
  const properties = createGroup('属性')
  const structure = createGroup('结构')
  mount.append(head, properties.group, structure.group)

  let debugGroup = null
  let debugBody = null

  /**
   * @param {{properties?:Array<[string,string]>, structure?:Array<[string,string]>}} data
   */
  function update(data = {}) {
    renderRows(properties.body, data.properties ?? [])
    renderRows(structure.body, data.structure ?? [])
  }

  /**
   * 调试面板挂到这里；传 null 移除整组。
   * @param {HTMLElement|null} node
   */
  function setDebug(node) {
    if (!node) {
      if (debugGroup) debugGroup.remove()
      debugGroup = null
      debugBody = null
      return
    }
    if (!debugBody) {
      const created = createGroup('调试')
      debugGroup = created.group
      debugBody = created.body
      mount.appendChild(debugGroup)
    }
    debugBody.textContent = ''
    debugBody.appendChild(node)
  }

  return {
    el: mount,
    update,
    setDebug,
    destroy() {
      mount.textContent = ''
    },
  }
}
