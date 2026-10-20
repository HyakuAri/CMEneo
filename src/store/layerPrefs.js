/**
 * 图层分组偏好（第 19 步）：会话态 + localStorage 记忆
 *
 * 语义分界（勿混）：
 *   - **单对象** visible/locked 写进存档（地图数据的一部分，导出跟随）；
 *   - **组级** 显隐/折叠是**偏好**，只存 localStorage，不进存档
 *     （避免"换台机器打开发现一半图层不见了"这类数据惊吓）。
 *
 * 组键格式：`{kind}:{groupKey}`，例如 `road:primary`、`region:shopping`、`poi:transit`。
 */

const STORAGE_KEY = 'cities-map-editor:layer-prefs'

const state = {
  hiddenGroups: new Set(), // 组级隐藏
  lockedGroups: new Set(), // 组级锁定（组内对象视为不可编辑）
  collapsed: new Set(), // 折叠状态（默认全部折叠，这里存"已展开"更直观 -> 用 expanded）
  expanded: new Set(),
  roadNameOnlyCustom: true, // ★ 道路名称：只显示编辑过的名字（用户要求，默认开启）
  roadNameVisible: true, // 路名注记总开关
  landUseIcons: false, // 用地多边形内是否显示图标
  activeTab: 'layers', // 右栏当前标签
  /** ★ 当前"区域绘制预设"（基础色或特殊用地 id）。
   *  必须是持久化状态：它决定画出来的区域是什么颜色，也决定「区域增添」与哪些区域合并。
   *  之前它只存在 toolbar 的模块变量里（刷新即丢、且样式库点了也不同步），
   *  导致"点了学校还是画成陆地"、"该合并的没合并"这类问题。 */
  regionPreset: 'land',
}

const listeners = new Set()

/** 订阅偏好变化（返回取消订阅函数） */
export function onLayerPrefsChange(fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

function emit() {
  for (const fn of listeners) fn(state)
}

export function getLayerPrefs() {
  return state
}

export function isGroupHidden(kind, groupKey) {
  return state.hiddenGroups.has(`${kind}:${groupKey}`)
}

export function isGroupLocked(kind, groupKey) {
  return state.lockedGroups.has(`${kind}:${groupKey}`)
}

export function setGroupHidden(kind, groupKey, hidden) {
  const key = `${kind}:${groupKey}`
  if (hidden) state.hiddenGroups.add(key)
  else state.hiddenGroups.delete(key)
  emit()
}

export function setGroupLocked(kind, groupKey, locked) {
  const key = `${kind}:${groupKey}`
  if (locked) state.lockedGroups.add(key)
  else state.lockedGroups.delete(key)
  emit()
}

export function toggleGroupExpanded(groupId, expanded) {
  if (expanded) state.expanded.add(groupId)
  else state.expanded.delete(groupId)
  emit()
}

export function isGroupExpanded(groupId) {
  return state.expanded.has(groupId)
}

/** 偏好开关（路名过滤 / 路名显示 / 用地图标 / 当前标签） */
export function setPref(key, value) {
  if (!(key in state)) return
  if (state[key] === value) return
  state[key] = value
  emit()
}

export function togglePref(key) {
  if (!(key in state) || typeof state[key] !== 'boolean') return
  state[key] = !state[key]
  emit()
  return state[key]
}

/** 全部组级隐藏的集合（渲染层裁决可见性用，避免逐对象查询字符串拼接） */
export function hiddenGroupKeys() {
  return state.hiddenGroups
}

/** 从 localStorage 载入偏好（启动时调用一次） */
export function loadLayerPrefs() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return state
    const o = JSON.parse(raw)
    if (Array.isArray(o.hiddenGroups)) state.hiddenGroups = new Set(o.hiddenGroups)
    if (Array.isArray(o.lockedGroups)) state.lockedGroups = new Set(o.lockedGroups)
    if (Array.isArray(o.expanded)) state.expanded = new Set(o.expanded)
    if (typeof o.roadNameOnlyCustom === 'boolean') state.roadNameOnlyCustom = o.roadNameOnlyCustom
    if (typeof o.roadNameVisible === 'boolean') state.roadNameVisible = o.roadNameVisible
    if (typeof o.landUseIcons === 'boolean') state.landUseIcons = o.landUseIcons
    if (typeof o.activeTab === 'string') state.activeTab = o.activeTab
    if (typeof o.regionPreset === 'string' && o.regionPreset) state.regionPreset = o.regionPreset
  } catch {
    /* 忽略损坏的偏好 */
  }
  return state
}

/** 持久化偏好（变更时调用，节流由调用方决定） */
export function saveLayerPrefs() {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        hiddenGroups: [...state.hiddenGroups],
        lockedGroups: [...state.lockedGroups],
        expanded: [...state.expanded],
        roadNameOnlyCustom: state.roadNameOnlyCustom,
        roadNameVisible: state.roadNameVisible,
        landUseIcons: state.landUseIcons,
        activeTab: state.activeTab,
        regionPreset: state.regionPreset,
      })
    )
  } catch {
    /* 忽略写入失败（隐私模式等） */
  }
}

/** 测试用：重置到缺省 */
export function resetLayerPrefsForTest() {
  state.hiddenGroups = new Set()
  state.lockedGroups = new Set()
  state.expanded = new Set()
  state.roadNameOnlyCustom = true
  state.roadNameVisible = true
  state.landUseIcons = false
  state.activeTab = 'layers'
  state.regionPreset = 'land'
}
