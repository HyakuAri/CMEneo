/**
 * 样式库卡片面板（用户确认：属性面板的"应用样式"单独出来，样式选择作成卡片）
 *
 *   - 分类展示：「道路」（道路样式卡片 + 末尾「+」新建）+「铁路」（铁路/地铁/航线卡片）
 *     +「区域」（陆地/绿地/水域色块，第 13 步起左栏区域色块迁移至此）
 *     +「POI」（地图标记水滴卡片，按配色分组 + 自定义导入图标）；
 *   - 一行 5 个样式卡片：色块/水滴 + 名称；点击 = 应用（main.js 执行）；
 *   - 道路卡片：点击应用道路样式（整路/多选 = 全覆盖，节点/线段级 = 微调；无选择设为绘制样式）；
 *   - 铁路卡片：点击应用铁路样式到当前铁路选择（无选择设为铁路绘制样式）；
 *   - 区域卡片：点击应用区域类型到当前区域选择（无选择设为区域绘制类型）；
 *   - POI 卡片：点击应用图标样式到当前 POI 选择（无选择设为放置样式）；
 *   - 自定义样式卡片右上角 ×：删除（内置预设不可删）；自定义 POI 图标同样可删；
 *   - 「＋」：新建道路样式 / 导入自定义 POI 图标（粘贴 SVG 代码）；
 *   - refresh() 由 main.js 在载入存档/新建/创建/删除后调用（修复"刷新后自定义样式消失"）。
 */

import { allStyles } from '../models/roadStyles.js'
import { REGION_TYPES, REGION_TYPE_ORDER, darken } from '../models/regionPresets.js'
import { REGION_PRESETS, REGION_PRESET_ORDER } from '../models/landUsePresets.js'
import { RAIL_PRESETS, RAIL_PRESET_ORDER, describeRailPreset } from '../models/railPresets.js'
import {
  POI_ICON_ORDER,
  POI_DEFAULT_COLOR,
  getPoiIcon,
  getPoiIconColor,
  poiIconSvg,
  parsePoiSvg,
} from '../models/poiPresets.js'

const GRADE_OPTIONS = [
  { id: 'expressway', label: '快速路' },
  { id: 'primary', label: '主路' },
  { id: 'secondary', label: '次级' },
  { id: 'branch', label: '支路' },
]

let getStyles = () => []
let getPoiIcons = () => []
let getSelectedPoiIcon = () => null
let getActiveStyleId = () => 'preset:secondary'
let getActiveRegionType = () => 'land'
let getActiveRailPresetId = () => 'rail'
let getActivePoiIconId = () => 'default'
/**
 * 各类别的**当前选择**（有选中对象时返回它的样式 id，否则 null）。
 *
 * ★ 关键（用户反馈："右边样式里面的卡片无法高亮展示选择内容，包括道路在内"）：
 *   卡片高亮必须**跟随选择**，不能只跟随"绘制预设"。历史实现里：
 *     - 道路卡片判据是 `getActiveStyleId()`（= 绘制样式）→ 选中一条红色主路，
 *       卡片仍高亮"当前绘制样式"，看起来"选中了但卡片不变"；
 *     - 铁路/区域/POI 卡片的高亮状态是**粘滞**的 —— `onSelect` 里
 *       `setActiveRailPresetId(obj.preset)` 后**从不复位**，于是选中一条道路时，
 *       之前高亮的铁路/区域卡片仍然亮着（"选中内容与卡片对不上"）。
 *   正解：**选择优先，无选择才回落绘制预设**；且"是否有选择"按类别互斥判定——
 *   选中道路时，铁路/区域/POI 分类一律不高亮（消除粘滞）。
 */
let getSelectedCardIds = () => ({ road: null, rail: null, region: null, poi: null })

// 卡片点击回调（由 main.js 注入）
let onApplyStyle = null
let onCreateStyle = null
let onDeleteStyle = null
let onApplyRailStyle = null
let onApplyPoiStyle = null
let onApplyRegionType = null
let onImportPoiIcon = null
let onDeletePoiIcon = null

export function initStylePanel({
  getStyles: gs,
  getPoiIcons: gpi,
  getSelectedPoiIcon: gspi,
  getActiveStyleId: gasi,
  getActiveRegionType: gart,
  getActiveRailPresetId: garp,
  getActivePoiIconId: gapic,
  getSelectedCardIds: gsci,
  onApplyStyle: apply,
  onCreateStyle: create,
  onDeleteStyle: del,
  onApplyRailStyle: applyRail,
  onApplyPoiStyle: applyPoi,
  onApplyRegionType: applyRegion,
  onImportPoiIcon: importPoi,
  onDeletePoiIcon: delPoi,
} = {}) {
  const panel = document.querySelector('#styles-panel')
  if (!panel) return { refresh() {} }
  getStyles = gs || (() => [])
  getPoiIcons = gpi || (() => [])
  getSelectedPoiIcon = gspi || (() => null)
  getActiveStyleId = gasi || (() => 'preset:secondary')
  getActiveRegionType = gart || (() => 'land')
  getActiveRailPresetId = garp || (() => 'rail')
  getActivePoiIconId = gapic || (() => 'default')
  getSelectedCardIds = gsci || (() => ({ road: null, rail: null, region: null, poi: null }))
  onApplyStyle = apply || null
  onCreateStyle = create || null
  onDeleteStyle = del || null
  onApplyRailStyle = applyRail || null
  onApplyPoiStyle = applyPoi || null
  onApplyRegionType = applyRegion || null
  onImportPoiIcon = importPoi || null
  onDeletePoiIcon = delPoi || null

  panel.innerHTML = `
    <h3 class="panel-title">样式库</h3>
    <div class="style-card-grid" data-style-card-grid></div>
    <div class="style-create-inline" data-style-create-inline hidden>
      <label>名称 <input class="z-input" data-new-name type="text" placeholder="样式名"></label>
      <label>等级
        <span class="preset-group grade-switch" data-new-grade>
          ${GRADE_OPTIONS.map(
            (g, i) =>
              `<button type="button" class="prop-preset-btn${i === 0 ? ' active' : ''}" data-grade="${g.id}" ` +
              `title="${g.label}" aria-label="${g.label}" aria-pressed="${i === 0}">${g.label}</button>`
          ).join('')}
        </span>
      </label>
      <label>默认宽度 <input class="z-input" data-new-width type="number" value="8" min="1" max="40" step="1"></label>
      <label>填充 <input class="color-input" type="color" data-new-fill value="#FFFFFF"></label>
      <label>描边 <input class="color-input" type="color" data-new-stroke value="#BBC3BF"></label>
      <button class="prop-reset-btn" data-new-save>创建</button>
    </div>
    <div class="style-create-inline poi-import-form" data-poi-import-form hidden>
      <label>名称 <input class="z-input" data-poi-import-name type="text" placeholder="图标名"></label>
      <label>SVG 代码（含 <code>&lt;svg&gt;</code>，仅支持 path 元素；版权自担）
        <textarea data-poi-import-svg placeholder="&lt;svg viewBox=&quot;0 0 24 24&quot;&gt;&lt;path d=&quot;...&quot;/&gt;&lt;/svg&gt;" spellcheck="false"></textarea>
      </label>
      <button class="prop-reset-btn" data-poi-import-save>导入</button>
    </div>`

  panel.addEventListener('click', (e) => {
    // 删除 × 在卡片按钮内部，必须先判断删除，再判断卡片点击
    const del = e.target.closest('[data-style-del]')
    if (del && onDeleteStyle) {
      onDeleteStyle(del.dataset.styleDel)
      return
    }
    const poiDel = e.target.closest('[data-poi-del]')
    if (poiDel && onDeletePoiIcon) {
      onDeletePoiIcon(poiDel.dataset.poiDel)
      return
    }
    const card = e.target.closest('[data-style-card]')
    if (card && onApplyStyle) {
      onApplyStyle(card.dataset.styleCard)
      return
    }
    // 铁路卡片：应用铁路样式到当前铁路选择；无选择设为铁路绘制样式
    const railCard = e.target.closest('[data-rail-card]')
    if (railCard && onApplyRailStyle) {
      onApplyRailStyle(railCard.dataset.railCard)
      return
    }
    // 区域卡片：应用区域类型到当前区域选择；无选择设为区域绘制类型
    const regionCard = e.target.closest('[data-region-card]')
    if (regionCard && onApplyRegionType) {
      onApplyRegionType(regionCard.dataset.regionCard)
      return
    }
    // POI 卡片：应用图标样式到当前 POI 选择；无选择设为放置样式
    const poiCard = e.target.closest('[data-poi-card]')
    if (poiCard && onApplyPoiStyle) {
      onApplyPoiStyle(poiCard.dataset.poiCard)
      return
    }
    const add = e.target.closest('[data-style-add]')
    if (add) {
      const form = panel.querySelector('[data-style-create-inline]')
      form.hidden = !form.hidden
      return
    }
    const poiAdd = e.target.closest('[data-poi-import]')
    if (poiAdd) {
      const form = panel.querySelector('[data-poi-import-form]')
      form.hidden = !form.hidden
      return
    }
    const grade = e.target.closest('[data-grade]')
    if (grade) {
      panel.querySelectorAll('[data-grade]').forEach((b) => {
        const on = b === grade
        b.classList.toggle('active', on)
        b.setAttribute('aria-pressed', String(on))
      })
    }
  })

  const saveBtn = panel.querySelector('[data-new-save]')
  if (saveBtn) {
    saveBtn.addEventListener('click', () => {
      const name = panel.querySelector('[data-new-name]').value.trim()
      const gradeBtn = panel.querySelector('[data-grade].active')
      const preset = gradeBtn ? gradeBtn.dataset.grade : 'secondary'
      const width = Math.max(1, Math.min(40, Number(panel.querySelector('[data-new-width]').value) || 8))
      const fill = panel.querySelector('[data-new-fill]').value
      const stroke = panel.querySelector('[data-new-stroke]').value
      if (onCreateStyle) onCreateStyle({ name, preset, width, fill, stroke })
      panel.querySelector('[data-style-create-inline]').hidden = true
    })
  }

  const poiSaveBtn = panel.querySelector('[data-poi-import-save]')
  if (poiSaveBtn) {
    poiSaveBtn.addEventListener('click', () => {
      const name = panel.querySelector('[data-poi-import-name]').value.trim()
      const svg = panel.querySelector('[data-poi-import-svg]').value
      if (!name || !svg.trim()) {
        return
      }
      if (onImportPoiIcon) onImportPoiIcon({ name, svg })
      panel.querySelector('[data-poi-import-form]').hidden = true
      panel.querySelector('[data-poi-import-name]').value = ''
      panel.querySelector('[data-poi-import-svg]').value = ''
    })
  }

  refreshStylePanel()
  return { refresh: refreshStylePanel }
}

/** POI 卡片 HTML（一个分类直接堆叠：26 内置 + 自定义 + 导入入口；选中 POI 时高亮当前图标） */
function poiCardsHtml(activeIconId) {
  const selIcon = activeIconId
  const card = (iconId, name, svgHtml, active, extra = '') =>
    `<button type="button" class="style-card poi-card${active ? ' active' : ''}" data-poi-card="${iconId}" ` +
    `title="${name}——${active ? '当前 POI 图标' : '点击切换当前选中 POI 的图标；无选择时设为放置样式'}" ` +
    `aria-label="${name}" aria-pressed="${active}">` +
    `<span class="poi-card-svg">${svgHtml}</span>` +
    `<span class="style-card-name">${name}</span>` +
    extra +
    `</button>`

  let html = ''
  // 内置图标直接堆叠（无次级分组）
  html += POI_ICON_ORDER.map((id) => {
    const icon = getPoiIcon(id)
    return card(id, icon.name, poiIconSvg(id, getPoiIconColor(id)), selIcon === id)
  }).join('')
  // 自定义图标同样直接堆叠（删除 × 在卡片右上角）
  html += getPoiIcons()
    .map((c) => {
      const iconId = `custom:${c.id}`
      const paths = parsePoiSvg(c.svg)
      return card(
        iconId,
        c.name || '图标',
        poiIconSvg('default', POI_DEFAULT_COLOR, paths),
        selIcon === iconId,
        `<span class="style-card-del" data-poi-del="${c.id}" title="删除图标" aria-label="删除图标">×</span>`
      )
    })
    .join('')
  html +=
    `<button type="button" class="style-card style-card-add" data-poi-import ` +
    `title="导入自定义 SVG 图标（粘贴 SVG 代码）" aria-label="导入自定义图标">+</button>`
  return html
}

/**
 * 卡片高亮状态的**唯一裁决**：选择优先，无选择回落绘制预设。
 *
 * `sel` = getSelectedCardIds()（各类别当前选择对象的样式 id，null 表示该类别没有选择）。
 * 返回每类应高亮的 id —— **某类别没有选择时，该类别一律高亮"绘制预设"**；
 * 有选择时，只有该类别按选择高亮（其他类别没有选择 → 高亮各自绘制预设）。
 * 这样既保证"选中什么卡片就亮什么"，也不会出现"铁路卡片在选中道路时还亮着"的粘滞。
 */
export function resolveActiveCardIds(sel = {}) {
  return {
    road: sel.road ?? getActiveStyleId(),
    rail: sel.rail ?? getActiveRailPresetId(),
    region: sel.region ?? getActiveRegionType(),
    poi: sel.poi ?? getSelectedPoiIcon() ?? getActivePoiIconId(),
  }
}

/** 重渲染样式卡片（载入存档/新建/创建/删除后调用）；铁路卡片静态（3 预设，分类展示） */
export function refreshStylePanel() {
  const panel = document.querySelector('#styles-panel')
  if (!panel) return
  const grid = panel.querySelector('[data-style-card-grid]')
  if (!grid) return
  const active = resolveActiveCardIds(getSelectedCardIds() || {})
  const drawStyle = active.road
  grid.innerHTML =
    '<div class="style-cat-label">道路</div>' +
    allStyles(getStyles())
      .map((s) => {
        const custom = s.builtin ? '' : `<span class="style-card-del" data-style-del="${s.id}" title="删除样式" aria-label="删除样式">×</span>`
        return (
          `<button type="button" class="style-card${s.builtin ? ' style-card-builtin' : ''}${s.id === drawStyle ? ' active' : ''}" data-style-card="${s.id}" ` +
          `title="${s.name}——应用到当前选择；无选择时设为绘制样式" aria-label="${s.name}">` +
          `<span class="style-card-swatch" style="background:${s.fill};border-color:${s.stroke}"></span>` +
          `<span class="style-card-name">${s.name}</span>${custom}` +
          `</button>`
        )
      })
      .join('') +
    `<button type="button" class="style-card style-card-add" data-style-add title="新建道路样式" aria-label="新建道路样式">+</button>` +
    '<div class="style-cat-label">铁路</div>' +
    RAIL_PRESET_ORDER.map((id) => {
      const p = RAIL_PRESETS[id]
      const patternCls = id === 'rail' ? ' pattern-rail' : id === 'air' ? ' pattern-air' : ''
      const on = id === active.rail
      return (
        `<button type="button" class="style-card rail-style-card${on ? ' active' : ''}" data-rail-card="${id}" ` +
        `title="${p.label}（${describeRailPreset(id)}）——应用到当前铁路选择；无选择时设为绘制样式" aria-label="${p.label}" aria-pressed="${on}">` +
        `<span class="style-card-swatch rail-swatch${patternCls}" style="background:${p.fill}"></span>` +
        `<span class="style-card-name">${p.label}</span>` +
        `</button>`
      )
    }).join('') +
    // 区域：**基础与特殊用地合并成一个「区域」分类**（用户要求：不再分两组），
    // 顺序仍为基础三色在前、特殊用地随后；点击 = 应用/设为绘制预设。
    '<div class="style-cat-label">区域</div>' +
    REGION_PRESET_ORDER.map((id) => {
      const t = REGION_PRESETS[id]
      const on = id === active.region
      const hint =
        t.kind === 'landuse'
          ? `${t.label}（特殊用地${t.iconName ? `，与「${t.iconName}」图标同色系` : ''}）`
          : `${t.label}（基础色）`
      return (
        `<button type="button" class="style-card region-style-card${on ? ' active' : ''}" data-region-card="${id}" ` +
        `title="${hint}——有区域选择时应用到该区域；无选择时设为区域绘制预设（画出来的就是它）" aria-label="${t.label}" aria-pressed="${on}">` +
        `<span class="style-card-swatch" style="background:${t.fill};border-color:${t.stroke}"></span>` +
        `<span class="style-card-name">${t.label}</span>` +
        `</button>`
      )
    }).join('') +
    '<div class="style-cat-label">POI</div>' +
    poiCardsHtml(active.poi)
}
