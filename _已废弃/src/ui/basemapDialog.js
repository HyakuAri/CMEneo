/**
 * 底图弹窗（第 11 步，多图）：导入 + 校准（方案二：两点定距）+ 管理列表
 *
 * 校准（方案二）：
 *   在预览中点击图片自带比例尺的两端（放大器/缩放/平移辅助精确定位），
 *   输入该段代表的真实距离与单位（米/千米/里/英里/自定义），自动换算为世界尺寸。
 * 管理列表（文件 > 底图设置…）：每张图可 打开/隐藏、调整位置、重新校准、导出原图、删除；可导入新图。
 *   透明度 / 旋转 / 调整大小 由属性面板负责（选中底图后出现）。
 *
 * 图片：**不压缩**——src 直接用用户原始 dataURL（6000px 级大图细节全保留），
 *   渲染/持久化/导出同一份；校准基于原始自然尺寸。
 */

import { toKm, calibrateWorldWidth, UNIT_OPTIONS } from '../models/scaleUtils.js'

const LOUPE_SCALE = 3 // 放大器放大倍数（相对当前预览缩放）
const CLICK_MOVE_PX = 4 // 判定"点击"（未拖动）的位移阈值

let onImport = null
let onAdjustPosition = null // (id) -> 画布选中该图
let onRecalibrate = null // (id) -> 进入该图校准
let onToggleVisible = null // (id, visible)
let onExport = null // (id)
let onDelete = null // (id)
let onCancel = null // 弹窗关闭（未完成导入/校准）——main 复位重新校准目标等
let getBasemaps = () => []
let getKmPerUnit = () => 1

let els = null // 弹窗 DOM 引用
let state = null // { mode, imgSrc, naturalW, naturalH, zoom, imgLeft, imgTop, pts: [{x,y}], originalName, previewRect }

export function initBasemapDialog({ onImport: imp, onAdjustPosition: adj, onRecalibrate: recal, onToggleVisible: tog, onExport: exp, onDelete: del, onCancel: can, getBasemaps: gb, getKmPerUnit: gk } = {}) {
  onImport = imp || null
  onAdjustPosition = adj || null
  onRecalibrate = recal || null
  onToggleVisible = tog || null
  onExport = exp || null
  onDelete = del || null
  onCancel = can || null
  getBasemaps = gb || (() => [])
  getKmPerUnit = gk || (() => 1)

  const mask = document.createElement('div')
  mask.className = 'modal-mask'
  mask.id = 'basemap-modal'
  mask.hidden = true
  mask.innerHTML = `
    <div class="modal">
      <div class="modal-head">
        <h3 class="modal-title">底图</h3>
        <button type="button" class="modal-close" data-close aria-label="关闭">×</button>
      </div>
      <div class="modal-body">
        <div data-view="upload">
          <p class="modal-hint">选择一张<b>含比例尺</b>的地图图片（PNG / JPG / WebP），上传后在弹窗内校准它与编辑器的比例。</p>
          <button type="button" class="prop-reset-btn" data-pick>选择图片…</button>
          <input type="file" data-file accept="image/*" hidden>
        </div>

        <div data-view="calib" hidden>
          <p class="modal-hint">点击图片比例尺的<b>两端</b>（第 1 点 / 第 2 点），滚轮缩放、拖动平移、悬停出现放大器以精确定位。</p>
          <div class="calib-preview" data-preview>
            <img data-img alt="底图预览" draggable="false">
            <div class="calib-marker" data-marker1 hidden></div>
            <div class="calib-marker" data-marker2 hidden></div>
            <svg class="calib-svg" data-svg><line data-line x1="0" y1="0" x2="0" y2="0"/></svg>
            <div class="calib-loupe" data-loupe hidden><span data-loupe-xy></span></div>
          </div>
          <div class="calib-controls">
            <span class="calib-zoom">
              <button type="button" data-zoom="out" title="缩小预览">−</button>
              <b data-zoom-pct>100%</b>
              <button type="button" data-zoom="in" title="放大预览">+</button>
            </span>
            <span data-points-info class="calib-info">已选点：0 / 2</span>
            <span class="calib-dist">两点距离：<b data-dist>—</b></span>
            <label class="calib-field">代表距离
              <input type="number" data-dist-value min="0" step="any" disabled>
              <select data-dist-unit disabled></select>
            </label>
            <label class="calib-field" data-custom-wrap hidden>1 单位 =
              <input type="number" data-custom-meters value="1" min="0.0001" step="any" disabled> 米
            </label>
            <span class="calib-result" data-result hidden></span>
            <div class="calib-actions">
              <button type="button" class="prop-reset-btn" data-reset-points disabled>重新选点</button>
              <button type="button" class="prop-primary-btn" data-finish disabled>完成导入</button>
            </div>
          </div>
        </div>

        <div data-view="manage" hidden>
          <p class="modal-hint">已保存 <b data-manage-count>0</b> 张底图；透明度 / 旋转 / 调整大小请在画布上选中后于右侧属性面板调整。</p>
          <div class="bm-list" data-bm-manage-list></div>
          <div class="calib-actions">
            <button type="button" class="prop-reset-btn" data-add-new>导入新图…</button>
          </div>
        </div>
      </div>
    </div>`

  document.body.appendChild(mask)
  els = {
    mask,
    file: mask.querySelector('[data-file]'),
    views: {
      upload: mask.querySelector('[data-view="upload"]'),
      calib: mask.querySelector('[data-view="calib"]'),
      manage: mask.querySelector('[data-view="manage"]'),
    },
    preview: mask.querySelector('[data-preview]'),
    img: mask.querySelector('[data-img]'),
    marker1: mask.querySelector('[data-marker1]'),
    marker2: mask.querySelector('[data-marker2]'),
    svg: mask.querySelector('[data-svg]'),
    line: mask.querySelector('[data-line]'),
    loupe: mask.querySelector('[data-loupe]'),
    loupeXy: mask.querySelector('[data-loupe-xy]'),
    zoomPct: mask.querySelector('[data-zoom-pct]'),
    pointsInfo: mask.querySelector('[data-points-info]'),
    dist: mask.querySelector('[data-dist]'),
    distValue: mask.querySelector('[data-dist-value]'),
    distUnit: mask.querySelector('[data-dist-unit]'),
    customWrap: mask.querySelector('[data-custom-wrap]'),
    customMeters: mask.querySelector('[data-custom-meters]'),
    result: mask.querySelector('[data-result]'),
    resetPoints: mask.querySelector('[data-reset-points]'),
    finish: mask.querySelector('[data-finish]'),
  }

  // 单位下拉
  els.distUnit.innerHTML = UNIT_OPTIONS.map((u) => `<option value="${u.id}">${u.label}</option>`).join('')

  bind()
  return { openUpload, openManage, openCalib }
}

function bind() {
  els.mask.addEventListener('click', (e) => {
    if (e.target === els.mask || e.target.closest('[data-close]')) close()
  })
  els.mask.querySelector('[data-pick]').addEventListener('click', () => els.file.click())
  els.file.addEventListener('change', () => {
    const f = els.file.files && els.file.files[0]
    if (!f) return
    loadImageFile(f).then(({ dataUrl, img }) => {
      els.file.value = ''
      startCalib(dataUrl, img.naturalWidth, img.naturalHeight, { originalName: f.name })
    })
  })

  els.mask.querySelector('[data-zoom="in"]').addEventListener('click', () => zoomPreview(1.3))
  els.mask.querySelector('[data-zoom="out"]').addEventListener('click', () => zoomPreview(1 / 1.3))
  els.preview.addEventListener('wheel', (e) => {
    if (!state || state.mode !== 'calib') return
    e.preventDefault()
    const factor = e.deltaY < 0 ? 1.25 : 1 / 1.25
    const r = els.preview.getBoundingClientRect()
    zoomPreview(factor, e.clientX - r.left, e.clientY - r.top)
  })

  // 平移 + 点击选点
  let panStart = null
  let downPos = null
  els.preview.addEventListener('pointerdown', (e) => {
    if (!state || state.mode !== 'calib' || e.button !== 0) return
    downPos = { x: e.clientX, y: e.clientY }
    panStart = { x: e.clientX, y: e.clientY }
    els.preview.setPointerCapture(e.pointerId)
  })
  els.preview.addEventListener('pointermove', (e) => {
    if (!state || state.mode !== 'calib') return
    const r = els.preview.getBoundingClientRect()
    const cx = e.clientX - r.left
    const cy = e.clientY - r.top
    // 放大器跟随光标
    if (panStart) {
      // 拖拽平移
      els.img.style.left = `${state.imgLeft + (e.clientX - panStart.x)}px`
      els.img.style.top = `${state.imgTop + (e.clientY - panStart.y)}px`
    } else {
      showLoupe(cx, cy)
    }
  })
  const endPointer = (e) => {
    if (!state || state.mode !== 'calib') return
    els.loupe.hidden = true
    if (downPos && panStart) {
      const moved = Math.hypot(e.clientX - panStart.x, e.clientY - panStart.y)
      panStart = null
      if (moved <= CLICK_MOVE_PX) {
        const r = els.preview.getBoundingClientRect()
        placePoint(e.clientX - r.left, e.clientY - r.top)
      } else {
        // 提交平移
        state.imgLeft = parseFloat(els.img.style.left) || 0
        state.imgTop = parseFloat(els.img.style.top) || 0
      }
    }
    downPos = null
  }
  els.preview.addEventListener('pointerup', endPointer)
  els.preview.addEventListener('pointercancel', () => {
    if (state) {
      state.imgLeft = parseFloat(els.img.style.left) || 0
      state.imgTop = parseFloat(els.img.style.top) || 0
    }
    panStart = null
    downPos = null
    els.loupe.hidden = true
  })
  els.preview.addEventListener('pointerleave', () => {
    if (!panStart) els.loupe.hidden = true
  })

  els.resetPoints.addEventListener('click', () => resetPoints())
  els.distUnit.addEventListener('change', () => {
    els.customWrap.hidden = els.distUnit.value !== 'custom'
    els.customMeters.disabled = els.distUnit.value !== 'custom'
    updateResult()
  })
  els.distValue.addEventListener('input', updateResult)
  els.customMeters.addEventListener('input', updateResult)
  els.finish.addEventListener('click', finishCalib)

  // 管理视图：多图列表（按钮委托）
  els.mask.querySelector('[data-add-new]').addEventListener('click', () => {
    els.file.click()
  })
  const manageList = els.mask.querySelector('[data-bm-manage-list]')
  manageList.addEventListener('click', (e) => {
    const row = e.target.closest('[data-bm-id]')
    if (!row) return
    const id = row.dataset.bmId
    if (e.target.closest('[data-adjust]')) {
      close()
      if (onAdjustPosition) onAdjustPosition(id)
    } else if (e.target.closest('[data-recalib]')) {
      if (onRecalibrate) onRecalibrate(id)
    } else if (e.target.closest('[data-export]')) {
      if (onExport) onExport(id)
    } else if (e.target.closest('[data-del]')) {
      if (onDelete) onDelete(id)
    } else if (e.target.closest('[data-tog]')) {
      const b = getBasemaps().find((x) => x.id === id)
      if (b && onToggleVisible) onToggleVisible(id, b.visible === false)
    }
  })
}

// ---------- 弹窗开合 ----------

/** 文件 > 导入底图：上传视图 */
export function openUpload() {
  state = null
  els.mask.hidden = false
  showView('upload')
}

/** 文件 > 底图设置：管理视图（回填当前底图） */
export function openManage() {
  state = null
  els.mask.hidden = false
  showView('manage')
}

/** 重新校准：用现有显示版 src 进入校准视图 */
export function openCalib(src, naturalW, naturalH, extra = {}) {
  startCalib(src, naturalW, naturalH, extra)
}

function close() {
  els.mask.hidden = true
  els.loupe.hidden = true
  state = null
  if (onCancel) onCancel()
}

function showView(mode) {
  els.views.upload.hidden = mode !== 'upload'
  els.views.calib.hidden = mode !== 'calib'
  els.views.manage.hidden = mode !== 'manage'
  if (mode === 'manage') renderManage()
}

/** 管理视图：多图列表（打开/隐藏、调整位置、重新校准、导出原图、删除） */
function renderManage() {
  const list = getBasemaps()
  const countEl = els.mask.querySelector('[data-manage-count]')
  if (countEl) countEl.textContent = String(list.length)
  const box = els.mask.querySelector('[data-bm-manage-list]')
  box.innerHTML = list.length
    ? list
        .map(
          (b) =>
            `<div class="bm-list-item" data-bm-id="${b.id}">
              <span class="bm-list-name" title="${b.originalName || '图片'}（宽 ${Math.round(b.worldWidth * 100) / 100} 世界单位）">${b.originalName || '图片'}</span>
              <span class="bm-list-actions">
                <button type="button" class="prop-toggle-btn" data-tog>${b.visible === false ? '打开' : '隐藏'}</button>
                <button type="button" class="prop-reset-btn" data-adjust>位置</button>
                <button type="button" class="prop-reset-btn" data-recalib>重新校准</button>
                <button type="button" class="prop-reset-btn" data-export>导出原图</button>
                <button type="button" class="prop-danger-btn" data-del>删除</button>
              </span>
            </div>`
        )
        .join('')
    : '<p class="modal-hint">暂无底图，点击下方「导入新图…」上传并校准。</p>'
}

// ---------- 图片加载（不压缩，原始 dataURL） ----------

function loadImageFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('读取文件失败'))
    reader.onload = () => {
      const img = new Image()
      img.onload = () => resolve({ dataUrl: reader.result, img })
      img.onerror = () => reject(new Error('图片解码失败'))
      img.src = reader.result
    }
    reader.readAsDataURL(file)
  })
}

/** 进入校准视图（原始 dataURL 与其自然尺寸；originalName = 用户原始文件名） */
function startCalib(src, naturalW, naturalH, extra = {}) {
  state = {
    mode: 'calib',
    imgSrc: src,
    naturalW,
    naturalH,
    zoom: 1,
    imgLeft: 0,
    imgTop: 0,
    pts: [],
    ...extra,
  }
  els.img.src = src
  // 初始缩放：宽度铺满预览（留边）
  const r = els.preview.getBoundingClientRect()
  state.zoom = Math.max(0.05, Math.min(4, (r.width - 16) / naturalW))
  layoutPreview()
  showView('calib')
  updatePointsInfo()
}

// ---------- 预览布局（缩放/平移） ----------

function layoutPreview() {
  els.img.style.width = `${state.naturalW * state.zoom}px`
  els.img.style.height = `${state.naturalH * state.zoom}px`
  els.img.style.left = `${state.imgLeft}px`
  els.img.style.top = `${state.imgTop}px`
  els.zoomPct.textContent = `${Math.round(state.zoom * 100)}%`
  placeMarkers()
}

function zoomPreview(factor, anchorX, anchorY) {
  if (!state || state.mode !== 'calib') return
  const r = els.preview.getBoundingClientRect()
  const cx = anchorX ?? r.width / 2
  const cy = anchorY ?? r.height / 2
  // 光标下的自然坐标保持不动
  const nx = (cx - state.imgLeft) / state.zoom
  const ny = (cy - state.imgTop) / state.zoom
  state.zoom = Math.min(20, Math.max(0.05, state.zoom * factor))
  state.imgLeft = cx - nx * state.zoom
  state.imgTop = cy - ny * state.zoom
  layoutPreview()
}

// ---------- 选点与放大器 ----------

function placePoint(cx, cy) {
  if (state.pts.length >= 2) resetPoints()
  const nx = (cx - state.imgLeft) / state.zoom
  const ny = (cy - state.imgTop) / state.zoom
  if (nx < 0 || ny < 0 || nx > state.naturalW || ny > state.naturalH) return
  state.pts.push({ x: nx, y: ny })
  els.resetPoints.disabled = false
  placeMarkers()
  updatePointsInfo()
  if (state.pts.length === 2) {
    const [p1, p2] = state.pts
    const distPx = Math.hypot(p2.x - p1.x, p2.y - p1.y)
    els.dist.textContent = `${Math.round(distPx * 100) / 100} px`
    els.distValue.disabled = false
    els.distUnit.disabled = false
    els.customMeters.disabled = els.distUnit.value !== 'custom'
    els.customWrap.hidden = els.distUnit.value !== 'custom'
    updateResult()
  }
}

function placeMarkers() {
  const m1 = els.marker1
  const m2 = els.marker2
  const svg = els.svg
  const line = els.line
  const showM = (m, p) => {
    m.hidden = !p
    if (p) {
      m.style.left = `${state.imgLeft + p.x * state.zoom}px`
      m.style.top = `${state.imgTop + p.y * state.zoom}px`
    }
  }
  showM(m1, state.pts[0])
  showM(m2, state.pts[1])
  if (state.pts.length === 2) {
    const [p1, p2] = state.pts
    line.setAttribute('x1', state.imgLeft + p1.x * state.zoom)
    line.setAttribute('y1', state.imgTop + p1.y * state.zoom)
    line.setAttribute('x2', state.imgLeft + p2.x * state.zoom)
    line.setAttribute('y2', state.imgTop + p2.y * state.zoom)
    line.style.display = 'block'
  } else {
    line.style.display = 'none'
  }
  void svg
}

function resetPoints() {
  if (!state) return
  state.pts = []
  els.marker1.hidden = true
  els.marker2.hidden = true
  els.line.style.display = 'none'
  els.dist.textContent = '—'
  els.distValue.value = ''
  els.distValue.disabled = true
  els.distUnit.disabled = true
  els.customMeters.disabled = true
  els.customWrap.hidden = true
  els.result.hidden = true
  els.finish.disabled = true
  els.resetPoints.disabled = true
  updatePointsInfo()
}

function updatePointsInfo() {
  if (els.pointsInfo) {
    els.pointsInfo.textContent = `已选点：${state ? state.pts.length : 0} / 2`
  }
}

/** 放大器：跟随光标显示放大区域（3× 当前预览缩放） */
function showLoupe(cx, cy) {
  if (!state || state.mode !== 'calib') return
  const L = state.zoom * LOUPE_SCALE
  const nx = (cx - state.imgLeft) / state.zoom
  const ny = (cy - state.imgTop) / state.zoom
  const r = els.loupe.getBoundingClientRect()
  const R = r.width || 140
  els.loupe.style.left = `${cx + 14}px`
  els.loupe.style.top = `${cy + 14}px`
  els.loupe.hidden = false
  els.loupe.style.backgroundImage = `url(${state.imgSrc})`
  els.loupe.style.backgroundSize = `${state.naturalW * L}px ${state.naturalH * L}px`
  els.loupe.style.backgroundPosition = `${-(nx * L - R / 2)}px ${-(ny * L - R / 2)}px`
  els.loupeXy.textContent = `${Math.round(nx)}, ${Math.round(ny)}`
}

// ---------- 结果计算与完成 ----------

function updateResult() {
  if (!state || state.pts.length !== 2) return
  const realKm = toKm(els.distValue.value, els.distUnit.value, els.customMeters.value)
  const [p1, p2] = state.pts
  const distPx = Math.hypot(p2.x - p1.x, p2.y - p1.y)
  const worldWidth = calibrateWorldWidth(state.naturalW, distPx, realKm, getKmPerUnit())
  state.worldWidth = worldWidth
  if (worldWidth > 0) {
    els.result.hidden = false
    els.result.textContent = `图片宽 ≈ ${Math.round(worldWidth * 1000) / 1000} 世界单位（高 ≈ ${Math.round((worldWidth * state.naturalH) / state.naturalW * 1000) / 1000}）`
    els.finish.disabled = false
  } else {
    els.result.hidden = true
    els.finish.disabled = true
  }
}

function finishCalib() {
  if (!state || !state.worldWidth) return
  const worldHeight = (state.worldWidth * state.naturalH) / state.naturalW
  if (onImport) {
    onImport({
      src: state.imgSrc,
      originalName: state.originalName || '',
      worldWidth: state.worldWidth,
      worldHeight,
    })
  }
  close()
}
