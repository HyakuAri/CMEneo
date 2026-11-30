/**
 * 导出弹窗（第 16 步：导出与分享；第 16 步修复：选项唯一真源 + 实时预览）
 *
 * 范围：当前视图（WYSIWYG）/ 全部内容（内容包围盒 + 边距）
 * 倍率：1x / 2x / 4x（导出像素密度；矢量重绘不糊，画面比例与编辑界面一致）
 * 网格：包含/不包含（默认跟随当前网格开关状态）
 * 背景：包含/不包含（默认包含，按地图背景色/图片填充）
 *
 * ★ 三条历史缺陷的对策（用户验收定位）：
 *   1. "无法去掉网格 / 倍率换算无效" —— 根因是选项解析分散在弹窗与 main.js，
 *      且弹窗 DOM 被 #export-modal 缓存守卫复用（旧标记/旧监听残留时开关全部失效）。
 *      修复：**每次打开重建弹窗标记与监听**（无模块级缓存、无模块级可变选项），
 *      表单为唯一真源，`readOptionsFromForm` 直接读 DOM；
 *   2. 导出什么、多大、含不含网格 —— 弹窗内**实时预览**（真实离屏场景缩略图 +
 *      W×H/体积/分块数/警告），开关一改预览立刻变，任何"开关无效"当场可见。
 *
 * 弹窗只负责收集选项与展示预览；真正的 bounds/scale 计算在 `core/exportPlan.js`
 * （纯函数），场景构建在 `core/exportScene.js`，由 main.js 通过回调注入。
 */

/** 弹窗根节点 id（每次打开重建，不做缓存复用） */
const MODAL_ID = 'export-modal'

/** 预览缩略图最大边长（px，屏幕像素；不影响导出精度） */
const PREVIEW_MAX = 300

/** 当前弹窗内的选项快照（仅用于 change 处理，弹窗关闭后失效） */
let currentOptions = { scope: 'view', multiplier: 1, grid: true, background: true, labels: true }
/** 外部回调：{ onExport, prepare } */
let hooks = { onExport: null, prepare: null }
/** 预览节流 rAF */
let previewRaf = 0
/** 预览请求序号（异步竞态丢弃旧结果） */
let previewSeq = 0

/**
 * 选项变更解析（纯函数，供 DOM change 处理器与单测复用）：
 * 返回应用变更后的新选项（不修改入参）。
 */
export function parseExportOption(target, current) {
  const role = target && target.dataset && target.dataset.role
  const value = target && 'value' in target ? target.value : undefined
  if (role === 'scope') return { ...current, scope: value }
  if (role === 'mult') return { ...current, multiplier: Number(value) }
  if (role === 'grid') return { ...current, grid: !!(target.checked ?? target.value) }
  if (role === 'background') return { ...current, background: !!(target.checked ?? target.value) }
  if (role === 'labels') return { ...current, labels: !!(target.checked ?? target.value) }
  return current
}

/** 表单 -> 选项（唯一真源；弹窗关闭后返回 null） */
export function readOptionsFromForm(root = document) {
  const m = (root || document).querySelector(`#${MODAL_ID}`)
  if (!m) return null
  const pick = (role) => m.querySelector(`[data-role="${role}"]`)
  const checkedRadio = (role) => {
    const all = m.querySelectorAll(`[data-role="${role}"]`)
    for (const el of all) if (el.checked) return el.value
    return all[0] ? all[0].value : undefined
  }
  const opt = {
    scope: checkedRadio('scope') || 'view',
    multiplier: Number(checkedRadio('mult')) || 1,
    grid: !!pick('grid')?.checked,
    background: !!pick('background')?.checked,
    labels: !!pick('labels')?.checked,
  }
  return opt
}

function modalMarkup(pngSupported) {
  return `
      <div class="modal modal-export">
        <div class="modal-head">
          <h3 class="modal-title">导出图片</h3>
          <button type="button" class="modal-close" data-close aria-label="关闭">×</button>
        </div>
        <div class="modal-body">
          <p class="modal-hint">导出当前视图或全部内容为高清 PNG / 矢量 SVG。倍率 = 导出像素密度，画面比例与编辑界面一致（SVG 为矢量，倍率不参与）。</p>
          <div class="export-cols">
            <div class="export-form">
              <fieldset class="export-group">
                <legend>范围</legend>
                <label class="export-radio"><input type="radio" name="export-scope" value="view" data-role="scope"> 当前视图（所见即所得）</label>
                <label class="export-radio"><input type="radio" name="export-scope" value="content" data-role="scope"> 全部内容（含边距）</label>
              </fieldset>
              <fieldset class="export-group">
                <legend>倍率（像素密度）</legend>
                <label class="export-radio"><input type="radio" name="export-mult" value="1" data-role="mult"> 1x</label>
                <label class="export-radio"><input type="radio" name="export-mult" value="2" data-role="mult"> 2x</label>
                <label class="export-radio"><input type="radio" name="export-mult" value="4" data-role="mult"> 4x</label>
                <p class="export-note">线宽/字号/虚线随倍率同步放大：导出图 = 编辑界面同比例放大。</p>
              </fieldset>
              <label class="export-radio export-grid"><input type="checkbox" data-role="grid"> 包含网格</label>
              <label class="export-radio export-grid"><input type="checkbox" data-role="background"> 包含背景</label>
              <label class="export-radio export-grid"><input type="checkbox" data-role="labels"> 包含名称/文字注记</label>
            </div>
            <div class="export-preview">
              <div class="export-preview-box" data-preview-box>
                <span class="export-preview-empty" data-preview-empty>正在生成预览…</span>
                <img class="export-preview-img" data-preview-img alt="导出预览" hidden>
              </div>
              <p class="export-preview-info" data-preview-info>—</p>
              <p class="export-preview-warn" data-preview-warn hidden></p>
            </div>
          </div>
          <div class="calib-actions">
            <button type="button" class="prop-primary-btn" data-export="png"${pngSupported ? '' : ' disabled'}>导出 PNG</button>
            <button type="button" class="prop-secondary-btn" data-export="svg">导出 SVG</button>
          </div>
        </div>
      </div>`
}

/** 打开导出弹窗（每次重建标记与监听，避免旧 DOM 残留导致选项失效） */
export function openExportDialog(opts = {}) {
  const { scope = 'view', multiplier = 1, grid = true, background = true, labels = true, onExport, prepare } = opts
  currentOptions = { scope, multiplier, grid: !!grid, background: !!background, labels: labels !== false }
  hooks = { onExport: onExport || null, prepare: prepare || null }

  // 每次重建：移除旧节点（旧标记/旧监听一律作废）
  const old = document.querySelector(`#${MODAL_ID}`)
  if (old) old.remove()

  const mask = document.createElement('div')
  mask.className = 'modal-mask'
  mask.id = MODAL_ID
  mask.innerHTML = modalMarkup(typeof document.createElement('canvas').toDataURL === 'function')
  document.body.appendChild(mask)

  mask.addEventListener('click', (e) => {
    if (e.target === mask || e.target.closest('[data-close]')) hide()
  })
  mask.addEventListener('change', (e) => {
    currentOptions = parseExportOption(e.target, currentOptions)
    schedulePreview()
  })
  mask.querySelector('[data-export="png"]').addEventListener('click', () => fire('png'))
  mask.querySelector('[data-export="svg"]').addEventListener('click', () => fire('svg'))

  syncForm()
  mask.hidden = false
  refreshPreview()
}

/** 关闭弹窗（移除节点，终止预览） */
export function closeExportDialog() {
  const mask = document.querySelector(`#${MODAL_ID}`)
  if (mask) mask.remove()
  if (previewRaf) {
    if (typeof cancelAnimationFrame !== 'undefined') cancelAnimationFrame(previewRaf)
    previewRaf = 0
  }
  previewSeq++
  currentOptions = { scope: 'view', multiplier: 1, grid: true, background: true, labels: true }
  hooks = { onExport: null, prepare: null }
}

function hide() {
  closeExportDialog()
}

function syncForm() {
  const mask = document.querySelector(`#${MODAL_ID}`)
  if (!mask) return
  for (const el of mask.querySelectorAll('[data-role="scope"]')) el.checked = el.value === currentOptions.scope
  for (const el of mask.querySelectorAll('[data-role="mult"]')) el.checked = Number(el.value) === currentOptions.multiplier
  const gridEl = mask.querySelector('[data-role="grid"]')
  if (gridEl) gridEl.checked = !!currentOptions.grid
  const bgEl = mask.querySelector('[data-role="background"]')
  if (bgEl) bgEl.checked = !!currentOptions.background
  const lbEl = mask.querySelector('[data-role="labels"]')
  if (lbEl) lbEl.checked = currentOptions.labels !== false
}

/** 导出 PNG：倍率 = 像素密度（画面比例与编辑界面一致）
 *  导出 SVG：矢量无像素密度语义，倍率选项对 SVG 不生效（弹窗内已注明） */
function fire(kind) {
  const opts = readOptionsFromForm() || { ...currentOptions }
  if (kind === 'svg') opts.multiplier = 1
  // 先取出回调再关闭（closeExportDialog 会清空 hooks，顺序颠倒会丢掉导出动作）
  const cb = hooks.onExport
  hide()
  if (cb) cb(kind, opts)
}

/** rAF 合并的预览刷新（change 高频时不重复构建场景） */
function schedulePreview() {
  if (previewRaf) return
  if (typeof requestAnimationFrame === 'undefined') {
    refreshPreview()
    return
  }
  previewRaf = requestAnimationFrame(() => {
    previewRaf = 0
    refreshPreview()
  })
}

/**
 * 刷新预览：向宿主请求"当前选项 -> 方案 + 缩略图 dataURL"，填入预览区。
 * 宿主（main.js）注入 prepare(options, maxPx) -> Promise<{plan, dataUrl, message}>，
 * 使弹窗不直接依赖 store/camera；prepare 缺失时退化为只显示提示。
 */
export async function refreshPreview() {
  const mask = document.querySelector(`#${MODAL_ID}`)
  if (!mask || mask.hidden) return
  const info = mask.querySelector('[data-preview-info]')
  const warn = mask.querySelector('[data-preview-warn]')
  const img = mask.querySelector('[data-preview-img]')
  const empty = mask.querySelector('[data-preview-empty]')
  if (!hooks.prepare) {
    if (info) info.textContent = '—'
    if (empty) empty.textContent = '预览不可用'
    return
  }
  const opts = readOptionsFromForm() || { ...currentOptions }
  const seq = ++previewSeq
  let res = null
  try {
    res = await hooks.prepare(opts, PREVIEW_MAX)
  } catch (e) {
    if (info) info.textContent = `预览失败：${e.message}`
    return
  }
  if (seq !== previewSeq) return // 竞态：已有更新的请求
  const plan = res && res.plan
  if (info) info.textContent = res && res.message ? res.message : '—'
  if (warn) {
    const list = (plan && plan.warnings) || []
    warn.hidden = list.length === 0
    warn.textContent = list.join('；')
  }
  if (img && empty) {
    if (res && res.dataUrl) {
      img.src = res.dataUrl
      img.hidden = false
      empty.hidden = true
    } else {
      img.hidden = true
      empty.hidden = false
      empty.textContent = (plan && plan.ok === false) ? '地图为空：没有可导出的内容' : '预览不可用'
    }
  }
}
