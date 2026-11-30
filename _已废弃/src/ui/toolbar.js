/**
 * 左侧工具栏：工具按钮组 + 激活态管理 + 编辑功能按钮（撤销/重做/复制/剪切/粘贴）+ 网格/背景
 *
 * 第 13 步 UI 改造（用户确认）：左栏不再放置任何样式选择（道路样式/新建样式/铁路色块/区域色块
 * 全部迁移到右侧样式库）——样式操作统一走样式库；左栏新增 撤销/重做/复制/剪切/粘贴 5 个功能按钮。
 * 绘制样式状态（activeStyleId / activeRegionType / activeRailPresetId / activePoiIconId）仍保留，
 * 由样式库卡片与快捷键 1/2/3/4 驱动，左侧无对应按钮。
 */

import { REGION_TYPES, REGION_TYPE_ORDER, darken } from '../models/regionPresets.js'
import { REGION_PRESETS } from '../models/landUsePresets.js'
import { DRAWER_TOOLS, DRAWER_BY_TOOL } from './toolDefs.js'
import { updateStatus } from './statusbar.js'
import { getLayerPrefs, setPref } from '../store/layerPrefs.js'

const ICONS = {
  select:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3l7.07 16.97 2.51-7.39 7.39-2.51L3 3z"/></svg>',
  pen: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19l7-7 3 3-7 7-3-3z"/><path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z"/><path d="M2 2l7.586 7.586"/><circle cx="11" cy="11" r="2"/></svg>',
  region: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 2L22 8.5v7L12 22 2 15.5v-7z"/></svg>',
  // 区域增添（抽屉子工具，第 20 步）：多边形 + 加号
  'region-add': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 2L21 8.5v6.2L11 21 1 14.7V8.5Z"/><path d="M17 17v5M14.5 19.5h5"/></svg>',
  // 区域删除（抽屉子工具，第 20 步）：多边形 + 叉
  'region-del': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 2L21 8.5v6.2L11 21 1 14.7V8.5Z"/><path d="M15.5 15.5l5 5M20.5 15.5l-5 5"/></svg>',
  rail: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 8h18"/><path d="M3 16h18"/><path d="M7 8v8"/><path d="M17 8v8"/></svg>',
  poi: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 1 1 16 0z"/><circle cx="12" cy="10" r="3"/></svg>',
  // 纯净文字注记（第 19 步：行政区划/地名）：字母 T 意象
  text: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 5h14"/><path d="M12 5v14"/><path d="M9 19h6"/></svg>',
  basemap: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="8.5" cy="10" r="1.5"/><path d="M21 15l-5-5L5 19"/></svg>',
  hand: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 9l-3 3 3 3"/><path d="M9 5l3-3 3 3"/><path d="M15 19l-3 3-3-3"/><path d="M19 9l3 3-3 3"/><path d="M2 12h20"/><path d="M12 2v20"/></svg>',
  grid: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18"/><path d="M3 15h18"/><path d="M9 3v18"/><path d="M15 3v18"/></svg>',
  // 道路名称开关（第 19 步）：字母"名"意象用路径标签图标表达（无 emoji）
  roadname: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 19c3-4 6-4 8-8s5-5 8-5"/><path d="M8 15h5"/><path d="M13 15l-1.5-2"/></svg>',
  background: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 18h18"/><path d="M4 18l5-7 4 5 3-4 4 6"/></svg>',
  // 编辑功能按钮（第 13 步）
  undo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>',
  redo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 14l5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/></svg>',
  copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
  cut: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4L8.12 15.88"/><path d="M14.47 14.48L20 20"/><path d="M8.12 8.12L12 12"/></svg>',
  paste: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1"/></svg>',
  // 选择工具右下角小角标（提示长按抽屉）：直角小三角，直角对准右下角
  badge: '<svg viewBox="0 0 5 5" aria-hidden="true"><path d="M0 5 L5 0 L5 5 Z" fill="currentColor"/></svg>',
}

/** 工具配置：id 供外部（tools/ 模块）引用 */
const TOOLS = [
  { id: 'select', label: '选择', icon: ICONS.select, hint: '选择与节点编辑' },
  { id: 'pen', label: '钢笔', icon: ICONS.pen, hint: '钢笔绘制' },
  { id: 'region', label: '区域', icon: ICONS.region, hint: '区域绘制（陆地/绿地/水域）' },
  { id: 'rail', label: '铁路', icon: ICONS.rail, hint: '铁路绘制（铁路/地铁/航线）' },
  { id: 'poi', label: 'POI', icon: ICONS.poi, hint: '放置地图标记（点击放置 + 命名）' },
  { id: 'text', label: '文字', icon: ICONS.text, hint: '纯净文字注记（行政区划/地名，无图钉）' },
  { id: 'basemap', label: '底图', icon: ICONS.basemap, hint: '调整底图位置/缩放（需先导入底图）' },
  { id: 'hand', label: '抓手', icon: ICONS.hand, hint: '平移画布' },
]

/** 开关配置（可独立开关，默认开启） */
const TOGGLES = [
  { id: 'grid', label: '网格', icon: ICONS.grid, hint: '显示/隐藏网格' },
  { id: 'roadname', label: '路名', icon: ICONS.roadname, hint: '显示/隐藏道路名称（默认只显示已命名的路）' },
]

/** 编辑功能按钮（第 13 步：撤销/重做/复制/剪切/粘贴） */
const EDITS = [
  { id: 'undo', label: '撤销', icon: ICONS.undo, hint: '撤销（Ctrl+Z）' },
  { id: 'redo', label: '重做', icon: ICONS.redo, hint: '重做（Ctrl+Shift+Z / Ctrl+Y）' },
  { id: 'copy', label: '复制', icon: ICONS.copy, hint: '复制（Ctrl+C）' },
  { id: 'cut', label: '剪切', icon: ICONS.cut, hint: '剪切（Ctrl+X）' },
  { id: 'paste', label: '粘贴', icon: ICONS.paste, hint: '粘贴（Ctrl+V）' },
]

let activeTool = 'select'
const toolListeners = new Set()
const toggleState = new Map(TOGGLES.map((t) => [t.id, true]))
const toggleListeners = new Set()
const editListeners = new Set()

// ---- 选择分类过滤（第 15 步：抽屉长按选择按钮，道路/区域/铁路/POI 可多选开关） ----
const selectionFilter = { road: true, region: true, rail: true, poi: true, text: true }
const filterListeners = new Set()

export function getSelectionFilter() {
  return selectionFilter
}

export function setSelectionFilter(id, on) {
  if (!(id in selectionFilter)) return
  selectionFilter[id] = !!on
  document.querySelectorAll('[data-filter]').forEach((btn) => {
    if (btn.dataset.filter === id) {
      btn.classList.toggle('active', selectionFilter[id])
      btn.setAttribute('aria-pressed', String(selectionFilter[id]))
    }
  })
  for (const fn of filterListeners) fn(selectionFilter)
}

export function onSelectionFilterChange(fn) {
  filterListeners.add(fn)
  return () => filterListeners.delete(fn)
}

/** 抽屉开关（外部可编程开合；SelectTool 不依赖） */
export function setFilterDrawerOpen(open) {
  const pop = document.querySelector('[data-filter-pop]')
  if (!pop) return
  pop.hidden = !open
}

// ---- 区域预设（当前"绘制用地"）----
// ★ 真相存放在 store/layerPrefs（localStorage 持久化）：样式库点卡片、左栏点色块、
//   属性面板改预设，三条路径都写同一处，"画出来的就是选中的"才成立（第 21 步修复）。
//   之前只存在本模块变量里 -> 刷新即丢、样式库点了不同步 -> 画出来还是旧颜色、该合并的没合并。
let activeRegionType = getLayerPrefs().regionPreset || 'land'
const regionTypeListeners = new Set()

export function getActiveRegionType() {
  return activeRegionType
}

/** 设为当前区域绘制预设（基础类型或特殊用地 id，见 landUsePresets.REGION_PRESETS） */
export function setActiveRegionType(id) {
  if (!REGION_PRESETS[id]) return
  const changed = id !== activeRegionType
  activeRegionType = id
  setPref('regionPreset', id) // 持久化（刷新/切标签都不丢）
  if (changed) for (const fn of regionTypeListeners) fn(id)
}

/** 订阅区域类型切换（区域工具草稿联动/样式库高亮刷新等） */
export function onRegionTypeChange(fn) {
  regionTypeListeners.add(fn)
  return () => regionTypeListeners.delete(fn)
}

// ---- 铁路样式（第 13 步起由右侧样式库「铁路」分类驱动；状态仍在，RailTool 读取） ----
let activeRailPresetId = 'rail'
const railPresetListeners = new Set()

export function getActiveRailPresetId() {
  return activeRailPresetId
}

export function setActiveRailPresetId(id) {
  if (!id || id === activeRailPresetId) return
  activeRailPresetId = id
  for (const fn of railPresetListeners) fn(id)
}

/** 订阅铁路样式切换（铁路工具草稿联动等） */
export function onRailPresetChange(fn) {
  railPresetListeners.add(fn)
  return () => railPresetListeners.delete(fn)
}

// ---- POI 放置样式（状态存储；样式库 POI 卡片驱动） ----
let activePoiIconId = 'default'
const poiIconListeners = new Set()

export function getActivePoiIconId() {
  return activePoiIconId
}

export function setActivePoiIconId(id) {
  if (!id || id === activePoiIconId) return
  activePoiIconId = id
  for (const fn of poiIconListeners) fn(id)
}

/** 订阅 POI 放置样式切换（预留：PoiTool 放置时读取 getActivePoiIconId()） */
export function onPoiIconChange(fn) {
  poiIconListeners.add(fn)
  return () => poiIconListeners.delete(fn)
}

// ---- 道路样式（绘制样式状态；样式库道路卡片 + 快捷键 1/2/3/4 驱动） ----
let activeStyleId = 'preset:secondary'
const styleListeners = new Set()

export function getActiveStyleId() {
  return activeStyleId
}

export function setActiveStyleId(id) {
  if (!id || id === activeStyleId) return
  activeStyleId = id
  for (const fn of styleListeners) fn(id)
}

/** 订阅当前样式切换（钢笔草稿同步等） */
export function onStyleIdChange(fn) {
  styleListeners.add(fn)
  return () => styleListeners.delete(fn)
}

// ---- 地图背景（透明/陆地/绿地/水域/自定义色） ----
let activeBackground = 'transparent'
const backgroundListeners = new Set()

/** 刷新背景按钮选中态（载入存档/撤销后同步） */
export function setActiveBackground(bg) {
  activeBackground = bg
  document.querySelectorAll('[data-bg]').forEach((btn) => {
    const on = btn.dataset.bg === bg
    btn.classList.toggle('active', on)
    btn.setAttribute('aria-pressed', String(on))
  })
}

/** 订阅背景选择（main.js：写 store + 刷新背景层） */
export function onBackgroundSelect(fn) {
  backgroundListeners.add(fn)
  return () => backgroundListeners.delete(fn)
}

/** 订阅工具切换（如光标样式、状态栏同步） */
export function onToolChange(fn) {
  toolListeners.add(fn)
  return () => toolListeners.delete(fn)
}

/** 订阅开关切换（如网格显隐） */
export function onToggleChange(fn) {
  toggleListeners.add(fn)
  return () => toggleListeners.delete(fn)
}

export function isToggleOn(id) {
  return toggleState.get(id) === true
}

/** 静默同步开关 UI 状态（初始化时用：只改状态与按钮外观，**不触发监听**，
 *  避免在监听器注册前触发回调） */
export function syncToggleUi(id, on) {
  if (!toggleState.has(id)) return
  toggleState.set(id, !!on)
  const btn = document.querySelector(`[data-toggle="${id}"]`)
  if (btn) {
    btn.classList.toggle('active', !!on)
    btn.setAttribute('aria-pressed', String(!!on))
  }
}

export function setToggle(id, on) {
  if (!toggleState.has(id)) return
  toggleState.set(id, on)
  const btn = document.querySelector(`[data-toggle="${id}"]`)
  if (btn) {
    btn.classList.toggle('active', on)
    btn.setAttribute('aria-pressed', String(on))
  }
  for (const fn of toggleListeners) fn(id, on)
}

/** 订阅编辑功能按钮点击（undo/redo/copy/cut/paste，main.js 执行动作） */
export function onEditAction(fn) {
  editListeners.add(fn)
  return () => editListeners.delete(fn)
}

/** 编辑按钮状态（保留 API 兼容；按钮不再置灰——用户确认灰色易误判为"功能没实现"，
 *  空状态下点击由 main.js 给出状态栏提示："没有可撤销的操作" / "请先选中对象" / "剪贴板为空"） */
export function setEditState() {}

/** 渲染工具栏并绑定点击切换 */
export function initToolbar() {
  const bar = document.querySelector('#tool-bar')
  if (!bar) return

  bar.innerHTML =
    EDITS.map(
      (t) =>
        `<button class="tool-btn" data-edit="${t.id}" ` +
        `title="${t.label}（${t.hint}）" aria-label="${t.label}">${t.icon}</button>`
    ).join('') +
    '<div class="tool-divider" role="separator"></div>' +
    TOOLS.map(
      (t) =>
        `<button class="tool-btn${t.id === activeTool ? ' active' : ''}" ` +
        `data-tool="${t.id}" title="${t.label}（${t.hint}）" aria-label="${t.label}" aria-pressed="${t.id === activeTool}">${t.icon}` +
        // 选择按钮：长按抽屉角标（分类过滤）；区域按钮：长按抽屉角标（区域增添/删除）
        `${t.id === 'select' || DRAWER_BY_TOOL[t.id] ? `<span class="tool-btn-badge" aria-hidden="true">${ICONS.badge}</span>` : ''}` +
        `${DRAWER_BY_TOOL[t.id] ? `<span class="tool-btn-sub" data-sub-badge hidden aria-hidden="true"></span>` : ''}` +
        `</button>`
    ).join('') +
    '<div class="tool-divider" role="separator"></div>' +
    TOGGLES.map((t) => {
      const on = toggleState.get(t.id) === true
      return (
        `<button class="tool-btn${on ? ' active' : ''}" data-toggle="${t.id}" ` +
        `title="${t.label}（${t.hint}）" aria-label="${t.label}" aria-pressed="${on}">${t.icon}</button>`
      )
    }).join('') +
    '<div class="tool-divider" role="separator"></div>' +
    '<button class="tool-btn" data-bg-btn title="地图背景（透明/陆地/绿地/水域）" aria-label="地图背景">' +
    ICONS.background +
    '</button>' +
    `<div class="bg-pop" data-bg-pop hidden>
      <h4 class="panel-title">地图背景</h4>
      <button type="button" class="bg-option" data-bg="transparent"><span class="preset-swatch bg-swatch-clear" aria-hidden="true"></span>透明</button>
      ${REGION_TYPE_ORDER.map((id) => {
        const t = REGION_TYPES[id]
        return (
          `<button type="button" class="bg-option" data-bg="${id}">` +
          `<span class="preset-swatch" style="background:${t.fill};border-color:${darken(t.fill, 0.15)}"></span>${t.label}</button>`
        )
      }).join('')}
      <label class="bg-custom-row" title="自定义背景颜色">
        <span class="preset-swatch" style="background:#e8e8e8;border-color:#bbb" aria-hidden="true"></span>
        自定义
        <input type="color" data-bg-color value="#e8e8e8" aria-label="自定义背景颜色">
      </label>
    </div>`

  bar.addEventListener('click', (e) => {
    const editBtn = e.target.closest('[data-edit]')
    if (editBtn) {
      for (const fn of editListeners) fn(editBtn.dataset.edit)
      return
    }
    const bgBtn = e.target.closest('[data-bg-btn]')
    if (bgBtn) {
      const pop = bar.querySelector('[data-bg-pop]')
      pop.hidden = !pop.hidden
      return
    }
    const bgOpt = e.target.closest('[data-bg]')
    if (bgOpt) {
      const bg = bgOpt.dataset.bg
      setActiveBackground(bg)
      for (const fn of backgroundListeners) fn(bg)
      const pop = bar.querySelector('[data-bg-pop]')
      if (pop) pop.hidden = true
      return
    }
    const toolBtn = e.target.closest('[data-tool]')
    if (toolBtn) {
      // 选择按钮：长按已打开抽屉 -> 该次点击不切工具；抽屉已开 -> 短按关闭
      if (toolBtn.dataset.tool === 'select') {
        if (longPressedSelect) return
        if (filterPop && !filterPop.hidden) {
          filterPop.hidden = true
          return
        }
      }
      setActiveTool(toolBtn.dataset.tool)
      return
    }
    const toggleBtn = e.target.closest('[data-toggle]')
    if (toggleBtn) setToggle(toggleBtn.dataset.toggle, !isToggleOn(toggleBtn.dataset.toggle))
  })

  // ---- 第 15 步：选择分类过滤抽屉（长按选择按钮打开，右侧浮动） ----
  const FILTER_ITEMS = [
    { id: 'road', label: '道路', icon: ICONS.pen },
    { id: 'region', label: '区域', icon: ICONS.region },
    { id: 'rail', label: '铁路', icon: ICONS.rail },
    { id: 'poi', label: 'POI', icon: ICONS.poi },
    { id: 'text', label: '文字', icon: ICONS.text },
  ]
  const filterPop = document.createElement('div')
  filterPop.className = 'filter-pop'
  filterPop.setAttribute('data-filter-pop', '')
  filterPop.hidden = true
  // 纯 SVG 图标 chips、横向并列（无文字；长按选择按钮弹出）
  filterPop.innerHTML = FILTER_ITEMS.map((f) => {
    const on = selectionFilter[f.id]
    return (
      `<button type="button" class="filter-chip${on ? ' active' : ''}" data-filter="${f.id}" ` +
      `title="${f.label}：勾选后选择工具可选中该类" aria-label="${f.label}" aria-pressed="${on}">` +
      `${f.icon}</button>`
    )
  }).join('')
  document.body.appendChild(filterPop)

  const selBtn = bar.querySelector('[data-tool="select"]')
  let pressTimer = null
  let longPressedSelect = false
  if (selBtn) {
    selBtn.addEventListener('pointerdown', (e) => {
      clearTimeout(pressTimer)
      pressTimer = setTimeout(() => {
        longPressedSelect = true
        const r = selBtn.getBoundingClientRect()
        filterPop.style.left = `${r.right + 6}px`
        filterPop.style.top = `${r.top}px`
        filterPop.hidden = false
      }, 500)
    })
    selBtn.addEventListener('pointerup', () => {
      clearTimeout(pressTimer)
      setTimeout(() => {
        longPressedSelect = false
      }, 0) // 等 click 事件处理完再复位
    })
    selBtn.addEventListener('pointercancel', () => clearTimeout(pressTimer))
  }
  filterPop.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-filter]')
    if (chip) setSelectionFilter(chip.dataset.filter, !selectionFilter[chip.dataset.filter])
  })
  document.addEventListener('pointerdown', (e) => {
    if (filterPop.hidden) return
    if (!filterPop.contains(e.target) && selBtn && !selBtn.contains(e.target)) filterPop.hidden = true
  })
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !filterPop.hidden) filterPop.hidden = true
  })

  // ---- 第 20 步：工具抽屉（长按「区域」按钮打开：区域增添 / 区域删除） ----
  //     主按钮 = 区域绘制；抽屉里是区域增添（用当前预设快速划块）与区域删除（点击即删）。
  const drawerPop = document.createElement('div')
  drawerPop.className = 'filter-pop tool-drawer'
  drawerPop.setAttribute('data-tool-drawer', '')
  drawerPop.hidden = true
  drawerPop.innerHTML = DRAWER_TOOLS.map(
    (t) =>
      `<button type="button" class="filter-chip tool-chip" data-drawer-tool="${t.id}" ` +
      `title="${t.hint}" aria-label="${t.label}" aria-pressed="false">${ICONS[t.id] || ICONS.region}</button>`
  ).join('')
  document.body.appendChild(drawerPop)

  const regionBtn = bar.querySelector('[data-tool="region"]')
  let regionPressTimer = null
  let longPressedRegion = false
  const openDrawerFor = (btn) => {
    const r = btn.getBoundingClientRect()
    drawerPop.style.left = `${r.right + 6}px`
    drawerPop.style.top = `${r.top}px`
    drawerPop.hidden = false
    // 抽屉打开时高亮当前子工具
    drawerPop.querySelectorAll('[data-drawer-tool]').forEach((b) => {
      const on = b.dataset.drawerTool === activeTool
      b.classList.toggle('active', on)
      b.setAttribute('aria-pressed', String(on))
    })
  }
  const closeDrawer = () => {
    drawerPop.hidden = true
  }
  if (regionBtn) {
    regionBtn.addEventListener('pointerdown', () => {
      clearTimeout(regionPressTimer)
      regionPressTimer = setTimeout(() => {
        longPressedRegion = true
        openDrawerFor(regionBtn)
      }, 500)
    })
    regionBtn.addEventListener('pointerup', () => {
      clearTimeout(regionPressTimer)
      // 短按若抽屉已开 -> 关闭（与选择按钮一致）
      if (!drawerPop.hidden) {
        closeDrawer()
        longPressedRegion = true
      }
      setTimeout(() => {
        longPressedRegion = false
      }, 0)
    })
    regionBtn.addEventListener('pointercancel', () => clearTimeout(regionPressTimer))
  }
  drawerPop.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-drawer-tool]')
    if (!chip) return
    setActiveTool(chip.dataset.drawerTool)
    closeDrawer()
    updateStatus({ message: DRAWER_TOOLS.find((t) => t.id === chip.dataset.drawerTool)?.hint || '' })
  })
  document.addEventListener('pointerdown', (e) => {
    if (drawerPop.hidden) return
    if (!drawerPop.contains(e.target) && regionBtn && !regionBtn.contains(e.target)) closeDrawer()
  })
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !drawerPop.hidden) closeDrawer()
  })

  // 背景自定义颜色（input 实时预览，change 由 backgroundListeners 写 store）
  const bgColorInput = bar.querySelector('[data-bg-color]')
  if (bgColorInput) {
    bgColorInput.addEventListener('input', () => {
      setActiveBackground(bgColorInput.value)
      for (const fn of backgroundListeners) fn(bgColorInput.value)
    })
  }
}

export function getActiveTool() {
  return activeTool
}

/** 含抽屉子工具在内的当前工具（区域增添/删除时，主按钮仍高亮「区域」） */
export function getActiveDrawerTool() {
  return DRAWER_TOOLS.some((t) => t.id === activeTool) ? activeTool : null
}

/** 当前工具对应的主按钮 id（子工具归到其父工具按钮） */
function mainButtonToolFor(id) {
  for (const [main, subs] of Object.entries(DRAWER_BY_TOOL)) {
    if (subs.includes(id)) return main
  }
  return id
}

export function setActiveTool(id) {
  // 合法工具 = 主工具 + 抽屉子工具
  if (!TOOLS.some((t) => t.id === id) && !DRAWER_TOOLS.some((t) => t.id === id)) return
  if (id === activeTool) return
  activeTool = id
  const mainId = mainButtonToolFor(id)
  document.querySelectorAll('[data-tool]').forEach((btn) => {
    const on = btn.dataset.tool === mainId
    btn.classList.toggle('active', on)
    btn.setAttribute('aria-pressed', String(on))
    // 子工具激活时给主按钮加个小角标（提示"这个是抽屉里的子工具"）
    const badge = btn.querySelector('[data-sub-badge]')
    if (badge) badge.hidden = !(on && mainId !== id)
  })
  for (const fn of toolListeners) fn(id)
}
