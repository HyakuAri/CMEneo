/**
 * 区域工具（陆地/绿地/水域闭合多边形绘制）+ 抽屉子工具「区域增添 / 区域删除」
 *
 * 三个工具**共用同一套绘制内核**（DraftPolygonTool，见该文件）：
 *   单击          添加角点（两侧直线）
 *   点击并拖动     该点成为平滑点（出向手柄 = 拖动点，入向 = 镜像）
 *   移动（未按下） 灰色橡皮筋预览（恒直线）
 *   靠近首点      虚线提示可闭合，点击闭环
 *   右键节点      删除草稿中该节点（空白处右键 = 取消本次创建）
 *   Enter         完成；Esc 取消；Backspace 删上一个点
 *
 * 差异只在闭合后的收尾（用户确认语义）：
 *   - `region`     （区域）     ：新建一块独立区域；
 *   - `region-add` （区域增添） ：与**同色且相交**的区域合并成一个（保留贝塞尔手柄）；
 *   - `region-del` （区域删除） ：用这条轮廓**切掉轮廓内那部分**——
 *                    相当于在原来区域上按轮廓新建一批节点（多块 -> pieces，整块被盖住 -> 删除）。
 *
 * 与钢笔差异：无吸附/无续绘/无样式应用/无 Z 预调（区域 Z 为类型级共享值，不可调）。
 */

import { getActiveTool, getActiveRegionType } from '../ui/toolbar.js'
import { getRegionPreset } from '../models/landUsePresets.js'
import { planRegionMerge, planRegionErase } from '../core/regionBoolean.js'
import { regionDrawModeOf, REGION_ADD_TOOL, REGION_DEL_TOOL } from '../ui/toolDefs.js'
import { DraftPolygonTool, regionDrawHint } from './DraftPolygonTool.js'
import { updateStatus } from '../ui/statusbar.js'

export class RegionTool extends DraftPolygonTool {
  constructor({ container, camera, store, regionRenderer, renderer, selectTool }) {
    super({ container, camera, renderer })
    this.store = store
    this.regionRenderer = regionRenderer
    this.selectTool = selectTool
    this.subscribeCamera()
    this.bind()
  }

  /** 激活条件：区域工具，或抽屉里的「区域增添」/「区域删除」——三者共用同一套绘制内核 */
  get active() {
    return this.isActive()
  }

  isActive() {
    const t = getActiveTool()
    return t === 'region' || t === REGION_ADD_TOOL || t === REGION_DEL_TOOL
  }

  /** 当前绘制区域类型（陆地/绿地/水域/特殊用地） */
  _currentType() {
    return getActiveRegionType()
  }

  _draw2Mode() {
    return regionDrawModeOf(getActiveTool())
  }

  statusHint() {
    const mode = this._draw2Mode()
    const tail =
      mode === 'merge'
        ? '完成后与同色相交区域合并'
        : mode === 'erase'
          ? '完成后切掉这条轮廓内的区域部分'
          : ''
    return regionDrawHint(this._currentType(), tail)
  }

  beginDraftTransaction() {
    // 撤销事务：一次绘制 = 一个事务；Esc/切工具 = rollback
    this.store.beginTransaction()
  }

  rollbackDraftTransaction() {
    this.store.rollbackTransaction()
  }

  // ---------- 闭合收尾（三模式分派） ----------

  finishOutline(pts) {
    const mode = this._draw2Mode()
    if (mode === 'erase') return this._finishErase(pts)
    return this._finishDraw(pts, mode)
  }

  /**
   * 新建（plain）/ 合并（merge）：
   * merge 时新画的块会被销毁、并入已有区域；多块结果写入 region.pieces。
   */
  _finishDraw(pts, mode) {
    this.store.beginTransaction() // 幂等（基类已开）
    try {
      const presetId = this._currentType()
      const spec = getRegionPreset(presetId)
      // type / z / fill / stroke 由 createRegion 按预设推导（此处只给 preset + 节点）
      const region = this.store.addRegion({ preset: presetId, points: pts })
      this.selectTool?.clearAllSelection?.()

      if (mode === 'merge') {
        const mapBefore = {
          ...this.store.getMap(),
          regions: (this.store.getMap().regions || []).filter((r) => r.id !== region.id),
        }
        const plan = planRegionMerge(mapBefore, pts, spec)
        if (plan) {
          const pieces = plan.pieces
          this.store.updateRegion(plan.absorbId, {
            points: pieces[0],
            pieces: pieces.slice(1),
            holes: plan.holes || [],
          })
          // ★ 关键：**新画的那块也要销毁**（它已被并进 absorbId）。
          //   历史 bug：只删了"被吸收的已有区域"，漏删新建的 region.id ->
          //   画面上多出一块与被合并区域重叠的同色块，表现为"原图形被复制了一份"。
          for (const id of plan.mergedIds) if (id !== plan.absorbId) this.store.removeRegion(id)
          if (region.id !== plan.absorbId) this.store.removeRegion(region.id)
          updateStatus({
            message: `区域增添：已与 ${Math.max(1, plan.mergedIds.length)} 个同色区域合并（共 ${pieces.length} 块）——Ctrl+Z 可撤销`,
          })
          return
        }
      }

      updateStatus({ message: `已添加${spec.label}区域 ${region.id}（Z=${region.z}）` })
    } finally {
      this.store.commitTransaction()
    }
  }

  /**
   * 轮廓擦除：把所画轮廓内那部分从每个相交区域上切掉。
   * 结果写回原区域（切割线处即"在原来区域上新建的节点"）；
   * 完全被覆盖的区域整体删除；被切开的区域多块 -> pieces。
   */
  _finishErase(pts) {
    this.store.beginTransaction() // 幂等（基类已开）
    try {
      const plan = planRegionErase(this.store.getMap(), pts)
      if (!plan.remove.length && !plan.patches.length) {
        updateStatus({ message: '区域删除：这条轮廓没有切到任何区域' })
        return
      }
      for (const p of plan.patches) {
        this.store.updateRegion(p.id, { points: p.points, pieces: p.pieces, holes: p.holes || [] })
      }
      for (const id of plan.remove) this.store.removeRegion(id)
      const sel = this.selectTool?.regionSel?.id
      if (sel && plan.remove.includes(sel)) this.selectTool?.clearAllSelection?.()
      const parts = []
      if (plan.patches.length) parts.push(`切开 ${plan.patches.length} 个区域`)
      if (plan.remove.length) parts.push(`整块删除 ${plan.remove.length} 个区域`)
      updateStatus({ message: `区域删除：已${parts.join('、')}（Ctrl+Z 可撤销）` })
    } finally {
      this.store.commitTransaction()
    }
  }
}
