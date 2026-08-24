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
    /** @param {{nodeIndex?: number}} extra */
    showRoad(road, extra) {
      const preset = getRoadPreset(road.preset)
      const nodeCountN = nodeCount(road.points)
      const nodeLine =
        extra && extra.nodeIndex != null
          ? `<dt>节点</dt><dd>${extra.nodeIndex + 1} / ${nodeCountN}（角点/平滑点双击切换）</dd>`
          : ''
      section.innerHTML = `
        <h3 class="panel-title">道路属性</h3>
        <dl class="prop-list">
          <dt>ID</dt><dd>${road.id}</dd>
          <dt>等级</dt><dd>${preset.label}</dd>
          <dt>节点数</dt><dd>${nodeCountN}</dd>
          <dt>Z 轴</dt><dd>${road.z}</dd>
          ${nodeLine}
        </dl>`
    },
    showNothing() {
      section.innerHTML = `
        <h3 class="panel-title">属性</h3>
        <p class="panel-hint" id="property-hint">未选中对象</p>`
    },
  }
}
