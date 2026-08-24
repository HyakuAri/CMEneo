/**
 * 右侧属性面板：显示选中对象属性（道路/节点/线段）
 * 节点选中时显示 Z 值（按节点属性，无平滑过渡）并支持输入修改。
 */

import { nodeCount, getNode } from '../models/nodes.js'
import { getRoadPreset } from '../models/roadPresets.js'

export function initPropertyPanel({ onNodeZChange } = {}) {
  const section = document.querySelector('#property-panel .panel-section')
  if (!section) return { showRoad() {}, showNothing() {} }

  return {
    /** @param {{nodeIndex?: number, segmentIndex?: number}} extra */
    showRoad(road, extra) {
      const preset = getRoadPreset(road.preset)
      const nodeCountN = nodeCount(road.points)
      let extraHtml = ''
      if (extra && extra.nodeIndex != null) {
        const node = getNode(road.points, extra.nodeIndex)
        extraHtml = `
          <dt>节点</dt><dd>${extra.nodeIndex + 1} / ${nodeCountN}（双击切换角点/平滑）</dd>
          <dt>Z 轴</dt>
          <dd><input type="number" class="z-input" data-z-input value="${node.z}" step="1" /></dd>`
      } else if (extra && extra.segmentIndex != null) {
        extraHtml = `<dt>线段</dt><dd>${extra.segmentIndex + 1}（节点 ${extra.segmentIndex + 1} ~ ${Math.min(extra.segmentIndex + 2, nodeCountN)}，双击插值）</dd>`
      } else {
        extraHtml = `<dt>提示</dt><dd>拖动平移整条；再次点击可选中线段</dd>`
      }
      section.innerHTML = `
        <h3 class="panel-title">道路属性</h3>
        <dl class="prop-list">
          <dt>ID</dt><dd>${road.id}</dd>
          <dt>等级</dt><dd>${preset.label}</dd>
          <dt>节点数</dt><dd>${nodeCountN}</dd>
          <dt>Z 轴</dt><dd>${road.z}</dd>
          ${extraHtml}
        </dl>`

      const zInput = section.querySelector('[data-z-input]')
      if (zInput && onNodeZChange) {
        zInput.addEventListener('change', () => {
          const v = Number(zInput.value)
          if (Number.isFinite(v)) onNodeZChange(road.id, extra.nodeIndex, v)
        })
      }
    },
    showNothing() {
      section.innerHTML = `
        <h3 class="panel-title">属性</h3>
        <p class="panel-hint" id="property-hint">未选中对象</p>`
    },
  }
}
