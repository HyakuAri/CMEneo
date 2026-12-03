/**
 * l4-tools · 节点编辑工具（规范 §6.5–§6.7 / §0.5 右键）
 *
 * 只做"改已存在的路"：拖手柄、拖节点（Alt = 只动这一条路的这个点）、右键插点/删点、
 * `C`/`S` 切点型。整条路的增删 / 闭合 / 续绘在钢笔工具里。
 *
 * ── 依赖方向 ────────────────────────────────────────────────────
 * 与 select 工具一致：**不 import 任何 l5 模块**，`ctx`（store）与 `commands`（命令工厂）
 * 由装配层注入。
 *
 * ── 本轮范围 ────────────────────────────────────────────────────
 * ✅ 手柄拖动（对称 / Alt 只动一侧 / Ctrl 15° / Shift 精细）
 * ✅ 节点拖动（默认共享节点组一起走；Alt 只动这条路的这个点）
 * ✅ 右键+Shift 插点（投影 t → `insertNodeAtT`，保形）；右键+Alt 删点（6px 内）
 * ✅ `C` 角点 / `S` 平滑（§6.5 公式）；`Delete` 点/段（点删 / 段拆）
 * ❌ 草稿里的右键（属钢笔，未提交的草稿不是"已存在的路"）
 */

import { closestPoint } from '../l0-geom/bezier.js'
import { getNode, nodeCount } from '../l0-model/nodes.js'
import { hitTest, indexProject, sharedNodeGroup } from '../l4-hit/index.js'
import {
  applyOperation,
  entriesEqual,
  escapeSelection,
  raiseToFeatures,
  settleClick,
} from '../l4-hit/selection.js'
import { handleDecorations } from './assumed-decorate.js'

export const DRAG_THRESHOLD = 4
const ANGLE_STEP = Math.PI / 12
const PRECISION_FACTOR = 0.2

function lockAngle(v) {
  const len = Math.hypot(v.x, v.y)
  if (!(len > 1e-9)) return { x: 0, y: 0 }
  const angle = Math.round(Math.atan2(v.y, v.x) / ANGLE_STEP) * ANGLE_STEP
  return { x: Math.cos(angle) * len, y: Math.sin(angle) * len }
}

function modifiersOf(input) {
  const m = input?.modifiers ?? {}
  return { shift: !!m.shift, alt: !!m.alt, ctrl: !!m.ctrl }
}

function entryOf(selection) {
  const entries = Array.isArray(selection?.entries) ? selection.entries : []
  return entries.length === 1 ? entries[0] : null
}

/**
 * @param {{
 *   ctx: object,
 *   commands: {insertPoint:Function, deleteNode:Function, setHandles:Function,
 *              setNodeType:Function, moveNodes:Function, splitRoad:Function},
 *   getView: () => object, getScene?: () => object|null, onOverlayChange?: () => void,
 * }} options
 */
export function createNodeEditTool(options) {
  const { ctx, commands, getView } = options
  if (!ctx || !commands) throw new Error('[node-edit] 需要 ctx 与 commands（由装配层注入）')
  const onOverlayChange = typeof options.onOverlayChange === 'function' ? options.onOverlayChange : () => {}

  let down = null
  let drag = null
  let last = null
  let hint = ''

  function state() {
    return ctx.getState()
  }
  function view() {
    return getView()
  }
  function scene() {
    return typeof options.getScene === 'function' ? options.getScene() : null
  }
  function hitAt(screen) {
    const s = state()
    return hitTest(s.project, view(), screen, {
      level: 'sub',
      selection: s.selection,
      filters: s.filters,
      scene: scene() || undefined,
    }).hit
  }

  function selectedRoadId() {
    const s = state()
    for (const entry of s.selection.entries ?? []) if (entry.kind === 'road') return entry.id
    return null
  }

  function reset() {
    down = null
    drag = null
  }

  /* ── 手柄拖动 ─────────────────────────────────────────── */

  function startHandleDrag(hit, modifiers) {
    const s = state()
    const entry = entryOf(s.selection)
    const target = hit?.entry
    if (!entry || !target || entry.type !== 'node' || target.type !== 'node') return false
    if (target.kind !== entry.kind || target.id !== entry.id || target.node !== entry.node) return false
    const feature = findFeature(s.project, entry)
    if (!feature) return false
    const points = pointsOfEntry(feature, entry)
    const node = getNode(points, entry.node)
    if (!node) return false
    const side = hit.handle
    const base = side === 'in' ? { x: node.ix, y: node.iy } : { x: node.ox, y: node.oy }
    ctx.beginTransaction('handle')
    drag = {
      kind: 'handle',
      entry,
      side,
      node: { x: node.x, y: node.y },
      base,
      other: side === 'in' ? { x: node.ox, y: node.oy } : { x: node.ix, y: node.iy },
      otherSide: side === 'in' ? 'out' : 'in',
      mapping: { raw: { x: 0, y: 0 }, target: { x: 0, y: 0 }, factor: 1 },
      applied: { x: base.x, y: base.y },
      modifiers,
    }
    hint = '拖手柄（Alt 只动这一侧 · Ctrl 15° · Shift 精细）'
    onOverlayChange()
    return true
  }

  function applyHandle(screen, modifiers) {
    if (drag?.kind !== 'handle') return
    const v = view()
    if (!(v.scale > 0)) return
    const raw = { x: screen.x - down.screen.x, y: screen.y - down.screen.y }
    const m = drag.mapping
    let delta = { x: m.target.x + m.factor * (raw.x - m.raw.x), y: m.target.y + m.factor * (raw.y - m.raw.y) }
    if (modifiers.ctrl) delta = lockAngle(delta)
    const next = { x: drag.base.x + delta.x / v.scale, y: drag.base.y + delta.y / v.scale }
    const handles = { [drag.side === 'in' ? 'ix' : 'ox']: next.x, [drag.side === 'in' ? 'iy' : 'oy']: next.y }
    if (!modifiers.alt) {
      // 对称：反向延长，长度保持对侧原长
      const dx = next.x - drag.node.x
      const dy = next.y - drag.node.y
      const len = Math.hypot(dx, dy)
      const otherLen = Math.hypot(drag.other.x - drag.node.x, drag.other.y - drag.node.y)
      if (len > 1e-9) {
        const opposite = { x: drag.node.x - (dx / len) * otherLen, y: drag.node.y - (dy / len) * otherLen }
        handles[drag.otherSide === 'in' ? 'ix' : 'ox'] = opposite.x
        handles[drag.otherSide === 'in' ? 'iy' : 'oy'] = opposite.y
      }
    }
    ctx.dispatch(commands.setHandles(drag.entry.id, drag.entry.node, handles))
    drag.applied = next
  }

  /* ── 节点拖动 ─────────────────────────────────────────── */

  function buildNodeRefs(modifiers) {
    const s = state()
    const index = indexProject(s.project)
    const selected = (s.selection.entries ?? []).filter((entry) => entry && entry.type === 'node')
    const source = selected.length ? selected : down?.hit?.entry?.type === 'node' ? [down.hit.entry] : []
    const refs = []
    const seen = new Set()
    for (const entry of source) {
      if (index.get(entry.id)?.feature.locked === true) continue
      const list = !modifiers.alt && entry.kind === 'road' ? sharedNodeGroup(s.project, entry.id, entry.node) : [entry]
      for (const ref of list) {
        if (index.get(ref.id)?.feature.locked === true) continue
        const address = `${ref.kind}:${ref.id}:${ref.ring ?? ''}:${ref.hole ?? ''}:${ref.node}`
        if (seen.has(address)) continue
        seen.add(address)
        refs.push(ref)
      }
    }
    return refs
  }

  function startNodeDrag(modifiers) {
    const entry = down?.hit?.entry
    if (!entry) return false
    const refs = buildNodeRefs(modifiers)
    if (!refs.length) return false
    ctx.beginTransaction('node')
    drag = {
      kind: 'node',
      entry,
      refs,
      mapping: { raw: { x: 0, y: 0 }, target: { x: 0, y: 0 }, factor: 1 },
      applied: { x: 0, y: 0 },
      modifiers,
    }
    hint = '拖节点（默认共享节点一起走 · Alt 只动这条路的这个点）'
    onOverlayChange()
    return true
  }

  function applyNode(screen, modifiers) {
    if (drag?.kind !== 'node') return
    const v = view()
    if (!(v.scale > 0)) return
    const raw = { x: screen.x - down.screen.x, y: screen.y - down.screen.y }
    const m = drag.mapping
    let target = { x: m.target.x + m.factor * (raw.x - m.raw.x), y: m.target.y + m.factor * (raw.y - m.raw.y) }
    if (modifiers.ctrl) target = lockAngle(target)
    const dxPx = target.x - drag.applied.x
    const dyPx = target.y - drag.applied.y
    if (Math.abs(dxPx) < 1e-9 && Math.abs(dyPx) < 1e-9) return
    if (ctx.dispatch(commands.moveNodes(drag.refs, dxPx / v.scale, dyPx / v.scale)) === null) return
    drag.applied = target
  }

  /* ── 右键 ─────────────────────────────────────────────── */

  function rightClick(input) {
    const screen = { x: Number(input?.x) || 0, y: Number(input?.y) || 0 }
    const modifiers = modifiersOf(input)
    const s = state()

    if (modifiers.shift) {
      const roadId = selectedRoadId()
      const road = (s.project.roads ?? []).find((item) => item.id === roadId)
      if (!road) {
        hint = '右键+Shift 插点：先选中一条路'
        onOverlayChange()
        return
      }
      const screenPoints = toScreenPoints(road.points, view())
      const near = closestPoint(screenPoints, screen.x, screen.y, { closed: !!road.closed })
      if (!near) {
        hint = '光标附近没有这条路的段'
        onOverlayChange()
        return
      }
      ctx.dispatch(commands.insertPoint(roadId, near.from, near.t))
      hint = `已插点：${roadId}@s${near.from} t=${near.t.toFixed(2)}`
      onOverlayChange()
      return
    }

    if (modifiers.alt) {
      const hit = hitAt(screen)
      if (hit?.type === 'node') {
        ctx.dispatch(commands.deleteNode(hit.entry.id, hit.entry.node))
        hint = `已删点：${hit.address}`
      } else {
        hint = '右键+Alt 删点：6px 内没有节点'
      }
      onOverlayChange()
      return
    }

    hint = '右键无动作（波次 4 的菜单）'
    onOverlayChange()
  }

  /* ── 指针 ─────────────────────────────────────────────── */

  function pointerDown(input) {
    if (down) return
    if (input?.button === 2) {
      rightClick(input)
      return
    }
    if (input?.button !== undefined && input.button !== 0) return
    const screen = { x: Number(input?.x) || 0, y: Number(input?.y) || 0 }
    const modifiers = modifiersOf(input)
    const hit = hitAt(screen)
    down = { screen, modifiers, hit }
    last = screen

    if (hit?.type === 'handle' && startHandleDrag(hit, modifiers)) return
    if (hit?.type === 'node') {
      // 按下即选中（节点编辑工具里"点谁选谁"，不走两级阶梯）
      const s = state()
      const selected = s.selection.entries.some((entry) => entriesEqual(entry, hit.entry))
      if (!selected) {
        const op = modifiers.shift ? 'add' : modifiers.alt ? 'subtract' : 'replace'
        ctx.setSelection(applyOperation(op, s.selection, [hit.entry]))
      }
      hint = `节点：${hit.address}`
      onOverlayChange()
      return
    }
    hint = hit?.entry ? `命中：${hit.address}` : '空地'
  }

  function pointerMove(input) {
    if (!down) return
    const screen = { x: Number(input?.x) || 0, y: Number(input?.y) || 0 }
    last = screen
    const modifiers = modifiersOf(input)
    if (drag?.kind === 'handle') {
      applyHandle(screen, modifiers)
      onOverlayChange()
      return
    }
    if (drag?.kind === 'node') {
      applyNode(screen, modifiers)
      onOverlayChange()
      return
    }
    if (down.hit?.type !== 'node') return
    if (Math.hypot(screen.x - down.screen.x, screen.y - down.screen.y) < DRAG_THRESHOLD) return
    if (startNodeDrag(down.modifiers)) applyNode(screen, modifiers)
  }

  function pointerUp(input) {
    if (!down) return
    const screen = { x: Number(input?.x) || 0, y: Number(input?.y) || 0 }
    const modifiers = modifiersOf(input)
    if (drag?.kind === 'handle') {
      applyHandle(screen, modifiers)
      ctx.commitTransaction()
      hint = '手柄已更新（Ctrl+Z 撤销）'
    } else if (drag?.kind === 'node') {
      applyNode(screen, modifiers)
      ctx.commitTransaction()
      hint = '节点已移动（Ctrl+Z 撤销）'
    } else {
      const s = state()
      const next = settleClick(s.selection, down.hit, down.modifiers, { subHit: down.hit })
      ctx.setSelection(next)
      hint = next.entries.length ? `已选：${next.entries.length} 项` : '已清空选区'
    }
    reset()
    onOverlayChange()
  }

  /* ── 键盘 ─────────────────────────────────────────────── */

  function applyNodeType(type) {
    const s = state()
    const entry = entryOf(s.selection)
    if (!entry || entry.type !== 'node') {
      hint = '先选中一个节点'
      onOverlayChange()
      return
    }
    ctx.dispatch(commands.setNodeType(entry.id, entry.node, type))
    hint = type === 'smooth' ? '已切平滑点' : '已切角点'
    onOverlayChange()
  }

  function keyDown(input) {
    const key = String(input?.key ?? '')
    const modifiers = modifiersOf(input)
    if (key === 'Shift') {
      if (drag && !input?.repeat) {
        const raw = { x: (last?.x ?? down?.screen?.x ?? 0) - (down?.screen?.x ?? 0), y: (last?.y ?? down?.screen?.y ?? 0) - (down?.screen?.y ?? 0) }
        drag.mapping = { raw, target: { ...drag.applied }, factor: PRECISION_FACTOR }
        hint = '精细 0.2×'
        onOverlayChange()
        return true
      }
      return false
    }
    if (key === 'Escape') {
      if (drag?.kind === 'handle' || drag?.kind === 'node') ctx.rollbackTransaction()
      reset()
      hint = 'Esc：已取消'
      onOverlayChange()
      return true
    }
    if (modifiers.ctrl && key.toLowerCase() === 'a') {
      ctx.setSelection(raiseToFeatures(state().selection))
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
    if (key === 'c' || key === 'C') {
      applyNodeType('corner')
      return true
    }
    if (key === 's' || key === 'S') {
      applyNodeType('smooth')
      return true
    }
    if (key === 'Delete' || key === 'Backspace') {
      const s = state()
      const entry = entryOf(s.selection)
      if (entry?.type === 'node') {
        ctx.dispatch(commands.deleteNode(entry.id, entry.node))
        hint = '已删点（Ctrl+Z 撤销）'
      } else if (entry?.type === 'segment') {
        ctx.dispatch(commands.splitRoad(entry.id, entry.seg))
        hint = '已按段拆分（Ctrl+Z 撤销）'
      } else {
        hint = '选中点或段后再删'
      }
      onOverlayChange()
      return true
    }
    if (key === 'Tab') {
      const on = ctx.toggleSnap()
      hint = `吸附 ${on ? '开' : '关'}`
      onOverlayChange()
      return true
    }
    return false
  }

  function keyUp(input) {
    if (String(input?.key) === 'Shift' && drag) {
      const raw = { x: (last?.x ?? 0) - (down?.screen?.x ?? 0), y: (last?.y ?? 0) - (down?.screen?.y ?? 0) }
      drag.mapping = { raw, target: { ...drag.applied }, factor: 1 }
      hint = '精细结束'
      onOverlayChange()
      return true
    }
    return false
  }

  function activate() {
    reset()
    hint = '节点编辑：拖手柄 / 拖节点（Alt 只动这个点）· 右键+Shift 插点 · 右键+Alt 删点 · C/S 切点型'
    onOverlayChange()
  }

  function deactivate() {
    if (drag?.kind === 'handle' || drag?.kind === 'node') ctx.rollbackTransaction()
    reset()
  }

  function overlay() {
    const s = state()
    return handleDecorations(s.project, s.selection, view())
  }

  function status() {
    return {
      hint,
      cursor: drag?.kind === 'handle' || drag?.kind === 'node' ? 'grabbing' : down?.hit?.type === 'node' ? 'move' : 'default',
      gesture: drag?.kind ?? null,
    }
  }

  return {
    id: 'node-edit',
    activate,
    deactivate,
    pointerDown,
    pointerMove,
    pointerUp,
    keyDown,
    keyUp,
    overlay,
    status,
    cancel: deactivate,
  }
}

/* ── 小工具 ─────────────────────────────────────────────── */

function findFeature(project, entry) {
  const arrays = { road: project?.roads, region: project?.regions, rail: project?.rails }
  return (arrays[entry.kind] ?? []).find((feature) => feature && feature.id === entry.id) ?? null
}

/** 区域要区分块 / 洞；道路 / 铁路就是 points */
function pointsOfEntry(feature, entry) {
  if (entry.kind === 'region') {
    if (entry.hole === undefined || entry.hole === null) {
      return entry.ring === 0 ? feature.points : feature.pieces?.[entry.ring - 1]
    }
    return feature.holes?.[entry.ring]?.[entry.hole]
  }
  return feature.points
}

function toScreenPoints(points, view) {
  const n = nodeCount(points)
  const out = new Array(n * 7)
  for (let i = 0; i < n; i++) {
    const b = i * 7
    for (let k = 0; k < 7; k++) {
      if (k === 2) {
        out[b + 2] = points[b + 2]
        continue
      }
      const isX = k === 0 || k === 3 || k === 5
      out[b + k] = (points[b + k] - (isX ? view.baseX : view.baseY)) * view.scale + (isX ? view.offsetX : view.offsetY)
    }
  }
  return out
}
