/**
 * l4-tools · 选择工具（规范 §0 手势矩阵 / §3 单击结算 / §5 修饰键两阶段 / §6 拖动 / §7 框选 / §8 键盘）
 *
 * 纯状态机、零 DOM：主线程把 PointerEvent 归一化成 `{x, y, modifiers}` 再喂进来。
 * 这样 `tests/unit/select-tool.test.js` 能在 node 里把"单击 / 再点进子级 / 4 px / 拖动 / 精细 /
 * 15° 固定 / 框选 / Esc 回滚"整套手势跑一遍，不依赖浏览器。
 *
 * ── 依赖方向（分层）──────────────────────────────────────────────
 * 本文件**不 import 任何 l5 模块**：`ctx`（store 能力）与 `commands`（l5-commands 的命令工厂）
 * 都由装配层 `main.js` 注入 —— 与 `types.js · ToolCtx` 的 `dispatch` 同一条边界。
 *
 * ── 本轮范围（E-3）──────────────────────────────────────────────
 * ✅ 单击 3 档、再点进子级、4 px 分界、要素拖动、节点拖动（共享节点组一起走）、
 *    Shift 精细（增量、不跳变）、Ctrl 15° 固定、Ctrl 框选 4 档、Esc 回滚/升粒度、
 *    Ctrl+A、Delete（要素级）、Ctrl+Z/Y、Tab 吸附开关。
 * ❌ 吸附落点 / 插共享节点（要 D14 provenance，E-4 前先定）；手柄拖动、子级删除（E-4）。
 *
 * ── 规则 4（可观测）────────────────────────────────────────────
 * `status()` 返回 `{hint, cursor, gesture}`：状态栏直接显示，测试也读它。
 */

import { hitTest, indexProject, sharedNodeGroup } from '../l4-hit/index.js'
import {
  applyOperation,
  entriesEqual,
  escapeSelection,
  raiseToFeatures,
  resolveDragIntent,
  selectedIds,
  settleClick,
} from '../l4-hit/selection.js'
import { BOX_SELECT_LIMIT, applyBoxSelect, boxRectOf } from './box-select.js'
import { boxDecoration } from './assumed-decorate.js'

/** 4 px 分界（§0.2：<4px 点击、≥4px 拖动） */
export const DRAG_THRESHOLD = 4

/** 15° 固定（§5：Ctrl = "固定"，15° 是刻度不是键名） */
const ANGLE_STEP = Math.PI / 12

/** 精细倍率（§6.3） */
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

function opLabel(op) {
  return { replace: '替换', add: '并', subtract: '差', intersect: '交' }[op] ?? op
}

/**
 * 创建选择工具。
 *
 * @param {{
 *   ctx: {getState:Function, setSelection:Function, dispatch:Function, beginTransaction:Function,
 *         commitTransaction:Function, rollbackTransaction:Function, undo:Function, redo:Function,
 *         toggleSnap:Function},
 *   commands: {moveFeatures:Function, moveNodes:Function, deleteFeatures:Function},
 *   getView: () => object,
 *   getScene?: () => object|null,
 *   onOverlayChange?: () => void,
 *   boxLimit?: number,
 * }} options
 */
export function createSelectTool(options) {
  const { ctx, commands, getView } = options
  if (!ctx || !commands) throw new Error('[select] 需要 ctx 与 commands（由装配层注入）')
  const onOverlayChange = typeof options.onOverlayChange === 'function' ? options.onOverlayChange : () => {}
  const boxLimit = Number.isFinite(options.boxLimit) ? options.boxLimit : undefined

  /** 按下时的快照（选择意图在这里冻结，§5） */
  let down = null
  /** 进行中的拖动：{kind:'move'|'box'|'invalid', ...} */
  let drag = null
  /** 框选两角（屏幕 px） */
  let box = null
  /** 最近一次指针位置（Shift 边沿要拿它算增量） */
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

  function hitAt(screen, level) {
    const s = state()
    return hitTest(s.project, view(), screen, {
      level,
      selection: s.selection,
      filters: s.filters,
      scene: scene() || undefined,
    }).hit
  }

  function rebuildHintIdle() {
    const s = state()
    hint = s.selection.entries.length
      ? `已选 ${s.selection.entries.length} 项（${s.selection.level === 'sub' ? '子级' : '要素'}）`
      : '单击选择 · 再点进子级 · Ctrl+拖动框选 · 空格平移'
  }

  function resetGesture() {
    down = null
    drag = null
    box = null
  }

  /* ── 拖动计划 ────────────────────────────────────────── */

  function buildMovePlan() {
    const s = state()
    const index = indexProject(s.project)
    if (s.selection.level === 'feature') {
      const ids = []
      for (const entry of s.selection.entries) {
        if (!entry || entry.type !== 'feature') continue
        if (index.get(entry.id)?.feature.locked === true) continue
        ids.push(entry.id)
      }
      return ids.length ? { kind: 'feature', ids } : null
    }

    const refs = []
    const seen = new Set()
    for (const entry of s.selection.entries) {
      if (!entry || entry.type !== 'node') continue
      const rec = index.get(entry.id)
      if (!rec || rec.feature.locked === true) continue
      const group = entry.kind === 'road' ? sharedNodeGroup(s.project, entry.id, entry.node) : [entry]
      for (const nodeEntry of group) {
        if (index.get(nodeEntry.id)?.feature.locked === true) continue
        const address = `${nodeEntry.kind}:${nodeEntry.id}:${nodeEntry.ring ?? ''}:${nodeEntry.hole ?? ''}:${nodeEntry.node}`
        if (seen.has(address)) continue
        seen.add(address)
        refs.push(nodeEntry)
      }
    }
    return refs.length ? { kind: 'sub', refs } : null
  }

  /* ── 手势 ───────────────────────────────────────────── */

  function pointerDown(input) {
    if (down) return
    if (input?.button === 2) return // 右键是节点编辑 / 钢笔的编辑面，选择工具无动作
    const screen = { x: Number(input?.x) || 0, y: Number(input?.y) || 0 }
    const modifiers = modifiersOf(input)
    const s = state()
    down = { screen, modifiers, hit: hitAt(screen, s.selection.level) }
    last = screen
    drag = null
    box = null
    hint = down.hit ? `命中 ${down.hit.address}` : '空地（单击清空选区）'
    onOverlayChange()
  }

  function startGesture(screen) {
    const intent = resolveDragIntent({ hit: down.hit, modifiers: down.modifiers })
    if (intent === 'box') {
      box = { start: { ...down.screen }, current: { ...screen } }
      drag = { kind: 'box' }
      hint = '框选中（Ctrl 替换 · +Shift 并 · +Alt 差 · +Shift+Alt 交）'
      onOverlayChange()
      return
    }
    if (intent === 'move') {
      // §0.1：拖动 = "移动它"。按下处的东西不在选区里时，先按修饰键把它选上（Shift 加入 / 其余替换）
      const s0 = state()
      const hitEntry = down.hit?.entry
      if (hitEntry && !s0.selection.entries.some((entry) => entriesEqual(entry, hitEntry))) {
        const op = down.modifiers.shift ? 'add' : 'replace'
        ctx.setSelection(applyOperation(op, s0.selection, [hitEntry]))
      }
      const plan = buildMovePlan()
      if (!plan) {
        drag = { kind: 'invalid' }
        hint = '没有可移动的项（锁定 / 空选）'
        onOverlayChange()
        return
      }
      ctx.beginTransaction('drag')
      drag = {
        kind: 'move',
        plan,
        applied: { x: 0, y: 0 },
        // raw 是**相对按下点的位移**（不是绝对屏幕坐标），Shift 边沿也按这个口径
        mapping: { raw: { x: 0, y: 0 }, target: { x: 0, y: 0 }, factor: 1 },
      }
      hint = '移动中（Shift 精细 0.2× · Ctrl 方向固定 15° · Esc 回滚）'
      onOverlayChange()
      return
    }
    drag = { kind: 'invalid' }
    hint = down.modifiers.alt ? 'Alt + 拖动 = 无效（Alt 只做减法）' : '空白拖动 = 无效'
    onOverlayChange()
  }

  function applyMove(screen, modifiers) {
    if (drag?.kind !== 'move') return
    const v = view()
    if (!(v.scale > 0)) return
    const raw = { x: screen.x - down.screen.x, y: screen.y - down.screen.y }
    const m = drag.mapping
    let target = {
      x: m.target.x + m.factor * (raw.x - m.raw.x),
      y: m.target.y + m.factor * (raw.y - m.raw.y),
    }
    if (modifiers.ctrl) target = lockAngle(target)
    const dxPx = target.x - drag.applied.x
    const dyPx = target.y - drag.applied.y
    if (Math.abs(dxPx) < 1e-9 && Math.abs(dyPx) < 1e-9) return

    const command =
      drag.plan.kind === 'feature'
        ? commands.moveFeatures(drag.plan.ids, dxPx / v.scale, dyPx / v.scale)
        : commands.moveNodes(drag.plan.refs, dxPx / v.scale, dyPx / v.scale)
    if (ctx.dispatch(command) === null) return
    drag.applied = target
  }

  function pointerMove(input) {
    if (!down) return
    const screen = { x: Number(input?.x) || 0, y: Number(input?.y) || 0 }
    last = screen
    if (!drag) {
      if (Math.hypot(screen.x - down.screen.x, screen.y - down.screen.y) < DRAG_THRESHOLD) return
      startGesture(screen)
      // 越过 4 px 的那一刻就把这一小段位移算上（不是等下一次 move）
      if (drag?.kind === 'move') applyMove(screen, modifiersOf(input))
      else if (drag?.kind === 'box' && box) box.current = screen
      onOverlayChange()
      return
    }
    if (drag.kind === 'box') {
      box.current = screen
      onOverlayChange()
      return
    }
    if (drag.kind === 'move') {
      applyMove(screen, modifiersOf(input))
      onOverlayChange()
    }
  }

  function finishClick() {
    const s = state()
    const subHit = s.selection.level === 'feature' ? hitAt(down.screen, 'sub') : null
    const next = settleClick(s.selection, down.hit, down.modifiers, { subHit })
    ctx.setSelection(next)
    hint = next.entries.length
      ? `已选 ${next.entries.length} 项（${next.level === 'sub' ? '子级' : '要素'}）`
      : '空地 · 已清空选区'
  }

  function finishBox() {
    const rect = boxRectOf(box.start, box.current)
    const s = state()
    const outcome = applyBoxSelect({
      project: s.project,
      view: view(),
      rect,
      selection: s.selection,
      modifiers: down.modifiers,
      scene: scene(),
      filters: s.filters,
      limit: boxLimit,
    })
    if (outcome.rejected) {
      hint = `框选 ${outcome.count} 条 > ${boxLimit ?? BOX_SELECT_LIMIT}，已拒绝（选区不变）`
      return
    }
    ctx.setSelection(outcome.selection, { normalize: false })
    hint = `框选 ${outcome.count} 条（${opLabel(outcome.op)}）`
  }

  function pointerUp(input) {
    if (!down) return
    const screen = { x: Number(input?.x) || 0, y: Number(input?.y) || 0 }
    last = screen
    if (!drag) finishClick()
    else if (drag.kind === 'box') {
      if (box) box.current = screen
      finishBox()
    } else if (drag.kind === 'move') {
      applyMove(screen, modifiersOf(input))
      const result = ctx.commitTransaction()
      hint = result.committed ? '移动完成（Ctrl+Z 撤销）' : '没有位移'
    }
    resetGesture()
    onOverlayChange()
  }

  /* ── 键盘 ───────────────────────────────────────────── */

  function shiftEdge(screen, factor) {
    if (drag?.kind !== 'move') return false
    const raw = { x: screen.x - down.screen.x, y: screen.y - down.screen.y }
    // 冻结"已经走了多少"，之后按新倍率累加 —— 不回溯、不跳变（§6.3）
    drag.mapping = { raw, target: { ...drag.applied }, factor }
    hint = factor < 1 ? '精细 0.2×（本次拖动不再吸附）' : '精细结束（恢复 1×）'
    onOverlayChange()
    return true
  }

  function keyDown(input) {
    const key = String(input?.key ?? '')
    const modifiers = modifiersOf(input)
    const repeat = !!input?.repeat
    const lower = key.toLowerCase()

    if (key === 'Shift') {
      if (repeat || !down) return false
      return shiftEdge(last ?? down.screen, PRECISION_FACTOR)
    }

    if (key === 'Escape') {
      if (drag?.kind === 'move') {
        ctx.rollbackTransaction()
        hint = 'Esc：已回滚这次拖动'
        resetGesture()
        onOverlayChange()
        return true
      }
      if (drag) {
        hint = 'Esc：已取消手势'
        resetGesture()
        onOverlayChange()
        return true
      }
      // 只有按下、还没越过 4 px：同样算"有手势"，取消它（不然后面的 pointerup 还会当点击）
      if (down) {
        hint = 'Esc：已取消手势'
        resetGesture()
        onOverlayChange()
        return true
      }
      const s = state()
      const next = escapeSelection(s.selection)
      ctx.setSelection(next)
      hint = next.entries.length ? 'Esc：升到要素级' : 'Esc：已清空选区'
      onOverlayChange()
      return true
    }

    // 手势进行中只认 Shift（精细）与 Esc（取消）：删除 / 撤销 / 框选快捷键一律不理
    if (drag) return false

    if (modifiers.ctrl && lower === 'a') {
      const s = state()
      const next = raiseToFeatures(s.selection)
      if (next.entries.length) {
        ctx.setSelection(next)
        hint = 'Ctrl+A：已升到要素级'
        onOverlayChange()
      }
      return true
    }

    if (modifiers.ctrl && lower === 'z') {
      const result = ctx.undo()
      hint = result.ok ? '撤销' : result.reason === 'transaction' ? '拖动中不能撤销' : '没有可撤销的'
      onOverlayChange()
      return true
    }

    if (modifiers.ctrl && lower === 'y') {
      const result = ctx.redo()
      hint = result.ok ? '重做' : result.reason === 'transaction' ? '拖动中不能重做' : '没有可重做的'
      onOverlayChange()
      return true
    }

    if (key === 'Delete' || key === 'Backspace') {
      const s = state()
      if (s.selection.level !== 'feature') {
        hint = '子级删除属 E-4（先 Esc 或 Ctrl+A 回到要素级）'
        onOverlayChange()
        return true
      }
      const ids = selectedIds(s.selection)
      if (!ids.length) return true
      ctx.dispatch(commands.deleteFeatures(ids))
      hint = `已删除 ${ids.length} 个要素（Ctrl+Z 撤销）`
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
    const key = String(input?.key ?? '')
    if (key === 'Shift') return shiftEdge(last ?? down?.screen ?? { x: 0, y: 0 }, 1)
    return false
  }

  /* ── 生命周期 / 对外 ─────────────────────────────────── */

  function activate() {
    resetGesture()
    rebuildHintIdle()
    onOverlayChange()
  }

  function deactivate() {
    if (drag?.kind === 'move') ctx.rollbackTransaction()
    resetGesture()
  }

  function overlay() {
    if (drag?.kind === 'box' && box) return [boxDecoration(boxRectOf(box.start, box.current), view())]
    return []
  }

  function status() {
    return {
      hint,
      cursor: drag?.kind === 'box' ? 'crosshair' : drag?.kind === 'move' ? 'grabbing' : drag?.kind === 'invalid' ? 'not-allowed' : 'default',
      gesture: drag?.kind ?? null,
    }
  }

  return {
    id: 'select',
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
