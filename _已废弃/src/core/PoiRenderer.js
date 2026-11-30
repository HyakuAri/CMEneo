/**
 * PoiRenderer：地图标记 POI 渲染（水滴图钉 + 图标 + 名称标签）
 *
 * 用户确认形态（勿回归）：
 *   - 背景水滴形（圆头 + 尖端朝下），**无描边填充**，fill = poi.color；
 *   - 圆头端中间内嵌**白色**图标（内置 Remix Icon / 自定义导入 SVG）；
 *   - **尖端 = 锚点**（poi.x / poi.y = 鼠标点击点）；名称文字颜色同背景色、
 *     细微白色描边、黑体（PingFang SC / Microsoft YaHei / SimHei）。
 *
 * 屏幕恒定尺寸：设计网格 32×32（尖端为原点，总高 28.5），k = PIN_HEIGHT_PX/28.5/scale
 * 折算世界尺寸——缩放/平移时图钉与文字保持屏幕像素大小、矢量清晰（objectCaching=false）。
 *
 * 层级：typeRank=3（> 铁路 2 > 道路 1 > 网格 0.5 > 区域 0），POI 恒在 fabric 最上层、
 * 不参与 Z 分层（worldZ=0）；底图 DOM 层（z-index 3）仍在其上（参考层语义不变）。
 * 排序由 renderer 按 (worldZ, typeRank, layerRank, gradeRank, roadOrder, segOrder) 全量完成。
 */

import { Path as FabricPath, Text as FabricText } from 'fabric'
import {
  pinPathD,
  PIN_DESIGN,
  PIN_HEIGHT_PX,
  PIN_ICON_FIT,
  POI_HIDE_ZOOM,
  POI_FIXED_MIN_ZOOM,
  poiSizeFactor,
  getPoiIcon,
  getPoiIconColor,
  getPoiGroupId,
  parsePoiSvg,
} from '../models/poiPresets.js'
import { transformPathD } from '../utils/svgPath.js'
import { BASE_SCALE } from './Camera.js'

const ACCENT = '#1a73e8'
const SELECTED_STROKE_PX = 2 // 选中时水滴强调描边（屏幕像素）
const RING_SCALE = 1.05 // 选中光圈：水滴外扩倍数（紧贴水滴，顶部仅高出 ~2px，避免错位感）
const RING_FILL = 'rgba(26, 115, 232, 0.14)' // 选中光圈半透明叠色
const RING_STROKE_PX = 1.2 // 选中光圈描边（屏幕像素）
const LABEL_SIZE_PX = 24 // 目标屏幕字号（用户指定 24px；世界字号 = 24/scale × s）
const LABEL_GAP_PX = 4 // 标签距头部右缘（屏幕像素）
const LABEL_STROKE_PX = 2 // 白色轮廓描边（屏幕像素；用户要求"描边更粗"，2px）
const LABEL_FONT = "'PingFang SC', 'Microsoft YaHei', 'SimHei', sans-serif"
const HEX_RE = /^#[0-9a-f]{3,8}$/i

export class PoiRenderer {
  constructor(renderer, camera, { getPoiIcons } = {}) {
    this.renderer = renderer
    this.camera = camera
    this.getPoiIcons = getPoiIcons || (() => [])
    this._ids = new Set() // 已注册 poi id
    this._pois = [] // 最近一次同步的数据（rebase 重建用）
    this._entry = new Map() // poiId -> { items: [{ obj }], bounds }
    this._poiOrder = new Map() // poiId -> 稳定插入序
    this._customCache = new Map() // custom 图标 id -> paths[] | null
    this.selectedId = null // string（单选）或 Set（多选）
    this._rings = new Map() // poiId -> 选中光圈 fabric 对象（动态管理）
    this._baseX = camera.baseX
    this._baseY = camera.baseY
    this._lastScale = camera.scale
    camera.subscribe(() => this._onCamera())
  }

  _onCamera() {
    const cam = this.camera
    if (
      this._baseX !== cam.baseX ||
      this._baseY !== cam.baseY ||
      this._lastScale !== cam.scale
    ) {
      this.sync(this._pois)
    }
  }

  /** 全量重建（数据变更/相机变化时调用）；同时刷新 custom 图标解析缓存与选中光圈 */
  sync(pois = []) {
    this._pois = pois
    this._customCache.clear()
    for (const id of this._ids) this.renderer.removeObject(id)
    this._ids.clear()
    this._clearRings()
    this._entry.clear()
    this._poiOrder.clear()
    this._baseX = this.camera.baseX
    this._baseY = this.camera.baseY
    this._lastScale = this.camera.scale

    pois.forEach((p, i) => this._poiOrder.set(p.id, i))
    for (const poi of pois) {
      const entry = this._buildEntry(poi)
      if (!entry) continue
      this._register(entry, poi)
    }
    this._syncRings()
    this._applySelected()
    this.renderer.sortObjects()
    this.renderer.canvas.requestRenderAll()
  }

  /** 清空全部选中光圈（rebase/重建时） */
  _clearRings() {
    for (const id of [...this._rings.keys()]) {
      this.renderer.removeObject(`${id}:ring`)
    }
    this._rings.clear()
  }

  /** 单 POI 更新（放置/拖动/属性修改等高频编辑时避免全量重建） */
  updatePoi(poi) {
    this.renderer.removeObject(poi.id)
    this._ids.delete(poi.id)
    this._entry.delete(poi.id)
    if (this._rings.has(poi.id)) {
      this.renderer.removeObject(`${poi.id}:ring`)
      this._rings.delete(poi.id)
    }
    if (!this._poiOrder.has(poi.id)) {
      let max = -1
      for (const v of this._poiOrder.values()) max = Math.max(max, v)
      this._poiOrder.set(poi.id, max + 1)
    }
    const entry = this._buildEntry(poi)
    if (entry) this._register(entry, poi)
    this._syncRings()
    this._applySelected()
    this.renderer.sortObjects()
    this.renderer.canvas.requestRenderAll()
  }

  _register(entry, poi) {
    // 缩放 <2% 时自动隐藏（不渲染）；poi.fixed（不随缩放变化）则永不隐藏
    if (this.camera.scale / this.camera.pixelFactor / BASE_SCALE < POI_HIDE_ZOOM && poi.fixed !== true) return
    const order = this._poiOrder.get(poi.id) ?? 0
    // ★ 排序键 (typeRank, groupKey, layerRank)：groupKey = 插入序 → 每个 POI 三部件
    //   （背景轮廓 0 + 文字 0 + 图标 1）整体成块堆叠，后放置者整体在上（用户确认 A）。
    entry.items.forEach((item, i) => {
      this.renderer.addLayerObject(poi.id, `${poi.id}:p${i}`, item.obj, entry.bounds, item.rank, 0, {
        typeRank: 3,
        groupKey: order,
        roadOrder: order,
        segOrder: i,
        // 第 19 步：图层分组 = 用户确认的 8 组配色（groupCat 与 groupKey 语义不同，勿混）
        groupKind: 'poi',
        groupCat: getPoiGroupId(poi.icon),
        visible: poi.visible !== false,
      })
    })
    this._ids.add(poi.id)
    this._entry.set(poi.id, entry)
  }

  _buildEntry(poi) {
    const paths = this._resolveIconPaths(poi.icon)
    if (!paths) return null
    const cam = this.camera
    const bx = this._baseX
    const by = this._baseY
    const scale = cam.scale
    // 编辑缩放（导出时的相机缩放已含倍率）：尺寸因子/隐藏阈值按**编辑缩放**判定，
    // 否则 4x 导出会把 <30% 缩小、<2% 隐藏的语义整体破坏（固定 POI 会突然变大）。
    const editScale = scale / (cam.pixelFactor > 0 ? cam.pixelFactor : 1)
    // 尺寸因子：poi.fixed（固定大小）≥5% 恒满尺寸、<5% 才开始缩小（2% 仍不隐藏）；
    // 否则 ≥30% 屏幕恒定，<30% 随缩放缩小（同道路宽度语义）
    const s =
      poi.fixed === true
        ? poiSizeFactor(editScale / BASE_SCALE, POI_FIXED_MIN_ZOOM)
        : poiSizeFactor(editScale / BASE_SCALE)
    // 导出像素因子（编辑态 1）：水滴/图标/字号/描边等屏幕像素语义常量随导出倍率放大，
    // 保证导出画面与编辑界面同比例（否则倍率越大 POI 相对越小）
    const pf = cam.pixelFactor
    const k = (PIN_HEIGHT_PX / PIN_DESIGN.totalH / scale) * s * pf // 设计单位 -> 世界单位
    const tipX = poi.x
    const tipY = poi.y
    // 颜色防御：非法值回退组色（保证水滴与文字 fill 恒为有效色）
    const color = poi.color && HEX_RE.test(poi.color) ? poi.color : getPoiIconColor(poi.icon)

    const items = []

    // 水滴（尖端 = 锚点）——部件层级 0（最低）
    const pin = new FabricPath(pinPathD(bx, by, tipX, tipY, k), {
      fill: color,
      objectCaching: false, // ★ 矢量重绘
    })
    items.push({ obj: pin, isPin: true, rank: 0 })

    // 图标（24×24 -> 头部内 2/3 缩放，与样式库卡片预览一致；白色；custom 保留原始 fill/stroke）
    // 中心对齐头部圆心：world = tip - base + headCy*k + (图标设计坐标 - 12) * iconScale * k
    // 部件层级 1（最上，用户确认：背景0 + 图标1 + 文字0）
    const iconScale = PIN_ICON_FIT.scale
    const iconCx = tipX - bx - 12 * iconScale * k
    const iconCy = tipY - by + PIN_DESIGN.headCy * k - 12 * iconScale * k
    for (const p of paths) {
      const d = transformPathD(p.d, {
        sx: iconScale * k,
        sy: iconScale * k,
        tx: iconCx,
        ty: iconCy,
      })
      const icon = new FabricPath(d, {
        fill: p.fill || '#ffffff',
        stroke: p.stroke || '',
        objectCaching: false, // ★ 矢量重绘
      })
      items.push({ obj: icon, rank: 1 })
    }

    // 名称标签（用户方案：**拆分描边与填充为两个独立 Text，坐标完全重合**）：
    //   下层 = 白色描边轮廓（fill:'transparent'，rank 0 与背景同层）；
    //   上层 = 填充主体（stroke:'transparent'，rank 1 图标层）——
    //   填充永远在上层盖住描边内部，描边永不覆盖填充（图层排序已遵守）。
    //   字号 32px：世界字号 = 32/scale × s（fabric 将对象缩放合并进字形字号，
    //   故直接世界字号即可；屏幕 = 32 × s，≥20% 恒 32px，<20% 与图标同因子 s 缩放，比例固定）。
    const label = poi.label || ''
    if (label) {
      const fontSize = (LABEL_SIZE_PX / scale) * s * pf
      const gap = (LABEL_GAP_PX / scale) * s * pf
      const strokeW = (LABEL_STROKE_PX / scale) * s * pf
      const left = tipX - bx + PIN_DESIGN.headR * k + gap // 世界位置（头部右侧）
      const top = tipY - by + PIN_DESIGN.headCy * k // 世界位置（头部圆心垂直居中）
      const baseOpts = {
        left,
        top,
        fontSize,
        fontFamily: LABEL_FONT,
        originX: 'left',
        originY: 'center',
        objectCaching: false, // ★ 矢量重绘
      }
      // 下层：白色描边轮廓（fill transparent，仅描边可见；屏幕描边 = 1 × s px）
      const outline = new FabricText(label, {
        ...baseOpts,
        fill: 'transparent',
        stroke: '#ffffff',
        strokeWidth: strokeW,
        paintFirst: 'fill',
        strokeLineJoin: 'round',
      })
      outline.set('fill', 'transparent') // 双保险
      items.push({ obj: outline, isLabel: true, isLabelOutline: true, rank: 0 })
      // 上层：填充主体（stroke transparent 无描边，完美覆盖下层描边内部）
      const body = new FabricText(label, {
        ...baseOpts,
        fill: color, // 同水滴背景色（实证：fillText 确以该色渲染）
        stroke: 'transparent',
        strokeWidth: 0,
        paintFirst: 'fill',
      })
      body.set('fill', color) // 双保险
      items.push({ obj: body, isLabel: true, isLabelBody: true, rank: 1 })
    }

    return { items, bounds: this._boundsOf(poi, k, s, label, pf), poi, k }
  }

  /** 世界包围盒（水滴 + 标签估算），供视口裁剪（pf = 导出像素因子，编辑态 1）；
   *  全部尺寸按 `× pf / 相机缩放` 折算 = 屏幕像素 × pf（导出像素），与渲染同一套语义 */
  _boundsOf(poi, k, s, label, pf = 1) {
    const editScale = this.camera.scale / (pf > 0 ? pf : 1)
    const headR = PIN_DESIGN.headR * k
    const top = poi.y - PIN_DESIGN.totalH * k
    const labelW =
      (label ? label.length * ((LABEL_SIZE_PX * s) / editScale) : 0) + (LABEL_GAP_PX * s) / editScale
    const pad = 6 / editScale
    return {
      x1: poi.x - headR - pad,
      y1: top - pad,
      x2: poi.x + headR + labelW + pad,
      y2: poi.y + pad,
    }
  }

  /** 解析图标为 path 列表（内置单 path；custom 从 map.poiIcons 解析；解析失败回退默认） */
  _resolveIconPaths(iconId) {
    if (!iconId || !iconId.startsWith('custom:')) {
      const preset = getPoiIcon(iconId)
      return [{ d: preset.path, fill: '#ffffff', stroke: null }]
    }
    const cid = iconId.slice(7)
    if (this._customCache.has(cid)) return this._customCache.get(cid)
    const custom = this.getPoiIcons().find((c) => c.id === cid)
    let paths = custom ? parsePoiSvg(custom.svg) : []
    if (!paths.length) {
      // 引用缺失/解析失败：回退默认图标（数据层 normalizeMap 也会兜底）
      paths = [{ d: getPoiIcon('default').path, fill: '#ffffff', stroke: null }]
    }
    this._customCache.set(cid, paths)
    return paths
  }

  /** POI 选中高亮（id / Set（多选）/ null 清除）：水滴强调描边 + 选中光圈（视觉增强） */
  setHighlight(idOrSet) {
    this.selectedId = idOrSet ?? null
    this._syncRings()
    this._applySelected()
    this.renderer.canvas.requestRenderAll()
  }

  /** 同步选中光圈：为新增选中创建（放大水滴 + 半透明强调），移除取消选中的 */
  _syncRings() {
    const sel = this.selectedId
    const isSet = sel instanceof Set
    const want = new Set()
    for (const [id, entry] of this._entry) {
      if (entry.poi && (isSet ? sel.has(id) : id === sel)) want.add(id)
    }
    for (const id of [...this._rings.keys()]) {
      if (!want.has(id)) {
        this.renderer.removeObject(`${id}:ring`)
        this._rings.delete(id)
      }
    }
    for (const id of want) {
      if (this._rings.has(id)) continue
      const entry = this._entry.get(id)
      if (!entry) continue
      const ring = new FabricPath(
        pinPathD(this._baseX, this._baseY, entry.poi.x, entry.poi.y, entry.k * RING_SCALE),
        {
          fill: RING_FILL,
          stroke: ACCENT,
          strokeWidth: (RING_STROKE_PX * this.camera.pixelFactor) / this.camera.scale,
          objectCaching: false, // ★ 矢量重绘
        }
      )
      const order = this._poiOrder.get(id) ?? 0
      // 光圈 layerRank 0.5：背景轮廓(0) 之上、图标/上层文字(1) 之下，围绕水滴不遮挡主体
      this.renderer.addLayerObject(`${id}:ring`, `${id}:ring`, ring, entry.bounds, 0.5, 0, {
        typeRank: 3,
        groupKey: order,
        roadOrder: order,
        segOrder: 0,
      })
      this._rings.set(id, ring)
    }
  }

  _applySelected() {
    const strokeW = (SELECTED_STROKE_PX * this.camera.pixelFactor) / this.camera.scale
    const sel = this.selectedId
    const isSet = sel instanceof Set
    for (const [id, entry] of this._entry) {
      const hot = isSet ? sel.has(id) : id === sel
      for (const item of entry.items) {
        if (item.isPin) {
          item.obj.set({
            stroke: hot ? ACCENT : '',
            strokeWidth: hot ? strokeW : 0,
            strokeLineJoin: 'round',
          })
        }
      }
    }
  }
}
