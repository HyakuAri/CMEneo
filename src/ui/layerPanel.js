/**
 * 图层面板（第 19 步）
 *
 * 目标：地图有**上万个对象**时依然可用——所以**不平铺**。
 *   1. 自动归类：`models/layerGroups.js` 把对象按"用户能理解的类别"归成十几到几十组
 *      （道路按等级 / 区域按用地类型 / POI 按 8 组配色 / 铁路按预设 / 文字单组）；
 *   2. 默认全部折叠：只渲染组行（数量级恒定），点开某组才渲染成员；
 *   3. 成员列表**虚拟化**：固定行高 + 窗口渲染，每帧最多 ~40 行 DOM，
 *      总高度用占位元素撑起——所以哪怕一个组有一万条路，DOM 也只有几十行；
 *   4. 组级 显隐/锁定 = 会话偏好（`layerPrefs`，不进存档）；单对象 显隐/锁定 进存档；
 *      组级切换走 store 的**批量接口**（一次 emit），不是逐个 update。
 *   5. 搜索：命中时绕过虚拟化直接列出（上限 200 + 提示细化关键词）。
 *
 * 图标一律内嵌 SVG（项目约束：不使用 emoji）。
 */

import { buildLayerGroups, KIND_LABELS, KIND_ORDER, summarizeGroups } from '../models/layerGroups.js'
import {
  getLayerPrefs,
  isGroupHidden,
  isGroupLocked,
  setGroupHidden,
  setGroupLocked,
  setPref,
  isGroupExpanded,
  toggleGroupExpanded,
  onLayerPrefsChange,
  saveLayerPrefs,
} from '../store/layerPrefs.js'

/** 行高（与 CSS 保持一致；虚拟化按此计算窗口） */
const ROW_H = 26
/** 成员列表一次最多渲染的 DOM 行数（虚拟化窗口） */
const MAX_ROWS = 40
/** 搜索结果的硬上限 */
const SEARCH_LIMIT = 200
/** 面板一次最多显示的分组行数（防御极端数据；正常情况远小于此） */
const MAX_GROUPS = 80

// ---- 内嵌 SVG 图标（无 emoji） ----
const ICON = {
  eyeOn:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/></svg>',
  eyeOff:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3l18 18"/><path d="M10.6 5.1A10.9 10.9 0 0 1 12 5c6.4 0 10 7 10 7a17.6 17.6 0 0 1-3.2 4.1"/><path d="M6.6 6.6A17.6 17.6 0 0 0 2 12s3.6 7 10 7a10.9 10.9 0 0 0 4.4-.9"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>',
  lockOn:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>',
  lockOff:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.5-1.9"/></svg>',
  caret:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>',
  locate:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="7"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/></svg>',
  search:
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4.35-4.35"/></svg>',
}

const escapeHtml = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')

/** 面板运行期状态（会话内；折叠态与显隐偏好另存 layerPrefs） */
const st = {
  groups: [],
  byId: new Map(),
  query: '',
  /** 展开组的当前滚动窗口起点 */
  scrollTop: new Map(),
  store: null,
  camera: null,
  selectTool: null,
  onFocusObject: null,
  raf: 0,
  mounted: false,
}

const el = {
  root: null,
  body: null,
}

/** 初始化（main.js 调用一次） */
export function initLayerPanel({ store, camera, onFocusObject, selectTool, renderer } = {}) {
  el.root = document.querySelector('#layer-panel')
  if (!el.root) return { refresh() {} }
  st.store = store
  st.camera = camera
  st.renderer = renderer || null
  st.onFocusObject = onFocusObject || null
  st.selectTool = selectTool || null
  // 面板是单例 DOM：重挂载（测试/热重载）时清掉上一次的会话态，避免串味
  st.query = ''
  st.scrollTop = new Map()
  st.raf = 0

  el.root.innerHTML = `
    <div class="layer-head">
      <h3 class="panel-title">图层</h3>
      <span class="layer-count" data-layer-count></span>
    </div>
    <label class="layer-search">
      <span class="layer-search-icon">${ICON.search}</span>
      <input type="search" data-layer-search placeholder="按名称 / id 搜索对象" aria-label="搜索对象">
    </label>
    <label class="layer-pref" title="开启后，只有你改过名字的道路才会显示路名（未命名的路不显示）">
      <input type="checkbox" data-pref-roadname-only ${getLayerPrefs().roadNameOnlyCustom ? 'checked' : ''}>
      <span>路名只显示已命名的路</span>
    </label>
    <div class="layer-groups" data-layer-groups></div>`
  el.body = el.root.querySelector('[data-layer-groups]')

  el.root.addEventListener('input', (e) => {
    if (e.target.matches('[data-layer-search]')) {
      st.query = e.target.value.trim().toLowerCase()
      render()
    }
  })
  el.root.addEventListener('change', (e) => {
    if (e.target.matches('[data-pref-roadname-only]')) {
      setPref('roadNameOnlyCustom', e.target.checked)
    }
  })
  el.root.addEventListener('click', onClick)
  el.root.addEventListener('scroll', onScroll, true)

  onLayerPrefsChange(() => {
    saveLayerPrefs()
    render()
  })
  st.mounted = true
  refreshLayerPanel()
  return { refresh: refreshLayerPanel }
}

/** 数据变化后刷新（rAF 合并；由 main.js 的 store 订阅与 refreshStyleUI 调用） */
export function refreshLayerPanel() {
  if (!st.mounted) return
  if (st.raf) return
  const run = () => {
    st.raf = 0
    buildGroups()
    render()
  }
  if (typeof requestAnimationFrame === 'undefined') run()
  else st.raf = requestAnimationFrame(run)
}

function buildGroups() {
  const map = st.store ? st.store.getMap() : null
  st.groups = map ? buildLayerGroups(map) : []
  st.byId = new Map()
  for (const g of st.groups) {
    const list = st.store ? listOf(g.kind) : []
    // id -> 对象映射（一次构建；虚拟化窗口与搜索都靠它 O(1) 取对象，避免逐行 find 的 O(N²)）
    const map2 = new Map()
    for (const o of list) map2.set(o.id, o)
    st.byId.set(g.id, { ...g, objects: list, byId: map2 })
  }
}

function listOf(kind) {
  const m = st.store.getMap()
  switch (kind) {
    case 'road':
      return m.roads
    case 'region':
      return m.regions
    case 'rail':
      return m.rails
    case 'poi':
      return m.pois
    case 'text':
      return m.texts
    default:
      return []
  }
}

/** 对象行显示名（缺省给 id 友好化，避免空白行） */
function displayName(obj, kind) {
  if (kind === 'poi') return obj.label || '未命名标记'
  if (kind === 'text') return obj.text || '空文字'
  if (obj.name) return obj.name
  const n = /_(\d+)$/.exec(obj.id || '')
  const tail = n ? n[1] : obj.id
  const kindLabel = { road: '道路', region: '区域', rail: '铁路' }[kind] || ''
  return `${kindLabel} ${tail}`
}

/** 命中搜索（名称 / id / 文本） */
function matches(obj, kind, q) {
  if (!q) return true
  if ((obj.id || '').toLowerCase().includes(q)) return true
  const name = kind === 'poi' ? obj.label : kind === 'text' ? obj.text : obj.name
  return !!name && String(name).toLowerCase().includes(q)
}

function onClick(e) {
  const row = e.target.closest('[data-layer-obj]')
  if (row) {
    focusObject(row.dataset.layerKind, row.dataset.layerObj)
    return
  }
  // 注意：data-group-vis -> dataset.groupVis（连字符转驼峰；写成 dataset.groupVis 才对）
  const vis = e.target.closest('[data-group-vis]')
  if (vis) {
    const g = st.byId.get(vis.dataset.groupVis)
    if (g) toggleGroupVisible(g)
    return
  }
  const lock = e.target.closest('[data-group-lock]')
  if (lock) {
    const g = st.byId.get(lock.dataset.groupLock)
    if (g) setGroupLocked(g.kind, g.cat, !isGroupLocked(g.kind, g.cat))
    return
  }
  const expand = e.target.closest('[data-group-toggle]')
  if (expand) {
    const id = expand.dataset.groupToggle
    toggleGroupExpanded(id, !isGroupExpanded(id))
  }
}

function onScroll(e) {
  const list = e.target.closest('[data-layer-list]')
  if (!list) return
  const groupId = list.dataset.layerList
  st.scrollTop.set(groupId, list.scrollTop)
  renderWindow(groupId)
}

/** 组级显隐 = 会话偏好（layerPrefs）：**不写地图数据**——
 *  组隐藏后对象仍在、仍可搜索与飞入，只是不渲染/不可命中，
 *  避免"切一下组就把存档里的 visible 全改了"。单对象显隐才进存档。 */
function toggleGroupVisible(g) {
  const nextHidden = !isGroupHidden(g.kind, g.cat)
  setGroupHidden(g.kind, g.cat, nextHidden)
  st.renderer?.applyCulling()
  if (st.selectTool) st.selectTool.refreshAfterVisibilityChange?.()
}

/** 对象行点击：相机飞入 + 选中（只读，不改数据） */
function focusObject(kind, id) {
  if (st.onFocusObject) {
    st.onFocusObject(kind, id)
    return
  }
  const list = listOf(kind)
  const obj = list.find((o) => o.id === id)
  if (obj && st.camera && st.selectTool?.selectObjects) {
    st.selectTool.selectObjects(kind === 'road' ? [obj] : [], kind === 'poi' ? [obj] : [], kind === 'region' ? [obj] : [], kind === 'rail' ? [obj] : [])
  }
}

function render() {
  if (!el.body) return
  const q = st.query
  const prefs = getLayerPrefs()
  const summary = summarizeGroups(st.groups, isGroupHidden)
  const countEl = el.root.querySelector('[data-layer-count]')
  if (countEl) {
    countEl.textContent = `${summary.total} 个对象 · ${summary.groups} 组`
  }

  if (q) {
    renderSearch(q)
    return
  }

  // 正常模式：按类型分组渲染组行（默认折叠）
  const byKind = new Map()
  for (const g of st.groups) {
    if (!byKind.has(g.kind)) byKind.set(g.kind, [])
    byKind.get(g.kind).push(g)
  }
  const parts = []
  let groupRows = 0
  for (const kind of KIND_ORDER) {
    const list = byKind.get(kind)
    if (!list || !list.length) continue
    parts.push(`<div class="layer-kind-label">${KIND_LABELS[kind]}</div>`)
    for (const g of list) {
      if (groupRows++ >= MAX_GROUPS) break
      parts.push(groupRowHtml(g))
      if (isGroupExpanded(g.id)) parts.push(listHtml(g))
    }
  }
  if (!parts.length) {
    parts.push('<p class="panel-hint">还没有任何对象：用左侧工具开始绘制</p>')
  }
  el.body.innerHTML = parts.join('')
  void prefs
  // 展开组恢复滚动位置
  for (const g of st.groups) {
    if (!isGroupExpanded(g.id)) continue
    const list = el.body.querySelector(`[data-layer-list="${cssEscape(g.id)}"]`)
    if (list) {
      const top = st.scrollTop.get(g.id) || 0
      list.scrollTop = top
      renderWindow(g.id)
    }
  }
}

function groupRowHtml(g) {
  const hidden = isGroupHidden(g.kind, g.cat)
  const locked = isGroupLocked(g.kind, g.cat)
  const expanded = isGroupExpanded(g.id)
  return (
    `<div class="layer-group${hidden ? ' is-off' : ''}" data-layer-group="${cssEscape(g.id)}" data-layer-group-kind="${g.kind}">` +
    `<button type="button" class="layer-caret${expanded ? ' open' : ''}" data-group-toggle="${cssEscape(g.id)}" ` +
    `aria-expanded="${expanded}" title="${expanded ? '收起' : '展开'}" aria-label="${expanded ? '收起' : '展开'}">${ICON.caret}</button>` +
    `<span class="layer-swatch" style="background:${g.color}"></span>` +
    `<button type="button" class="layer-group-name" data-group-toggle="${cssEscape(g.id)}" title="展开/收起该分组">${escapeHtml(g.label)}</button>` +
    `<span class="layer-group-count">${g.ids.length}</span>` +
    `<button type="button" class="layer-icon-btn" data-group-vis="${cssEscape(g.id)}" ` +
    `title="${hidden ? '显示该组' : '隐藏该组'}" aria-label="${hidden ? '显示该组' : '隐藏该组'}" aria-pressed="${!hidden}">` +
    `${hidden ? ICON.eyeOff : ICON.eyeOn}</button>` +
    `<button type="button" class="layer-icon-btn${locked ? ' active' : ''}" data-group-lock="${cssEscape(g.id)}" ` +
    `title="${locked ? '解锁该组' : '锁定该组'}" aria-label="${locked ? '解锁该组' : '锁定该组'}" aria-pressed="${locked}">` +
    `${locked ? ICON.lockOn : ICON.lockOff}</button>` +
    `</div>`
  )
}

/** 展开组的成员列表容器（虚拟化：占位撑高 + 绝对定位窗口行） */
function listHtml(g) {
  const total = g.ids.length
  return (
    `<div class="layer-list-wrap"${isGroupHidden(g.kind, g.cat) ? ' hidden' : ''}>` +
    `<div class="layer-list" data-layer-list="${cssEscape(g.id)}" data-layer-kind="${g.kind}">` +
    `<div class="layer-list-inner" style="height:${total * ROW_H}px" data-layer-inner="${cssEscape(g.id)}"></div>` +
    `</div></div>`
  )
}

/** 重渲染某组的可视窗口（滚动/展开时调用；每次最多 MAX_ROWS 行 DOM） */
function renderWindow(groupKey) {
  const list = el.body.querySelector(`[data-layer-list="${cssEscape(groupKey)}"]`)
  if (!list) return
  const inner = list.querySelector('[data-layer-inner]')
  const g = st.byId.get(groupKey)
  if (!inner || !g) return
  const total = g.ids.length
  const start = Math.max(0, Math.floor(list.scrollTop / ROW_H) - 4)
  const end = Math.min(total, start + MAX_ROWS)
  const rows = []
  for (let i = start; i < end; i++) {
    const obj = g.byId.get(g.ids[i])
    if (!obj) continue
    const hidden = obj.visible === false
    const locked = obj.locked === true
    rows.push(
      `<div class="layer-obj${hidden ? ' is-off' : ''}" data-layer-obj="${escapeHtml(obj.id)}" data-layer-kind="${g.kind}" ` +
        `style="top:${i * ROW_H}px" title="${escapeHtml(obj.id)}">` +
        `<span class="layer-obj-name">${escapeHtml(displayName(obj, g.kind))}</span>` +
        (locked ? `<span class="layer-obj-badge">已锁</span>` : '') +
        `</div>`
    )
  }
  inner.innerHTML = rows.join('')
}

/** 搜索模式：绕过虚拟化直接列出（上限 SEARCH_LIMIT） */
function renderSearch(q) {
  const hits = collectSearchHits(q)
  if (!hits.length) {
    el.body.innerHTML = '<p class="panel-hint">没有匹配的对象</p>'
    return
  }
  const rows = hits
    .map(
      (h) =>
        `<div class="layer-obj is-flat" data-layer-obj="${escapeHtml(h.id)}" data-layer-kind="${h.kind}" ` +
        `title="${escapeHtml(h.id)}">` +
        `<span class="layer-obj-kind">${KIND_LABELS[h.kind]}</span>` +
        `<span class="layer-obj-name">${escapeHtml(displayName(h.obj, h.kind))}</span>` +
        `</div>`
    )
    .join('')
  el.body.innerHTML =
    `<div class="layer-search-hint">找到 ${hits.length}${hits.length >= SEARCH_LIMIT ? '+' : ''} 个（点击飞入）</div>` +
    `<div class="layer-search-list">${rows}</div>` +
    (hits.length >= SEARCH_LIMIT ? '<p class="panel-hint">结果过多，请细化关键词</p>' : '')
}

/** 搜索命中收集（用组内 id->对象映射 O(1) 取对象，不用逐行 find） */
function collectSearchHits(q) {
  const hits = []
  for (const g of st.groups) {
    const entry = st.byId.get(g.id)
    const byId = entry && entry.byId
    for (const id of g.ids) {
      const obj = byId ? byId.get(id) : null
      if (!obj || !matches(obj, g.kind, q)) continue
      hits.push({ kind: g.kind, id, obj, group: g })
      if (hits.length >= SEARCH_LIMIT) return hits
    }
  }
  return hits
}

/** CSS.escape 兜底（node 测试环境无 CSS） */
function cssEscape(s) {
  return String(s).replace(/"/g, '\\"')
}

export { ROW_H, MAX_ROWS, SEARCH_LIMIT }
