/**
 * 左侧工具栏：工具按钮组 + 激活态管理
 *
 * 当前提供核心三工具（选择 / 钢笔 / 抓手），仅管理激活态，
 * 具体交互行为由后续步骤的 tools/ 模块挂接。
 * 吸附开关（磁铁图标）、道路分级选择等在第 6/7 步加入。
 */

const ICONS = {
  select:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3l7.07 16.97 2.51-7.39 7.39-2.51L3 3z"/></svg>',
  pen: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19l7-7 3 3-7 7-3-3z"/><path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z"/><path d="M2 2l7.586 7.586"/><circle cx="11" cy="11" r="2"/></svg>',
  hand: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 9l-3 3 3 3"/><path d="M9 5l3-3 3 3"/><path d="M15 19l-3 3-3-3"/><path d="M19 9l3 3-3 3"/><path d="M2 12h20"/><path d="M12 2v20"/></svg>',
}

/** 工具配置：id 供外部（tools/ 模块）引用 */
const TOOLS = [
  { id: 'select', label: '选择', icon: ICONS.select, hint: '选择与节点编辑' },
  { id: 'pen', label: '钢笔', icon: ICONS.pen, hint: '钢笔绘制（第 5 步实现）' },
  { id: 'hand', label: '抓手', icon: ICONS.hand, hint: '平移画布（第 2 步实现）' },
]

let activeTool = 'select'
const toolListeners = new Set()

/** 订阅工具切换（如光标样式、状态栏同步） */
export function onToolChange(fn) {
  toolListeners.add(fn)
  return () => toolListeners.delete(fn)
}

/** 渲染工具栏并绑定点击切换 */
export function initToolbar() {
  const bar = document.querySelector('#tool-bar')
  if (!bar) return

  bar.innerHTML = TOOLS.map(
    (t) =>
      `<button class="tool-btn${t.id === activeTool ? ' active' : ''}" ` +
      `data-tool="${t.id}" title="${t.label}（${t.hint}）" aria-label="${t.label}" aria-pressed="${t.id === activeTool}">${t.icon}</button>`
  ).join('')

  bar.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-tool]')
    if (btn) setActiveTool(btn.dataset.tool)
  })
}

export function getActiveTool() {
  return activeTool
}

export function setActiveTool(id) {
  if (!TOOLS.some((t) => t.id === id)) return
  if (id === activeTool) return
  activeTool = id
  document.querySelectorAll('[data-tool]').forEach((btn) => {
    const on = btn.dataset.tool === id
    btn.classList.toggle('active', on)
    btn.setAttribute('aria-pressed', String(on))
  })
  for (const fn of toolListeners) fn(id)
}
