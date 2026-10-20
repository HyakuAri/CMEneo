/**
 * 道路分级预设样式表（第 3 步）
 *
 * 宽度为屏幕像素语义：渲染时按 1/scale 折算为世界单位，
 * 使道路在屏幕上保持恒定宽度（缩放 ≥10% 时；<10% 宽度随缩放成正比，见 RoadRenderer）。
 * 样式字段：fill = 路面填充（描边路径颜色），stroke = 描边/轮廓颜色。
 *
 * 快速路：fill #F9D6A4，stroke #EFB577，宽 16px
 * 主路：fill #FBEDC0，stroke #F7CF91，宽 12px
 * 次级：fill #FFFFFF，stroke #BBC3BF，宽 8px
 * 支路：fill #FFFFFF，stroke #BBC3BF，宽 4px
 */

export const ROAD_PRESETS = {
  expressway: {
    id: 'expressway',
    label: '快速路',
    width: 16,
    fill: '#F9D6A4',
    stroke: '#EFB577',
  },
  primary: {
    id: 'primary',
    label: '主路',
    width: 12,
    fill: '#FBEDC0',
    stroke: '#F7CF91',
  },
  secondary: {
    id: 'secondary',
    label: '次级',
    width: 8,
    fill: '#FFFFFF',
    stroke: '#BBC3BF',
  },
  branch: {
    id: 'branch',
    label: '支路',
    width: 4,
    fill: '#FFFFFF',
    stroke: '#BBC3BF',
  },
}

export const ROAD_PRESET_ORDER = ['expressway', 'primary', 'secondary', 'branch']

/** 等级排序权重（同 z 时：快速路最上、支路最下） */
export const ROAD_GRADE_RANK = {
  expressway: 3,
  primary: 2,
  secondary: 1,
  branch: 0,
}

/** 按 id 取预设，未知 id 回退到次级 */
export function getRoadPreset(id) {
  return ROAD_PRESETS[id] ?? ROAD_PRESETS.secondary
}

/** 按 id 取等级排序权重，未知 id 取 0 */
export function getGradeRank(id) {
  return ROAD_GRADE_RANK[id] ?? 0
}
