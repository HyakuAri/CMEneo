/**
 * 区域类型预设（用户确认色板 + 类型级共享 Z）
 *
 * 区域 = 闭合多边形（陆地/绿地/水域），复用扁平节点数组（stride 7）。
 * 关键语义（用户确认）：
 *   - 预设色：陆地 #F1F3F9、绿地 #CAEEC7、水域 #A1DAF3；
 *   - 描边色默认 = 填充压暗 15%（darken 推导），可自定义；
 *   - Z 为类型级共享值（无逐块 Z）：陆地 < 绿地 < 水域，全部低于道路默认 z=0；
 *     创建/载入时区域对象 z 与全部节点 z 写为该类型 z。
 */

export const REGION_TYPES = {
  land: { label: '陆地', fill: '#F1F3F9' },
  green: { label: '绿地', fill: '#CAEEC7' },
  water: { label: '水域', fill: '#A1DAF3' },
}

/** 类型级共享 Z（陆地 < 绿地 < 水域，均低于道路默认 z=0） */
export const REGION_TYPE_Z = {
  land: -3,
  green: -2,
  water: -1,
}

export const REGION_TYPE_ORDER = ['land', 'green', 'water']

/** 按 id 取类型预设，未知回退陆地 */
export function getRegionType(id) {
  return REGION_TYPES[id] ?? REGION_TYPES.land
}

/** 按 id 取类型 z，未知取 land 的 -3 */
export function getRegionTypeZ(id) {
  return REGION_TYPE_Z[id] ?? REGION_TYPE_Z.land
}

/** 十六进制颜色压暗 ratio（0~1），返回 #RRGGBB（大写，与预设色板一致） */
export function darken(hex, ratio = 0.15) {
  const m = /^#?([0-9a-fA-F]{6})$/i.exec(String(hex || '').trim())
  if (!m) return hex || '#000000'
  const n = parseInt(m[1], 16)
  const r = Math.max(0, Math.round(((n >> 16) & 0xff) * (1 - ratio)))
  const g = Math.max(0, Math.round(((n >> 8) & 0xff) * (1 - ratio)))
  const b = Math.max(0, Math.round((n & 0xff) * (1 - ratio)))
  return '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase()
}
