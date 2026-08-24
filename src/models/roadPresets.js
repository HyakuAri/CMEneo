/**
 * 道路分级预设样式表（第 3 步）
 *
 * 宽度为屏幕像素语义：渲染时按 1/scale 折算为世界单位，
 * 使道路在屏幕上保持恒定宽度（第 4 步 RoadRenderer 落实）。
 *
 * 主路：路面 #FBEDC0，轮廓 #F7CF91，宽 12px
 * 次路：路面 #FFFFFF，轮廓 #BBC3BF，宽 8px
 * 支路：路面 #FFFFFF，轮廓 #BBC3BF，宽 4px
 */

export const ROAD_PRESETS = {
  primary: {
    id: 'primary',
    label: '主路',
    width: 12,
    color: '#FBEDC0',
    outlineColor: '#F7CF91',
  },
  secondary: {
    id: 'secondary',
    label: '次路',
    width: 8,
    color: '#FFFFFF',
    outlineColor: '#BBC3BF',
  },
  branch: {
    id: 'branch',
    label: '支路',
    width: 4,
    color: '#FFFFFF',
    outlineColor: '#BBC3BF',
  },
}

export const ROAD_PRESET_ORDER = ['primary', 'secondary', 'branch']

/** 按 id 取预设，未知 id 回退到次路 */
export function getRoadPreset(id) {
  return ROAD_PRESETS[id] ?? ROAD_PRESETS.secondary
}
