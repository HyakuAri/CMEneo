/**
 * l6-ui · 状态栏（选择摘要 / 吸附 / 拖动中 / 工具提示）
 *
 * `formatStatus(state, toolStatus)` 是**纯函数**（node 可测），DOM 只有 `createStatusbar` 那一层。
 * 显示内容全部来自 store + 工具自述，不自己算选区、不自己存吸附状态（面板只读 state）。
 */

function selectionSummary(selection) {
  const entries = Array.isArray(selection?.entries) ? selection.entries : []
  if (!entries.length) return '选择：空'
  if (selection.level !== 'sub') return `选择：${entries.length} 个要素`
  const counts = { node: 0, segment: 0, ring: 0 }
  for (const entry of entries) {
    if (entry && counts[entry.type] !== undefined) counts[entry.type] += 1
  }
  const bits = []
  if (counts.node) bits.push(`点 ${counts.node}`)
  if (counts.segment) bits.push(`段 ${counts.segment}`)
  if (counts.ring) bits.push(`环 ${counts.ring}`)
  return `选择：子级 ${bits.join(' / ') || '空'}`
}

/**
 * 状态栏一行文字。
 * @param {object} state store.getState()
 * @param {{hint?:string, gesture?:string|null}} [toolStatus]
 * @returns {string}
 */
export function formatStatus(state, toolStatus = {}) {
  const parts = [selectionSummary(state?.selection)]
  parts.push(`吸附 ${state?.snap === false ? '关' : '开'}`)
  if (state?.transaction) parts.push('拖动中')
  const hint = typeof toolStatus?.hint === 'string' ? toolStatus.hint : ''
  if (hint) parts.push(hint)
  return parts.join(' · ')
}

/**
 * 挂载状态栏。
 * @param {{mount: HTMLElement}} options
 */
export function createStatusbar({ mount }) {
  if (!mount) throw new Error('[statusbar] 需要 mount')
  const el = document.createElement('div')
  el.className = 'neo-statusbar'
  el.setAttribute('role', 'status')
  el.setAttribute('aria-live', 'polite')
  mount.appendChild(el)

  function update(state, toolStatus) {
    el.textContent = formatStatus(state, toolStatus)
    el.title = toolStatus?.hint || ''
  }

  function destroy() {
    el.remove()
  }

  return { el, update, destroy }
}
