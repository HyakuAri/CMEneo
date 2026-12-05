/**
 * l3-backend · Canvas 2D 后端（波次 0 的第 5 个文件：吃假 Scene，画出第一张图）
 *
 * 职责边界（规则 6）：
 * - **只**消费 `Scene`（见 `l2-scene/types.js`），不 import 任何 l2/l1/l0 模块，
 *   也不知道 `Project` 长什么样。换 SVG 后端时，装配层只改一处 import。
 * - 不排序、不裁剪、不解析样式（第 7.6 节铁律 2）：`items` 来什么画什么，按数组顺序。
 * - 不碰 DOM 之外的东西：除了 `canvas.getContext('2d')` 与 `Image`，没有浏览器 API 依赖，
 *   所以可以用假 ctx 在 node 里跑单元测试（见 `tests/unit/canvas.test.js`）。
 *
 * 像素语义：`DrawItemStyle` 里的 width / dash / fontSize 都是 **CSS px**；
 * 后端负责按 `View.scale` 折算成世界单位（`width / view.scale`），
 * 所以道路在屏幕上恒定宽度、文字字号不随缩放变化（第 2.4 节 F10）。
 *
 * 调试（规则 4）：每帧产出 `{items, drawCalls, strokes, fills, texts, skipped, byKind, ms, fps}`，
 * `?debug=1` 时每 60 帧打印一次。数字来自真实 ctx 调用计数，不是估算。
 */

import { createStats, isDebug, log, now, warn } from '../debug.js'
import { drawTextAlongPath } from './text-path.js'

/** 节点 stride（第 4.6 节：契约固定 7 个数一节点，后端只读不解释） */
const STRIDE = 7

const DEFAULT_FONT = 'system-ui, -apple-system, "Segoe UI", "Noto Sans CJK SC", "Noto Sans SC", sans-serif'

/** 缺图时图标占位半径（CSS px）；画出来是为了"看得见问题"，并同时计数 `iconFallback` */
const ICON_FALLBACK_RADIUS = 3

/** 每帧调试日志间隔（帧） */
const DEBUG_LOG_EVERY = 60

function clamp01(v) {
  const n = Number(v)
  if (!Number.isFinite(n)) return 1
  return n < 0 ? 0 : n > 1 ? 1 : n
}

function isNone(color) {
  return !color || color === 'none' || color === 'transparent'
}

/**
 * 创建 Canvas 2D 后端。
 * @param {{canvas: {getContext:Function, width?:number, height?:number, style?:any}, dpr?:number, background?:string|null}} options
 * @returns {{
 *   render: (scene:import('../l2-scene/types.js').Scene) => object,
 *   resize: (width:number, height:number, dpr?:number) => void,
 *   clear: () => void,
 *   stats: () => object|null,
 *   fps: () => number,
 *   canvas: any,
 *   destroy: () => void
 * }}
 */
export function createCanvasBackend({ canvas, dpr = 1, background = null } = {}) {
  if (!canvas || typeof canvas.getContext !== 'function') {
    throw new Error('[canvas] 需要 { canvas: { getContext } }')
  }
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('[canvas] 无法取得 2D 上下文（canvas.getContext("2d") 返回 null）')

  let pixelRatio = dpr > 0 ? dpr : 1
  let viewWidth = 0
  let viewHeight = 0
  let frameIndex = 0
  let lastFrameAt = null
  let fpsEma = 0
  let lastStats = null

  /** id -> {img, ready, failed}（底图 / 自定义图标） */
  const images = new Map()

  /* ── 尺寸 ─────────────────────────────────────────────── */

  /**
   * 调整画布像素尺寸（CSS 尺寸 × dpr），并同步 CSS 尺寸。
   * @param {number} width  CSS px
   * @param {number} height CSS px
   * @param {number} [ratio]
   */
  function resize(width, height, ratio = pixelRatio) {
    pixelRatio = ratio > 0 ? ratio : 1
    viewWidth = Math.max(1, Math.round(width))
    viewHeight = Math.max(1, Math.round(height))
    const pw = Math.max(1, Math.round(viewWidth * pixelRatio))
    const ph = Math.max(1, Math.round(viewHeight * pixelRatio))
    if (canvas.width !== pw) canvas.width = pw
    if (canvas.height !== ph) canvas.height = ph
    if (canvas.style) {
      canvas.style.width = `${viewWidth}px`
      canvas.style.height = `${viewHeight}px`
    }
  }

  function clear() {
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    if (background) {
      ctx.fillStyle = background
      ctx.fillRect(0, 0, canvas.width, canvas.height)
    }
  }

  /* ── 变换 ─────────────────────────────────────────────── */

  /**
   * 世界坐标 -> 设备像素：
   * `screen = (world - base) * scale + offset`（types.js 的 View），再整体乘 dpr。
   */
  function applyWorldTransform(view) {
    const s = view.scale * pixelRatio
    ctx.setTransform(
      s,
      0,
      0,
      s,
      pixelRatio * (view.offsetX - view.baseX * view.scale),
      pixelRatio * (view.offsetY - view.baseY * view.scale),
    )
  }

  /** 屏幕坐标（CSS px）-> 设备像素：文字与图标用它，保证字号屏幕恒定 */
  function applyScreenTransform() {
    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0)
  }

  function worldToScreenX(view, x) {
    return (x - view.baseX) * view.scale + view.offsetX
  }

  function worldToScreenY(view, y) {
    return (y - view.baseY) * view.scale + view.offsetY
  }

  /* ── 路径 ─────────────────────────────────────────────── */

  /**
   * 按 stride 7 描一个环：`bezier` 用手柄生成 C，其余类型忽略手柄走 L。
   * 手柄等于自身坐标 → 该侧是直线（第 4.6 节）。
   * @returns {number} 节点数（0 表示空环，未调用 beginPath）
   */
  function traceRing(points, useBezier) {
    const n = Array.isArray(points) ? Math.floor(points.length / STRIDE) : 0
    if (n === 0) return 0
    ctx.moveTo(points[0], points[1])
    for (let i = 1; i < n; i++) traceSegment(points, i - 1, i, useBezier)
    return n
  }

  function traceSegment(points, from, to, useBezier) {
    const k0 = from * STRIDE
    const k1 = to * STRIDE
    const c1x = points[k0 + 5]
    const c1y = points[k0 + 6]
    const c2x = points[k1 + 3]
    const c2y = points[k1 + 4]
    const x = points[k1]
    const y = points[k1 + 1]
    const curved = c1x !== points[k0] || c1y !== points[k0 + 1] || c2x !== points[k1] || c2y !== points[k1 + 1]
    if (useBezier && curved) ctx.bezierCurveTo(c1x, c1y, c2x, c2y, x, y)
    else ctx.lineTo(x, y)
  }

  /**
   * 建一条完整路径（含附加子环）。
   * @returns {number} 描到的节点总数
   */
  function buildPath(geometry) {
    const g = geometry
    if (!g || !Array.isArray(g.points)) return 0
    const useBezier = g.type === 'bezier'
    const n = Math.floor(g.points.length / STRIDE)
    if (n === 0) return 0

    ctx.beginPath()
    let total = traceRing(g.points, useBezier)
    if (g.closed) {
      if (useBezier) traceSegment(g.points, n - 1, 0, true)
      ctx.closePath()
    }
    if (Array.isArray(g.subpaths)) {
      for (const ring of g.subpaths) {
        if (!Array.isArray(ring) || ring.length < STRIDE * 2) continue
        const rn = Math.floor(ring.length / STRIDE)
        ctx.moveTo(ring[0], ring[1])
        for (let i = 1; i < rn; i++) traceSegment(ring, i - 1, i, useBezier)
        // E-5：子环的**闭合段**也要吃手柄（洞 / 副块是曲线环时不能只画弦）
        if (useBezier && rn >= 3) traceSegment(ring, rn - 1, 0, true)
        ctx.closePath()
        total += rn
      }
    }
    return total
  }

  /* ── 各类绘制 ─────────────────────────────────────────── */

  /** @param {'casing'|'surface'} kind */
  function drawStrokeItem(item, view, st) {
    const style = item.style
    const color = item.kind === 'casing' ? style.stroke : style.fill
    if (isNone(color)) {
      st.count('invisible')
      return
    }
    const nodes = buildPath(item.geometry)
    if (!nodes) {
      st.count('emptyGeometry')
      return
    }
    ctx.lineWidth = Math.max(style.width > 0 ? style.width : 0.01, 0.01) / view.scale
    ctx.lineJoin = style.lineJoin || 'round'
    ctx.lineCap = style.lineCap || 'butt'
    setDash(style.dash, view)
    ctx.globalAlpha = clamp01(style.opacity)
    ctx.strokeStyle = color
    ctx.stroke()
    st.count('drawCalls')
    st.count('strokes')
  }

  function drawAreaItem(item, view, st) {
    const style = item.style
    const nodes = buildPath(item.geometry)
    if (!nodes) {
      st.count('emptyGeometry')
      return
    }
    ctx.globalAlpha = clamp01(style.opacity)
    if (!isNone(style.fill)) {
      ctx.fillStyle = style.fill
      // 洞 / 多块按 evenodd 挖空（第 4.3 节 subpaths；区域常态无描边，第 2.4 节 E6）
      ctx.fill('evenodd')
      st.count('drawCalls')
      st.count('fills')
    }
    if (!isNone(style.stroke) && style.width > 0) {
      ctx.lineWidth = style.width / view.scale
      ctx.lineJoin = style.lineJoin || 'round'
      ctx.strokeStyle = style.stroke
      ctx.stroke()
      st.count('drawCalls')
      st.count('strokes')
    }
  }

  function drawTextItem(item, view, st) {
    if (typeof item.text !== 'string' || !item.text) {
      st.count('emptyText')
      return
    }
    const geometry = item.geometry
    if (geometry && geometry.type === 'polyline' && Array.isArray(geometry.points) && geometry.points.length >= 2 * STRIDE) {
      // 沿路逐字（D13）：实现在 `text-path.js`，避免本文件越过 600 行上限
      drawTextAlongPath(ctx, item, view, st, { pixelRatio, font: DEFAULT_FONT })
      return
    }
    const style = item.style
    const points = geometry?.points
    if (!Array.isArray(points) || points.length < 2) {
      st.count('emptyGeometry')
      return
    }
    applyScreenTransform()
    const sx = worldToScreenX(view, points[0])
    const sy = worldToScreenY(view, points[1])
    ctx.save()
    ctx.translate(sx, sy)
    // text 的旋转取 transform 的旋转分量（位置与字号由 geometry/view/style 决定）
    const rotation = item.transform ? Math.atan2(item.transform[1], item.transform[0]) : 0
    if (rotation) ctx.rotate(rotation)
    ctx.font = `${style.fontSize > 0 ? style.fontSize : 17}px ${style.fontFamily || DEFAULT_FONT}`
    ctx.textAlign = style.textAlign || 'center'
    ctx.textBaseline = 'middle'
    ctx.globalAlpha = clamp01(style.opacity)
    // paint-order="stroke"：先描白边再填字（第 2.4 节 ➕4：一次绘制，不是两个对象）
    if (!isNone(style.stroke) && style.width > 0) {
      ctx.lineWidth = style.width
      ctx.lineJoin = 'round'
      ctx.strokeStyle = style.stroke
      ctx.strokeText(item.text, 0, 0)
      st.count('drawCalls')
    }
    if (!isNone(style.fill)) {
      ctx.fillStyle = style.fill
      ctx.fillText(item.text, 0, 0)
      st.count('drawCalls')
      st.count('texts')
    }
    ctx.restore()
  }

  /** 图标：有位图就画，没有就画确定性占位并计数（绝不静默丢失） */
  function drawIconItem(item, view, st) {
    const rec = item.imageId ? images.get(item.imageId) : null
    const points = item.geometry?.points
    if (!Array.isArray(points) || points.length < 2) {
      st.count('emptyGeometry')
      return
    }
    if (rec?.ready) {
      drawBitmap(item, view, st, rec.img)
      return
    }
    st.count('iconFallback')
    applyScreenTransform()
    const sx = worldToScreenX(view, points[0])
    const sy = worldToScreenY(view, points[1])
    ctx.beginPath()
    ctx.arc(sx, sy, ICON_FALLBACK_RADIUS, 0, Math.PI * 2)
    ctx.globalAlpha = clamp01(item.style.opacity)
    ctx.fillStyle = isNone(item.style.fill) ? '#7A8288' : item.style.fill
    ctx.fill()
    st.count('drawCalls')
    st.count('icons')
  }

  function drawImageItem(item, view, st) {
    const rec = item.imageId ? images.get(item.imageId) : null
    if (!rec?.ready) {
      st.count('imagePending')
      return
    }
    drawBitmap(item, view, st, rec.img)
  }

  /**
   * 位图：`transform` 是"图像像素空间 -> 世界坐标"的仿射矩阵，
   * 图上 (0,0) 落在 `[e, f]`，`[a,b]` 是 x 方向、`[c,d]` 是 y 方向的像。
   */
  function drawBitmap(item, view, st, img) {
    const t = Array.isArray(item.transform) && item.transform.length === 6 ? item.transform : [1, 0, 0, 1, 0, 0]
    const s = view.scale
    ctx.setTransform(
      pixelRatio * s * t[0],
      pixelRatio * s * t[1],
      pixelRatio * s * t[2],
      pixelRatio * s * t[3],
      pixelRatio * (s * (t[4] - view.baseX) + view.offsetX),
      pixelRatio * (s * (t[5] - view.baseY) + view.offsetY),
    )
    ctx.globalAlpha = clamp01(item.style.opacity)
    ctx.drawImage(img, 0, 0)
    st.count('drawCalls')
    st.count('images')
  }

  function setDash(dash, view) {
    if (Array.isArray(dash) && dash.length && dash.some((d) => d > 0)) {
      ctx.setLineDash(dash.map((d) => (d > 0 ? d / view.scale : 0)))
    } else {
      ctx.setLineDash([])
    }
  }

  /* ── 位图加载 ─────────────────────────────────────────── */

  function syncImages(list) {
    if (!Array.isArray(list)) return
    for (const entry of list) {
      if (!entry || typeof entry.id !== 'string' || images.has(entry.id)) continue
      if (typeof Image === 'undefined') {
        // node / worker：没有 Image，交给调用方预加载（测试里直接塞 ready 记录）
        images.set(entry.id, { img: null, ready: false })
        continue
      }
      const img = new Image()
      const rec = { img, ready: false, failed: false }
      img.onload = () => {
        rec.ready = true
      }
      img.onerror = () => {
        rec.failed = true
        warn('canvas', `位图加载失败：${entry.id}`)
      }
      img.src = entry.src
      images.set(entry.id, rec)
    }
  }

  /* ── 单帧 ─────────────────────────────────────────────── */

  /**
   * 样式兜底：契约要求 style 齐全，缺字段时补一份**副本**（不修改传入的 Scene ——
   * Scene 是纯函数产物，要能重复渲染出同一张图）。
   */
  function normalizeStyle(style) {
    const s = style || {}
    if (Number.isFinite(s.width) && s.fill !== undefined && s.stroke !== undefined && Number.isFinite(s.opacity)) return s
    return {
      ...s,
      fill: s.fill ?? 'none',
      stroke: s.stroke ?? 'none',
      width: Number.isFinite(s.width) ? s.width : 0,
      dash: s.dash ?? null,
      opacity: Number.isFinite(s.opacity) ? s.opacity : 1,
    }
  }

  function drawItem(item, view, st, byKind) {
    if (!item || typeof item !== 'object') {
      st.count('badItem')
      return
    }
    st.count('items')
    if (item.kind) byKind[item.kind] = (byKind[item.kind] ?? 0) + 1
    if (clamp01(item.style?.opacity ?? 1) === 0) {
      st.count('invisible')
      return
    }
    const style = normalizeStyle(item.style)
    const it = style === item.style ? item : { ...item, style }

    ctx.save()
    applyWorldTransform(view)
    switch (it.kind) {
      case 'casing':
      case 'surface':
        drawStrokeItem(it, view, st)
        break
      case 'area':
        drawAreaItem(it, view, st)
        break
      case 'text':
        drawTextItem(it, view, st)
        break
      case 'icon':
        drawIconItem(it, view, st)
        break
      case 'image':
        drawImageItem(it, view, st)
        break
      default:
        st.count('unknownKind')
        warn('canvas', `未识别的 DrawItem.kind：${it.kind}（key=${it.key}）`)
    }
    ctx.restore()
  }

  /**
   * 画一帧。**不排序、不裁剪、不解析样式**：`scene.items` 的顺序就是绘制顺序。
   * @param {import('../l2-scene/types.js').Scene} scene
   * @returns {object} 帧统计
   */
  function render(scene) {
    if (!scene || typeof scene !== 'object') throw new Error('[canvas] render(scene) 缺少 scene')
    const view = scene.view
    if (!view || !(view.scale > 0)) throw new Error('[canvas] scene.view 非法（需要 scale > 0）')

    const t0 = now()
    const dpr = view.dpr > 0 ? view.dpr : pixelRatio
    if (view.width > 0 && view.height > 0) resize(view.width, view.height, dpr)

    const st = createStats('canvas.frame')
    const byKind = Object.create(null)
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    if (background) {
      ctx.fillStyle = background
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      st.count('drawCalls')
    }

    syncImages(scene.images)
    const items = Array.isArray(scene.items) ? scene.items : []
    for (const item of items) drawItem(item, view, st, byKind)
    // 叠加层最后画（选择框/手柄/草稿），同样不排序
    const decorations = Array.isArray(scene.decorations) ? scene.decorations : []
    for (const item of decorations) drawItem(item, view, st, byKind)

    const ms = now() - t0
    // fps 用帧间隔的指数滑动平均（后端不持有 raf 循环，只按 render 调用算）
    if (lastFrameAt !== null) {
      const dt = t0 - lastFrameAt
      if (dt > 0) {
        const inst = 1000 / dt
        fpsEma = fpsEma > 0 ? fpsEma * 0.85 + inst * 0.15 : inst
      }
    }
    lastFrameAt = t0
    frameIndex += 1

    const counters = st.snapshot().counters
    lastStats = {
      frame: frameIndex,
      items: items.length,
      decorations: decorations.length,
      drawCalls: counters.drawCalls ?? 0,
      strokes: counters.strokes ?? 0,
      fills: counters.fills ?? 0,
      texts: counters.texts ?? 0,
      glyphs: counters.glyphs ?? 0,
      icons: counters.icons ?? 0,
      images: counters.images ?? 0,
      skipped:
        (counters.emptyGeometry ?? 0) +
        (counters.unknownKind ?? 0) +
        (counters.invisible ?? 0) +
        (counters.iconFallback ?? 0) +
        (counters.imagePending ?? 0) +
        (counters.textOverflow ?? 0),
      byKind: { ...byKind },
      ms: Math.round(ms * 100) / 100,
      fps: Math.round(fpsEma * 10) / 10,
      pixelRatio,
    }
    if (isDebug() && frameIndex % DEBUG_LOG_EVERY === 0) log('canvas', lastStats)
    return lastStats
  }

  return {
    canvas,
    render,
    resize,
    clear,
    stats: () => lastStats,
    fps: () => Math.round(fpsEma * 10) / 10,
    destroy() {
      images.clear()
      lastStats = null
      lastFrameAt = null
      fpsEma = 0
    },
  }
}
