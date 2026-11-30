/**
 * 地标注记渲染器（第 19 步）：道路名称 + 纯净文字注记
 *
 * 复用 POI 已验收的**双层 Text** 方案（用户确认勿改）：
 *   下层 = 白色描边轮廓（fill:'transparent'，rank 0），上层 = 填充主体（stroke:'transparent'，rank 1）；
 *   填充永远盖住描边内部，描边不会吃掉字身。
 *
 * 尺寸语义：字号/描边为**屏幕像素**，按 `px / camera.scale × pixelFactor` 折算成世界单位
 *   -> 编辑与导出（1x/2x/4x）都保持屏幕恒定，与上一轮导出修复的折算约定一致。
 *
 * 布局：位置/角度来自 `core/labelLayout.js`（纯函数，含同名近邻融合与碰撞避让），
 *   本渲染器只负责"把布局结果画出来"，不做任何布局决策。
 */

import { Text as FabricText } from 'fabric'
import { BASE_SCALE } from './Camera.js'
import { LABEL_DEFAULTS } from './labelLayout.js'

/** 道路名称与纯净文字的字色/描边缺省 */
export const LABEL_COLOR = '#3C4658'
export const LABEL_STROKE = '#FFFFFF'
export const LABEL_STROKE_PX = 2.5
const FONT_FAMILY = "PingFang SC, Microsoft YaHei, Hei, Arial, sans-serif"

export class LabelRenderer {
  /**
   * @param {import('./Renderer.js').Renderer} renderer fabric 画布封装
   * @param {import('./Camera.js').Camera} camera
   * @param {{getTexts?: () => object[]}} opts
   */
  constructor(renderer, camera, { getTexts } = {}) {
    this.renderer = renderer
    this.camera = camera
    this.getTexts = getTexts || (() => [])
    this._keys = new Set()
    this._lastScale = camera.scale
    this._highlightIds = new Set()
  }

  /** 提交一次布局结果（道路名 + 文字注记）：全量替换本层对象 */
  sync({ roadLabels = [], textLabels = [], totalTexts = 0 } = {}) {
    const scale = this.camera.scale
    const pf = this.camera.pixelFactor
    for (const key of this._keys) this.renderer.removeObject(key)
    this._keys.clear()

    // typeRank 2.5：铁路（2）之上、POI（3）之下；zoneRank/groupKey 保持默认
    roadLabels.forEach((p, i) => {
      if (p.dropped) return
      this._emit(`rlabel:${i}`, p.x, p.y, p.angle, p.name, {
        sizePx: LABEL_DEFAULTS.fontSizePx, // 与布局引擎的估宽口径一致（避免碰撞判断与实渲染不符）
        color: LABEL_COLOR,
        stroke: LABEL_STROKE,
        rank: 2.5,
        order: i,
        selected: this._highlightIds.has(p.roadIds?.[0]),
      }, scale, pf)
    })

    textLabels.forEach((t, i) => {
      if (t.dropped) return
      const obj = (this.getTexts() || []).find((x) => x.id === t.id)
      this._emit(`tlabel:${t.id}`, t.x, t.y, t.angle, t.text, {
        sizePx: t.size,
        color: obj?.color || LABEL_COLOR,
        stroke: obj?.stroke || LABEL_STROKE,
        rank: 2.6,
        order: i,
        selected: this._highlightIds.has(t.id),
      }, scale, pf, { textId: t.id })
    })

    void totalTexts
    this.renderer.sortObjects()
    this.renderer.canvas.requestRenderAll()
  }

  /** 高亮集合（选中对象优先显示时同时高亮） */
  setHighlight(ids) {
    this._highlightIds = new Set(ids || [])
  }

  /**
   * 拖动中的**实时位置更新**（第 19 步补充：文字注记拖动要有预览）。
   *
   * 为什么不能走 sync()：拖动每帧重建整层注记会重算布局与避让（大图卡顿）。
   * 这里只把该注记的**双层 Text 对象**按新的世界锚点搬到对应位置——
   * O(1)、无布局重算，拖动过程丝滑；松手后 store 变更再触发一次正式重排。
   */
  moveText(id, worldX, worldY) {
    const keyO = `lblo:tlabel:${id}`
    const keyB = `lblb:tlabel:${id}`
    const objO = this.renderer.objects?.get(keyO)
    const objB = this.renderer.objects?.get(keyB)
    const left = worldX - this.camera.baseX
    const top = worldY - this.camera.baseY
    for (const obj of [objO, objB]) {
      if (!obj) continue
      obj.set({ left, top })
      obj.setCoords?.()
    }
    if (objO || objB) this.renderer.canvas.requestRenderAll()
  }

  /** 注册一组双层 Text（下层描边 + 上层填充，坐标完全重合） */
  _emit(key, x, y, angle, text, style, scale, pf, extra = {}) {
    const bx = this.camera.baseX
    const by = this.camera.baseY
    const size = (style.sizePx / scale) * pf
    const strokeW = (LABEL_STROKE_PX / scale) * pf
    const left = x - bx
    const top = y - by
    const base = {
      left,
      top,
      angle: angle || 0,
      fontSize: size,
      fontFamily: FONT_FAMILY,
      originX: 'center',
      originY: 'center',
      objectCaching: false, // ★ 矢量重绘（全项目一致）
      selectable: false,
    }
    const data = {
      typeRank: style.rank,
      groupKey: 0,
      roadOrder: style.order,
      segOrder: 0,
      zoneRank: 0,
      groupKind: extra.textId ? 'text' : null,
      groupCat: extra.textId ? 'all' : null,
      visible: true,
      labelText: true,
    }
    const outline = new FabricText(text, {
      ...base,
      fill: 'transparent',
      stroke: style.stroke,
      strokeWidth: strokeW,
      paintFirst: 'fill',
      strokeLineJoin: 'round',
    })
    outline.set('fill', 'transparent') // 双保险（防 paintFirst 与填充交互）
    const body = new FabricText(text, {
      ...base,
      fill: style.color,
      stroke: 'transparent',
      strokeWidth: 0,
    })
    body.set('fill', style.color)
    const bounds = {
      x1: x - (String(text).length * style.sizePx) / 2 / scale,
      y1: y - (style.sizePx * 1.2) / 2 / scale,
      x2: x + (String(text).length * style.sizePx) / 2 / scale,
      y2: y + (style.sizePx * 1.2) / 2 / scale,
    }
    const keyO = `lblo:${key}`
    const keyB = `lblb:${key}`
    // worldId 必须唯一：removeObject(key) 按 worldId 成组移除（此处每标签一个独立 worldId）
    this.renderer.addLayerObject(keyO, keyO, outline, bounds, 0, 0, data)
    this.renderer.addLayerObject(keyB, keyB, body, bounds, 1, 0, data)
    this._keys.add(keyO)
    this._keys.add(keyB)
    // 选中态：加粗（简单可靠，不额外增加对象）
    if (style.selected) {
      outline.set('fontWeight', 'bold')
      body.set('fontWeight', 'bold')
    }
  }

  removeAll() {
    for (const key of this._keys) this.renderer.removeObject(key)
    this._keys.clear()
    this.renderer.canvas.requestRenderAll()
  }
}
