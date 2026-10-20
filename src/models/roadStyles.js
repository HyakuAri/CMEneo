/**
 * 道路样式（用户确认：一切都是样式说话）
 *
 * 样式 = { id, name, preset(道路等级), width(默认宽度), fill(道路填充), stroke(道路描边) }
 *   - 内置 4 个预设样式：快速路 / 主路 / 次级 / 支路（来自 roadPresets）；
 *   - 自定义样式存于 map.styles（用户可创建，颜色在创建时自定义，之后不可直接改）；
 *   - 宽度仍可自由调整（road.width / nodeStyles.width 覆盖样式默认宽度）。
 *
 * 应用粒度：
 *   - 道路级：写入 preset/width/fill/stroke（含 styleId 引用）；
 *   - 节点/线段级：写入该节点（段起点）nodeStyles 覆盖 { fill, stroke, width }（等级不适用段级）。
 */

import { ROAD_PRESETS, ROAD_PRESET_ORDER } from './roadPresets.js'

/** 内置预设样式（id = `preset:${presetId}`） */
export const BUILTIN_STYLES = ROAD_PRESET_ORDER.map((id) => ({
  id: `preset:${id}`,
  name: ROAD_PRESETS[id].label,
  preset: id,
  width: ROAD_PRESETS[id].width,
  fill: ROAD_PRESETS[id].fill,
  stroke: ROAD_PRESETS[id].stroke,
  builtin: true,
}))

const DEFAULT_STYLE = BUILTIN_STYLES.find((s) => s.preset === 'secondary') ?? BUILTIN_STYLES[0]

/** 创建自定义样式（存 map.styles） */
export function createCustomStyle({ name, preset = 'secondary', width, fill, stroke }) {
  const base = ROAD_PRESETS[preset] ?? ROAD_PRESETS.secondary
  return {
    id: `style_${Math.random().toString(36).slice(2, 10)}`,
    name: name || '自定义样式',
    preset: base.id,
    width: width ?? base.width,
    fill: fill ?? base.fill,
    stroke: stroke ?? base.stroke,
    builtin: false,
  }
}

/** 按 id 取样式（内置或自定义），未知回退默认次级 */
export function getStyleById(id, customStyles = []) {
  if (!id) return DEFAULT_STYLE
  return (
    BUILTIN_STYLES.find((s) => s.id === id) ||
    (Array.isArray(customStyles) ? customStyles.find((s) => s.id === id) : undefined) ||
    DEFAULT_STYLE
  )
}

/** 全部样式（内置 + 自定义） */
export function allStyles(customStyles = []) {
  return [...BUILTIN_STYLES, ...(Array.isArray(customStyles) ? customStyles : [])]
}
