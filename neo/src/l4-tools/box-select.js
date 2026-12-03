/**
 * l4-tools · 框选（规范 §7：唯一入口 = `Ctrl` + 左键拖动）
 *
 * 纯函数：几何判定在 `l4-hit/index.js · boxTest`，上限与落地在 `l4-hit/selection.js · settleBox`；
 * 这里只做"两点 → 归一化矩形"和"一次框选结算"的粘合，方便工具层与单测共用。
 *
 * 规范 §7 的硬约束（都在被调用的两个模块里，本文件不重复实现）：
 * - 方向性 = 没有（不做窗口 / 交叉）；
 * - 永远落在**要素级**，结算后粒度复位；
 * - 上限 2000 条，超出**拒绝**（不进部分结果）；
 * - 排除锁定 / 隐藏 / 被过滤器关闭的。
 */

import { boxTest } from '../l4-hit/index.js'
import { BOX_SELECT_LIMIT, settleBox } from '../l4-hit/selection.js'

/**
 * 两个屏幕点 → 归一化矩形（`minX/minY/maxX/maxY`，CSS px）。
 * @param {{x:number,y:number}} start @param {{x:number,y:number}} current
 * @returns {{minX:number,minY:number,maxX:number,maxY:number}}
 */
export function boxRectOf(start, current) {
  const x1 = Number(start?.x) || 0
  const y1 = Number(start?.y) || 0
  const x2 = Number(current?.x) || 0
  const y2 = Number(current?.y) || 0
  return { minX: Math.min(x1, x2), minY: Math.min(y1, y2), maxX: Math.max(x1, x2), maxY: Math.max(y1, y2) }
}

/**
 * 框选一次结算。
 *
 * @param {{
 *   project: object, view: object, rect: {minX:number,minY:number,maxX:number,maxY:number},
 *   selection: object, modifiers: {shift?:boolean, alt?:boolean, ctrl?:boolean},
 *   scene?: object, filters?: object, limit?: number,
 * }} input
 * @returns {{selection:object, rejected:boolean, reason:string|null, count:number,
 *            op:string, candidates:number, stats:object}}
 */
export function applyBoxSelect(input) {
  const { project, view, rect, selection, modifiers, scene, filters } = input
  const hit = boxTest(project, view, rect, { scene, filters })
  const outcome = settleBox(project, selection, hit.candidates, modifiers, { limit: input.limit })
  return {
    selection: outcome.selection,
    rejected: outcome.rejected,
    reason: outcome.reason,
    count: outcome.count,
    op: outcome.op,
    candidates: hit.candidates.length,
    stats: hit.stats,
  }
}

export { BOX_SELECT_LIMIT }
