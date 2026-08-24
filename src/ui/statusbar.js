/**
 * 底部状态栏：当前工具 / 缩放比例 / 光标坐标 / 提示信息
 *
 * 坐标与缩放目前为占位值，第 2 步起由 Camera 与鼠标事件驱动更新：
 *   updateStatus({ tool, zoom, cursor: {x, y}, message })
 */

const TOOL_LABELS = {
  select: '选择',
  pen: '钢笔',
  hand: '抓手',
}

let els = null

export function initStatusBar() {
  const bar = document.querySelector('#status-bar')
  if (!bar) return

  bar.innerHTML =
    `<span>工具：<b class="status-value" data-field="tool">选择</b></span>` +
    `<span>缩放：<b class="status-value" data-field="zoom">100%</b></span>` +
    `<span>坐标：<b class="status-value" data-field="cursor">—</b></span>` +
    `<span class="status-spacer"></span>` +
    `<span data-field="message">就绪</span>`

  els = {
    tool: bar.querySelector('[data-field="tool"]'),
    zoom: bar.querySelector('[data-field="zoom"]'),
    cursor: bar.querySelector('[data-field="cursor"]'),
    message: bar.querySelector('[data-field="message"]'),
  }
}

/** 局部更新：只写入传入的字段 */
export function updateStatus({ tool, zoom, cursor, message } = {}) {
  if (!els) return
  if (tool !== undefined) els.tool.textContent = TOOL_LABELS[tool] ?? tool
  if (zoom !== undefined) els.zoom.textContent = `${Math.round(zoom * 100)}%`
  if (cursor !== undefined) {
    els.cursor.textContent =
      cursor == null ? '—' : `${Math.round(cursor.x)}, ${Math.round(cursor.y)}`
  }
  if (message !== undefined) els.message.textContent = message
}
