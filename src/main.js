/**
 * 应用入口（第 4 步调整：编辑优先于完整渲染）
 *
 * 装配：相机/网格/fabric 画布 + 道路单线渲染层
 *      + 钢笔/选择工具 + 状态容器 + JSON 持久化 + 菜单/缩放控件
 * 完整双层轮廓渲染引擎在编辑闭环跑通后实施。
 */
import './style.css'
import { Camera, BASE_SCALE } from './core/Camera.js'
import { GridRenderer } from './core/GridRenderer.js'
import { Renderer } from './core/Renderer.js'
import { CameraControls } from './core/CameraControls.js'
import { RoadRenderer } from './core/RoadRenderer.js'
import { RegionRenderer } from './core/RegionRenderer.js'
import { RailRenderer } from './core/RailRenderer.js'
import { PoiRenderer } from './core/PoiRenderer.js'
import { PenTool } from './tools/PenTool.js'
import { SelectTool } from './tools/SelectTool.js'
import { RegionTool } from './tools/RegionTool.js'
import { RailTool } from './tools/RailTool.js'
import { PoiTool } from './tools/PoiTool.js'
import { MapStore } from './store/mapStore.js'
import {
  loadDraft,
  saveDraft,
  clearDraft,
  downloadMap,
  openMapFile,
} from './store/persistence.js'
import { initMenuBar } from './ui/menubar.js'
import { initScaleBar } from './ui/scalebar.js'
import { BasemapLayer } from './core/BasemapLayer.js'
import {
  buildExportScene,
  exportPng,
  downloadDataUrl,
  downloadText,
  MAX_EXPORT_PX,
} from './core/exportScene.js'
import { downloadGeoJSON } from './store/geoExport.js'
import { resolveExportPlan, describeExportPlan } from './core/exportPlan.js'
import { openExportDialog } from './ui/exportDialog.js'
import {
  initBasemapDialog,
  openUpload,
  openManage,
  openCalib,
} from './ui/basemapDialog.js'
import { openUnitDialog } from './ui/unitDialog.js'
import {
  initToolbar,
  onToolChange,
  onToggleChange,
  syncToggleUi,
  getActiveTool,
  setActiveTool,
  getActiveStyleId,
  setActiveStyleId,
  getActiveRegionType,
  setActiveRegionType,
  onRegionTypeChange,
  getActiveRailPresetId,
  setActiveRailPresetId,
  onRailPresetChange,
  getActivePoiIconId,
  setActivePoiIconId,
  setActiveBackground,
  onBackgroundSelect,
  onEditAction,
  setEditState,
} from './ui/toolbar.js'
import { initStatusBar, updateStatus } from './ui/statusbar.js'
import { initZoomControl } from './ui/zoom-control.js'
import { initPropertyPanel } from './ui/propertyPanel.js'
import { initStylePanel, refreshStylePanel } from './ui/stylePanel.js'
import { initPanelTabs } from './ui/panelTabs.js'
import { initLayerPanel, refreshLayerPanel } from './ui/layerPanel.js'
import { LabelRenderer } from './core/LabelRenderer.js'
import { TextTool } from './tools/TextTool.js'
import { computeRoadLabelPlacements, layoutTextAnnotations } from './core/labelLayout.js'
import { loadLayerPrefs, saveLayerPrefs, getLayerPrefs, setPref, onLayerPrefsChange } from './store/layerPrefs.js'
import {
  hasClipboard,
  hasSelection,
  copySelection,
  pasteClipboard,
} from './store/clipboard.js'
import { ROAD_PRESET_ORDER } from './models/roadPresets.js'
import { getStyleById, createCustomStyle } from './models/roadStyles.js'
import { getRegionType, getRegionTypeZ } from './models/regionPresets.js'
import { getRegionPreset, REGION_PRESETS, REGION_PRESET_ORDER, BASE_PRESET_ORDER, LAND_USE_PRESET_ORDER } from './models/landUsePresets.js'
import { getRailPreset, describeRailPreset } from './models/railPresets.js'
import { getPoiIcon, getPoiIconColor, parsePoiSvg } from './models/poiPresets.js'
import { nodeCount, computeBounds } from './models/nodes.js'
import { isHexColor } from './models/scaleUtils.js'

initToolbar()
initStatusBar()
// 图层/注记偏好（localStorage）：路名过滤开关、组级显隐、当前标签等（不进存档）
loadLayerPrefs()
// 开关按钮初始外观跟随偏好（静默：不触发监听，避免在回调注册前触发）
syncToggleUi('roadname', getLayerPrefs().roadNameVisible !== false)
syncToggleUi('grid', true)

// ---- 样式应用（核心：一切都是样式说话） ----
let styleTargets = null // { kind:'roads', ids } | { kind:'segs', segs:[{roadId,segIndex}] } | null

/** 微调：应用样式到道路（属性面板入口，用户确认：属性内可微调节点自定义覆盖，
 *  保留已有节点/线段级覆盖，不清除） */
function applyStyleToRoad(road, style) {
  if (!road) return
  store.updateRoad(road.id, {
    preset: style.preset,
    styleId: style.id,
    width: style.width,
    fill: style.fill,
    stroke: style.stroke,
  })
}

/** 微调：应用样式到段起点节点（段级：fill/stroke/width/styleId/preset 覆盖）。
 *  不改动道路级 preset/styleId——"显示按局部实际值"：其余无覆盖段仍按道路级样式
 *  显示与渲染（否则 styleId 变了而颜色没变，导致"点主路段显示次级"的错乱）。
 *  preset 供渲染段排序使用（段实际等级，次级段在主路段下方）。 */
function applyStyleToSegment(road, segIndex, style) {
  if (!road) return
  const n = nodeCount(road.points)
  const ni = road.closed && segIndex === n - 1 ? n - 1 : segIndex
  if (!Array.isArray(road.nodeStyles)) road.nodeStyles = []
  while (road.nodeStyles.length < n) road.nodeStyles.push(null)
  road.nodeStyles[ni] = { fill: style.fill, stroke: style.stroke, width: style.width, styleId: style.id, preset: style.preset }
  store.updateRoad(road.id, { nodeStyles: [...road.nodeStyles] })
}

/** 微调：应用样式到节点（同上） */
function applyStyleToNode(road, nodeIndex, style) {
  if (!road) return
  const n = nodeCount(road.points)
  if (!Array.isArray(road.nodeStyles)) road.nodeStyles = []
  while (road.nodeStyles.length < n) road.nodeStyles.push(null)
  road.nodeStyles[nodeIndex] = { fill: style.fill, stroke: style.stroke, width: style.width, styleId: style.id, preset: style.preset }
  store.updateRoad(road.id, { nodeStyles: [...road.nodeStyles] })
}

/** 全覆盖（仅左侧工具栏样式按钮/新建样式，用户确认）：整条路统一为新样式——
 *  覆盖道路级全部字段（含此前自定义宽度）+ 清空该道路全部旧的节点/线段级覆盖 */
function applyStyleFull(road, style) {
  if (!road) return
  store.updateRoad(road.id, {
    preset: style.preset,
    styleId: style.id,
    width: style.width,
    fill: style.fill,
    stroke: style.stroke,
    nodeStyles: [],
  })
}

/** 把样式应用到当前选择（属性面板微调入口：道路级/线段级/节点级/多选），返回应用数量 */
function applyStyleToSelection(style) {
  let count = 0
  if (styleTargets?.kind === 'roads') {
    for (const rid of styleTargets.ids) {
      applyStyleToRoad(store.getRoad(rid), style)
      count++
    }
  } else if (styleTargets?.kind === 'segs') {
    for (const s of styleTargets.segs) {
      applyStyleToSegment(store.getRoad(s.roadId), s.segIndex, style)
      count++
    }
  } else if (selectTool?.selectedId) {
    // selectedId 即道路选择（区域/铁路走独立的 regionSel/railSel 状态，互斥）
    if (selectTool.nodeIndex != null) {
      applyStyleToNode(store.getRoad(selectTool.selectedId), selectTool.nodeIndex, style)
    } else if (selectTool.segmentIndex != null) {
      applyStyleToSegment(store.getRoad(selectTool.selectedId), selectTool.segmentIndex, style)
    } else {
      applyStyleToRoad(store.getRoad(selectTool.selectedId), style)
    }
    count = 1
  }
  return count
}

/** 全覆盖应用到当前选择（样式库整路应用/新建样式入口）：范围覆盖到每条路整体，返回应用数量 */
function applyStyleFullToSelection(style) {
  const roadIds = new Set()
  if (styleTargets?.kind === 'roads') {
    for (const rid of styleTargets.ids) roadIds.add(rid)
  } else if (styleTargets?.kind === 'segs') {
    for (const s of styleTargets.segs) roadIds.add(s.roadId)
  } else if (selectTool?.selectedId) {
    roadIds.add(selectTool.selectedId)
  }
  for (const rid of roadIds) applyStyleFull(store.getRoad(rid), style)
  return roadIds.size
}

/** 创建自定义样式（样式库「+」）：入库 + 刷新样式库 + 全覆盖应用到当前选择 */
function createAndApplyStyle(data) {
  const style = createCustomStyle(data)
  store.addStyle(style)
  refreshStyleUI()
  const count = applyStyleFullToSelection(style)
  updateStatus({ message: `已创建样式 ${style.name}${count ? ` 并全覆盖应用（${count} 条道路）` : ''}` })
}

/** 统一刷新样式库（载入/新建/创建/删除后调用；左栏样式按钮已随第 13 步移除） */
function refreshStyleUI() {
  refreshStylePanel()
  refreshLayerPanel()
}

// ★ 数据容器：先于所有 UI 面板初始化（样式/背景回调即时读取 store，避免 TDZ） ----
const store = new MapStore()

/**
 * 取当前选择工具实例（**TDZ 安全**）。
 *
 * `initStylePanel()` 在模块初始化阶段就会同步渲染一次卡片，那时 `selectTool` 还没构造；
 * 直接写 `selectTool?.x` 会抛 TDZ ReferenceError（`?.` 不防 TDZ），整个应用白屏。
 * 这里统一兜住：未构造/异常一律当作"当前无选择"。
 */
function currentSelection() {
  try {
    return selectTool
  } catch {
    return undefined
  }
}

/** 区域预设应用（属性面板类型切换 / 样式库区域卡片共用）：
 *  换预设色 + 重写 region.z 与全部节点 z（类型级共享 Z，第 19 步起支持特殊用地预设）。 */
function applyRegionTypeToRegion(region, presetId) {
  const spec = getRegionPreset(presetId)
  const pts = [...region.points]
  for (let k = 2; k < pts.length; k += 7) pts[k] = spec.z
  store.updateRegion(region.id, {
    preset: spec.id,
    type: spec.baseType,
    fill: spec.fill,
    stroke: spec.stroke,
    z: spec.z,
    points: pts,
  })
  updateStatus({ message: `区域类型 → ${spec.label}（Z=${spec.z}）` })
}

const propertyPanel = initPropertyPanel({
  getStyles: () => store.getMap().styles || [],
  getRoads: () => store.getMap().roads,
  onRoadStyleChange: (id, patch) => {
    store.beginTransaction()
    try {
      const targets = styleTargets?.kind === 'roads' ? styleTargets.ids : [id]
      for (const rid of targets) {
        const r = store?.getRoad(rid)
        if (r) store.updateRoad(rid, patch)
      }
      updateStatus({ message: `已更新宽度（${targets.length} 项）` })
    } finally {
      store.commitTransaction()
    }
  },
  onNodeStyleChange: (id, nodeIndex, patch) => {
    store.beginTransaction()
    try {
      const applyOne = (rid, ni) => {
        const r = store?.getRoad(rid)
        if (!r) return
        if (!Array.isArray(r.nodeStyles)) r.nodeStyles = []
        while (r.nodeStyles.length < nodeCount(r.points)) r.nodeStyles.push(null)
        // 宽度单独调整时保留样式填充/描边覆盖；null = 恢复道路级
        r.nodeStyles[ni] = patch == null ? null : { ...(r.nodeStyles[ni] || {}), ...patch }
        store.updateRoad(rid, { nodeStyles: [...r.nodeStyles] })
      }
      if (styleTargets?.kind === 'segs') {
        for (const s of styleTargets.segs) {
          const r = store?.getRoad(s.roadId)
          if (!r) continue
          const n = nodeCount(r.points)
          const ni = r.closed && s.segIndex === n - 1 ? n - 1 : s.segIndex
          applyOne(s.roadId, ni)
        }
        updateStatus({ message: `已更新 ${styleTargets.segs.length} 段线段宽度` })
      } else {
        applyOne(id, nodeIndex)
        updateStatus({ message: patch ? `已更新节点 ${nodeIndex + 1} 宽度` : `节点 ${nodeIndex + 1} 已恢复道路级样式` })
      }
    } finally {
      store.commitTransaction()
    }
  },
  // 名称修改（第 19 步：道路/区域/铁路统一入口）：进撤销事务，改名后路名注记立即重算
  onObjectName: (kind, id, name) => {
    store.beginTransaction()
    try {
      const clean = name && name.trim() ? name.trim() : undefined
      if (kind === 'road') store.updateRoad(id, { name: clean })
      else if (kind === 'region') store.updateRegion(id, { name: clean })
      else if (kind === 'rail') store.updateRail(id, { name: clean })
      syncLabels()
      updateStatus({ message: clean ? `已命名为「${clean}」` : '已清除名称（该对象不再显示路名）' })
    } finally {
      store.commitTransaction()
    }
  },
  // 文字注记属性修改（第 19 步）：文本/字号/颜色/描边/旋转/对齐
  onTextChange: (id, patch) => {
    store.beginTransaction()
    try {
      store.updateText(id, patch)
      syncLabels()
      updateStatus({ message: '已更新文字注记' })
    } finally {
      store.commitTransaction()
    }
  },
  // 区域属性修改：类型切换 = 换预设色 + 重写节点 z（类型级共享）；填充/透明度直接改
  onRegionChange: (id, patch) => {
    store.beginTransaction()
    try {
      const r = store?.getRegion(id)
      if (!r) return
      // 用地/类型切换统一走预设（第 19 步：支持特殊用地；patch.type 为旧字段兼容）
      const presetId = patch.preset || patch.type
      if (presetId && presetId !== (r.preset ?? r.type)) {
        applyRegionTypeToRegion(r, presetId)
      } else {
        const { preset, type, ...rest } = patch
        void preset
        void type
        store.updateRegion(id, rest)
        updateStatus({ message: '已更新区域属性' })
      }
    } finally {
      store.commitTransaction()
    }
  },
  // 铁路属性修改：样式切换 = 换预设（线宽/线色/描边/虚线）；宽度/虚线直接改
  onRailChange: (id, patch) => {
    store.beginTransaction()
    try {
      const r = store?.getRail(id)
      if (!r) return
      if (patch.preset && patch.preset !== r.preset) {
        const p = getRailPreset(patch.preset)
        store.updateRail(id, { preset: p.id, width: p.width, fill: p.fill, stroke: p.stroke, dashed: p.dashed })
        updateStatus({ message: `铁路样式 → ${p.label}（${describeRailPreset(patch.preset)}）` })
      } else {
        store.updateRail(id, patch)
        updateStatus({ message: '已更新铁路属性' })
      }
    } finally {
      store.commitTransaction()
    }
  },
  // POI 属性修改：名称/颜色；图标经样式库切换（此处兼容保留）；
  // 多选 POI 时颜色批量应用（名称仅单选）
  onPoiChange: (id, patch) => {
    store.beginTransaction()
    try {
      const targets =
        selectTool?.multiPois && selectTool.multiPois.size > 1 && !patch.label
          ? [...selectTool.multiPois]
          : [id]
      for (const pid of targets) {
        const p = store?.getPoi(pid)
        if (!p) continue
        const pp = { ...patch }
        if (pp.icon && pp.icon !== p.icon) {
          if (p.color === getPoiIconColor(p.icon)) pp.color = getPoiIconColor(pp.icon)
          updateStatus({ message: `POI 图标 → ${poiIconDisplayName(pp.icon)}` })
        }
        store.updatePoi(pid, pp)
      }
      if (patch.icon) {
        refreshStyleCards() // 选中 POI 的图标变了 -> 卡片高亮同步
      }
      syncPropertyPanel() // 图标/颜色即时刷新
    } finally {
      store.commitTransaction()
    }
  },
  // 底图属性修改（旋转/透明度/可见；调整大小走 onResizeModeChange）
  onBasemapChange: (id, patch) => {
    store.beginTransaction()
    try {
      store.updateBasemap(id, patch)
      syncPropertyPanel()
    } finally {
      store.commitTransaction()
    }
  },
  // 已保存底图列表中的删除
  onBasemapDelete: (id) => {
    store.beginTransaction()
    try {
      store.removeBasemap(id)
      basemapLayer.select(null)
      syncPropertyPanel()
      updateStatus({ message: '已删除底图' })
    } finally {
      store.commitTransaction()
    }
  },
  // 调整大小开关：开启必须警告（比例尺将失效），取消返回 false 保持关闭
  onResizeModeChange: (on) => {
    if (on && !window.confirm('开启调整大小会改变底图尺寸，导致与最初测得比例尺不一致（比例尺失效）。确定继续？')) {
      updateStatus({ message: '已取消开启调整大小（底图比例尺保持不变）' })
      return false
    }
    basemapLayer.setResizeMode(on)
    syncPropertyPanel() // 面板即时显示开启状态 + 警告提示
    updateStatus({
      message: on ? '底图调整大小已开启（原比例尺不再可靠）' : '底图调整大小已关闭',
    })
    return true
  },
})

// 样式库卡片面板（用户确认：属性"应用样式"单独出来，卡片一行 5 个，可增添；
// 第 9 部分扩展：铁路/地铁/航线也入样式库，分类「道路」「铁路」展示；
// 第 11 步扩展：POI 水滴卡片 + 自定义 SVG 图标导入）
// ★ 当前选中 POI 图标存模块级变量（initStylePanel 会同步渲染卡片并读取——
//   不能直接引用后声明的 selectTool，否则 TDZ 崩溃）；由 onSelect 回调运行时同步。
let selectedPoiIcon = null
function updateSelectedPoiIcon() {
  // 多选 POI：全部同图标才高亮，否则不高亮
  if (selectTool?.multiPois && selectTool.multiPois.size > 1) {
    const icons = new Set()
    for (const id of selectTool.multiPois) {
      const p = store.getPoi(id)
      if (p) icons.add(p.icon)
    }
    selectedPoiIcon = icons.size === 1 ? [...icons][0] : null
    return
  }
  selectedPoiIcon = selectTool?.poiSel?.id ? store.getPoi(selectTool.poiSel.id)?.icon ?? null : null
}

/** 选择变化 -> 样式库卡片高亮刷新（选择优先；无选择回落绘制预设） */
function refreshStyleCards() {
  updateSelectedPoiIcon()
  stylePanel?.refresh?.()
}
const stylePanel = initStylePanel({
  getStyles: () => store.getMap().styles || [],
  getPoiIcons: () => store.getMap().poiIcons || [],
  // 当前选中 POI 的图标（样式库卡片高亮用；无选择返回 null）
  getSelectedPoiIcon: () => selectedPoiIcon,
  // 绘制预设（无选择时卡片高亮的回落值）
  getActiveStyleId: () => getActiveStyleId(),
  getActiveRegionType: () => getActiveRegionType(),
  getActiveRailPresetId: () => getActiveRailPresetId(),
  getActivePoiIconId: () => getActivePoiIconId(),
  // ★ 选择优先（用户反馈："右边样式里面的卡片无法高亮展示选择内容，包括道路在内"）：
  //   各类别当前**选中对象**的样式 id；没有该类别选择时返回 null（卡片回落绘制预设）。
  //   以前道路卡片只看 `getActiveStyleId()`（绘制样式），选中一条路卡片不动；
  //   铁路/区域卡片的高亮还因为 onSelect 里的 setActiveXxx 从不复位而**粘滞**。
  getSelectedCardIds: () => {
    const sel = currentSelection()
    const roadId = sel?.selectedId ?? null
    const road = roadId ? store.getRoad(roadId) : null
    const mSel = styleTargets
    const roadFromMulti =
      !road && mSel && mSel.kind === 'roads' && mSel.ids.length ? store.getRoad(mSel.ids[0]) : null
    const rail = sel?.railSel?.id ? store.getRail(sel.railSel.id) : null
    const region = sel?.regionSel?.id ? store.getRegion(sel.regionSel.id) : null
    const eff = road || roadFromMulti
    return {
      // 道路卡片：styleId 优先（自定义样式），否则用预设 id（内置样式 id = `preset:<preset>`）
      road: eff ? eff.styleId || (eff.preset ? `preset:${eff.preset}` : null) : null,
      rail: rail ? rail.preset ?? null : null,
      // ★ 区域必须用 preset（不是 type）：特殊用地 type 被归到基础类型 'land'，
      //   用 type 会让"学校"区域选中时高亮到"陆地"卡片。
      region: region ? region.preset ?? region.type ?? null : null,
      poi: null,
    }
  },
  // 道路卡片：**无论有没有选择，都把该样式设为"当前绘制样式"**（用户要求：画出来的就是选中的）；
  // 若当前有道路/线段/节点选择，同时把样式应用到该选择。
  onApplyStyle: (styleId) => {
    const style = getStyleById(styleId, store.getMap().styles || [])
    setActiveStyleId(style.id) // ★ 先固化绘制样式
    store.beginTransaction()
    try {
      const sel = currentSelection()
      const st = styleTargets
      const micro = (st?.kind === 'segs') || (sel?.selectedId && (sel.nodeIndex != null || sel.segmentIndex != null))
      const full = !micro && (st?.kind === 'roads' || sel?.selectedId)
      if (micro) {
        const count = applyStyleToSelection(style)
        syncPropertyPanel() // 段/节点级应用后面板即时刷新（显示新样式）
        updateStatus({ message: `已微调应用样式 ${style.name}（${count} 项）；后续绘制也用该样式` })
      } else if (full) {
        const count = applyStyleFullToSelection(style)
        syncPropertyPanel()
        updateStatus({ message: `已全覆盖样式 ${style.name}（${count} 条道路）；后续绘制也用该样式` })
      } else {
        updateStatus({ message: `当前绘制样式 → ${style.name}（无选择；选中道路/线段/节点后点击卡片即可应用）` })
      }
    } finally {
      store.commitTransaction()
    }
  },
  onCreateStyle: createAndApplyStyle,
  onDeleteStyle: (id) => {
    store.beginTransaction()
    try {
      store.removeStyle(id)
      refreshStyleUI()
      updateStatus({ message: '已删除样式' })
    } finally {
      store.commitTransaction()
    }
  },
  // 铁路卡片：有铁路选择 -> 应用该铁路样式；无选择 -> 设为铁路绘制样式
  onApplyRailStyle: (presetId) => {
    applyRailStyleFromLibrary(presetId)
  },
  // 区域卡片（基础类型 + 特殊用地合并成一个「区域」分类）：
  //   ① **无论有没有选择，都把该预设设为"当前绘制预设"**（用户要求：画出来的必须是选中的那个）；
  //   ② 若当前有区域选择，同时把预设应用到该区域（换色 + 类型级 z）。
  onApplyRegionType: (presetId) => {
    setActiveRegionType(presetId) // ★ 先固化绘制预设（"画出来的就是选中的"）
    const spec = getRegionPreset(presetId)
    const sel = currentSelection()
    if (sel?.regionSel?.id) {
      const region = store.getRegion(sel.regionSel.id)
      if (region) {
        store.beginTransaction()
        try {
          applyRegionTypeToRegion(region, presetId)
          syncPropertyPanel()
        } finally {
          store.commitTransaction()
        }
        refreshStylePanel()
        updateStatus({ message: `区域 → ${spec.label}；后续绘制也用该预设` })
        return
      }
    }
    refreshStylePanel() // 高亮跟随新预设
    updateStatus({ message: `区域绘制预设 → ${spec.label}（画出来的区域就是它）` })
  },
  // POI 卡片：有 POI 选择 -> 应用图标样式（图标+组色）；无选择 -> 设为放置样式
  onApplyPoiStyle: (iconId) => {
    applyPoiStyleFromLibrary(iconId)
  },
  // 自定义 SVG 图标：导入（校验含 <path>）与删除（被引用时回退默认图标）
  onImportPoiIcon: ({ name, svg }) => {
    if (!parsePoiSvg(svg).length) {
      updateStatus({ message: 'SVG 无效：未找到 <path> 元素（请粘贴完整 SVG 代码）' })
      return
    }
    store.beginTransaction()
    try {
      store.addPoiIcon({ name, svg })
      refreshStyleUI()
      updateStatus({ message: `已导入自定义图标 ${name}` })
    } finally {
      store.commitTransaction()
    }
  },
  onDeletePoiIcon: (id) => {
    const refs = store.getMap().pois.filter((p) => p.icon === `custom:${id}`).length
    if (
      refs > 0 &&
      !window.confirm(`该图标被 ${refs} 个 POI 使用，删除后将回退为默认图标。确定删除？`)
    ) {
      return
    }
    store.beginTransaction()
    try {
      for (const p of store.getMap().pois) {
        if (p.icon === `custom:${id}`) store.updatePoi(p.id, { icon: 'default', color: getPoiIconColor('default') })
      }
      store.removePoiIcon(id)
      // 当前放置样式若引用被删图标 -> 复位默认
      if (getActivePoiIconId() === `custom:${id}`) setActivePoiIconId('default')
      refreshStyleUI()
      updateStatus({ message: '已删除自定义图标' })
    } finally {
      store.commitTransaction()
    }
  },
})

/** 应用铁路样式（样式库铁路卡片入口）：
 *  有铁路选择（railSel）-> 覆盖该铁路的 preset/width/fill/stroke/dashed 并刷新面板；
 *  无选择 -> 仅设为当前绘制样式（与道路样式卡片语义一致）。 */
function applyRailStyleFromLibrary(presetId) {
  const p = getRailPreset(presetId)
  setActiveRailPresetId(p.id) // ★ 无论有无选择都先固化"当前绘制样式"（画出来的就是选中的）
  const railId = selectTool?.railSel?.id
  if (railId) {
    const rail = store.getRail(railId)
    if (rail) {
      store.beginTransaction()
      try {
        store.updateRail(railId, {
          preset: p.id,
          width: p.width,
          fill: p.fill,
          stroke: p.stroke,
          dashed: p.dashed,
        })
        syncPropertyPanel()
        updateStatus({ message: `已应用铁路样式 ${p.label}（${describeRailPreset(p.id)}）；后续绘制也用该样式` })
      } finally {
        store.commitTransaction()
      }
      return
    }
  }
  updateStatus({ message: `当前绘制样式 → ${p.label}（${describeRailPreset(p.id)}；选中铁路后点击即可应用）` })
}

/** POI 图标显示名：内置取预设名；custom 取 poiIcons 名称 */
function poiIconDisplayName(iconId) {
  if (typeof iconId === 'string' && iconId.startsWith('custom:')) {
    const c = store.getMap().poiIcons?.find((x) => x.id === iconId.slice(7))
    if (c && c.name) return c.name
  }
  return getPoiIcon(iconId).name
}

/** 应用 POI 样式（样式库 POI 卡片共用入口）：
 *  多选 POI（multiPois）-> 批量切换图标（颜色未自定义者跟随新组色）；
 *  单选 POI -> 切换图标；颜色若仍是旧图标默认组色（未自定义）则跟随新图标组色；
 *  样式库高亮随切换刷新。
 *  无选择 -> 仅设为当前放置样式（与道路/铁路样式按钮语义一致）。 */
function applyPoiStyleFromLibrary(iconId) {
  const name = poiIconDisplayName(iconId)
  setActivePoiIconId(iconId) // ★ 无论有无选择都先固化"当前放置样式"（放下出来的就是选中的）
  // 混合选择（含道路/段）：仅可整体移动，禁止批量改图标
  const mixed = (selectTool?.multiRoads?.size ?? 0) > 0 || (selectTool?.multiSegs?.size ?? 0) > 0
  const multiIds =
    !mixed && selectTool?.multiPois && selectTool.multiPois.size > 1 ? [...selectTool.multiPois] : null
  if (multiIds) {
    store.beginTransaction()
    try {
      for (const id of multiIds) {
        const p = store.getPoi(id)
        if (!p) continue
        const patch = { icon: iconId }
        if (p.color === getPoiIconColor(p.icon)) patch.color = getPoiIconColor(iconId)
        store.updatePoi(id, patch)
      }
      refreshStyleCards()
      syncPropertyPanel()
      updateStatus({ message: `已批量应用 POI 图标 ${name}（${multiIds.length} 个）` })
    } finally {
      store.commitTransaction()
    }
    return
  }
  const poiId = selectTool?.poiSel?.id
  if (poiId) {
    const poi = store.getPoi(poiId)
    if (poi) {
      store.beginTransaction()
      try {
        const patch = { icon: iconId }
        if (poi.color === getPoiIconColor(poi.icon)) patch.color = getPoiIconColor(iconId)
        store.updatePoi(poiId, patch)
        refreshStyleCards() // ★ 高亮跟随新图标（否则卡片仍显示旧高亮）
        syncPropertyPanel()
        updateStatus({ message: `POI 图标 → ${name}` })
      } finally {
        store.commitTransaction()
      }
      return
    }
  }
  setActivePoiIconId(iconId)
  updateStatus({ message: `当前放置样式 → ${name}（无选择；点击地图放置）` })
}
// ---- 画布与相机 ----
const container = document.querySelector('#canvas-container')
// 兜底：吞掉浏览器右键菜单（工具层自行处理右键逻辑）
container.addEventListener('contextmenu', (e) => e.preventDefault())
const camera = new Camera()
const renderer = new Renderer(container, camera)
// 网格层 = 画布内 fabric 对象层（typeRank 0.5：区域 0 < 网格 < 道路 1），单画布三层级
const grid = new GridRenderer(renderer, camera)

// 地图背景层（z-index 0，位于网格之下）：透明（默认）/陆地/绿地/水域/自定义色
const bgLayer = document.createElement('div')
bgLayer.id = 'map-bg-layer'
container.prepend(bgLayer)
const BG_COLORS = { land: '#F1F3F9', green: '#CAEEC7', water: '#A1DAF3' }
function applyBackground(bg) {
  if (isHexColor(bg)) bgLayer.style.backgroundColor = bg // 自定义色
  else bgLayer.style.backgroundColor = BG_COLORS[bg] || '' // transparent -> 露出容器底色
}

new CameraControls(container, camera, {
  onCursor: (w) => {
    lastWorldPos = { x: w.x, y: w.y } // 粘贴目标点（第 13 步：粘贴在鼠标处）
    updateStatus({
      cursor: { x: w.x, y: w.y, decimals: coordDecimals(camera.scale) },
    })
  },
})
let lastWorldPos = null // 最近一次鼠标世界坐标（无记录时粘贴回退视口中心）

/** 坐标显示小数位：1m 精度起步，随缩放细化到屏幕像素级 */
function coordDecimals(scale) {
  return Math.min(6, Math.max(3, Math.ceil(Math.log10(scale))))
}

// ---- 底图层（第 11 步）：DOM 包裹容器，**覆盖在全部图层上方**（z-index 3 > fabric 画布 2） ----
let recalibTargetId = null // 重新校准目标（存在时 onImport 更新该图而非新增）
const basemapLayer = new BasemapLayer(container, camera, {
  getMap: () => store.getMap(),
  isAdjustActive: () => getActiveTool() === 'basemap',
  onCommit: (patch) => store.updateBasemap(patch.id, patch),
  onSelect: () => syncPropertyPanel(), // 选中/取消选中 -> 属性面板（选中：调整大小/旋转/透明度；未选中：已保存列表）
  onTxStart: () => store.beginTransaction(), // 拖动开始（pre 态快照，覆盖就地改 b.x/b.y）
  onTxEnd: () => store.commitTransaction(), // 拖动结束提交
})

// ---- 实时比例尺（第 11 步）：右下角、缩放按钮上方；随地图单位换算 ----
const scaleBar = initScaleBar(container, camera, {
  getKmPerUnit: () => store.getMap().crs?.scale ?? 1,
})

// ---- 底图导入/校准弹窗（第 11 步，多图） ----
function downloadBasemapImage(b) {
  if (!b || !b.src) return
  // 不压缩：src 就是用户原始文件（怎么上传的怎么保存）
  const name = b.originalName || 'basemap.png'
  const a = document.createElement('a')
  a.href = b.src
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  updateStatus({ message: `已导出底图原图 ${name}` })
}

initBasemapDialog({
  getKmPerUnit: () => store.getMap().crs?.scale ?? 1,
  getBasemaps: () => store.getMap().basemaps,
  // 弹窗关闭（含取消校准）：复位重新校准目标，避免下次导入误更新旧图
  onCancel: () => {
    recalibTargetId = null
  },
  // 校准完成：重新校准 -> 更新该图尺寸；新增 -> 置于当前视口中央（src = 用户原始 dataURL，不压缩）
  onImport: ({ src, originalName, worldWidth, worldHeight }) => {
    store.beginTransaction()
    try {
      if (recalibTargetId) {
        const id = recalibTargetId
        recalibTargetId = null
        store.updateBasemap(id, { worldWidth, worldHeight })
        updateStatus({ message: `已重新校准底图（宽 ${Math.round(worldWidth * 100) / 100} 世界单位）` })
        return
      }
      const vb = camera.viewportWorldBounds(container.clientWidth, container.clientHeight)
      const cx = (vb.minX + vb.maxX) / 2
      const cy = (vb.minY + vb.maxY) / 2
      store.addBasemap({
        src,
        originalName,
        x: cx - worldWidth / 2,
        y: cy - worldHeight / 2,
        worldWidth,
        worldHeight,
        rotation: 0,
        visible: true,
        opacity: 1,
      })
      updateStatus({ message: `已导入底图（宽 ${Math.round(worldWidth * 100) / 100} 世界单位）` })
      warnDraftSize()
    } finally {
      store.commitTransaction()
    }
  },
  // 管理列表「调整位置」：关闭弹窗、激活底图工具并选中该图
  onAdjustPosition: (id) => {
    basemapLayer.select(id)
    setActiveTool('basemap')
    updateStatus({ message: '底图：点击选中底图后拖动移动；属性面板可调整大小/旋转/透明度' })
  },
  // 重新校准：用该图原始 src 重新进入校准
  onRecalibrate: (id) => {
    const b = store.getMap().basemaps.find((x) => x.id === id)
    if (!b || !b.src) return
    recalibTargetId = id
    const img = new Image()
    img.onload = () => openCalib(b.src, img.naturalWidth, img.naturalHeight, { originalName: b.originalName })
    img.onerror = () => updateStatus({ message: '底图加载失败，无法重新校准' })
    img.src = b.src
  },
  onToggleVisible: (id, visible) => {
    store.beginTransaction()
    try {
      store.updateBasemap(id, { visible })
    } finally {
      store.commitTransaction()
    }
  },
  onExport: (id) => {
    downloadBasemapImage(store.getMap().basemaps.find((x) => x.id === id))
  },
  onDelete: (id) => {
    store.beginTransaction()
    try {
      store.removeBasemap(id)
      basemapLayer.select(null)
      updateStatus({ message: '已删除底图' })
    } finally {
      store.commitTransaction()
    }
  },
})

/** 底图较大时提示：localStorage 草稿可能存不下（文件保存不受限） */
function warnDraftSize() {
  try {
    const size = JSON.stringify(store.getMap()).length
    if (size > 4.5e6) {
      updateStatus({ message: '底图较大：浏览器草稿可能无法自动保存，请用「文件 > 保存」导出存档文件' })
    }
  } catch {
    /* 忽略 */
  }
}

// ---- 数据与渲染桥 ----
const roadRenderer = new RoadRenderer(renderer, camera)
const regionRenderer = new RegionRenderer(renderer, camera)
const railRenderer = new RailRenderer(renderer, camera)
const poiRenderer = new PoiRenderer(renderer, camera, {
  getPoiIcons: () => store.getMap().poiIcons || [],
})
// 地标注记层（第 19 步）：道路名称 + 纯净文字注记，共用一套避让布局（labelLayout）
const labelRenderer = new LabelRenderer(renderer, camera, { getTexts: () => store.getMap().texts || [] })

/**
 * 重算并渲染地标注记（路名 + 文字）：
 *   1. 先算文字注记（用户手工放置，永远显示，占用矩形）；
 *   2. 再把路名塞进剩余空间（avoid 文字矩形 + POI 标签矩形），同名近邻已融合；
 *   3. 「只显示编辑过的路名」为缺省（layerPrefs.roadNameOnlyCustom）。
 * 相机/数据变化时 rAF 合并调用（与网格重建同款节流）。
 */
let labelRaf = 0
function syncLabels() {
  if (labelRaf) return
  const run = () => {
    labelRaf = 0
    const map = store.getMap()
    const prefs = getLayerPrefs()
    const view = {
      width: container.clientWidth,
      height: container.clientHeight,
    }
    const vb = camera.viewportWorldBounds(view.width, view.height)
    const selectedRoadIds = selectTool?.selectedId ? [selectTool.selectedId] : []
    const selectedTextIds = selectTool?.textSel?.id ? [selectTool.textSel.id] : []
    const textLabels = layoutTextAnnotations(map, camera, [], { selectedTextIds })
    const roadLabels = computeRoadLabelPlacements(map, camera, {
      enabled: prefs.roadNameVisible !== false,
      customNamesOnly: prefs.roadNameOnlyCustom !== false,
      viewportWorldBounds: vb,
      selectedRoadIds,
      poiRects: textLabels.map((t) => t.rect), // 手工文字优先占位
    })
    labelRenderer.sync({ roadLabels, textLabels })
    // 选中态高亮同步（sync 会重建全部注记对象，故每次重建后重新套用）
    labelRenderer.setHighlight([...selectedRoadIds, ...selectedTextIds])
  }
  if (typeof requestAnimationFrame === 'undefined') run()
  else labelRaf = requestAnimationFrame(run)
}

// ---- 工具 ----
function zOfSelection(road, nodeInfo) {
  if (!road) return null
  if (nodeInfo && nodeInfo.nodeIndex != null) {
    const k = nodeInfo.nodeIndex * 7
    return road.points[k + 2]
  }
  if (nodeInfo && nodeInfo.segmentIndex != null) {
    const k = nodeInfo.segmentIndex * 7
    return road.points[k + 2]
  }
  return road.z
}

/** 按当前选择状态同步属性面板（道路/区域/铁路/多选道路/多选线段/无选择） */
function syncPropertyPanel() {
  // 底图：选中 -> 调整面板（调整大小/旋转/透明度/可见）；
  // 未选中但底图工具激活 -> 已保存图片列表（打开/删除）——解决"隐藏底图后找不到图"
  if (basemapLayer.selectedId) {
    const bm = store.getMap().basemaps.find((b) => b.id === basemapLayer.selectedId)
    if (bm) {
      propertyPanel.showBasemap(bm, { resizeMode: basemapLayer.resizeMode })
      return
    }
  }
  if (getActiveTool() === 'basemap') {
    const saved = store.getMap().basemaps
    if (saved.length) {
      propertyPanel.showBasemapSaved(saved)
      return
    }
  }
  if (selectTool.regionSel) {
    const region = selectTool.regionSel.id ? store.getRegion(selectTool.regionSel.id) : null
    if (region) {
      const addr =
        selectTool.regionSel.holeIndexOf != null
          ? { holeIndexOf: selectTool.regionSel.holeIndexOf }
          : selectTool.regionSel.ringIndex != null
            ? { ringIndex: selectTool.regionSel.ringIndex }
            : null
      const extra =
        selectTool.regionSel.nodeIndex != null
          ? { nodeIndex: selectTool.regionSel.nodeIndex, ...(addr || {}) }
          : selectTool.regionSel.segmentIndex != null
            ? { segmentIndex: selectTool.regionSel.segmentIndex, ...(addr || {}) }
            : addr
      propertyPanel.showRegion(region, extra)
    } else {
      propertyPanel.showNothing()
    }
    return
  }
  if (selectTool.railSel) {
    const rail = selectTool.railSel.id ? store.getRail(selectTool.railSel.id) : null
    if (rail) {
      const extra =
        selectTool.railSel.nodeIndex != null
          ? { nodeIndex: selectTool.railSel.nodeIndex }
          : selectTool.railSel.segmentIndex != null
            ? { segmentIndex: selectTool.railSel.segmentIndex }
            : null
      propertyPanel.showRail(rail, extra)
    } else {
      propertyPanel.showNothing()
    }
    return
  }
  if (selectTool.textSel) {
    const t = selectTool.textSel.id ? store.getText(selectTool.textSel.id) : null
    if (t) propertyPanel.showText(t)
    else propertyPanel.showNothing()
    return
  }
  if (selectTool.poiSel) {
    const multi = styleTargets
    if (multi && multi.kind === 'pois') {
      // 全 POI 多选：批量面板（颜色批量；图标经样式库批量）
      propertyPanel.showPois(multi.ids.map((id) => store.getPoi(id)).filter(Boolean))
      return
    }
    if (multi && multi.kind === 'mixed') {
      // 混合选择：仅提示可整体移动
      propertyPanel.showMixedSelect()
      return
    }
    const poi = selectTool.poiSel.id ? store.getPoi(selectTool.poiSel.id) : null
    if (poi) {
      propertyPanel.showPoi(poi, store.getMap().poiIcons || [])
    } else {
      propertyPanel.showNothing()
    }
    return
  }
  const multi = styleTargets
  if (multi && multi.kind === 'roads') {
    const first = store.getRoad(multi.ids[0])
    propertyPanel.showRoad(first, null, `已多选 ${multi.ids.length} 条道路 · 修改将统一应用`, {
      kind: 'roads',
      roads: multi.ids.map((rid) => store.getRoad(rid)),
    })
  } else if (multi && multi.kind === 'segs') {
    const active = multi.segs[0]
    propertyPanel.showRoad(
      store.getRoad(active.roadId),
      { segmentIndex: active.segIndex },
      `已多选 ${multi.segs.length} 段线段 · 修改将统一应用`,
      { kind: 'segs', segs: multi.segs.map((s) => ({ road: store.getRoad(s.roadId), segIndex: s.segIndex })) }
    )
  } else if (selectTool.selectedId) {
    const road = store.getRoad(selectTool.selectedId)
    if (!road) {
      propertyPanel.showNothing()
      return
    }
    const nodeInfo =
      selectTool.nodeIndex != null
        ? { nodeIndex: selectTool.nodeIndex }
        : selectTool.segmentIndex != null
          ? { segmentIndex: selectTool.segmentIndex }
          : null
    propertyPanel.showRoad(road, nodeInfo, null, { kind: 'roads', roads: [road] })
  } else {
    propertyPanel.showNothing()
  }
}

// 选择工具：**先声明后赋值**（`var` 提升 -> 声明期即存在，值为 undefined）。
// ★ 为什么不能用 `const selectTool = new SelectTool(...)`：
//   `initStylePanel()` 在模块初始化时**同步**调用 `refreshStylePanel()`，其中会读
//   `getSelectedCardIds()`；若那里直接引用 `const/let selectTool`，就会撞上 TDZ，
//   抛 `Cannot access 'selectTool' before initialization` —— **整个应用白屏**。
//   用 `var` + `currentSelection()` 取值，初始化顺序变更是安全的。
var selectTool
selectTool = new SelectTool({
  container,
  camera,
  store,
  roadRenderer,
  regionRenderer,
  railRenderer,
  poiRenderer,
  labelRenderer,
  renderer,
  onSelect: (kind, obj, extra, multi) => {
    refreshEditButtons() // 复制/剪切按钮可用性随选择变化（无需 store 变更）
    styleTargets = multi || null
    refreshStyleCards() // ★ 样式库卡片高亮跟随选择（含 POI 图标卡片；任何选择变化都先刷新）
    if (kind === 'text') {
      // 文字注记（第 19 步）：属性面板改文本/字号/颜色/旋转
      syncPropertyPanel()
      if (obj) updateStatus({ message: `文字注记「${obj.text}」——拖动移动、双击改名、属性面板调样式、Delete 删除` })
      else updateStatus({ message: '未选中对象' })
      return
    }
    if (kind === 'poi') {
      // POI：单选/多选（multi.kind='pois' 批量；mixed 混合集仅移动）；样式库高亮当前图标卡片
      if (multi && multi.kind === 'pois') {
        updateStatus({ message: `已多选 ${multi.ids.length} 个 POI——拖动整体移动；样式库批量切图标/改色；Delete 批量删除` })
      } else if (multi && multi.kind === 'mixed') {
        updateStatus({ message: '混合选择（含道路/POI）：仅支持整体移动' })
      } else if (obj) {
        updateStatus({ message: `POI ${obj.id}（${poiIconDisplayName(obj.icon)}）——双击标签改名、拖动移动、Delete 删除、不参与 Z 分层` })
      } else {
        updateStatus({ message: '未选中对象' })
      }
      syncPropertyPanel()
      return
    }
    if (kind === 'region') {
      // 区域：整对象/环（主体/副块/镂空）/节点/线段选择，Z 类型级共享只读；
      // 样式库「区域」卡片高亮**跟随选中区域的预设**（特殊用地必须用 preset，
      // 因为其 type 被归到基础类型 'land'，用 type 会把"学校"高亮成"陆地"）。
      if (obj) setActiveRegionType(obj.preset ?? obj.type)
      refreshStyleCards()
      if (obj) {
        const ring = extra?.ringLabel ? ` · ${extra.ringLabel}` : ''
        updateStatus({ z: obj.z, message: `${getRegionType(obj.type).label}区域${ring}（Z 由类型决定）` })
      } else {
        updateStatus({ z: null, message: '未选中对象' })
      }
      syncPropertyPanel()
      return
    }
    if (kind === 'rail') {
      // 铁路：整条/节点/线段选择，Z 与道路同空间；左侧铁路色块同步选中样式（左/右一致）
      refreshStyleCards()
      if (obj) {
        setActiveRailPresetId(obj.preset)
        updateStatus({ z: obj.z, message: `${getRailPreset(obj.preset).label} ${obj.id}（PageUp/Down 调 Z）` })
      } else {
        updateStatus({ z: null, message: '未选中对象' })
      }
      syncPropertyPanel()
      return
    }
    // 道路（含多选）
    const road = obj
    refreshStyleCards() // 样式库卡片高亮跟随选择（含取消选择路径）
    syncPropertyPanel()
    if (multi && multi.kind === 'roads') {
      updateStatus({ z: null, message: `已多选 ${multi.ids.length} 条道路` })
    } else if (multi && multi.kind === 'segs') {
      updateStatus({ z: null, message: `已多选 ${multi.segs.length} 段线段` })
    } else if (road) {
      updateStatus({ z: zOfSelection(road, extra) })
    } else {
      updateStatus({ z: null })
    }
  },
})
const penTool = new PenTool({
  container,
  camera,
  store,
  roadRenderer,
  renderer,
  selectTool,
})
const regionTool = new RegionTool({
  container,
  camera,
  store,
  regionRenderer,
  renderer,
  selectTool,
})
const railTool = new RailTool({
  container,
  camera,
  store,
  railRenderer,
  renderer,
  selectTool,
})
const poiTool = new PoiTool({
  container,
  camera,
  store,
  poiRenderer,
  renderer,
  selectTool,
})
selectTool.poiTool = poiTool // 双击 POI 打开重命名（SelectTool 运行时引用，避免循环依赖）
const textTool = new TextTool({ container, camera, store, renderer, selectTool })
selectTool.textTool = textTool // 双击文字注记打开编辑（同上）
// 区域删除（第 22 步修订）：**不再单独成工具** —— 它与「区域」「区域增添」共用同一套
// 绘制内核（RegionTool extends DraftPolygonTool），只是闭合后的收尾是"切掉轮廓内的部分"。
// 见 tools/RegionTool.finishOutline 的 erase 分支。

// store 变更 -> 渲染重建 + 底图刷新 + 背景刷新 + 草稿自动保存（防抖）+ 编辑按钮禁用态
let saveTimer = null
store.subscribe((map) => {
  roadRenderer.sync(map.roads)
  regionRenderer.sync(map.regions)
  railRenderer.sync(map.rails)
  poiRenderer.sync(map.pois)
  basemapLayer.sync()
  applyBackground(map.background)
  refreshEditButtons() // 撤销/重做可用性随历史栈变化
  refreshLayerPanel() // 图层面板：rAF 合并重建（上万个对象也只重算分组，不平铺 DOM）
  syncLabels() // 地标注记：路名/文字随数据变化重算（rAF 合并）
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => saveDraft(map), 500)
})

// 背景选择（工具栏按钮）-> 写 store（订阅触发背景层刷新 + 草稿保存）
onBackgroundSelect((bg) => {
  store.beginTransaction()
  try {
    store.setBackground(bg)
    updateStatus({
      message: isHexColor(bg) ? `背景 → 自定义色 ${bg}` : `背景 → ${bg === 'transparent' ? '透明' : getRegionType(bg).label}`,
    })
  } finally {
    store.commitTransaction()
  }
})

// 地图单位设置（设置 > 地图单位…）：写入 crs.scale，比例尺/校准即时换算
function onMapUnitSetting() {
  openUnitDialog({
    kmPerUnit: store.getMap().crs?.scale ?? 1,
    onSave: (km) => {
      store.beginTransaction()
      try {
        store.setMapUnit(km)
        scaleBar.refresh()
        updateStatus({ message: `地图单位 → 1 世界单位 = ${km} km` })
      } finally {
        store.commitTransaction()
      }
    },
  })
}

// 区域预设切换提示（区域工具激活时；第 19 步起含特殊用地预设）
onRegionTypeChange(() => {
  if (getActiveTool() === 'region') {
    updateStatus({ message: `区域类型 → ${getRegionPreset(getActiveRegionType()).label}` })
  }
})

// 铁路样式切换提示（铁路工具激活时）
onRailPresetChange(() => {
  if (getActiveTool() === 'rail') {
    const id = getActiveRailPresetId()
    const p = getRailPreset(id)
    updateStatus({ message: `铁路样式 → ${p.label}（${describeRailPreset(id)}）` })
  }
})

// ---- 尺寸自适应（★ 先于数据加载执行：首次渲染时画布已是最终尺寸，视口裁剪不误杀对象） ----
function resize() {
  const w = container.clientWidth
  const h = container.clientHeight
  grid.resize(w, h)
  renderer.resize(w, h)
}
const ro = new ResizeObserver(resize)
ro.observe(container)
resize()
camera.reset(container.clientWidth / 2, container.clientHeight / 2)

// ---- 缩放控件与状态栏联动 ----
const zoomControl = initZoomControl(container, {
  onZoomIn: () => zoomAtCenter(1.25),
  onZoomOut: () => zoomAtCenter(1 / 1.25),
  onReset: () => camera.reset(container.clientWidth / 2, container.clientHeight / 2),
})

function zoomAtCenter(factor) {
  camera.zoomBy(factor, {
    x: container.clientWidth / 2,
    y: container.clientHeight / 2,
  })
}

function syncStatus(cam) {
  updateStatus({ zoom: cam.scale / BASE_SCALE })
  zoomControl.setPercent((cam.scale / BASE_SCALE) * 100)
}
camera.subscribe(syncStatus)
camera.subscribe(() => syncLabels()) // 相机变化（缩放/平移/rebase）-> 重算地标注记（rAF 合并）
syncStatus(camera)

// 启动数据源：本地草稿优先，否则加载测试地图
const draft = loadDraft()
if (draft) {
  store.setMap(draft)
  setActiveBackground(store.getMap().background)
  refreshStyleUI() // 自定义样式按钮/卡片随存档重建（修复刷新后消失）
  updateStatus({ message: '已载入本地草稿' })
} else {
  fetch('/cities-map.json')
    .then((r) => (r.ok ? r.json() : null))
    .then((m) => {
      if (m) {
        store.setMap(m)
        setActiveBackground(store.getMap().background)
        refreshStyleUI()
        updateStatus({ message: '已载入测试地图（cities-map.json）' })
      }
    })
    .catch(() => {})
}

// 空格临时抓手（第 15 步）：按住空格=抓手平移，松开恢复原工具；
// 临时切换期间跳过工具的 cancel/清空选择/提交事务——绘制草稿与选择状态完整保留
let spaceTempHand = false
let spacePrevTool = null

function enterTempHand() {
  if (spaceTempHand) return
  if (getActiveTool() === 'hand') return
  spacePrevTool = getActiveTool()
  spaceTempHand = true
  setActiveTool('hand')
  updateStatus({ message: '临时抓手：按住空格平移画布，松开恢复' })
}

function exitTempHand() {
  if (!spaceTempHand) return
  const prev = spacePrevTool
  spaceTempHand = false
  spacePrevTool = null
  // 松开时若期间用户已手动切换工具，则不强行切回
  if (getActiveTool() === 'hand' && prev) setActiveTool(prev)
}

onToolChange((id) => {
  if (!spaceTempHand) {
    // 非临时切换：正常副作用（取消绘制草稿 / 提交残留事务）
    if (id !== 'pen') penTool.cancel() // 未完成绘制 -> rollback（含续绘反转/吸附插入）
    // 区域工具与抽屉「区域增添 / 区域删除」共用绘制内核 -> 三者之间切换不取消草稿
    if (id !== 'region' && id !== 'region-add' && id !== 'region-del') regionTool.cancel()
    if (id !== 'rail') railTool.cancel()
    if (id !== 'poi') poiTool.cancel() // 切出 POI：提交未完成的重命名（保留输入）
    if (id !== 'text') textTool.cancel() // 切出文字工具：提交未完成的编辑
    // 兜底：其他工具残留未闭合的撤销事务（如选择工具拖拽中途切工具）——切换工具即提交
    store.commitTransaction()
  }
  refreshEditButtons()
  // 底图工具：进入/退出选择-调整模式
  if (id === 'basemap') {
    if (store.getMap().basemaps.length) {
      basemapLayer.startAdjust()
      updateStatus({ message: '底图：点击底图选中，拖动移动；右侧属性面板可调整大小/旋转/透明度' })
    } else {
      updateStatus({ message: '尚无底图：请先「文件 > 导入底图…」' })
    }
  } else {
    basemapLayer.endAdjust()
  }
  // 切到钢笔/区域/铁路/POI 立即提示（无需先点画布激活）；临时抓手切回时不重复提示/清空
  if (!spaceTempHand && id === 'pen') {
    // 钢笔按下 -> 取消所有选择（渲染层高亮 + 节点/线段标记 + 属性面板 + 状态栏 Z 全部复位）
    selectTool.clearAllSelection()
    const st = getStyleById(getActiveStyleId(), store.getMap().styles || [])
    updateStatus({ message: `钢笔绘制（样式：${st.name}）：单击加点，拖动出曲线，1/2/3/4 切样式，Enter 完成，Esc 取消` })
  } else if (!spaceTempHand && id === 'region') {
    selectTool.clearAllSelection()
    const spec = getRegionPreset(getActiveRegionType())
    updateStatus({ message: `区域绘制（${spec.label}）：单击加点，拖动出曲线，点击首点或 Enter 闭合，Esc 取消` })
  } else if (!spaceTempHand && id === 'region-add') {
    // 抽屉子工具：区域增添（用当前预设划块，与同色相交区域自动合并）
    selectTool.clearAllSelection()
    const spec = getRegionPreset(getActiveRegionType())
    updateStatus({
      message: `区域增添（当前预设：${spec.label}）——画一个范围，与它相交的**同色**区域会自动合并成一块；换色去右侧样式库「区域」`,
    })
  } else if (!spaceTempHand && id === 'region-del') {
    // 抽屉子工具：区域删除（画轮廓切掉轮廓内的那部分，与区域工具画法一致）
    selectTool.clearAllSelection()
    updateStatus({
      message:
        '区域删除：用与区域工具相同的方式画一条轮廓（单击加点、拖动出曲线、点首点/Enter 闭合）——闭合后轮廓内的那部分区域被切掉，切割处会在原区域上生成新节点；Ctrl+Z 可撤销',
    })
  } else if (!spaceTempHand && id === 'rail') {
    selectTool.clearAllSelection()
    const rid = getActiveRailPresetId()
    const p = getRailPreset(rid)
    updateStatus({ message: `铁路绘制（${p.label}，${describeRailPreset(rid)}）：单击加点，拖动出曲线，点击首点闭合，靠近端点续绘，Enter 完成，PageUp/Down 调 Z，Esc 取消` })
  } else if (!spaceTempHand && id === 'poi') {
    selectTool.clearAllSelection()
    const icon = getPoiIcon(getActivePoiIconId())
    updateStatus({ message: `POI 放置（${icon.name}）：点击地图放置水滴标记，输入名称回车确认；样式在右侧样式库「POI」分类选择` })
  } else if (!spaceTempHand && id === 'text') {
    selectTool.clearAllSelection()
    updateStatus({ message: '文字注记：点击地图放置纯文字（区划/地名），输入内容回车确认；双击可再编辑' })
  }
  applyToolCursor()
})
onToggleChange((id, on) => {
  if (id === 'grid') grid.setVisible(on)
  // 路名开关（第 19 步）：写偏好并重算注记层
  if (id === 'roadname') {
    setPref('roadNameVisible', on)
    updateStatus({ message: on ? '已显示道路名称' : '已隐藏道路名称' })
  }
})

// ---- 工具光标 ----
function applyToolCursor() {
  const t = getActiveTool()
  container.style.cursor = t === 'hand' ? 'grab' : t === 'basemap' ? 'move' : 'default'
  updateStatus({ tool: t })
}
applyToolCursor()

// ---- 编辑功能：撤销/重做/复制/剪切/粘贴（第 13 步） ----
function refreshEditButtons() {
  setEditState({
    canUndo: store.canUndo(),
    canRedo: store.canRedo(),
    canCopy: hasSelection(selectTool),
    canCut: hasSelection(selectTool),
    canPaste: hasClipboard(),
  })
}

/** 撤销/重做后统一同步 UI（清选择 + 刷新样式库/背景/属性面板 + 按钮态） */
function applyHistory(message) {
  selectTool.clearAllSelection()
  setActiveBackground(store.getMap().background)
  refreshStyleUI()
  syncPropertyPanel()
  refreshEditButtons()
  updateStatus({ message })
}

function onUndo() {
  if (store.undo()) applyHistory('已撤销')
  else updateStatus({ message: '没有可撤销的操作' })
}

function onRedo() {
  if (store.redo()) applyHistory('已重做')
  else updateStatus({ message: '没有可重做的操作' })
}

function onCopy() {
  const c = copySelection(selectTool, store)
  if (c) {
    refreshEditButtons() // 粘贴按钮启用
    const n = c.roads.length + c.regions.length + c.rails.length + c.pois.length
    updateStatus({ message: `已复制 ${n} 个对象（Ctrl+V 粘贴）` })
  } else {
    updateStatus({ message: '没有可复制的对象（请先选中道路/区域/铁路/POI）' })
  }
}

function onCut() {
  const c = copySelection(selectTool, store)
  if (!c) {
    updateStatus({ message: '没有可剪切的对象（请先选中道路/区域/铁路/POI）' })
    return
  }
  store.beginTransaction()
  try {
    for (const r of c.roads) store.removeRoad(r.id)
    for (const r of c.regions) store.removeRegion(r.id)
    for (const r of c.rails) store.removeRail(r.id)
    for (const p of c.pois) store.removePoi(p.id)
  } finally {
    store.commitTransaction()
  }
  const n = c.roads.length + c.regions.length + c.rails.length + c.pois.length
  selectTool.clearAllSelection()
  syncPropertyPanel()
  refreshEditButtons()
  updateStatus({ message: `已剪切 ${n} 个对象（Ctrl+V 粘贴）` })
}

function onPaste() {
  // 粘贴目标点 = 当前鼠标世界坐标（无记录回退视口中心）
  const target = lastWorldPos
    ? { x: lastWorldPos.x, y: lastWorldPos.y }
    : (() => {
        const vb = camera.viewportWorldBounds(container.clientWidth, container.clientHeight)
        return { x: (vb.minX + vb.maxX) / 2, y: (vb.minY + vb.maxY) / 2 }
      })()
  store.beginTransaction()
  let results
  try {
    results = pasteClipboard(store, camera, target)
  } finally {
    store.commitTransaction()
  }
  if (!results) {
    updateStatus({ message: '剪贴板为空（请先复制或剪切）' })
    return
  }
  const total = results.roads.length + results.regions.length + results.rails.length + results.pois.length
  // 旧选择全部无效；本次粘贴内容整体选中高亮（可立即拖动调整）
  selectTool.selectObjects(results.roads, results.pois, results.regions, results.rails)
  syncPropertyPanel()
  refreshEditButtons()
  updateStatus({ message: `已粘贴 ${total} 个对象（新 id，位于鼠标处；拖动调整位置）` })
}

onEditAction((action) => {
  switch (action) {
    case 'undo': onUndo(); break
    case 'redo': onRedo(); break
    case 'copy': onCopy(); break
    case 'cut': onCut(); break
    case 'paste': onPaste(); break
    default: break
  }
})

// ---- 右侧面板：标签卡（图层/属性/样式）+ 图层面板（第 19 步） ----
initPanelTabs({ onChange: () => refreshLayerPanel() })
initLayerPanel({
  store,
  camera,
  renderer,
  selectTool,
  onFocusObject: (kind, id) => focusObjectInMap(kind, id),
})
// 偏好变化（路名过滤开关/组显隐等）-> 重算注记层（rAF 合并）
onLayerPrefsChange(() => syncLabels())

/** 图层清单"飞入"：按对象包围盒适配视图 + 选中高亮（只读操作，不进历史） */
function focusObjectInMap(kind, id) {
  const map = store.getMap()
  const list = kind === 'road' ? map.roads : kind === 'region' ? map.regions : kind === 'rail' ? map.rails : kind === 'text' ? map.texts : map.pois
  const obj = (list || []).find((o) => o.id === id)
  if (!obj) return
  const b = objectWorldBounds(kind, obj)
  if (b) camera.focusBounds(b, { width: container.clientWidth, height: container.clientHeight, paddingPx: 120 })
  if (kind === 'road') selectTool.selectObjects([obj], [], [], [])
  else if (kind === 'region') selectTool.selectObjects([], [], [obj], [])
  else if (kind === 'rail') selectTool.selectObjects([], [], [], [obj])
  else if (kind === 'poi') selectTool.selectObjects([], [obj], [], [])
  updateStatus({ message: `已定位 ${id}` })
}

/** 对象世界包围盒（飞入用；POI/文字用点扩展成小盒避免近零尺寸） */
function objectWorldBounds(kind, obj) {
  if (kind === 'poi') return { minX: obj.x - 0.01, minY: obj.y - 0.01, maxX: obj.x + 0.01, maxY: obj.y + 0.01 }
  if (kind === 'text') return { minX: obj.x - 0.02, minY: obj.y - 0.01, maxX: obj.x + 0.02, maxY: obj.y + 0.01 }
  const bb = computeBounds(obj.points)
  return bb ? { minX: bb.x1, minY: bb.y1, maxX: bb.x2, maxY: bb.y2 } : null
}

// ---- 文件操作 ----
const fileInput = document.createElement('input')
fileInput.type = 'file'
fileInput.accept = '.json,application/json'
fileInput.style.display = 'none'
document.body.appendChild(fileInput)

function onNew() {
  store.newMap()
  clearDraft()
  selectTool.select(null)
  setActiveBackground(store.getMap().background)
  refreshStyleUI()
  updateStatus({ message: '已新建空白地图' })
}

function onOpen() {
  fileInput.value = ''
  fileInput.click()
}

function onSave() {
  downloadMap(store.getMap())
  updateStatus({ message: '已保存存档' })
}

fileInput.addEventListener('change', () => {
  const file = fileInput.files && fileInput.files[0]
  if (!file) return
  openMapFile(
    file,
    (map) => {
      store.setMap(map)
      selectTool.select(null)
      setActiveBackground(store.getMap().background)
      refreshStyleUI()
      updateStatus({ message: `已载入存档 ${file.name}` })
    },
    (err) => updateStatus({ message: `载入失败：${err.message}` })
  )
})

// ---- 导出与分享（第 16 步）：PNG / SVG（离屏场景复用渲染器，WYSIWYG）+ GeoJSON ----
/**
 * 导出方案解析（唯一真源 `resolveExportPlan`）：范围/倍率 -> bounds + 缩放 + 像素因子 + 尺寸。
 * 弹窗预览与真正导出共用本函数，保证"看到的预览 = 下载到的图"。
 */
function currentExportPlan(opts) {
  return resolveExportPlan(store.getMap(), camera, {
    width: container.clientWidth,
    height: container.clientHeight,
  }, opts || {})
}

/** 导出 PNG/SVG：kind = 'png' | 'svg'；opts = { scope, multiplier, grid, background } */
async function exportImage(kind, opts) {
  updateStatus({ message: '正在导出…' })
  try {
    const map = store.getMap()
    const plan = currentExportPlan(opts)
    if (!plan.ok) {
      updateStatus({ message: '地图为空：没有可导出的内容' })
      return
    }
    const { bounds, planScale, pixelFactor, width, height, includeGrid, includeBackground, includeLabels } = plan
    // ★ 不再自动降倍：超出浏览器单图上限（32767px）时明确告知，由用户决定
    if (width > MAX_EXPORT_PX || height > MAX_EXPORT_PX) {
      updateStatus({ message: `图幅 ${width}×${height}px 超出浏览器单图上限（${MAX_EXPORT_PX}px）：请降低倍率或缩小范围` })
      return
    }
    const result = await buildExportScene(map, {
      bounds,
      scale: planScale,
      includeGrid,
      includeBackground,
      pixelFactor, // 像素语义常量随倍率放大：倍率才是"像素密度"而非"缩放"
      includeLabels, // 第 19 步：路名 + 文字注记（WYSIWYG，同一套避让引擎）
      roadNameOnlyCustom: getLayerPrefs().roadNameOnlyCustom !== false,
    })
    if (kind === 'png') {
      // 大图内存估算：超 1.5GB 时由用户确认（不静默降倍；真实限制只有浏览器内存）
      if (
        plan.bytes > 1.5e9 &&
        !window.confirm(
          `导出图幅 ${width}×${height}px 预计占用约 ${(plan.bytes / 1e9).toFixed(1)}GB 内存，可能失败。仍要导出？`
        )
      ) {
        updateStatus({ message: '已取消导出' })
        return
      }
      // 单边 > 8192px 自动分块拼接（突破单 canvas 上限，矢量重绘不糊）
      const url = await exportPng(result, width, height, {
        onProgress: (i, n) => updateStatus({ message: `正在导出 PNG…（分块 ${i}/${n}）` }),
      })
      downloadDataUrl('cities-map.png', url)
    } else {
      const svg = result.canvas.toSVG()
      downloadText('cities-map.svg', svg, 'image/svg+xml')
    }
    updateStatus({ message: `已导出 ${describeExportPlan({ ...plan }, kind)}` })
  } catch (e) {
    updateStatus({ message: `导出失败：${e.message}` })
  }
}

/**
 * 弹窗预览：按给定选项（可缩小到 maxPx 以内）真实渲染一次离屏场景。
 * 缩略图用同一套渲染器 + 同一 pixelFactor，只是缩放更小 —— 预览与导出同源。
 */
async function prepareExportPreview(opts, maxPx = 300) {
  const map = store.getMap()
  const plan = currentExportPlan(opts)
  if (!plan.ok) return { plan, dataUrl: null, message: describeExportPlan(plan) }
  const view = Math.min(1, maxPx / Math.max(plan.width, plan.height))
  const thumb = await buildExportScene(map, {
    bounds: plan.bounds,
    scale: plan.planScale * view,
    includeGrid: plan.includeGrid,
    includeBackground: plan.includeBackground,
    // 缩略图按比例缩小：pixelFactor 保持不变（预览比例 = 导出比例）
    pixelFactor: plan.pixelFactor,
    includeLabels: plan.includeLabels,
    roadNameOnlyCustom: getLayerPrefs().roadNameOnlyCustom !== false,
  })
  const dataUrl = thumb.canvas.toDataURL({ format: 'png', multiplier: 1 })
  return { plan, dataUrl, message: describeExportPlan(plan) }
}

/** 打开导出弹窗（PNG/SVG 共用；网格默认跟随当前开关） */
function openExport() {
  openExportDialog({
    grid: gridVisible(),
    labels: getLayerPrefs().roadNameVisible !== false,
    onExport: exportImage,
    prepare: prepareExportPreview,
  })
}

/** 当前网格是否显示（导出弹窗默认值） */
function gridVisible() {
  return !!document.querySelector('[data-toggle="grid"]')?.classList.contains('active')
}

/** GeoJSON 直接导出（纯数据，无选项） */
function onExportGeoJSON() {
  try {
    downloadGeoJSON(store.getMap())
    const m = store.getMap()
    const n = m.roads.length + m.regions.length + m.rails.length + m.pois.length
    updateStatus({ message: `已导出 GeoJSON（${n} 个要素；本地坐标系，1 世界单位 = ${m.crs?.scale ?? 1} km）` })
  } catch (e) {
    updateStatus({ message: `导出失败：${e.message}` })
  }
}

initMenuBar({
  onNew,
  onOpen,
  onSave,
  onExportPng: openExport,
  onExportSvg: openExport,
  onExportGeoJSON,
  onUndo,
  onRedo,
  onCopy,
  onCut,
  onPaste,
  onResetView: () => camera.reset(container.clientWidth / 2, container.clientHeight / 2),
  onImportBasemap: () => {
    openUpload()
  },
  onBasemapSettings: () => {
    openManage() // 多图管理列表（含导入新图）
  },
  onMapUnit: onMapUnitSetting,
})

// ---- 快捷键 ----
document.addEventListener('keydown', (e) => {
  const mod = e.ctrlKey || e.metaKey
  const key = e.key.toLowerCase()
  // 输入控件聚焦时不拦截（复制/粘贴/撤销交给输入框原生行为）
  if (isTypingTarget(e.target) && mod && (key === 'z' || key === 'y' || key === 'c' || key === 'x' || key === 'v')) {
    return
  }
  if (mod && key === 's') {
    e.preventDefault()
    onSave()
  } else if (mod && key === 'o') {
    e.preventDefault()
    onOpen()
  } else if (mod && key === 'n') {
    e.preventDefault()
    onNew()
  } else if (mod && key === 'z' && !e.shiftKey) {
    e.preventDefault()
    onUndo()
  } else if (mod && (key === 'y' || (key === 'z' && e.shiftKey))) {
    e.preventDefault()
    onRedo()
  } else if (mod && key === 'c') {
    e.preventDefault()
    onCopy()
  } else if (mod && key === 'x') {
    e.preventDefault()
    onCut()
  } else if (mod && key === 'v') {
    e.preventDefault()
    onPaste()
  } else if ((e.key === 'Delete' || e.key === 'Backspace') && getActiveTool() === 'select' && !isTypingTarget(e.target)) {
    e.preventDefault()
    selectTool.deleteSelected()
  } else if (!mod && (key === '1' || key === '2' || key === '3' || key === '4') && !isTypingTarget(e.target)) {
    // 道路样式快速切换（快捷键 1/2/3/4，对应内置 4 预设样式）
    e.preventDefault()
    const styleId = `preset:${ROAD_PRESET_ORDER[Number(key) - 1]}`
    setActiveStyleId(styleId)
    updateStatus({ message: `绘制样式 → ${getStyleById(styleId, store.getMap().styles || []).name}（快捷键 ${key}）` })
  } else if (e.code === 'Space' && !mod && !isTypingTarget(e.target)) {
    // 第 15 步：按住空格 = 临时抓手（松开恢复原工具；绘制草稿/选择状态保留）
    e.preventDefault()
    enterTempHand()
  }
})

// 松开空格：恢复原工具（keyup 在页面内任意位置触发）
document.addEventListener('keyup', (e) => {
  if (e.code === 'Space') exitTempHand()
})

// 窗口失焦兜底：防止空格一直按住导致工具卡在抓手
window.addEventListener('blur', () => exitTempHand())

/** 输入控件聚焦时不拦截按键 */
function isTypingTarget(el) {
  return (
    el &&
    (el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA' || el.isContentEditable)
  )
}

// ---- 性能基准（第 14 步，仅 ?bench=1 时启用） ----
const { initBench } = await import('./dev/bench.js')
initBench({ store, camera, roadRenderer, regionRenderer, railRenderer, poiRenderer, renderer, selectTool })
