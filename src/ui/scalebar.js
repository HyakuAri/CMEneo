/**
 * 实时比例尺（第 11 步）：画布右下角、缩放按钮上方
 *
 * 长度取 1/2/5×10^n 阶梯（niceDistance），数值按地图单位换算：
 * kmPerPx = crs.scale（km/世界单位） / camera.scale（px/世界单位）。
 * camera 缩放变化或地图单位变更时刷新。
 */

import { niceDistance, formatKm } from '../models/scaleUtils.js'

export function initScaleBar(container, camera, { getKmPerUnit = () => 1 } = {}) {
  const el = document.createElement('div')
  el.id = 'scale-bar'
  el.title = '当前比例尺（地图单位）'
  el.innerHTML = '<span class="scale-bar-line"></span><span class="scale-bar-label"></span>'
  container.appendChild(el)

  const line = el.querySelector('.scale-bar-line')
  const label = el.querySelector('.scale-bar-label')

  function refresh() {
    const kmPerPx = getKmPerUnit() / camera.scale
    const { km, px } = niceDistance(kmPerPx)
    if (px <= 0) {
      el.style.display = 'none'
      return
    }
    el.style.display = 'flex'
    line.style.width = `${Math.round(px)}px`
    label.textContent = formatKm(km)
  }

  camera.subscribe(refresh)
  return { refresh }
}
