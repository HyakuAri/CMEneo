/**
 * 单位换算与比例尺/校准纯函数（第 11 步：比例尺与底图校准）
 *
 * 约定：crs.scale = 每 1 世界单位 = X 千米（默认 1，即 1 世界单位 = 1km）。
 * 常用单位 -> 千米换算表；校准公式（方案二：图片比例尺两点定距）。
 */

/** 常用单位 -> 千米 */
export const UNIT_TO_KM = {
  m: 0.001,
  km: 1,
  li: 0.5, // 市里
  mile: 1.609344, // 英里
}

/** 校准弹窗单位选项（custom = 自定义，按米） */
export const UNIT_OPTIONS = [
  { id: 'km', label: '千米' },
  { id: 'm', label: '米' },
  { id: 'li', label: '里' },
  { id: 'mile', label: '英里' },
  { id: 'custom', label: '自定义（米）' },
]

/** 距离换算为千米：value + 单位（custom 按 customMeters 米折算） */
export function toKm(value, unitId, customMeters = 1) {
  const v = Number(value)
  if (!Number.isFinite(v) || v <= 0) return 0
  if (unitId === 'custom') {
    const m = Number(customMeters)
    if (!Number.isFinite(m) || m <= 0) return 0
    return (v * m) / 1000
  }
  return v * (UNIT_TO_KM[unitId] ?? 1)
}

/** 世界单位 <-> 千米（crs.scale = km per world unit，默认 1） */
export function kmToWorld(km, crsScale = 1) {
  return km / (crsScale > 0 ? crsScale : 1)
}
export function worldToKm(wu, crsScale = 1) {
  return wu * (crsScale > 0 ? crsScale : 1)
}

/**
 * nice 距离选取：在 [minPx, maxPx] 屏幕长度约束内选 1/2/5×10^n 阶梯距离（千米）。
 * kmPerPx = 当前缩放每像素对应的千米数（= crs.scale / camera.scale）。
 * 返回 { km, px }；无满足区间的极端缩放下取最接近 maxPx 的候选。
 */
export function niceDistance(kmPerPx, minPx = 60, maxPx = 120) {
  if (!(kmPerPx > 0)) return { km: 0, px: 0 }
  const candidates = []
  for (let e = -2; e <= 5; e++) {
    const base = 10 ** e
    for (const m of [1, 2, 5]) candidates.push(m * base)
  }
  candidates.sort((a, b) => a - b)
  for (const km of candidates) {
    const px = km / kmPerPx
    if (px >= minPx && px <= maxPx) return { km, px }
  }
  let best = candidates[0]
  let bestScore = Infinity
  for (const km of candidates) {
    const px = km / kmPerPx
    const score = Math.abs(px - maxPx)
    if (score < bestScore) {
      bestScore = score
      best = km
    }
  }
  return { km: best, px: best / kmPerPx }
}

/** 千米 -> 友好标签（<1km 用 m；≥100km 取整） */
export function formatKm(km) {
  if (km < 1) return `${Math.round(km * 1000)} m`
  if (km >= 100) return `${Math.round(km)} km`
  return `${Math.round(km * 100) / 100} km`
}

/**
 * 校准（方案二）：图片自然宽 naturalW（px），两点间自然像素 distPx 代表 realKm 千米
 * -> 图片世界宽（worldWidth，世界单位）。纵横比由调用方按 naturalH/naturalW 保持。
 */
export function calibrateWorldWidth(naturalW, distPx, realKm, crsScale = 1) {
  if (!(naturalW > 0) || !(distPx > 0) || !(realKm > 0)) return 0
  return kmToWorld((naturalW * realKm) / distPx, crsScale)
}

/** 十六进制颜色校验（#rgb / #rrggbb / #rrggbbaa） */
export function isHexColor(v) {
  return typeof v === 'string' && /^#[0-9a-f]{3,8}$/i.test(v)
}
