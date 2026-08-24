/**
 * 右侧属性面板：显示选中对象属性（当前支持道路）
 * 后续步骤扩展区域/铁路/POI 与可编辑控件（Z 值、颜色等）。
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
      let extraLine = ''
      if (extra && extra.nodeIndex != null) {
        extraLine = `<dt>节点</dt><dd>${extra.nodeIndex + 1} / ${nodeCountN}（双击切换角点/平滑）</dd>`
      } else if (extra && extra.segmentIndex != null) {
        extraLine = `<dt>线段</dt><dd>${extra.segmentIndex + 1}（节点 ${extra.segmentIndex + 1} ~ ${Math.min(extra.segmentIndex + 2, nodeCountN)}）</dd>`
      } else {
        extraLine = `<dt>提示</dt><dd>拖动平移整条；再次点击可选中线段</dd>`
      }
      section.innerHTML = `
        <h3 class="panel-title">道路属性</h3>
        <dl class="prop-list">
          <dt>ID</dt><dd>${road.id}</dd>
          <dt>等级</dt><dd>${preset.label}</dd>
          <dt>节点数</dt><dd>${nodeCountN}</dd>
          <dt>Z 轴</dt><dd>${road.z}</dd>
          ${extraLine}
        </dl>`
    },
    showNothing() {
      section.innerHTML = `
        <h3 class="panel-title">属性</h3>
        <p class="panel-hint" id="property-hint">未选中对象</p>`
    },
  }
}
