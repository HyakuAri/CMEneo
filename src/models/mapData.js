/**
 * 地图数据根结构（JSON Schema，第 3 步）
 *
 * {
 *   "version": 1,
 *   "crs": { "type": "local", "scale": 1 },
 *   "background": "transparent",  // 地图背景：transparent | land | green | water
 *   "roads":   [ { "id", "z", "preset", "width", "fill", "stroke", "nodeStyles", "points": [x,y,z,...] } ],
 *   "regions": [ { "id", "type": "land|green|water", "fill", "stroke", "opacity", "points": [x,y,z,...] } ],
 *   "rails":   [ { "id", "z", "preset", "width", "fill", "stroke", "dashed", "points": [x,y,z,...] } ],
 *   "pois":    [ { "id", "x", "y", "icon", "label" } ]
 * }
 *
 * 道路样式字段（用户确认命名）：fill = 路面填充色，stroke = 描边色，width = 屏幕像素宽度；
 * nodeStyles = 节点级样式覆盖数组（与节点数对齐，元素 null 或 { fill?, stroke?, width? }）。
 * 区域语义（用户确认）：Z 为类型级共享值（陆地 -3 < 绿地 -2 < 水域 -1，低于道路 z=0），
 * 无逐块 Z 编辑；fill/stroke 缺省取类型预设（stroke 默认 = fill 压暗 15%）。
 *
 * 数据与渲染完全分离：本模块只负责数据形态与默认值，不触碰画布。
 * 道路样式字段由预设（roadPresets）填充默认值，允许按条覆盖。
 */
import { getRoadPreset } from './roadPresets.js'
import { getRegionType, getRegionTypeZ, darken } from './regionPresets.js'
import { resolveRegionPreset } from './landUsePresets.js'
import { getRailPreset } from './railPresets.js'
import { getPoiIcon, getPoiIconColor } from './poiPresets.js'
import { normalizePoints, roundCoord } from './nodes.js'

export function createEmptyMap() {
  return {
    version: 1,
    crs: { type: 'local', scale: 1 }, // scale = 每 1 世界单位 = X km（默认 1，第 11 步可改）
    background: 'transparent', // 地图背景：transparent | land | green | water | #hex 自定义色
    roads: [],
    regions: [],
    rails: [],
    pois: [],
    texts: [], // 纯净文字注记（第 19 步）：[{ id, x, y, text, size, color, rotation, align, visible, locked }]
    styles: [], // 自定义道路样式（样式 = 等级 + 默认宽度 + 填充 + 描边）
    basemaps: [], // 底图（第 11 步，多图）：[{ id, src, originalName, x, y, worldWidth, worldHeight, rotation, visible, opacity }]
    poiIcons: [], // 自定义 POI 图标（第 11 步）：[{ id, name, svg }]
  }
}

/** 名称净化：字符串则 trim 后返回（空串 -> undefined），否则 undefined。
 *  ★ 语义：name 有值 = 用户编辑过（路名过滤开关只显示这类）；未编辑 = undefined。 */
export function cleanName(v) {
  return typeof v === 'string' && v.trim() ? v.trim() : undefined
}

/** 判断对象是否有"用户编辑过的名称"（路名等自动注记只显示这类）
 *  - 道路/区域/铁路：name 有值即算；
 *  - POI：labelCustom 标记（label 缺省为图标名，不算用户编辑）；
 *  - 文字注记：其 text 本身就是用户输入。 */
export function hasCustomName(obj) {
  if (!obj) return false
  if (obj.labelCustom === true) return true
  return !!cleanName(obj.name)
}

/**
 * 创建底图数据对象（第 11 步，多图）：
 *   - src = 用户原始图片 dataURL（不压缩，6000px 级大图细节全保留；渲染/持久化/导出同一份）；
 *   - x/y = 图片左上角世界坐标；worldWidth/worldHeight = 世界单位（保持纵横比）；
 *   - rotation = 旋转角（度，默认 0，围绕图片中心）；visible/opacity 显隐与透明度（0~1）。
 */
export function createBasemap({ id, src, originalName, x = 0, y = 0, worldWidth = 0, worldHeight = 0, rotation = 0, visible = true, opacity = 1 } = {}) {
  return { id, src, originalName, x, y, worldWidth, worldHeight, rotation, visible, opacity }
}

/** 创建道路数据对象（points 为扁平节点数组，自动归一化到 stride 5）
 *  可见性/锁定（第 19 步）：visible=false 不渲染（导出同样不含），locked=true 不可编辑但可选；
 *  name 为空 = 未编辑（路名注记默认不显示未编辑名称）。 */
export function createRoad({ id, z = 0, preset = 'secondary', points = [], closed = false, ...overrides } = {}) {
  const p = getRoadPreset(preset)
  return {
    id,
    z,
    preset,
    styleId: `preset:${preset}`,
    width: p.width,
    fill: p.fill,
    stroke: p.stroke,
    closed,
    nodeStyles: [],
    points: normalizePoints(points),
    visible: true,
    locked: false,
    ...overrides,
  }
}

/**
 * 创建区域数据对象（闭合多边形，用户确认语义）：
 *   - Z 为类型级共享值：region.z 与全部节点 z = 预设 z（陆地 -3 < 绿地 -2 < 水域 -1）；
 *   - fill/stroke 缺省取类型预设（stroke 缺省 = fill 压暗 15%）；opacity 默认 1。
 *   - preset（第 19 步）：特殊用地类型 id（学校/商场…）——缺省 = 基础 type；
 *     取值走 landUsePresets（含配色 + 类型级 z），不引入逐块 Z。
 */
export function createRegion({ id, type = 'land', preset: presetId, fill, stroke, opacity = 1, points = [] } = {}) {
  const spec = resolveRegionPreset(presetId, type)
  const pts = normalizePoints(points)
  for (let k = 2; k < pts.length; k += 7) pts[k] = spec.z // 节点 z 写类型 z
  return {
    id,
    // 特殊用地（preset=landuse）时 type 归到其基础类型（旧字段兼容 + 图层分组回退）
    type: spec.baseType ?? type,
    preset: spec.id,
    z: spec.z,
    fill: fill ?? spec.fill,
    stroke: stroke ?? spec.stroke ?? darken(spec.fill, 0.15),
    opacity,
    closed: true,
    points: pts,
    visible: true,
    locked: false,
  }
}

/**
 * 创建铁路数据对象（轨道交通/航线）：
 *   - 与道路同空间 Z（逐条可调，默认 0），节点 z 与 rail.z 同步；
 *   - width/fill/stroke/dashed 缺省取样式预设（rail 6px 黑描边+黑白相间 / metro 3px 纯填充 / air 8px 虚线）；
 *   - closed 可选（环线）。
 */
export function createRail({ id, z = 0, preset = 'rail', width, fill, stroke, dashed, points = [], closed = false } = {}) {
  const p = getRailPreset(preset)
  const pts = normalizePoints(points)
  for (let k = 2; k < pts.length; k += 7) pts[k] = z // 节点 z 同步 rail.z
  return {
    id,
    z,
    preset,
    width: width ?? p.width,
    fill: fill ?? p.fill,
    stroke: stroke ?? p.stroke,
    dashed: dashed ?? p.dashed,
    closed,
    points: pts,
    visible: true,
    locked: false,
  }
}

/**
 * 创建纯净文字注记（第 19 步）：
 *   - x/y = 锚点世界坐标（align 决定锚点相对文字的方位，默认居中）；
 *   - size = 屏幕像素字号；color = 字色；stroke = 描边色（默认白，双层 Text 的下层）；
 *   - rotation = 旋转角（度）；visible/locked 与其它对象一致。
 */
export function createText({
  id,
  x = 0,
  y = 0,
  text = '',
  size = 28,
  color = '#3C4658',
  stroke = '#FFFFFF',
  rotation = 0,
  align = 'center',
  visible = true,
  locked = false,
} = {}) {
  const cx = typeof x === 'number' && Number.isFinite(x) ? x : 0
  const cy = typeof y === 'number' && Number.isFinite(y) ? y : 0
  return {
    id,
    x: roundCoord(cx),
    y: roundCoord(cy),
    text: typeof text === 'string' ? text : '',
    size: Number.isFinite(size) && size > 0 ? size : 28,
    color,
    stroke,
    rotation: Number.isFinite(rotation) ? rotation : 0,
    align,
    visible: visible !== false,
    locked: locked === true,
  }
}

/**
 * 创建 POI 数据对象（地图标记，第 11 步）：
 *   - x/y = 尖端锚点世界坐标（水滴尖端 = 鼠标点击点），roundCoord 1mm 精度；
 *   - icon = 内置图标 id（POI_ICONS 键）或 'custom:<poiIconId>'（自定义导入）；
 *   - label = **显示文本**（缺省 = 图标默认名，渲染行为不变）；
 *   - labelCustom = 用户是否编辑过名称（★ 路名/POI 注记"仅显示自定义名称"过滤的依据）；
 *   - color 缺省 = 图标组色（自定义回退默认组色）；
 *   - fixed = 是否"不随缩放变化"（per-POI 属性）：开启后任何缩放保持大小、<2% 也不隐藏。
 */
export function createPoi({ id, x = 0, y = 0, icon = 'default', label, color, fixed = false, labelCustom } = {}) {
  const preset = getPoiIcon(icon)
  const cx = typeof x === 'number' && Number.isFinite(x) ? x : 0
  const cy = typeof y === 'number' && Number.isFinite(y) ? y : 0
  const custom = cleanName(label)
  return {
    id,
    x: roundCoord(cx),
    y: roundCoord(cy),
    icon,
    label: custom ?? preset.name,
    labelCustom: labelCustom !== undefined ? labelCustom === true : !!custom,
    color: color ?? getPoiIconColor(icon),
    fixed: fixed === true,
    visible: true,
    locked: false,
  }
}
