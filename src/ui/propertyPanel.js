/**
 * 右侧属性面板：显示选中对象属性（道路/节点/线段）
 * Z 轴显示在状态栏（Z 字段），编辑用 PageUp/PageDown（见 SelectTool）。
 */

import { nodeCount } from '../models/nodes.js'
import { getRoadPreset } from '../models/roadPresets.js'

export function initPropertyPanel() {
  const section = document.querySelector('#property-panel .panel-section')
  if (!section) return { showRoad() {}, showNothing() {} }

  return {
    /** @param {{nodeIndex?: number, segmentIndex?: number}} extra */
    showRoad(road, extra) {
      const preset = getRoadPreset(road.preset)
      const nodeCountN = nodeCount(road.points)
      let extraHtml = ''
      if (extra && extra.nodeIndex != null) {
        extraHtml = `<dt>节点</dt><dd>${extra.nodeIndex + 1} / ${nodeCountN}（双击切换角点/平滑，PageUp/Down 调 Z）</dd>`
      } else if (extra && extra.segmentIndex != null) {
        extraHtml = `<dt>线段</dt><dd>${extra.segmentIndex + 1}（双击插值，PageUp/Down 调 Z）</dd>`
      } else {
        extraHtml = `<dt>提示</dt><dd>拖动平移整条；再次点击可选中线段</dd>`
      }
      section.innerHTML = `
        <h3 class="panel-title">道路属性</h3>
        <dl class="prop-list">
          <dt>ID</dt><dd>${road.id}</dd>
          <dt>等级</dt><dd>${preset.label}</dd>
          <dt>节点数</dt><dd>${nodeCountN}</dd>
          ${extraHtml}
        </dl>`
    },
    showNothing() {
      section.innerHTML = `
        <h3 class="panel-title">属性</h3>
        <p class="panel-hint" id="property-hint">未选中对象</p>`
    },
  }
}
