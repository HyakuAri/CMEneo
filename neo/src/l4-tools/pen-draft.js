/**
 * l4-tools · 钢笔**草稿栈**（从 `pen.js` 拆出，守住单文件 ≤600 行）
 *
 * 草稿是一个**纯栈**（§10.3）：只有 `push`（放点）与 `pop`（退一步），不支持删中间点；
 * 草稿**不进历史**，所以不需要旁路代码。落库只在 `Enter` 时发一条 `commitDraft` 命令。
 *
 * 这里只放"数据结构与提交载荷"（纯函数 / 就地改草稿对象），不碰指针与渲染；
 * 圆模式几何在 `pen-arc.js`，手势在 `pen.js`。
 */

import { makeNode, nodeCount, reverseNodes } from '../l0-model/nodes.js'
import { DEFAULT_ROAD_CATEGORY, defaultLanes, defaultStyle } from '../l0-model/catalog.js'

const defaultStyleRoad = defaultStyle(DEFAULT_ROAD_CATEGORY)
const defaultLanesRoad = defaultLanes(DEFAULT_ROAD_CATEGORY)

function samePoint(a, b) {
  return Math.abs(a.x - b.x) <= 1e-6 && Math.abs(a.y - b.y) <= 1e-6
}

/** 全新草稿（还没放点）。 */
export function emptyDraft() {
  return {
    points: [],
    snaps: [],
    roadId: null,
    mode: 'new',
    closed: false,
    locked: false,
    mergeTarget: null,
    baseCount: 0,
    anchor: null,
    source: null,
    reversed: false,
    sourceNodeCount: 0,
  }
}

/**
 * 续绘草稿：整条路的拷贝，点起点时先反转（§10.8）。
 * @param {object} road @param {number} node 被点中的端点下标（0 或 n-1）
 */
export function startContinueDraft(road, node) {
  const reversed = node === 0
  const points = reversed ? reverseNodes(road.points, []).points : road.points.slice()
  return {
    points,
    snaps: new Array(nodeCount(points)).fill(null),
    roadId: road.id,
    mode: 'continue',
    closed: false,
    locked: false,
    mergeTarget: null,
    baseCount: nodeCount(points),
    source: road,
    reversed,
    sourceNodeCount: nodeCount(road.points),
    anchor: { road: road.id, node },
  }
}

/**
 * 放一个点（就地改草稿）。`handles` 存在时是曲线点（C1），否则是角点。
 * 吸回起点 → `closed = true` 且**锁定**（C6）。
 * @returns {string} 给状态栏的提示
 */
export function pushPoint(draft, project, world, snapInfo, handles) {
  const node = makeNode(world.x, world.y, 0)
  if (handles) {
    node[3] = handles.in.x
    node[4] = handles.in.y
    node[5] = handles.out.x
    node[6] = handles.out.y
  }
  draft.points.push(...node)
  draft.snaps.push(
    snapInfo
      ? { type: snapInfo.type, road: snapInfo.road, node: snapInfo.node, segment: snapInfo.segment, t: snapInfo.t }
      : null,
  )
  // 只有**最新一点**落在别人的端点上才算"合并"，后续再点时解除
  let mergeTarget = null
  if (snapInfo?.type === 'node') {
    const road = (project.roads ?? []).find((item) => item?.id === snapInfo.road)
    if (road && !road.closed && (snapInfo.node === 0 || snapInfo.node === nodeCount(road.points) - 1)) mergeTarget = snapInfo.road
  }
  draft.mergeTarget = mergeTarget
  if (snapInfo?.type === 'start') {
    draft.closed = true
    draft.locked = true
    return '已回到起点（草稿已锁定：Enter 提交 / 右键退一步退出闭合）'
  }
  if (snapInfo?.type === 'node') return `吸附到 ${snapInfo.road}#n${snapInfo.node}`
  if (snapInfo?.type === 'segment') return `吸附到 ${snapInfo.road} 的线段`
  return `放点 ${nodeCount(draft.points)}`
}

/**
 * 退一步（就地改草稿）。C6：锁定时先解锁再退。
 * @returns {{draft: object|null, hint: string}}
 */
export function popPoint(draft) {
  if (!draft) return { draft: null, hint: '' }
  if (draft.locked) {
    draft.locked = false
    draft.closed = false
  }
  const base = draft.baseCount ?? 0
  if (nodeCount(draft.points) <= base) return { draft: null, hint: '草稿已退出（没有点了）' }
  draft.points.splice((nodeCount(draft.points) - 1) * 7, 7)
  draft.snaps.pop()
  draft.closed = false
  draft.mergeTarget = null
  // 规范 §10.3：退到没有点 → 自动退出草稿（= 取消）。新草稿 base=0，退空后不再留空壳。
  if (nodeCount(draft.points) <= base) return { draft: null, hint: '草稿已退出（没有点了）' }
  return { draft, hint: '退一步' }
}

function stylePayload(source) {
  return {
    style: source?.style ?? defaultStyleRoad,
    lanes: source?.lanes ?? defaultLanesRoad,
    category: source?.category ?? DEFAULT_ROAD_CATEGORY,
    level: source?.level ?? 0,
    structure: source?.structure ?? 'ground',
    oneway: source?.oneway ?? 'no',
    drivingSide: source?.drivingSide ?? 'right',
    name: source?.name ?? '',
    nameCustom: source?.nameCustom === true,
    properties: source?.properties ?? {},
    spans: source?.spans ?? [],
    styleRanges: source?.styleRanges ?? [],
  }
}

/**
 * 由草稿生成 `commitDraft` 的载荷（不 dispatch）。
 * @returns {{ok:false, hint:string} | {ok:true, payload:object|null, closed:boolean}}
 *   `payload = null` = 续绘没加点（不产生命令）
 */
export function buildCommitPayload(draft) {
  if (!draft) return { ok: false, hint: '没有草稿' }
  let points = draft.points.slice()
  let snaps = draft.snaps.slice()
  let closed = !!draft.closed
  if (draft.mode === 'continue' && nodeCount(points) === (draft.baseCount ?? 0)) {
    return { ok: false, hint: '续绘没有加点（不产生命令）' }
  }
  const n = nodeCount(points)
  if (n >= 2) {
    const first = { x: points[0], y: points[1] }
    const last = { x: points[(n - 1) * 7], y: points[(n - 1) * 7 + 1] }
    if (samePoint(first, last)) {
      points = points.slice(0, (n - 1) * 7)
      snaps = snaps.slice(0, n - 1)
      closed = true
    }
  }
  const count = nodeCount(points)
  if (count < 2 || (closed && count < 3)) {
    return { ok: false, hint: closed ? '闭合至少要 3 个点' : '至少 2 个点才能提交' }
  }
  return {
    ok: true,
    closed,
    payload: {
      points,
      closed,
      roadId: draft.mode === 'continue' ? draft.roadId : null,
      targetRoad: closed ? null : draft.mergeTarget,
      snaps,
      reversed: draft.reversed === true,
      sourceNodeCount: draft.sourceNodeCount ?? 0,
      ...stylePayload(draft.source),
    },
  }
}

/**
 * C5：续绘中画 360° → 独立新环的载荷（起点与原路端点写 junction）。
 * @param {object} draft 续绘草稿（提供 source / anchor）
 * @param {number[]} ring 环路节点（首尾不重复）
 * @param {Array} snaps 长度与 ring 节点数一致；`snaps[0]` = 原路端点
 */
export function ringPayload(draft, ring, snaps) {
  return {
    points: ring,
    closed: true,
    roadId: null,
    targetRoad: null,
    snaps,
    reversed: false,
    sourceNodeCount: 0,
    ...stylePayload(draft?.source),
  }
}
