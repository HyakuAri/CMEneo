/**
 * 右栏标签卡（第 19 步）：图层 / 属性 / 样式
 *
 * 设计要点：
 *   - 两个既有面板容器（`#property-panel-section`、`#styles-panel`）**原 id 保留**，
 *     只是套上一层 Tab；`hidden` 只切显示，**不重建 DOM**
 *     -> `refreshStylePanel()` / 属性面板既有刷新逻辑零改动。
 *   - 当前 Tab 记进 layerPrefs（localStorage），刷新页面后保持。
 */

import { getLayerPrefs, setPref } from '../store/layerPrefs.js'

const TABS = ['layers', 'props', 'styles']

let onChange = null

/** 切换 Tab（不改偏好，纯 UI） */
export function setActiveTab(tab, { silent = false } = {}) {
  if (!TABS.includes(tab)) return
  const root = document.querySelector('#property-panel')
  if (!root) return
  for (const btn of root.querySelectorAll('[data-panel-tab]')) {
    const on = btn.dataset.panelTab === tab
    btn.classList.toggle('active', on)
    btn.setAttribute('aria-selected', String(on))
  }
  for (const body of root.querySelectorAll('[data-tab]')) {
    body.hidden = body.dataset.tab !== tab
  }
  if (!silent) {
    setPref('activeTab', tab)
    if (onChange) onChange(tab)
  }
}

export function getActiveTab() {
  return getLayerPrefs().activeTab
}

/**
 * 初始化标签卡。
 * @param {{onChange?: (tab:string)=>void}} opts
 */
export function initPanelTabs({ onChange: cb } = {}) {
  onChange = cb || null
  const root = document.querySelector('#property-panel')
  if (!root) return
  root.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-panel-tab]')
    if (btn) setActiveTab(btn.dataset.panelTab)
  })
  const cur = getActiveTab()
  setActiveTab(TABS.includes(cur) ? cur : 'layers', { silent: true })
}
