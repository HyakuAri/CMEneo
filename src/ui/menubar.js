/**
 * 顶部菜单栏
 *
 * 菜单项当前为占位（点击后在状态栏提示“开发中”），
 * 后续步骤逐项接入真实行为：
 *   文件 → 新建/打开/保存/导出（第 12、16 步）
 *   编辑 → 撤销/重做（第 13 步）
 *   视图 → 缩放/重置视图（第 2 步）
 *   帮助 → 快捷键列表（第 15 步）
 */
import { updateStatus } from './statusbar.js'

const MENUS = [
  {
    label: '文件',
    items: [
      { label: '新建', hint: '新建地图' },
      { label: '打开…', hint: '加载存档' },
      { label: '保存', hint: '保存存档' },
      { label: '导出 PNG / SVG', hint: '导出图片或矢量图' },
    ],
  },
  {
    label: '编辑',
    items: [
      { label: '撤销', hint: 'Ctrl+Z' },
      { label: '重做', hint: 'Ctrl+Y' },
    ],
  },
  {
    label: '视图',
    items: [
      { label: '放大 / 缩小', hint: '缩放视图' },
      { label: '重置视图', hint: '回到初始视图' },
    ],
  },
  {
    label: '帮助',
    items: [{ label: '快捷键列表', hint: '查看快捷键' }],
  },
]

export function initMenuBar() {
  const bar = document.querySelector('#menu-bar')
  if (!bar) return

  bar.innerHTML = MENUS.map(
    (menu) =>
      `<button class="menu-item" data-menu="${menu.label}" title="${menu.label}">` +
      `${menu.label}<span class="menu-caret">▾</span></button>`
  ).join('')

  bar.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-menu]')
    if (!btn) return
    const menu = MENUS.find((m) => m.label === btn.dataset.menu)
    if (!menu) return
    // 占位：下拉菜单在第 15 步实现，当前先提示首个菜单项意图
    const first = menu.items[0]
    updateStatus({ message: `「${menu.label}」${first.label} · 功能开发中` })
  })
}
