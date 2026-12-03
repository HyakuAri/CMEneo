/**
 * l5-commands · 道路结构命令（规范 §10；D19 保留拆分 / 合并 / 反转 / 简化）
 *
 * 纯函数：`apply(project) → project`。**所有结构编辑都走同一份区间映射 `remapRanges`**
 * （§10.6 / §10.7 ②），结构改完再同步节点下标到 `Project.junctions`（D14 / D20）。
 *
 * 口径（规范 §10，逐条对应）：
 * - **删段 = 拆分**：开口路 → 两条；闭环 → 一条**开口**路（§10.4 的连通分量特例）；
 * - 拆分 id：起点侧保留原 id，终点侧拿新 id（§10.0）；新 id 由**当前 project 的最大编号 +1** 推出来
 *   （纯函数；新命令会清空 redo，所以不会与"未来"的 id 撞车）；
 * - 合并 id：**数字小的胜**（D19 §19.2，不能字符串比较）；属性取小 id 那条，几何按接点顺序拼；
 * - 反转：`reverseNodes` + 镜像 `styleRanges` / `spans` + 翻转别人的 `attach.side`（§10.5）；
 * - 简化：polylines 走 DP；**贝塞尔路直接拒绝**（G5：必须先展平，会变折线，由工具提示）。
 */

import { simplifyNodes } from '../l0-geom/simplify.js'
import { getNode, nodeCount, reverseNodes, segmentCountOf } from '../l0-model/nodes.js'
import { idPrefix, parseId, scanProject } from '../l0-model/ids.js'
import {
  addJunction,
  dropRoadFromJunctions,
  mapJunctions,
  reverseJunctionNodes,
  rotateJunctionNodes,
  splitJunctionRefs,
} from './junction.js'
import { coalesceSegments, rangesPerSegment, remapRanges } from './ranges.js'
import { insertPointOnRoad } from './road-nodes.js'

export { remapRanges } from './ranges.js'

const EPS = 1e-6

/* ============================================================
 * 小工具
 * ============================================================ */

function findRoad(project, roadId) {
  return (project?.roads ?? []).find((road) => road?.id === roadId) ?? null
}

function replaceRoad(project, road) {
  const roads = (project.roads ?? []).map((item) => (item.id === road.id ? road : item))
  return { ...project, roads }
}

function removeRoad(project, roadId) {
  const roads = (project.roads ?? []).filter((road) => road.id !== roadId)
  if (roads.length === (project.roads?.length ?? 0)) return project
  return dropRoadFromJunctions({ ...project, roads }, roadId)
}

function samePoint(a, b) {
  return !!a && !!b && Math.abs(a.x - b.x) <= EPS && Math.abs(a.y - b.y) <= EPS
}

function idNumber(id) {
  const parsed = parseId(id)
  return parsed ? parsed.n : Number.MAX_SAFE_INTEGER
}

/**
 * 下一个道路 id（当前 project 的最大编号 +1，纯函数）。
 * 安全性：新命令会清空 redo；撤销后重新画也不会与"未来"的 id 撞（因为未来已丢）。
 * @param {object} project
 * @param {'road'|'junction'} [kind]
 */
export function deriveNextId(project, kind = 'road') {
  const { max } = scanProject(project)
  return `${idPrefix(kind)}_${(max[kind] ?? 0) + 1}`
}

/* ============================================================
 * 拆分（段级 Del）
 * ============================================================ */

function splitOpenRoad(project, road, segment) {
  const n = nodeCount(road.points)
  const leftCount = segment + 1
  const rightCount = n - leftCount
  const ranges = remapRanges(road.styleRanges, 'split', { at: segment })
  const spans = remapRanges(road.spans, 'split', { at: segment })

  if (leftCount < 2 && rightCount < 2) return removeRoad(project, road.id)

  if (rightCount < 2) {
    const next = {
      ...road,
      points: road.points.slice(0, leftCount * 7),
      styleRanges: ranges.left,
      spans: spans.left,
      closed: false,
    }
    let out = replaceRoad(project, next)
    return splitJunctionRefs(out, road.id, null, segment, true)
  }

  if (leftCount < 2) {
    const next = {
      ...road,
      points: road.points.slice(leftCount * 7),
      styleRanges: ranges.right,
      spans: spans.right,
      closed: false,
    }
    let out = replaceRoad(project, next)
    return splitJunctionRefs(out, road.id, road.id, segment, false)
  }

  const newId = deriveNextId(project, 'road')
  const left = {
    ...road,
    points: road.points.slice(0, leftCount * 7),
    styleRanges: ranges.left,
    spans: spans.left,
    closed: false,
  }
  const right = {
    ...road,
    id: newId,
    points: road.points.slice(leftCount * 7),
    styleRanges: ranges.right,
    spans: spans.right,
    closed: false,
  }
  let out = {
    ...project,
    roads: project.roads.map((item) => (item.id === road.id ? left : item)).concat(right),
  }
  out = splitJunctionRefs(out, road.id, newId, segment, true)
  return out
}

function splitClosedRoad(project, road, segment) {
  const n = nodeCount(road.points)
  const points = [...road.points.slice((segment + 1) * 7), ...road.points.slice(0, (segment + 1) * 7)]
  const stylePerSegment = rangesPerSegment(road.styleRanges, n)
  const spanPerSegment = rangesPerSegment(road.spans, n)
  const styles = []
  const spans = []
  for (let j = 0; j < n - 1; j++) {
    const old = (segment + 1 + j) % n
    styles.push(stylePerSegment[old])
    spans.push(spanPerSegment[old])
  }
  const next = {
    ...road,
    points,
    closed: false,
    styleRanges: coalesceSegments(styles),
    spans: coalesceSegments(spans),
  }
  let out = replaceRoad(project, next)
  out = rotateJunctionNodes(out, road.id, segment + 1, n)
  return out
}

/**
 * 删一段（= 段级 Del / 拆分，§10.0 / §10.1）。
 * @param {object} project @param {string} roadId @param {number} segment
 */
export function splitRoad(project, roadId, segment) {
  const road = findRoad(project, roadId)
  if (!road) return project
  const count = segmentCountOf(road.points, !!road.closed)
  if (!Number.isInteger(segment) || segment < 0 || segment >= count) return project
  if (road.closed) {
    if (nodeCount(road.points) < 4) return project
    return splitClosedRoad(project, road, segment)
  }
  return splitOpenRoad(project, road, segment)
}

/* ============================================================
 * 合并（§10.2 / §10.9）
 * ============================================================ */

function flipSides(project, roadId) {
  let changed = false
  const roads = (project.roads ?? []).map((road) => {
    if (road.id === roadId) return road
    const attach = road.attach ?? { start: null, end: null }
    let touched = false
    const flip = (end) => {
      if (!end || end.road !== roadId) return end
      touched = true
      return { ...end, side: end.side === 'L' ? 'R' : 'L' }
    }
    const start = flip(attach.start)
    const end = flip(attach.end)
    if (!touched) return road
    changed = true
    return { ...road, attach: { ...attach, start, end } }
  })
  return changed ? { ...project, roads } : project
}

function retargetAttachments(project, fromId, toId) {
  let changed = false
  const roads = (project.roads ?? []).map((road) => {
    const attach = road.attach ?? { start: null, end: null }
    let touched = false
    const fix = (end) => {
      if (!end || end.road !== fromId) return end
      if (end.road === toId) return end
      touched = true
      return { ...end, road: toId }
    }
    const start = fix(attach.start)
    const end = fix(attach.end)
    if (!touched) return road
    changed = true
    return { ...road, attach: { ...attach, start, end } }
  })
  return changed ? { ...project, roads } : project
}

/**
 * 合并两条开口路（接点必须重合；必要时自动反转）。
 * 属性 / id 取**数字小**的那条（D19）；`spans` 重叠时拒绝（返回原 project）。
 * @param {object} project @param {string} idA @param {string} idB
 */
export function mergeRoads(project, idA, idB) {
  if (!idA || !idB || idA === idB) return project
  const A = findRoad(project, idA)
  const B = findRoad(project, idB)
  if (!A || !B || A.closed || B.closed) return project

  const endA = getNode(A.points, nodeCount(A.points) - 1)
  const startA = getNode(A.points, 0)
  const endB = getNode(B.points, nodeCount(B.points) - 1)
  const startB = getNode(B.points, 0)

  /** 几何顺序：first 在前；需要时反转 second */
  let first = A
  let second = B
  let secondReversed = false
  if (samePoint(endA, startB)) {
    // A + B
  } else if (samePoint(endA, endB)) {
    secondReversed = true // A + reverse(B)
  } else if (samePoint(startA, endB)) {
    first = B // B + A
    second = A
  } else if (samePoint(startA, startB)) {
    first = B // B + reverse(A)
    second = A
    secondReversed = true
  } else {
    return project
  }

  const firstPoints = first.points
  const secondPoints = secondReversed ? reverseNodes(second.points, []).points : second.points
  const firstN = nodeCount(firstPoints)
  const secondN = nodeCount(secondPoints)
  if (firstN < 2 || secondN < 2) return project
  const lastFirst = getNode(firstPoints, firstN - 1)
  const firstSecond = getNode(secondPoints, 0)
  if (!samePoint(lastFirst, firstSecond)) return project

  const offset = firstN - 1
  const mirror = (ranges, reversed, n) =>
    reversed ? remapRanges(ranges, 'reverse', { nodeCount: n }) : (ranges ?? []).map((range) => ({ ...range }))
  const styleRanges = [
    ...mirror(first.styleRanges, false, firstN),
    ...remapRanges(mirror(second.styleRanges, secondReversed, nodeCount(second.points)), 'merge', { offset }),
  ]
  const spans = [
    ...mirror(first.spans, false, firstN),
    ...remapRanges(mirror(second.spans, secondReversed, nodeCount(second.points)), 'merge', { offset }),
  ].sort((a, b) => a.from - b.from)
  for (let i = 1; i < spans.length; i++) {
    if (spans[i].from <= spans[i - 1].to) return project // D5 不变量 2：同段不许被两个 span 覆盖
  }

  const joint = [lastFirst.x, lastFirst.y, lastFirst.z ?? 0, lastFirst.ix, lastFirst.iy, firstSecond.ox, firstSecond.oy]
  const points = [...firstPoints.slice(0, (firstN - 1) * 7), ...joint, ...secondPoints.slice(7)]

  const keep = idNumber(A.id) <= idNumber(B.id) ? A : B
  const drop = keep === A ? B : A
  const cleanAttach = (end) => (!end || end.road === keep.id || end.road === drop.id ? null : end)
  const merged = {
    ...keep,
    points,
    closed: false,
    styleRanges,
    spans,
    attach: {
      start: cleanAttach(keep.attach?.start),
      end: cleanAttach(keep.attach?.end),
    },
  }

  let out = {
    ...project,
    roads: project.roads.filter((road) => road.id !== A.id && road.id !== B.id).concat(merged),
  }

  // 两条成员路的 junctions 引用 → 合并后的 id；几何顺序决定下标偏移
  out = mapJunctions(out, (junction) => {
    const members = []
    const seen = new Set()
    for (const member of junction.members ?? []) {
      let next = member
      if (member.road === second.id) next = { ...member, road: keep.id, node: member.node + offset }
      else if (member.road === first.id) next = { ...member, road: keep.id }
      const key = `${next.road}:${next.node}`
      if (seen.has(key)) continue
      seen.add(key)
      members.push(next)
    }
    const inserted = (junction.inserted ?? []).map((item) => {
      if (item.road === second.id) return { ...item, road: keep.id, node: item.node + offset }
      if (item.road === first.id) return { ...item, road: keep.id }
      return item
    })
    return { ...junction, members, inserted }
  })
  out = retargetAttachments(out, drop.id, keep.id)
  return out
}

/* ============================================================
 * 反转（§10.5）
 * ============================================================ */

function rotatePointsRight(points, shift) {
  const n = nodeCount(points)
  const out = []
  for (let i = 0; i < n; i++) {
    const src = ((i - shift) % n + n) % n
    out.push(...points.slice(src * 7, src * 7 + 7))
  }
  return out
}

/**
 * 反转方向（§10.5）：`spans` 镜像、`styleRanges` 镜像、别人指向它的 `attach.side` 翻转。
 * 闭环：节点 0 保持，其余倒序（`i -> (n-i)%n`）。
 */
export function reverseRoad(project, roadId) {
  const road = findRoad(project, roadId)
  if (!road) return project
  const n = nodeCount(road.points)
  if (n < 2) return project

  if (!road.closed) {
    const reversed = reverseNodes(road.points, road.spans)
    const next = {
      ...road,
      points: reversed.points,
      spans: reversed.spans,
      styleRanges: remapRanges(road.styleRanges, 'reverse', { nodeCount: n }),
    }
    let out = replaceRoad(project, next)
    out = flipSides(out, roadId)
    out = reverseJunctionNodes(out, roadId, n)
    return out
  }

  // 闭环：reverse + 右旋 1，节点 0 不动
  const reversed = reverseNodes(road.points, [])
  const points = rotatePointsRight(reversed.points, 1)
  const oldStyles = rangesPerSegment(road.styleRanges, n)
  const oldSpans = rangesPerSegment(road.spans, n)
  const styles = []
  const spans = []
  for (let j = 0; j < n; j++) {
    const old = (n - j - 1) % n
    styles.push(oldStyles[old])
    spans.push(oldSpans[old])
  }
  const next = {
    ...road,
    points,
    styleRanges: coalesceSegments(styles),
    spans: coalesceSegments(spans),
  }
  let out = replaceRoad(project, next)
  out = flipSides(out, roadId)
  out = mapJunctions(out, (junction) => {
    const move = (member) => (member.road === roadId ? { ...member, node: (n - member.node) % n } : member)
    return {
      ...junction,
      members: (junction.members ?? []).map(move),
      inserted: (junction.inserted ?? []).map((member) =>
        member.road === roadId ? { ...move(member), t: 1 - (member.t ?? 0) } : member,
      ),
    }
  })
  return out
}

/* ============================================================
 * 简化（§10.1；G5：贝塞尔先拒绝）
 * ============================================================ */

/**
 * 简化一条**折线**路（DP）。任何一段是曲线 → 返回原 project（工具提示"贝塞尔先展平"）。
 * 简化会改变节点下标：`spans` / `styleRanges` 清空（避免错位；工具需提示）。
 * @param {object} project @param {string} roadId @param {number} tolerance km
 */
export function simplifyRoad(project, roadId, tolerance) {
  const road = findRoad(project, roadId)
  if (!road) return project
  const n = nodeCount(road.points)
  if (n < 3) return project
  const count = segmentCountOf(road.points, !!road.closed)
  for (let i = 0; i < count; i++) {
    const a = getNode(road.points, i)
    const b = getNode(road.points, (i + 1) % n)
    if (!a || !b) continue
    if (a.ox !== a.x || a.oy !== a.y || b.ix !== b.x || b.iy !== b.y) return project
  }
  const simplified = simplifyNodes(road.points, tolerance, { closed: !!road.closed })
  if (simplified.length === road.points.length) return project
  const next = {
    ...road,
    points: simplified,
    spans: [],
    styleRanges: [],
    closed: nodeCount(simplified) >= 3 ? !!road.closed : false,
  }
  const out = replaceRoad(project, next)
  // 简化后节点下标全变：直接解散该路的连接记录（heal 在 E-7）
  return dropJunctionsForRoadNodes(out, roadId)
}

function dropJunctionsForRoadNodes(project, roadId) {
  return mapJunctions(project, (junction) => ({
    ...junction,
    members: (junction.members ?? []).filter((member) => member.road !== roadId),
    inserted: (junction.inserted ?? []).filter((member) => member.road !== roadId),
  }))
}

/* ============================================================
 * 草稿提交（钢笔）：建路 / 续绘 / 合并 / 闭合 + 吸附插点 + junction
 * ============================================================ */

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
  const insertedRefs = []

  for (let i = 0; i < n; i++) {
    const snap = payload.snaps?.[i]
    if (!snap || typeof snap.road !== 'string') continue
    if (snap.road === id) continue
    if (snap.type === 'segment') {
      const inserted = insertPointOnRoad(working, snap.road, snap.segment, snap.t)
      if (!inserted || inserted.index < 0) continue
      working = inserted.project
      refs[i] = { road: snap.road, node: inserted.index }
      insertedRefs.push({ road: snap.road, node: inserted.index, t: snap.t })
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

  working = isNew
    ? { ...working, roads: [...(working.roads ?? []), road] }
    : replaceRoad(working, road)

  for (let i = 0; i < n; i++) {
    const ref = refs[i]
    if (!ref || ref.road === id) continue
    const inserted = insertedRefs.filter((item) => item.road === ref.road && item.node === ref.node)
    working = addJunction(working, { level: road.level, members: [ref, { road: id, node: i }], inserted })
  }

  if (payload.targetRoad && payload.targetRoad !== id) {
    working = mergeRoads(working, id, payload.targetRoad)
  }
  return working
}

/* ============================================================
 * 命令对象（装配层注入给工具）
 * ============================================================ */

export function splitRoadCommand(roadId, segment) {
  return { id: 'road.split', label: '拆分', apply: (project) => splitRoad(project, roadId, segment) }
}

export function mergeRoadsCommand(idA, idB) {
  return { id: 'road.merge', label: '合并', apply: (project) => mergeRoads(project, idA, idB) }
}

export function reverseRoadCommand(roadId) {
  return { id: 'road.reverse', label: '反转', apply: (project) => reverseRoad(project, roadId) }
}

export function simplifyRoadCommand(roadId, tolerance) {
  return { id: 'road.simplify', label: '简化', apply: (project) => simplifyRoad(project, roadId, tolerance) }
}

export function commitDraftCommand(payload) {
  return { id: 'road.commit-draft', label: '提交草稿', apply: (project) => commitDraft(project, payload) }
}
