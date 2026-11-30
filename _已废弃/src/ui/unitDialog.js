/**
 * 地图单位设置弹窗（第 11 步）：crs.scale = 每 1 世界单位 = X 千米
 *
 * 「设置 > 地图单位…」：输入 1 世界单位 = X（单位可选 千米/米/里），
 * 换算为 km 写入 crs.scale，影响实时比例尺与底图校准换算。
 */

import { UNIT_TO_KM } from '../models/scaleUtils.js'

let currentKm = 1
let onSave = null

const UNIT_LABELS = [
  { id: 'km', label: '千米' },
  { id: 'm', label: '米' },
  { id: 'li', label: '里' },
]

export function openUnitDialog({ kmPerUnit = 1, onSave: save } = {}) {
  currentKm = kmPerUnit > 0 ? kmPerUnit : 1
  onSave = save || null

  let mask = document.querySelector('#unit-modal')
  if (!mask) {
    mask = document.createElement('div')
    mask.className = 'modal-mask'
    mask.id = 'unit-modal'
    mask.hidden = true
    mask.innerHTML = `
      <div class="modal modal-small">
        <div class="modal-head">
          <h3 class="modal-title">地图单位</h3>
          <button type="button" class="modal-close" data-close aria-label="关闭">×</button>
        </div>
        <div class="modal-body">
          <p class="modal-hint">1 世界单位 = <b><span data-km>1</span> km</b>（当前）；修改后实时比例尺与底图校准按新单位换算。</p>
          <label class="calib-field">1 世界单位 =
            <input type="number" data-value min="0.000001" step="any">
            <select data-unit>
              ${UNIT_LABELS.map((u) => `<option value="${u.id}">${u.label}</option>`).join('')}
            </select>
          </label>
          <div class="calib-actions">
            <button type="button" class="prop-primary-btn" data-save>保存</button>
          </div>
        </div>
      </div>`
    document.body.appendChild(mask)
    mask.addEventListener('click', (e) => {
      if (e.target === mask || e.target.closest('[data-close]')) hide()
    })
    mask.querySelector('[data-save]').addEventListener('click', save)
  }
  syncForm()
  mask.hidden = false
  const input = mask.querySelector('[data-value]')
  input.focus()
  input.select()
}

function hide() {
  const mask = document.querySelector('#unit-modal')
  if (mask) mask.hidden = true
}

function syncForm() {
  const mask = document.querySelector('#unit-modal')
  if (!mask) return
  const kmEl = mask.querySelector('[data-km]')
  kmEl.textContent = String(currentKm)
  // 默认以 km 显示（currentKm km/单位）；里/米作为快捷换算
  const input = mask.querySelector('[data-value]')
  const unit = mask.querySelector('[data-unit]')
  input.value = String(currentKm)
  unit.value = 'km'
}

function save() {
  const mask = document.querySelector('#unit-modal')
  const v = Number(mask.querySelector('[data-value]').value)
  const u = mask.querySelector('[data-unit]').value
  if (!Number.isFinite(v) || v <= 0) return
  const km = u === 'km' ? v : v * (UNIT_TO_KM[u] ?? 1)
  if (onSave) onSave(km)
  hide()
}
