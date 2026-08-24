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
import { RoadLayer } from './core/RoadLayer.js'
import { PenTool } from './tools/PenTool.js'
import { SelectTool } from './tools/SelectTool.js'
import { MapStore } from './store/mapStore.js'
import {
  loadDraft,
  saveDraft,
  clearDraft,
  downloadMap,
  openMapFile,
} from './store/persistence.js'
import { initMenuBar } from './ui/menubar.js'
import {
  initToolbar,
  onToolChange,
  onToggleChange,
  getActiveTool,
} from './ui/toolbar.js'
import { initStatusBar, updateStatus } from './ui/statusbar.js'
import { initZoomControl } from './ui/zoom-control.js'
import { initPropertyPanel } from './ui/propertyPanel.js'
import { applyIntersections } from './core/roadIntersections.js'

initMenuBar()
initToolbar()
initStatusBar()
const propertyPanel = initPropertyPanel()

// ---- 画布与相机 ----
const container = document.querySelector('#canvas-container')
// 兜底：吞掉浏览器右键菜单（工具层自行处理右键逻辑）
container.addEventListener('contextmenu', (e) => e.preventDefault())
const camera = new Camera()
const grid = new GridRenderer(container, camera)
const renderer = new Renderer(container, camera)
new CameraControls(container, camera, {
  onCursor: (w) =>
    updateStatus({
      cursor: { x: w.x, y: w.y, decimals: coordDecimals(camera.scale) },
    }),
})

/** 坐标显示小数位：1m 精度起步，随缩放细化到屏幕像素级 */
function coordDecimals(scale) {
  return Math.min(6, Math.max(3, Math.ceil(Math.log10(scale))))
}

// ---- 数据与渲染桥 ----
const store = new MapStore()
const roadLayer = new RoadLayer(renderer, camera)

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

const selectTool = new SelectTool({
  container,
  camera,
  store,
  roadLayer,
  renderer,
  onSelect: (road, nodeInfo) => {
    if (road) {
      propertyPanel.showRoad(road, nodeInfo)
      updateStatus({ z: zOfSelection(road, nodeInfo) })
    } else {
      propertyPanel.showNothing()
      updateStatus({ z: null })
    }
  },
})
const penTool = new PenTool({
  container,
  camera,
  store,
  roadLayer,
  renderer,
  selectTool,
})

// store 变更 -> 渲染重建 + 自动路口 + 草稿自动保存（防抖）
let saveTimer = null
store.subscribe((map) => {
  roadLayer.sync(map.roads)
  // z 一致的道路交叉自动设为路口（共享节点，贝塞尔插值保形）
  if (applyIntersections(map.roads)) {
    roadLayer.sync(map.roads)
    selectTool.refresh()
  }
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => saveDraft(map), 500)
})

// 启动数据源：本地草稿优先，否则加载测试地图
const draft = loadDraft()
if (draft) {
  store.setMap(draft)
  updateStatus({ message: '已载入本地草稿' })
} else {
  fetch('/cities-map.json')
    .then((r) => (r.ok ? r.json() : null))
    .then((m) => {
      if (m) {
        store.setMap(m)
        updateStatus({ message: '已载入测试地图（cities-map.json）' })
      }
    })
    .catch(() => {})
}

onToolChange((id) => {
  if (id !== 'pen') penTool.cancel()
  if (id === 'pen' && camera.scale < BASE_SCALE) {
    // 钢笔模式回到 100%：始终按最高精度绘制（缩放仅用于浏览）
    camera.setScale(BASE_SCALE, {
      x: container.clientWidth / 2,
      y: container.clientHeight / 2,
    })
    updateStatus({ message: '钢笔模式：已回到 100%，绘制始终为最高精度' })
  }
  applyToolCursor()
})
onToggleChange((id, on) => {
  if (id === 'grid') grid.setVisible(on)
})

// ---- 尺寸自适应 ----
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
  if (getActiveTool() === 'pen') {
    updateStatus({ message: '钢笔模式锁定 100%，缩放仅用于浏览（切换工具可缩放）' })
    return
  }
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
syncStatus(camera)

// ---- 工具光标 ----
function applyToolCursor() {
  container.style.cursor = getActiveTool() === 'hand' ? 'grab' : 'default'
  updateStatus({ tool: getActiveTool() })
}
applyToolCursor()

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
      updateStatus({ message: `已载入存档 ${file.name}` })
    },
    (err) => updateStatus({ message: `载入失败：${err.message}` })
  )
})

initMenuBar({
  onNew,
  onOpen,
  onSave,
  onResetView: () => camera.reset(container.clientWidth / 2, container.clientHeight / 2),
})

// ---- 快捷键 ----
document.addEventListener('keydown', (e) => {
  const mod = e.ctrlKey || e.metaKey
  const key = e.key.toLowerCase()
  if (mod && key === 's') {
    e.preventDefault()
    onSave()
  } else if (mod && key === 'o') {
    e.preventDefault()
    onOpen()
  } else if (mod && key === 'n') {
    e.preventDefault()
    onNew()
  } else if ((e.key === 'Delete' || e.key === 'Backspace') && getActiveTool() === 'select') {
    e.preventDefault()
    selectTool.deleteSelected()
  }
})
