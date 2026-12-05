/**
 * l6-ui 状态栏
 *
 * 左侧是状态：选区摘要、吸附、拖动中、工具提示。
 * 右侧是操作联想：此刻还能按什么得到结果。
 * `formatStatus` 与 `nextStep` 都是纯函数，node 可测；DOM 只有 `createStatusbar` 那一层。
 */

import { nextStep } from './next-step.js'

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

const GAP = '　'

/**
 * 状态栏左侧一行。
 * @param {object} state store.getState()
 * @param {{hint?:string, gesture?:string|null}} [toolStatus]
 * @param {string} [notice] 临时提示（装配层给的一句话，如合法化"已自动拆成 2 块"）
 * @returns {string}
 */
export function formatStatus(state, toolStatus = {}, notice = '') {
  const parts = [selectionSummary(state?.selection)]
  parts.push(`吸附 ${state?.snap === false ? '关' : '开'}`)
  if (state?.transaction) parts.push('拖动中')
  const hint = typeof toolStatus?.hint === 'string' ? toolStatus.hint : ''
  if (hint) parts.push(hint)
  if (typeof notice === 'string' && notice) parts.push(notice)
  return parts.join(GAP)
}

/**
 * 状态栏右侧的操作联想。
 * @param {object} state
 * @param {object} [toolStatus]
 */
export function formatNext(state, toolStatus = {}) {
  const step = nextStep(state, toolStatus)
  return step ? `下一步：${step}` : ''
}

/**
 * 填充状态栏。
 * @param {{mount: HTMLElement}} options
 */
export function createStatusbar({ mount }) {
  if (!mount) throw new Error('[statusbar] 需要 mount')
  const main = document.createElement('span')
  main.className = 'neo-status__main'
  const next = document.createElement('span')
  next.className = 'neo-status__next'
  mount.append(main, next)

  function update(state, toolStatus, notice = '') {
    main.textContent = formatStatus(state, toolStatus, notice)
    const step = formatNext(state, toolStatus)
    next.textContent = step
    next.hidden = !step
    mount.title = toolStatus?.hint || ''
  }

  function destroy() {
    main.remove()
    next.remove()
  }

  return { el: mount, main, next, update, destroy }
}
