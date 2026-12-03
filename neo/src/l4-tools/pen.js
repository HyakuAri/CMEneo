/**
 * l4-tools · 钢笔工具（规范 §9 圆模式 / §10.3 草稿栈 / §10.8 续绘 / §10.9 合并 / §10.10 闭合）
 *
 * 纯状态机、零 DOM：主线程把 PointerEvent 归一化成 `{x, y, modifiers, button}` 再喂进来。
 * 落库只发**一条命令**（`commitDraft`，一个事务）：建路 + 在目标路上插共享节点 + 记 junction。
 *
 * ── 草稿栈（§10.3）──────────────────────────────────────────────
 * 左键 push；右键 / Backspace pop；Esc 全丢；Enter 提交。**不支持删中间点**（改中间点 =
 * 提交后用节点编辑工具）。
 *
 * ── 圆模式（§9）──────────────────────────────────────────────────
 * 按住 `R`：切线 = 上一段方向；`R = |鼠标到切线的垂直高度|`；圆心在鼠标那一侧；
 * 按下左键锁定 R/圆心，之后只改扫角；`Ctrl` 按 15° 取整；`≥355° → 360°` 自动闭合；
 * `R < 当前路屏幕总宽/2` 判定无效（不落点）。
 *
 * ── 记录（D14 / D20）────────────────────────────────────────────
 * 每个草稿点带一个 snap：`node`（直接共享）/`segment`（提交时在目标路上插点，保形）；
 * 提交时把"目标节点 + 新路节点"写成一条 junction（`Project.junctions`）。
 */

import { arcToBezier } from '../l0-geom/arc.js'
import { closestPoint } from '../l0-geom/bezier.js'
import { screenToWorld } from '../l0-geom/view.js'
import { makeNode, nodeCount, reverseNodes } from '../l0-model/nodes.js'
import { DEFAULT_ROAD_CATEGORY, defaultLanes, defaultStyle } from '../l0-model/catalog.js'
import { sectionOf } from '../l1-profile/section.js'
import { scaledSectionWidths } from '../l1-style/width.js'
import { draftDecorations } from './assumed-decorate.js'
import { hitTest } from '../l4-hit/index.js'

const TAU = Math.PI * 2
const CLOSE_DEG = (355 * Math.PI) / 180
const ANGLE_STEP = Math.PI / 12
const DEFAULT_SNAP = 12

function modifiersOf(input) {
  const m = input?.modifiers ?? {}
  return { shift: !!m.shift, alt: !!m.alt, ctrl: !!m.ctrl }
}

function normalizeAngle(v) {
  const d = v % TAU
  return d < 0 ? d + TAU : d
}

function roundTo(step, value) {
  return Math.round(value / step) * step
}

function samePoint(a, b) {
  return Math.abs(a.x - b.x) <= 1e-6 && Math.abs(a.y - b.y) <= 1e-6
}

/**
 * @param {{
 *   ctx: object,
 *   commands: {commitDraft:Function},
 *   getView: () => object, getScene?: () => object|null, onOverlayChange?: () => void,
 *   snapRadius?: number,
 * }} options
 */
export function createPenTool(options) {
  const { ctx, commands, getView } = options
  if (!ctx || !commands) throw new Error('[pen] 需要 ctx 与 commands（由装配层注入）')
  const onOverlayChange = typeof options.onOverlayChange === 'function' ? options.onOverlayChange : () => {}
  const snapRadius = Number.isFinite(options.snapRadius) ? options.snapRadius : DEFAULT_SNAP

  const style = defaultStyle(DEFAULT_ROAD_CATEGORY)
  const lanes = defaultLanes(DEFAULT_ROAD_CATEGORY)

  /** @type {{points:number[], snaps:Array, roadId:string|null, mode:'new'|'continue', mergeTarget:string|null}|null} */
  let draft = null
  let circleMode = false
  /** 圆模式预览 / 锁定：{center, radius, startAngle, sweep, sign, valid, locked} */
  let arc = null
  let cursor = null
  let snap = null
  let hint = '单击放点 · Enter 提交 · 右键退一步 · 按住 R 画弧'

  function state() {
    return ctx.getState()
  }
  function view() {
    return getView()
  }
  function scene() {
    return typeof options.getScene === 'function' ? options.getScene() : null
  }
  function worldOf(screen) {
    return screenToWorld(view(), screen.x, screen.y)
  }
  function screenOfWorld(p) {
    const v = view()
    return { x: (p.x - v.baseX) * v.scale + v.offsetX, y: (p.y - v.baseY) * v.scale + v.offsetY }
  }
  function roadAt(project, id) {
    return (project.roads ?? []).find((road) => road?.id === id) ?? null
  }
  function lastPoint() {
    if (!draft || !draft.points.length) return null
    const b = (nodeCount(draft.points) - 1) * 7
    return { x: draft.points[b], y: draft.points[b + 1] }
  }
  function draftNodeCount() {
    return draft ? nodeCount(draft.points) : 0
  }
  function tangentOfDraft() {
    const n = draftNodeCount()
    if (n < 2) return { x: 1, y: 0 }
    const a = { x: draft.points[(n - 2) * 7], y: draft.points[(n - 2) * 7 + 1] }
    const b = lastPoint()
    const dx = b.x - a.x
    const dy = b.y - a.y
    const len = Math.hypot(dx, dy)
    return len > 1e-9 ? { x: dx / len, y: dy / len } : { x: 1, y: 0 }
  }
  /** 当前道路（新建时用默认样式）的半宽（世界 km） */
  function halfWidthKm() {
    const { section } = sectionOf({ style, lanes })
    const px = scaledSectionWidths(section, view()).total
    const scale = view().scale > 0 ? view().scale : 1
    return px / 2 / scale
  }

  /* ============================================================
   * 吸附
   * ============================================================ */

  function roadAllowed(project, road, excludeId) {
    if (!road || road.id === excludeId) return false
    if (road.visible === false || road.locked === true) return false
    const filters = state().filters
    if (filters?.kinds?.road === false) return false
    if (filters?.roadCategories && !filters.roadCategories.has(road.category)) return false
    return true
  }

  function screenPointsOf(points) {
    const n = nodeCount(points)
    const out = new Array(n * 7)
    const v = view()
    for (let i = 0; i < n; i++) {
      const b = i * 7
      for (let k = 0; k < 7; k++) {
        if (k === 2) {
          out[b + 2] = points[b + 2]
          continue
        }
        const isX = k === 0 || k === 3 || k === 5
        out[b + k] = (points[b + k] - (isX ? v.baseX : v.baseY)) * v.scale + (isX ? v.offsetX : v.offsetY)
      }
    }
    return out
  }

  /**
   * 找光标下的吸附目标（12 px）。优先级：草稿起点（可闭合）> 节点/端点 > 线段。
   * @param {{x:number,y:number}} screen
   */
  function findSnap(screen) {
    if (state().snap === false || !screen) return null
    const project = state().project
    const v = view()

    // ① 草稿自己的起点 → 可闭合
    if (draft && draftNodeCount() >= 2) {
      const start = { x: draft.points[0], y: draft.points[1] }
      const s = screenOfWorld(start)
      if (Math.hypot(s.x - screen.x, s.y - screen.y) <= snapRadius) {
        return { type: 'start', x: start.x, y: start.y, screen: s }
      }
    }

    const exclude = draft?.roadId ?? null
    let bestNode = null
    for (const road of project.roads ?? []) {
      if (!roadAllowed(project, road, exclude)) continue
      const n = nodeCount(road.points)
      for (let i = 0; i < n; i++) {
        const b = i * 7
        const world = { x: road.points[b], y: road.points[b + 1] }
        const s = screenOfWorld(world)
        const dist = Math.hypot(s.x - screen.x, s.y - screen.y)
        if (dist <= snapRadius && (!bestNode || dist < bestNode.dist)) {
          bestNode = { type: 'node', road: road.id, node: i, x: world.x, y: world.y, screen: s, dist }
        }
      }
    }
    if (bestNode) return bestNode

    let bestSegment = null
    for (const road of project.roads ?? []) {
      if (!roadAllowed(project, road, exclude)) continue
      const near = closestPoint(screenPointsOf(road.points), screen.x, screen.y, { closed: !!road.closed })
      if (!near || near.dist > snapRadius) continue
      if (!bestSegment || near.dist < bestSegment.dist) {
        bestSegment = { type: 'segment', road: road.id, segment: near.from, t: near.t, x: near.x, y: near.y, screen: { x: near.x, y: near.y }, dist: near.dist }
      }
    }
    if (bestSegment) {
      // closestPoint 给的是**屏幕坐标**的点；换回世界
      const world = worldOf(bestSegment.screen)
      return { ...bestSegment, x: world.x, y: world.y, screen: screenOfWorld(world) }
    }
    return null
  }

  /* ============================================================
   * 圆模式
   * ============================================================ */

  function computeCircle(mouseWorld) {
    const pn = lastPoint()
    if (!pn) return null
    const t = tangentOfDraft()
    const normal = { x: -t.y, y: t.x }
    const h = (mouseWorld.x - pn.x) * normal.x + (mouseWorld.y - pn.y) * normal.y
    const radius = Math.abs(h)
    if (!(radius > 0)) return null
    const center = { x: pn.x + normal.x * h, y: pn.y + normal.y * h }
    const startAngle = Math.atan2(pn.y - center.y, pn.x - center.x)
    const endAngle = Math.atan2(mouseWorld.y - center.y, mouseWorld.x - center.x)
    const forward = normalizeAngle(endAngle - startAngle)
    const sign = h >= 0 ? 1 : -1
    let sweep = sign > 0 ? forward : forward - TAU
    if (Math.abs(sweep) < 1e-9) sweep = sign * 1e-6
    const validRadius = radius >= halfWidthKm()
    return { center, radius, startAngle, sweep, sign, valid: validRadius, locked: false }
  }

  function updateLockedSweep(mouseWorld, modifiers) {
    if (!arc?.locked) return
    const endAngle = Math.atan2(mouseWorld.y - arc.center.y, mouseWorld.x - arc.center.x)
    const forward = normalizeAngle(endAngle - arc.startAngle)
    let sweep = arc.sign > 0 ? forward : forward - TAU
    if (Math.abs(sweep) < 1e-9) sweep = arc.sign * 1e-6
    if (modifiers.ctrl) sweep = roundTo(ANGLE_STEP, sweep)
    if (Math.abs(sweep) < 1e-6) sweep = arc.sign * 1e-6
    if (Math.abs(sweep) >= CLOSE_DEG) sweep = arc.sign * TAU
    arc = { ...arc, sweep, valid: arc.radius >= halfWidthKm() }
  }

  function appendArc() {
    if (!arc || !arc.valid) return false
    const nodes = arcToBezier(arc.center, arc.radius, arc.startAngle, arc.startAngle + arc.sweep)
    if (nodes.length < 2 * 7) return false
    const added = nodes.slice(7) // 第一个点就是草稿当前末端
    for (let i = 0; i < nodeCount(added); i++) {
      const b = i * 7
      draft.points.push(added[b], added[b + 1], added[b + 2], added[b + 3], added[b + 4], added[b + 5], added[b + 6])
      draft.snaps.push(null)
    }
    if (Math.abs(arc.sweep) >= TAU - 1e-9) {
      // 360°：弧的终点 = 弧的起点（上一个已有点）→ 丢掉重复终点，闭合后提交
      draft.points.splice((nodeCount(draft.points) - 1) * 7, 7)
      draft.snaps.pop()
      draft.closed = true
      commit()
    }
    arc = null
    return true
  }

  /* ============================================================
   * 草稿
   * ============================================================ */

  function startContinue(road, node) {
    const reversed = node === 0
    const points = reversed ? reverseNodes(road.points, []).points : road.points.slice()
    draft = {
      points,
      snaps: new Array(nodeCount(points)).fill(null),
      roadId: road.id,
      mode: 'continue',
      closed: false,
      mergeTarget: null,
      baseCount: nodeCount(points),
      source: road,
      reversed,
      sourceNodeCount: nodeCount(road.points),
    }
    hint = `继续绘制 ${road.id}（Enter 提交 / Esc 取消）`
    onOverlayChange()
  }

  function pushPoint(world, snapInfo) {
    const node = makeNode(world.x, world.y, 0)
    draft.points.push(...node)
    draft.snaps.push(
      snapInfo
        ? { type: snapInfo.type, road: snapInfo.road, node: snapInfo.node, segment: snapInfo.segment, t: snapInfo.t }
        : null,
    )
    // 只有**最新一点**落在别人的端点上才算"合并"，后续再点时解除
    let mergeTarget = null
    if (snapInfo?.type === 'node') {
      const road = roadAt(state().project, snapInfo.road)
      if (road && (snapInfo.node === 0 || snapInfo.node === nodeCount(road.points) - 1)) mergeTarget = snapInfo.road
    }
    draft.mergeTarget = mergeTarget
    draft.closed = snapInfo?.type === 'start'
  }

  function popPoint() {
    if (!draft) return false
    const base = draft.baseCount ?? 0
    if (nodeCount(draft.points) <= base) {
      draft = null
      hint = draft ? '退一步' : '草稿已退出（没有点了）'
    } else {
      draft.points.splice((nodeCount(draft.points) - 1) * 7, 7)
      draft.snaps.pop()
      draft.closed = false
      draft.mergeTarget = null
      hint = '退一步'
    }
    onOverlayChange()
    return true
  }

  function commit() {
    if (!draft) return false
    let points = draft.points.slice()
    let snaps = draft.snaps.slice()
    let closed = !!draft.closed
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
      hint = closed ? '闭合至少要 3 个点' : '至少 2 个点才能提交'
      onOverlayChange()
      return false
    }
    const payload = {
      points,
      closed,
      roadId: draft.mode === 'continue' ? draft.roadId : null,
      targetRoad: closed ? null : draft.mergeTarget,
      snaps,
      style: draft.source?.style ?? style,
      lanes: draft.source?.lanes ?? lanes,
      category: draft.source?.category ?? DEFAULT_ROAD_CATEGORY,
      level: draft.source?.level ?? 0,
      structure: draft.source?.structure ?? 'ground',
      oneway: draft.source?.oneway ?? 'no',
      drivingSide: draft.source?.drivingSide ?? 'right',
      name: draft.source?.name ?? '',
      nameCustom: draft.source?.nameCustom === true,
      properties: draft.source?.properties ?? {},
      spans: draft.source?.spans ?? [],
      styleRanges: draft.source?.styleRanges ?? [],
      reversed: draft.reversed === true,
      sourceNodeCount: draft.sourceNodeCount ?? 0,
    }
    ctx.dispatch(commands.commitDraft(payload))
    draft = null
    arc = null
    snap = null
    hint = closed ? '已提交（闭合路）' : '已提交道路'
    onOverlayChange()
    return true
  }

  /* ============================================================
   * 指针 / 键盘
   * ============================================================ */

  function pointerDown(input) {
    if (input?.button === 2) {
      popPoint()
      return
    }
    if (input?.button !== undefined && input.button !== 0) return
    const screen = { x: Number(input?.x) || 0, y: Number(input?.y) || 0 }
    const modifiers = modifiersOf(input)
    cursor = screen
    const s = state()

    if (circleMode && draft && draftNodeCount() >= 1) {
      if (!arc?.locked) {
        const circle = computeCircle(worldOf(screen))
        if (!circle) return
        if (!circle.valid) {
          arc = { ...circle, valid: false }
          hint = `R 太小（< 路宽/2 = ${(halfWidthKm() * 1000).toFixed(1)} m）`
          onOverlayChange()
          return
        }
        arc = { ...circle, locked: true }
        hint = '圆弧已锁定（拖鼠标改扫角 · Ctrl 15° · 松开左键落弧）'
        onOverlayChange()
      }
      return
    }

    // 没有草稿时：点到其它路的**端点** = 续绘
    snap = findSnap(screen)
    if (!draft && snap?.type === 'node') {
      const road = roadAt(s.project, snap.road)
      if (road && (snap.node === 0 || snap.node === nodeCount(road.points) - 1)) {
        startContinue(road, snap.node)
        return
      }
    }

    if (!draft) {
      draft = { points: [], snaps: [], roadId: null, mode: 'new', closed: false, mergeTarget: null }
      hint = '草稿开始（Enter 提交 / 右键退一步 / Esc 取消）'
    }
    const world = snap ? { x: snap.x, y: snap.y } : worldOf(screen)
    pushPoint(world, snap)
    if (snap?.type === 'start') hint = '已回到起点（Enter 闭合）'
    else if (snap?.type === 'node') hint = `吸附到 ${snap.road}#n${snap.node}`
    else if (snap?.type === 'segment') hint = `吸附到 ${snap.road} 的线段`
    else hint = `放点 ${draftNodeCount()}`
    onOverlayChange()
  }

  function pointerMove(input) {
    const screen = { x: Number(input?.x) || 0, y: Number(input?.y) || 0 }
    const modifiers = modifiersOf(input)
    cursor = screen
    if (arc?.locked) {
      updateLockedSweep(worldOf(screen), modifiers)
      onOverlayChange()
      return
    }
    if (circleMode && draft && draftNodeCount() >= 1) {
      arc = computeCircle(worldOf(screen))
      if (arc) hint = arc.valid ? `圆弧 R ${(arc.radius * 1000).toFixed(0)} m · ${Math.round((arc.sweep * 180) / Math.PI)}°` : 'R 太小（无效）'
      onOverlayChange()
      return
    }
    snap = findSnap(screen)
    if (snap) hint = snap.type === 'start' ? '可闭合（Enter）' : `吸附：${snap.type === 'node' ? `${snap.road}#n${snap.node}` : snap.road}`
    onOverlayChange()
  }

  function pointerUp() {
    if (arc?.locked) {
      appendArc()
      onOverlayChange()
    }
  }

  function keyDown(input) {
    const key = String(input?.key ?? '')
    const modifiers = modifiersOf(input)
    if (key === 'r' || key === 'R') {
      circleMode = true
      if (draft && draftNodeCount() >= 1) hint = '圆模式：按住 R，移动鼠标定 R，按下左键锁圆'
      onOverlayChange()
      return false
    }
    if (key === 'Enter') {
      commit()
      return true
    }
    if (key === 'Escape') {
      if (arc) {
        arc = null
        hint = '取消圆弧'
      } else if (draft) {
        draft = null
        hint = '草稿已清空'
      }
      onOverlayChange()
      return true
    }
    if (key === 'Backspace') {
      popPoint()
      return true
    }
    if (key === 'Tab') {
      const on = ctx.toggleSnap()
      hint = `吸附 ${on ? '开' : '关'}`
      onOverlayChange()
      return true
    }
    if (modifiers.ctrl && key.toLowerCase() === 'z') {
      ctx.undo()
      onOverlayChange()
      return true
    }
    if (modifiers.ctrl && key.toLowerCase() === 'y') {
      ctx.redo()
      onOverlayChange()
      return true
    }
    return false
  }

  function keyUp(input) {
    if (String(input?.key) === 'r' || String(input?.key) === 'R') {
      circleMode = false
      if (!arc?.locked) arc = null
      onOverlayChange()
      return false
    }
    return false
  }

  function activate() {
    draft = null
    arc = null
    snap = null
    hint = '单击放点 · Enter 提交 · 右键退一步 · 按住 R 画弧'
    onOverlayChange()
  }

  function deactivate() {
    draft = null
    arc = null
    snap = null
  }

  function overlay() {
    if (!draft) return []
    const worldCursor = cursor ? worldOf(cursor) : null
    return draftDecorations(
      {
        points: draft.points,
        cursor: worldCursor,
        snap: snap ? { x: snap.x, y: snap.y, kind: snap.type } : null,
        circle: arc,
      },
      view(),
    )
  }

  function status() {
    return { hint, cursor: 'crosshair', gesture: draft ? 'draft' : null }
  }

  return { id: 'pen', activate, deactivate, pointerDown, pointerMove, pointerUp, keyDown, keyUp, overlay, status, cancel: deactivate }
}
