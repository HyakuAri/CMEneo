/**
 * 铁路预设（轨道交通/航线）
 *
 * 铁路 = 曲线（复用扁平节点数组 stride 7），与道路同空间 Z（逐条可调），typeRank=2（渲染在道路之上，同 z 时）。
 * 样式（用户确认，第 9 部分）：
 *   - rail  铁路：宽 6px，黑色描边，内部黑白相间线段（双层渲染：黑底 + 白色等距短线段，形成黑白交替）。
 *   - metro 地铁：宽 3px，只有填充（单色实线，无描边）。
 *   - air   航线：宽 8px，虚线（蓝色）。
 * 字段：fill = 线体主色（地铁/航线的单色；铁路内部白色），stroke = 描边色（仅铁路双层使用，黑），
 *       dashed = 虚线开关（地铁/航线用；铁路固定黑白相间图案，不受 dashed 影响）。
 * 渲染判定：preset === 'rail' 走双层黑白相间渲染，其余单层按 fill + dashed。
 */

export const RAIL_PRESETS = {
  rail: { id: 'rail', label: '铁路', width: 6, fill: '#ffffff', stroke: '#111111', dashed: false },
  metro: { id: 'metro', label: '地铁', width: 3, fill: '#4A5F70', dashed: false },
  // 航线：宽 8px 虚线；虚线间隔放宽（dash 30px / gap 30px，屏幕恒定，随缩放按 k/scale 折算）
  air: { id: 'air', label: '航线', width: 3, fill: '#5B8DEF', dashed: true, dashArray: [30, 30] },
}

export const RAIL_PRESET_ORDER = ['rail', 'metro', 'air']

/** 按 id 取预设，未知回退铁路 */
export function getRailPreset(id) {
  return RAIL_PRESETS[id] ?? RAIL_PRESETS.rail
}

/** 样式简述（按钮提示/状态栏用）：形态描述，如「6px，黑描边+黑白相间」 */
export function describeRailPreset(id) {
  if (id === 'rail') return '6px，黑描边+黑白相间'
  const p = RAIL_PRESETS[id]
  if (!p) return ''
  return id === 'air' ? `${p.width}px，虚线` : `${p.width}px，实线`
}
