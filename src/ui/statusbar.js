/**
 * 底部状态栏：当前工具 / 缩放比例 / 光标坐标 / 提示信息
 *
 * 坐标与缩放目前为占位值，第 2 步起由 Camera 与鼠标事件驱动更新：
 *   updateStatus({ tool, zoom, cursor: {x, y}, message })
 */

const TOOL_LABELS = {
  select: '选择',
  pen: '钢笔',
  region: '区域',
  rail: '铁路',
  poi: 'POI',
  basemap: '底图',
  hand: '抓手',
}

let els = null

export function initStatusBar() {
  const bar = document.querySelector('#status-bar')
  if (!bar) return

  bar.innerHTML =
    `<span>工具：<b class="status-value" data-field="tool">选择</b></span>` +
    `<span>缩放：<b class="status-value" data-field="zoom">100%</b></span>` +
    `<span>Z：<b class="status-value" data-field="z">—</b></span>` +
    `<span>坐标：<b class="status-value" data-field="cursor">—</b></span>` +
    `<span class="status-spacer"></span>` +
    `<span data-field="message">就绪</span>`

  els = {
    tool: bar.querySelector('[data-field="tool"]'),
    zoom: bar.querySelector('[data-field="zoom"]'),
    z: bar.querySelector('[data-field="z"]'),
    cursor: bar.querySelector('[data-field="cursor"]'),
    message: bar.querySelector('[data-field="message"]'),
  }
}

/** 局部更新：只写入传入的字段 */
export function updateStatus({ tool, zoom, z, cursor, message } = {}) {
  if (!els) return
  if (tool !== undefined) els.tool.textContent = TOOL_LABELS[tool] ?? tool
  if (zoom !== undefined) els.zoom.textContent = `${Math.round(zoom * 100)}%`
  if (z !== undefined) els.z.textContent = z == null ? '—' : String(z)
  if (cursor !== undefined) {
    // 坐标单位 km，小数位随缩放自适应（1m 精度起步）
    els.cursor.textContent =
      cursor == null ? '—' : `${fmt(cursor.x, cursor.decimals)}, ${fmt(cursor.y, cursor.decimals)}`
  }
  if (message !== undefined) els.message.textContent = message
}

/** 格式化坐标，消除负零显示 */
function fmt(v, decimals = 3) {
  const s = Number(v).toFixed(decimals)
  return s.startsWith('-0.') ? s.slice(1) : s
}
