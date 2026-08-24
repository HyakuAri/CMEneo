/**
 * 应用入口：装配 UI 骨架（第 1 步）
 * 后续步骤将在此挂载核心渲染引擎（core）、数据模型（models）、
 * 状态管理（store）与各绘图工具（tools）。
 */
import './style.css'
import { initMenuBar } from './ui/menubar.js'
import { initToolbar } from './ui/toolbar.js'
import { initStatusBar, updateStatus } from './ui/statusbar.js'

initMenuBar()
initToolbar()
initStatusBar()

// 初始状态展示（第 2 步起由相机/工具事件驱动更新）
updateStatus({
  tool: 'select',
  zoom: 1,
  cursor: null,
  message: '就绪',
})
