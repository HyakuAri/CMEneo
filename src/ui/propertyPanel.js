/**
 * 右侧属性面板：显示选中对象属性（道路/节点/线段）
 * Z 轴显示在面板最下方：道路 Z 与节点 Z（选中节点时）均可输入调整。
 */

import { nodeCount, getNode } from '../models/nodes.js'
import { getRoadPreset } from '../models/roadPresets.js'

export function initPropertyPanel({ onNodeZChange, onRoadZChange } = {}) {
  const section = document.querySelector('#property-panel .panel-section')
  if (!section) return { showRoad() {}, showNothing() {} }

  return {
    /** @param {{nodeIndex?: number, segmentIndex?: number}} extra */
    showRoad(road, extra) {
      const preset = getRoadPreset(road.preset)
      const nodeCountN = nodeCount(road.points)
      let extraHtml = ''
      let nodeZHtml = ''
      if (extra && extra.nodeIndex != null) {
        const node = getNode(road.points, extra.nodeIndex)
        extraHtml = `<dt>节点</dt><dd>${extra.nodeIndex + 1} / ${nodeCountN}（双击切换角点/平滑）</dd>`
        nodeZHtml = `
          <dt>节点 Z</dt>
          <dd><input type="number" class="z-input" data-node-z value="${node.z}" step="1" /></dd>`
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
          ${extraHtml}
          <dt>道路 Z</dt>
          <dd><input type="number" class="z-input" data-road-z value="${road.z}" step="1" /></dd>
          ${nodeZHtml}
        </dl>`

      const roadZ = section.querySelector('[data-road-z]')
      if (roadZ && onRoadZChange) {
        roadZ.addEventListener('change', () => {
          const v = Number(roadZ.value)
          if (Number.isFinite(v)) onRoadZChange(road.id, v)
        })
      }
      const nodeZ = section.querySelector('[data-node-z]')
      if (nodeZ && onNodeZChange) {
        nodeZ.addEventListener('change', () => {
          const v = Number(nodeZ.value)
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
