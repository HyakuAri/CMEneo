/**
 * 选择工具：点击命中道路（屏幕空间到折线距离），高亮 + 属性面板展示
 *
 * 删除：激活选择工具时按 Delete/Backspace 删除选中的道路。
 * 节点级编辑（拖拽节点、贝塞尔手柄）在第 5 步补齐。
 */

import { nodeList } from '../models/nodes.js'
import { distToPolyline } from '../utils/geometry.js'
import { getActiveTool } from '../ui/toolbar.js'

const HIT_THRESHOLD_PX = 8

export class SelectTool {
  constructor({ container, camera, store, roadLayer, onSelect }) {
    this.container = container
    this.camera = camera
    this.store = store
    this.roadLayer = roadLayer
    this.onSelect = onSelect
    this.selectedId = null

    this.container.addEventListener('pointerdown', (e) => {
      if (getActiveTool() !== 'select' || e.button !== 0) return
      const hit = this._hitTest(e)
      this.select(hit ? hit.id : null)
    })
  }

  _hitTest(e) {
    const r = this.container.getBoundingClientRect()
    const sx = e.clientX - r.left
    const sy = e.clientY - r.top
    let best = null
    let bestD = Infinity
    for (const road of this.store.getMap().roads) {
      const pts = nodeList(road.points)
      if (pts.length < 2) continue
      const sp = pts.map((n) => this.camera.worldToScreen(n.x, n.y))
      const d = distToPolyline(sx, sy, sp)
      if (d < HIT_THRESHOLD_PX && d < bestD) {
        bestD = d
        best = road
      }
    }
    return best
  }

  select(id) {
    if (this.selectedId === id) return
    this.selectedId = id
    this.roadLayer.setSelected(id)
    const road = id ? this.store.getRoad(id) : null
    if (this.onSelect) this.onSelect(road)
  }

  /** 删除选中道路（Delete/Backspace，仅选择工具激活时由外部调用） */
  deleteSelected() {
    if (!this.selectedId) return
    this.store.removeRoad(this.selectedId)
    this.selectedId = null
    this.roadLayer.setSelected(null)
    if (this.onSelect) this.onSelect(null)
  }
}
