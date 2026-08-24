/**
 * 应用入口（第 2 步）：装配核心渲染引擎
 *   相机（Camera）+ 分级网格（GridRenderer）+ fabric 画布（Renderer）
 *   + 平移缩放交互（CameraControls）+ 缩放控件
 * 后续步骤将在此挂载数据模型（models）、状态管理（store）与绘图工具（tools）。
 */
import './style.css'
import { Camera, BASE_SCALE } from './core/Camera.js'
import { GridRenderer } from './core/GridRenderer.js'
import { Renderer } from './core/Renderer.js'
import { CameraControls } from './core/CameraControls.js'
import { initMenuBar } from './ui/menubar.js'
import {
  initToolbar,
  onToolChange,
  onToggleChange,
  getActiveTool,
} from './ui/toolbar.js'
import { initStatusBar, updateStatus } from './ui/statusbar.js'
import { initZoomControl } from './ui/zoom-control.js'

initMenuBar()
initToolbar()
initStatusBar()

// ---- 画布与相机 ----
const container = document.querySelector('#canvas-container')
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

// 初始视图：世界原点置于画布中心（触发网格与画布同步）
camera.reset(container.clientWidth / 2, container.clientHeight / 2)

// ---- 状态栏与缩放控件联动 ----
const zoomControl = initZoomControl(container, {
  onZoomIn: () => zoomAtCenter(1.25),
  onZoomOut: () => zoomAtCenter(1 / 1.25),
  onReset: () =>
    camera.reset(container.clientWidth / 2, container.clientHeight / 2),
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
syncStatus(camera)

// ---- 工具切换：光标样式 + 状态栏 ----
function applyToolCursor() {
  container.style.cursor = getActiveTool() === 'hand' ? 'grab' : 'default'
  updateStatus({ tool: getActiveTool() })
}
onToolChange(applyToolCursor)
applyToolCursor()

// ---- 开关联动：网格显隐 ----
onToggleChange((id, on) => {
  if (id === 'grid') grid.setVisible(on)
})
