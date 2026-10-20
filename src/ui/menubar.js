/**
 * 顶部菜单栏（下拉菜单）
 *
 * 文件：新建 / 打开 / 保存 / 导出 PNG… / 导出 SVG… / 导出 GeoJSON / 导入底图… / 底图设置…
 * 编辑：撤销/重做/复制/剪切/粘贴（第 13 步）
 * 视图：重置视图
 * 设置：地图单位…（第 11 步）
 * 帮助：快捷键列表（第 15 步）
 * 导出：第 16 步（PNG/SVG 弹窗选范围与倍率；GeoJSON 直接导出）
 */

import { updateStatus } from './statusbar.js'

export function initMenuBar({
  onNew,
  onOpen,
  onSave,
  onExportPng,
  onExportSvg,
  onExportGeoJSON,
  onUndo,
  onRedo,
  onCopy,
  onCut,
  onPaste,
  onResetView,
  onImportBasemap,
  onBasemapSettings,
  onMapUnit,
} = {}) {
  const bar = document.querySelector('#menu-bar')
  if (!bar) return

  const menus = [
    {
      label: '文件',
      items: [
        { id: 'new', label: '新建', hint: 'Ctrl+N' },
        { id: 'open', label: '打开…', hint: 'Ctrl+O' },
        { id: 'save', label: '保存', hint: 'Ctrl+S' },
        { id: 'export-png', label: '导出 PNG…', hint: '高清位图（范围/倍率可选）' },
        { id: 'export-svg', label: '导出 SVG…', hint: '矢量图（范围可选）' },
        { id: 'export-geojson', label: '导出 GeoJSON', hint: '道路/区域/铁路/POI 数据' },
        { id: 'import-basemap', label: '导入底图…', hint: '上传图片并校准比例' },
        { id: 'basemap-settings', label: '底图设置…', hint: '透明度/位置/导出/删除' },
      ],
    },
    {
      label: '编辑',
      items: [
        { id: 'undo', label: '撤销', hint: 'Ctrl+Z' },
        { id: 'redo', label: '重做', hint: 'Ctrl+Shift+Z / Ctrl+Y' },
        { id: 'copy', label: '复制', hint: 'Ctrl+C' },
        { id: 'cut', label: '剪切', hint: 'Ctrl+X' },
        { id: 'paste', label: '粘贴', hint: 'Ctrl+V' },
      ],
    },
    {
      label: '视图',
      items: [{ id: 'reset-view', label: '重置视图', hint: '恢复 100%' }],
    },
    {
      label: '设置',
      items: [{ id: 'map-unit', label: '地图单位…', hint: '1 世界单位 = X km' }],
    },
    {
      label: '帮助',
      items: [{ id: 'shortcuts', label: '快捷键列表', hint: '第 15 步' }],
    },
  ]

  const ACTIONS = {
    new: onNew,
    open: onOpen,
    save: onSave,
    'export-png': onExportPng,
    'export-svg': onExportSvg,
    'export-geojson': onExportGeoJSON,
    undo: onUndo,
    redo: onRedo,
    copy: onCopy,
    cut: onCut,
    paste: onPaste,
    'import-basemap': onImportBasemap,
    'basemap-settings': onBasemapSettings,
    'reset-view': onResetView,
    'map-unit': onMapUnit,
  }

  bar.innerHTML = menus
    .map(
      (m) =>
        `<button class="menu-item" data-menu="${m.label}">${m.label}<span class="menu-caret">▾</span></button>`
    )
    .join('')

  let dropdown = null

  function closeDropdown() {
    if (dropdown) {
      dropdown.remove()
      dropdown = null
    }
  }

  bar.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-menu]')
    if (!btn) return
    e.stopPropagation()
    closeDropdown()
    const menu = menus.find((m) => m.label === btn.dataset.menu)

    dropdown = document.createElement('div')
    dropdown.className = 'menu-dropdown'
    dropdown.innerHTML = menu.items
      .map(
        (it) =>
          `<button type="button" class="menu-dropdown-item" data-item="${it.id}">` +
          `<span>${it.label}</span><span class="menu-dropdown-hint">${it.hint}</span></button>`
      )
      .join('')

    // 定位到菜单按钮正下方
    const rect = btn.getBoundingClientRect()
    dropdown.style.left = rect.left + 'px'
    dropdown.style.top = rect.bottom + 2 + 'px'
    document.body.appendChild(dropdown)

    dropdown.addEventListener('click', (ev) => {
      const item = ev.target.closest('[data-item]')
      if (!item) return
      const action = ACTIONS[item.dataset.item]
      if (action) action()
      else updateStatus({ message: `「${menu.label}」功能开发中` })
      closeDropdown()
    })
  })

  // 点击菜单栏与下拉以外区域关闭下拉
  document.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('.menu-dropdown') && !e.target.closest('.menu-item')) {
      closeDropdown()
    }
  })
}
