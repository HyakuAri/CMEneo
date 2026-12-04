/**
 * l5-commands · 钢笔草稿落库（从 `road.js` 拆出，守住单文件 ≤600 行）
 *
 * 一条命令干完全部：建路 / 续绘覆盖 / 吸附插点（de Casteljau 保形）/ 记 junction / 合并到目标路。
 * 之所以和"结构命令"（拆分/合并/反转/简化）分开：它只被钢笔调用，参数形状是**草稿载荷**，
 * 而结构命令的参数是"路 + 下标"。分开后 `road.js` 仍只讲结构编辑。
 *
 * 纯函数：失败（点不足 / 目标路不存在）返回**入参本身**。
 */

import { nodeCount } from '../l0-model/nodes.js'
import { addJunction, reverseJunctionNodes } from './junction.js'
import { reversePinNodes } from './pins.js'
import { deriveNextId, mergeRoads } from './road.js'
import { remapRanges } from './ranges.js'
import { insertPointOnRoad } from './road-nodes.js'

function replaceRoad(project, road) {
  return { ...project, roads: (project.roads ?? []).map((item) => (item.id === road.id ? road : item)) }
}

/** 在草稿自己的后续吸附地址中同步一次目标路分割。 */
function rebaseSnap(snap, split, index) {
  if (!snap || snap.road !== split.road) return snap
  if (snap.type === 'node') return snap.node >= index ? { ...snap, node: snap.node + 1 } : snap
  if (snap.type !== 'segment' || snap.segment < split.segment) return snap
  if (snap.segment > split.segment) return { ...snap, segment: snap.segment + 1 }
  if (Math.abs(snap.t - split.t) <= 1e-9) return { type: 'node', road: snap.road, node: index }
  if (snap.t < split.t) return { ...snap, t: snap.t / split.t }
  return { ...snap, segment: snap.segment + 1, t: (snap.t - split.t) / (1 - split.t) }
}

/**
 * 把钢笔草稿落库（一个事务、一个命令）。
 *
 * `payload`：
 * ```
 * { points, closed, roadId?, targetRoad?,
 *   style, category, lanes, level, structure, oneway, drivingSide,
 *   snaps: Array<null | {type:'node', road, node} | {type:'segment', road, segment, t}> }
 * ```
 * - `roadId` 存在 = 续绘（覆盖那条路）；`targetRoad` 存在 = 合并到它；
 * - 每个 `snaps[i]` 对应该点：`segment` 先在目标路上插点（de Casteljau 保形），再记 junction。
 *
 * @param {object} project @param {object} payload
 * @returns {object} 新 project（失败时返回原 project）
 */
export function commitDraft(project, payload) {
  const points = payload?.points
  const n = nodeCount(points)
  if (n < 2) return project
  let working = project
  const isNew = !payload.roadId
  const id = payload.roadId ?? deriveNextId(working, 'road')
  const refs = new Array(n).fill(null)
  const snaps = (payload.snaps ?? []).slice()

  for (let i = 0; i < n; i++) {
    const snap = snaps[i]
    if (!snap || typeof snap.road !== 'string') continue
    if (snap.road === id) continue
    if (snap.type === 'segment') {
      const inserted = insertPointOnRoad(working, snap.road, snap.segment, snap.t, { preciseHandles: true })
      if (!inserted || inserted.index < 0) continue
      working = inserted.project
      for (let j = 0; j < i; j++) {
        if (refs[j]?.road === snap.road && refs[j].node >= inserted.index) refs[j].node += 1
      }
      for (let j = i + 1; j < snaps.length; j++) snaps[j] = rebaseSnap(snaps[j], snap, inserted.index)
      refs[i] = { road: snap.road, node: inserted.index, t: snap.t }
    } else if (snap.type === 'node') {
      refs[i] = { road: snap.road, node: snap.node }
    }
  }

  const sourceNodes = Number.isFinite(payload.sourceNodeCount) ? payload.sourceNodeCount : n
  const mirror = (ranges) =>
    payload.reversed ? remapRanges(ranges, 'reverse', { nodeCount: sourceNodes }) : Array.isArray(ranges) ? ranges : []

  const road = {
    id,
    points: points.slice(),
    closed: payload.closed === true,
    z: 0,
    category: payload.category ?? 'secondary',
    style: payload.style ?? { width: 20, step: 3, fill: '#F2F2F2', stroke: '#000000' },
    lanes: payload.lanes ?? { count: 1, divided: false, separator: 0 },
    attach: { start: null, end: null },
    styleRanges: mirror(payload.styleRanges),
    spans: mirror(payload.spans),
    level: payload.level ?? 0,
    structure: payload.structure ?? 'ground',
    oneway: payload.oneway ?? 'no',
    drivingSide: payload.drivingSide ?? 'right',
    properties: payload.properties ?? {},
    visible: true,
    locked: false,
    name: payload.name ?? '',
    nameCustom: payload.nameCustom === true,
  }

  working = isNew ? { ...working, roads: [...(working.roads ?? []), road] } : replaceRoad(working, road)
  if (!isNew && payload.reversed) {
    working = reverseJunctionNodes(working, id, sourceNodes)
    working = reversePinNodes(working, id, sourceNodes)
  }

  for (let i = 0; i < n; i++) {
    const ref = refs[i]
    if (!ref || ref.road === id) continue
    const inserted = Number.isFinite(ref.t) ? [ref] : []
    working = addJunction(working, { level: road.level, members: [ref, { road: id, node: i }], inserted })
  }

  if (payload.targetRoad && payload.targetRoad !== id) {
    working = mergeRoads(working, id, payload.targetRoad)
  }
  return working
}

export function commitDraftCommand(payload) {
  return { id: 'road.commit-draft', label: '提交草稿', apply: (project) => commitDraft(project, payload) }
}
