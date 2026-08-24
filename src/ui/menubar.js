/**
 * 顶部菜单栏（下拉菜单）
 *
 * 文件：新建 / 打开 / 保存（已实现，快捷键 Ctrl+N/O/S）
 * 编辑：撤销/重做（第 13 步）
 * 视图：重置视图（已实现）
 * 帮助：快捷键列表（第 15 步）
 *
 * 其余菜单项点击后仅在状态栏提示，占位行为。
 */

import { updateStatus } from './statusbar.js'

export function initMenuBar({ onNew, onOpen, onSave, onResetView } = {}) {
  const bar = document.querySelector('#menu-bar')
  if (!bar) return

  const menus = [
    {
      label: '文件',
      items: [
        { id: 'new', label: '新建', hint: 'Ctrl+N' },
        { id: 'open', label: '打开…', hint: 'Ctrl+O' },
        { id: 'save', label: '保存', hint: 'Ctrl+S' },
      ],
    },
    {
      label: '编辑',
      items: [
        { id: 'undo', label: '撤销', hint: 'Ctrl+Z（第 13 步）' },
        { id: 'redo', label: '重做', hint: 'Ctrl+Y（第 13 步）' },
      ],
    },
    {
      label: '视图',
      items: [{ id: 'reset-view', label: '重置视图', hint: '恢复 100%' }],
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
    'reset-view': onResetView,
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
