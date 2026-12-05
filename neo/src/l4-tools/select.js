/**
 * l4-tools · 选择工具（规范 §0 / §3 / §5 / §6 / §7 / §8；E-4.1 修订）
 *
 * **E-4.1 起选择工具自带节点编辑**（A1）：工具栏只有 选择 / 钢笔。手柄拖动、右键插删点、
 * `C`/`S`、右键菜单都在内部控制器 `node-edit.js` 里；拖动在 `select-move.js`，
 * `Delete` / `X` / `Z` 在 `select-actions.js`。本文件只做**手势状态机**与对外生命周期。
 *
 * ── 手势矩阵（§0.1 / §5）─────────────────────────────────────────
 * ```
 *   按下 ───────────── 4px ───────────── 松开
 *   <4px = 点击（§3 三个出口；Alt 在这一刻才减选，A6）
 *   ≥4px = 拖动（要素 / 段·环边 = 整要素平移 / 节点组 / 虚拟节点物化后移动）
 * ```
 * - `Alt` 是唯一按 4px 分流的键：<4px 减选；≥4px = 拆解（只动这条路的这个点 / 只物化选中路）。
 * - 段 / 环边拖动 = **整要素平移**（B1）；拖动本身不新增固定节点。
 * - 拖节点时吸附（B3）：端点/端点 → 合并两条路；其余 → 落点落在对方几何上（派生虚拟节点）。
 *
 * ── 依赖方向 ────────────────────────────────────────────────────
 * 不 import 任何 l5 模块：`ctx`（store 能力）与 `commands`（命令工厂）由 `main.js` 注入。
 *
 * ── 规则 4（可观测）────────────────────────────────────────────
 * `status()` 返回 `{hint, cursorCss, cursor, cursorScreen, gesture}`（`cursorCss` = CSS 光标值，
 * `cursor` / `cursorScreen` = 屏幕坐标点，调试用）：状态栏直接显示，测试也读它。
 *
 * ── 为什么不拆（682 行 > 600，D37.1）────────────────────────────
 * 手势状态机与"地块 / 道路共用的子级逻辑"共用同一个 `G`（按下点、拖动计划、框选矩形、悬停快照）；
 * 拆开之后每个手势都要跨文件读写 `G`，改动一处要同步两处 —— 比多 70 行更难维护。
 * 只有到 700 行上限或出现**真正独立**的新职责时才拆。
 */

import { boxTest, hitTest } from '../l4-hit/index.js'
import { addressOf, record } from '../debug-log.js'
import {
  escapeSelection,
  raiseToFeatures,
  segmentEntry,
  settleClick,
} from '../l4-hit/selection.js'
import { applyBoxSelect, boxRectOf } from './box-select.js'
import { nodeCount } from '../l0-model/nodes.js'
import { boxDecoration, pendingDecorations, rayFanDecorations, snapDecoration, virtualDecoration } from './assumed-decorate.js'
import { createNodeEditor } from './node-edit.js'
import { createMoveController, prevNodeOf } from './select-move.js'
import { createActions } from './select-actions.js'
import { buildDragPlan } from './select-drag.js'
import { findSnapTarget } from './snap.js'

/** 4 px 分界（§0.2：<4px 点击、≥4px 拖动） */
export const DRAG_THRESHOLD = 4

/** 精细倍率（§6.3） */
const PRECISION_FACTOR = 0.2

function modifiersOf(input) {
  const m = input?.modifiers ?? {}
  return { shift: !!m.shift, alt: !!m.alt, ctrl: !!m.ctrl }
}

function opLabel(op) {
  return { replace: '替换', add: '并', subtract: '差', intersect: '交' }[op] ?? op
}

function sameSnap(a, b) {
  if (a === b) return true
  if (!a || !b) return false
  // 2026-12-04（B-1 追加）：**坐标和距离都要比**。只比 type/road/node/segment 时，
  // 光标垂直离开同一条线段（投影点不动）→ 早退，`d=` 和标记一直停在旧值。
  return (
    a.type === b.type &&
    a.road === b.road &&
    a.node === b.node &&
    a.segment === b.segment &&
    Math.abs((a.x ?? 0) - (b.x ?? 0)) < 1e-9 &&
    Math.abs((a.y ?? 0) - (b.y ?? 0)) < 1e-9 &&
    Math.abs(Number(a.dist ?? 0) - Number(b.dist ?? 0)) < 1e-6
  )
}

function sameVirtual(a, b) {
  if (a === b) return true
  if (!a || !b) return false
  return Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.y - b.y) < 1e-9
}

/**
 * 创建选择工具。
 *
 * @param {{
 *   ctx: object,
 *   commands: object,
 *   getView: () => object,
 *   getScene?: () => object|null,
 *   onOverlayChange?: () => void,
 *   onRequestMenu?: (payload:object) => void,
 * }} options
 */
export function createSelectTool(options) {
  const { ctx, commands, getView } = options
  if (!ctx || !commands) throw new Error('[select] 需要 ctx 与 commands（由装配层注入）')
  const onOverlayChange = typeof options.onOverlayChange === 'function' ? options.onOverlayChange : () => {}

  /** 手势状态（三个控制器共用同一个对象） */
  const G = { down: null, drag: null, box: null, hover: null, hoverVirtual: null, hoverHit: null, hoverProject: null, ctrlHeld: false, tabHeld: false, snapBeforeTab: true, hint: '', last: null }

  function state() {
    return ctx.getState()
  }
  function view() {
    return getView()
  }
  function scene() {
    return typeof options.getScene === 'function' ? options.getScene() : null
  }
  function setHint(text) {
    G.hint = text
  }
  /** 悬停快照是否还属于当前 project（结构编辑后自动失效） */
  function hoverLive() {
    return G.hoverProject !== null && G.hoverProject === state().project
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
  function allowRoad(road) {
    const filters = state().filters
    if (filters?.kinds?.road === false) return false
    if (filters?.roadCategories && !filters.roadCategories.has(road.category)) return false
    return true
  }

  const env = { ctx, commands, G, state, view, setHint, onOverlayChange }
  const editor = createNodeEditor({
    ctx,
    commands,
    getView,
    getScene: options.getScene,
    onOverlayChange,
    onRequestMenu: options.onRequestMenu,
    setHint,
  })
  const move = createMoveController(env)
  const actions = createActions(env)

  function rebuildHintIdle() {
    const s = state()
    G.hint = s.selection.entries.length
      ? `已选 ${s.selection.entries.length} 项（${s.selection.level === 'sub' ? '子级' : '要素'}）`
      : '单击选择，再点进子级，Ctrl 拖动框选，空格平移'
  }

  function resetGesture() {
    G.down = null
    G.drag = null
    G.box = null
  }

  /* ============================================================
   * 手势：4px 分界 → 框选 / 无效 / 平移 / 拆解
   * ============================================================ */

  /** 框选拖动中的"待选"候选（2026-12-04 验收：待选另色，松手才变蓝） */
  function refreshBoxPending() {
    if (!G.box) return
    const s = state()
    const rect = boxRectOf(G.box.start, G.box.current)
    const outcome = boxTest(s.project, view(), rect, { filters: s.filters })
    G.box.pending = outcome.candidates
    G.hint = `框选中 ${outcome.candidates.length} 项：点或线段，Ctrl 替换，Shift 并，Alt 差`
  }

  function startGesture(screen) {
    const modifiers = G.down.modifiers
    if (modifiers.ctrl) {
      G.box = { start: { ...G.down.screen }, current: { ...screen }, pending: [] }
      G.drag = { kind: 'box' }
      refreshBoxPending()
      onOverlayChange()
      return
    }
    const hit = G.down.hit
    if (!hit) {
      G.drag = { kind: 'invalid' }
      G.hint = '空白拖动 = 无效'
      onOverlayChange()
      return
    }
    if (hit.type === 'virtual') {
      move.startVirtual(screen, modifiers)
      onOverlayChange()
      return
    }
    // 段 / 环边：Alt 不做拆解（它不是节点），按无效处理（§6.4）
    if (modifiers.alt && hit.type !== 'node') {
      G.drag = { kind: 'invalid' }
      G.hint = 'Alt + 拖动 = 无效（要素 / 段只做减法）'
      onOverlayChange()
      return
    }
    move.ensureHitSelected(hit.entry, modifiers)
    const plan = buildDragPlan(state().project, state().selection, hit, modifiers)
    move.start(screen, plan)
    onOverlayChange()
  }

  /* ============================================================
   * 指针
   * ============================================================ */

  function pointerDown(input) {
    if (G.down) return
    if (input?.rightChord) return editor.pointerDown(input)
    const button = input?.button ?? 0
    const screen = { x: Number(input?.x) || 0, y: Number(input?.y) || 0 }
    const modifiers = modifiersOf(input)

    if (button === 2) {
      // 右键完全由节点编辑控制器持有（A2 的"右键按住 + 左键"要求左键按下时右手仍按着）
      editor.pointerDown(input)
      return
    }
    if (button !== 0) return

    // 节点编辑控制器先接（手柄 / 右键+左键切点型）
    if (editor.pointerDown(input)) {
      G.down = { screen, modifiers, claimed: 'editor', hit: null }
      onOverlayChange()
      return
    }

    const s = state()
    const hit = hitAt(screen, s.selection.level)
    G.down = { screen, modifiers, hit, claimed: null }
    G.drag = null
    G.box = null
    G.last = screen
    G.hint = hit ? `命中 ${hit.address}` : '空地（单击清空选区）'
    record('select.down', {
      x: Math.round(screen.x),
      y: Math.round(screen.y),
      level: s.selection.level,
      hit: hit?.entry ? addressOf(hit.entry) : 'none',
      dist: Number(hit?.dist ?? 0),
      ctrl: modifiers.ctrl,
      shift: modifiers.shift,
      alt: modifiers.alt,
    })
    onOverlayChange()
  }

  function updateHover(screen) {
    // D2：虚拟节点标记优先于吸附标记 —— 交点处一定落在某条路的 12px 内，
    // 若先算吸附，"橙色圈"会永远盖住虚拟节点，D2 就看不见了。
    G.cursor = { ...screen }
    const hit = hitAt(screen, 'sub')
    G.hoverHit = hit
    const virtual = hit?.type === 'virtual' ? { x: hit.virtual.x, y: hit.virtual.y, cluster: hit.virtual } : null
    const next =
      virtual || state().snap === false
        ? null
        : findSnapTarget(state().project, view(), screen, { allowRoad })
    // 悬停快照绑在**这一刻的 project** 上：结构编辑（简化/删点/拆分）之后它自动失效，
    // 不会把已删掉的 `#n2` / 已断开的吸附目标继续画在画布和调试面板里（B-3 附带）。
    // ⚠ 必须**先绑 project 再判"没有变化就返回"**：否则第一次悬停（附近没有吸附目标、
    //    next 从 null 到 null）会提前 return，`hoverProject` 一直是 null → `hoverLive()` 永假 →
    //    画布与面板的「悬停命中」永远不出现（2026-12-05 补地块调试信息时抓到）。
    G.hoverProject = state().project
    if (sameSnap(G.hover, next) && sameVirtual(G.hoverVirtual, virtual)) return false
    G.hover = next
    G.hoverVirtual = virtual
    if (virtual) {
      G.hint = `虚拟节点：${virtual.cluster.members.length} 条同 level 路，X 实体化`
    } else if (next) {
      G.hint = next.type === 'node' ? `吸附：${next.road}#n${next.node}` : `吸附：${next.road} 的线段`
    }
    onOverlayChange()
    return true
  }

  function pointerMove(input) {
    const screen = { x: Number(input?.x) || 0, y: Number(input?.y) || 0 }
    const modifiers = modifiersOf(input)
    G.last = screen

    if (!G.down) return updateHover(screen)
    if (editor.pointerMove(input)) return true

    if (!G.drag) {
      if (Math.hypot(screen.x - G.down.screen.x, screen.y - G.down.screen.y) < DRAG_THRESHOLD) return false
      startGesture(screen)
      if (G.drag?.kind === 'move') move.applyMove(screen, modifiers)
      else if (G.drag?.kind === 'box' && G.box) { G.box.current = screen; refreshBoxPending() }
      onOverlayChange()
      return true
    }
    if (G.drag.kind === 'box') {
      if (G.box) { G.box.current = screen; refreshBoxPending() }
      onOverlayChange()
      return true
    }
    if (G.drag.kind === 'move') {
      move.applyMove(screen, modifiers)
      onOverlayChange()
      return true
    }
    return false
  }

  function finishClick() {
    const s = state()
    const subHit = s.selection.level === 'feature' ? hitAt(G.down.screen, 'sub') : null
    // A6：Alt 的"减选"只在 <4px 抬起时生效 —— 走到这里就一定是点击
    const next = settleClick(s.selection, G.down.hit, G.down.modifiers, { subHit })
    ctx.setSelection(next)
    G.hint = next.entries.length
      ? `已选 ${next.entries.length} 项（${next.level === 'sub' ? '子级' : '要素'}）`
      : '空地，已清空选区'
  }

  function finishBox() {
    const rect = boxRectOf(G.box.start, G.box.current)
    const s = state()
    const outcome = applyBoxSelect({
      project: s.project,
      view: view(),
      rect,
      selection: s.selection,
      modifiers: G.down.modifiers,
      scene: scene(),
      filters: s.filters,
    })
    ctx.setSelection(outcome.selection, { normalize: false })
    G.hint = `框选 ${outcome.count} 条（${opLabel(outcome.op)}）`
  }

  function pointerUp(input) {
    const button = input?.button ?? 0
    if (button === 2) {
      // 右键不需要左键的 `down`：右键抬起才决定弹不弹菜单（A4）
      editor.pointerUp(input)
      onOverlayChange()
      return
    }
    if (!G.down) return
    const screen = { x: Number(input?.x) || 0, y: Number(input?.y) || 0 }
    const modifiers = modifiersOf(input)
    if (button !== 0) return

    if (editor.pointerUp(input)) {
      resetGesture()
      onOverlayChange()
      return
    }
    if (G.down.claimed) {
      resetGesture()
      onOverlayChange()
      return
    }

    if (!G.drag) finishClick()
    else if (G.drag.kind === 'box') {
      if (G.box) G.box.current = screen
      finishBox()
    } else if (G.drag.kind === 'move') {
      // 用**这次拖动最后一次 move 的修饰键**做收尾：先松 Ctrl 再松鼠标，落点不能跳回未约束位置
      move.applyMove(screen, G.drag.lastModifiers ?? modifiers)
      move.finish(modifiers)
    } else if (G.drag.kind === 'invalid') {
      G.hint = G.down.modifiers.alt ? 'Alt + 拖动 = 无效（Alt 只做减法 / 拆解节点）' : '空白拖动 = 无效'
    }
    resetGesture()
    onOverlayChange()
  }

  /* ============================================================
   * 键盘
   * ============================================================ */

  /** 选中线段在环上/线上的"连续段"：返回首尾节点坐标与段数（与 splitAtSegments 同一口径） */
  function selectedRunOf(road, segments) {
    const n = nodeCount(road.points)
    if (n < 3) return null
    const edgeCount = road.closed ? n : n - 1
    const list = [...new Set(segments.filter((seg) => Number.isInteger(seg) && seg >= 0 && seg < edgeCount))].sort((a, b) => a - b)
    if (!list.length || list.length >= edgeCount) return null
    let start = list[0]
    if (road.closed) {
      const set = new Set(list)
      let found = null
      for (const candidate of list) {
        let ok = true
        for (let k = 0; k < list.length; k++) {
          if (!set.has((candidate + k) % edgeCount)) {
            ok = false
            break
          }
        }
        if (ok) {
          found = candidate
          break
        }
      }
      if (found === null) return null
      start = found
    } else {
      for (let k = 0; k < list.length; k++) if (list[k] !== start + k) return null
    }
    const lastNode = (start + list.length) % n
    return {
      count: list.length,
      first: { x: road.points[start * 7], y: road.points[start * 7 + 1] },
      last: { x: road.points[lastNode * 7], y: road.points[lastNode * 7 + 1] },
    }
  }

  /** Ctrl+Alt：把选中的**连续线段**切开（同一手势重排成几条路） */
  function splitSelection() {
    const s = state()
    const segs = (s.selection.entries ?? []).filter((entry) => entry && entry.type === 'segment' && Number.isInteger(entry.seg))
    if (!segs.length) return '拆分：先在子级选中要切开的线段（Ctrl+Alt）'
    const byRoad = new Map()
    for (const entry of segs) {
      if (!byRoad.has(entry.id)) byRoad.set(entry.id, [])
      byRoad.get(entry.id).push(entry.seg)
    }
    let done = 0
    const keep = []
    for (const [roadId, list] of byRoad) {
      const road = (s.project.roads ?? []).find((item) => item.id === roadId)
      const run = road ? selectedRunOf(road, list) : null
      if (!ctx.dispatch(commands.splitSegments(roadId, list))) continue
      done += 1
      // 拆完把选区**放回那几段**（它们现在属于新的一片路），而不是让它飘到别的段上
      if (!run) continue
      const piece = (state().project.roads ?? []).find((item) => {
        const m = nodeCount(item.points)
        if (m !== run.count + 1) return false
        const x0 = item.points[0]
        const y0 = item.points[1]
        const x1 = item.points[(m - 1) * 7]
        const y1 = item.points[(m - 1) * 7 + 1]
        const near = (ax, ay, bx, by) => Math.abs(ax - bx) < 1e-9 && Math.abs(ay - by) < 1e-9
        return near(x0, y0, run.first.x, run.first.y) && near(x1, y1, run.last.x, run.last.y)
      })
      if (!piece) continue
      for (let i = 0; i < run.count; i++) keep.push(segmentEntry('road', piece.id, i))
    }
    if (keep.length) ctx.setSelection({ level: 'sub', entries: keep, active: keep[keep.length - 1] })
    return done
      ? `已拆分 ${done} 条道路（Ctrl+Z 撤销）`
      : '拆分：选中的线段不连续（必须编号连续、中间不能断）'
  }

  function keyDown(input) {
    const key = String(input?.key ?? '')
    const modifiers = modifiersOf(input)
    const repeat = !!input?.repeat
    const lower = key.toLowerCase()

    // Ctrl+Alt（**单按**，不是拖动）= 拆分选中的连续线段（2026-12-04 用户口径）
    if (!G.drag && ((key === 'Alt' && modifiers.ctrl) || (key === 'Control' && modifiers.alt))) {
      G.hint = splitSelection()
      onOverlayChange()
      return true
    }

    if (key === 'Control') {
      // 拖节点时按住 Ctrl：画 24 条 15° 射线（原点 = 上一个点），并让落点投影到射线上
      G.ctrlHeld = true
      onOverlayChange()
      return false
    }

    if (editor.keyDown(input)) {
      onOverlayChange()
      return true
    }

    if (key === 'Shift') {
      if (repeat || !G.down) return false
      return move.shiftEdge(G.last ?? G.down.screen, PRECISION_FACTOR)
    }

    if (key === 'Escape') {
      if (G.drag?.kind === 'move') {
        ctx.rollbackTransaction()
        G.hint = 'Esc：已回滚这次拖动'
        resetGesture()
      } else if (G.drag || G.down) {
        G.hint = 'Esc：已取消手势'
        resetGesture()
      } else {
        const s = state()
        const next = escapeSelection(s.selection)
        ctx.setSelection(next)
        G.hint = next.entries.length ? 'Esc：升到要素级' : 'Esc：已清空选区'
      }
      onOverlayChange()
      return true
    }

    // 手势进行中只认 Shift（精细）、Esc（取消）与 Tab（临时关吸附）
    if (key === 'Tab') {
      // B-2（2026-12-04 用户口径）：`Tab` = **按住**关吸附，松开恢复；**拖动中也要生效**
      if (!G.tabHeld) {
        G.tabHeld = true
        G.snapBeforeTab = state().snap !== false
        ctx.setSnap(false)
      }
      G.hint = '吸附 关（按住 Tab 临时关；松开恢复）'
      onOverlayChange()
      return true
    }
    if (G.drag) return false

    if (modifiers.ctrl && lower === 'a') {
      const s = state()
      const next = raiseToFeatures(s.selection)
      if (next.entries.length) {
        ctx.setSelection(next)
        G.hint = 'Ctrl+A：已升到要素级'
        onOverlayChange()
      }
      return true
    }

    if (modifiers.ctrl && lower === 'z') {
      const result = ctx.undo()
      G.hint = result.ok ? '撤销' : result.reason === 'transaction' ? '拖动中不能撤销' : '没有可撤销的'
      onOverlayChange()
      return true
    }

    if (modifiers.ctrl && lower === 'y') {
      const result = ctx.redo()
      G.hint = result.ok ? '重做' : result.reason === 'transaction' ? '拖动中不能重做' : '没有可重做的'
      onOverlayChange()
      return true
    }

    if (key === 'Delete' || key === 'Backspace') {
      actions.deleteSelection(modifiers)
      onOverlayChange()
      return true
    }
    if (!modifiers.ctrl && lower === 'x') {
      actions.materialize(modifiers)
      onOverlayChange()
      return true
    }
    if (!modifiers.ctrl && lower === 'z') {
      actions.dematerialize(modifiers)
      onOverlayChange()
      return true
    }
    return false
  }

  function keyUp(input) {
    if (String(input?.key) === 'Tab') {
      if (G.tabHeld) {
        G.tabHeld = false
        ctx.setSnap(G.snapBeforeTab)
        G.hint = `吸附 ${G.snapBeforeTab ? '开' : '关'}（松开 Tab）`
        onOverlayChange()
      }
      return true
    }
    if (String(input?.key) === 'Control') {
      G.ctrlHeld = false
      onOverlayChange()
      return false
    }
    if (String(input?.key) === 'Shift') {
      if (editor.keyUp(input)) return true
      return move.shiftEdge(G.last ?? G.down?.screen ?? { x: 0, y: 0 }, 1)
    }
    return false
  }

  /* ============================================================
   * 生命周期 / 对外
   * ============================================================ */

  function activate() {
    resetGesture()
    G.hover = null
    G.hoverVirtual = null
    rebuildHintIdle()
    onOverlayChange()
  }

  function deactivate() {
    move.cancel()
    editor.cancel()
    resetGesture()
    G.hover = null
    G.hoverVirtual = null
    G.ctrlHeld = false
    if (G.tabHeld) {
      G.tabHeld = false
      ctx.setSnap(G.snapBeforeTab)
    }
  }

  /** 拖节点 + `Ctrl`：24 条 15° 射线，原点 = **上一个点**（让"上一个点 → 这个点"成为放射线） */
  function dragRays() {
    const drag = G.drag
    if (drag?.kind !== 'move' || !G.ctrlHeld || drag.plan?.kind !== 'node') return null
    const anchor = drag.plan.anchor
    if (!anchor || !drag.anchorWorld) return null
    const prev = prevNodeOf(state().project, anchor.road, anchor.node)
    if (!prev) return null
    const v = view()
    const scale = v.scale > 0 ? v.scale : 1
    const p = { x: drag.anchorWorld.x + drag.appliedWorld.x, y: drag.anchorWorld.y + drag.appliedWorld.y }
    return {
      origin: prev,
      length: (Math.hypot(v.width || 1000, v.height || 700) / scale) * 1.1,
      highlightAngle: Math.atan2(p.y - prev.y, p.x - prev.x),
    }
  }

  function overlay() {
    const items = []
    items.push(...rayFanDecorations(dragRays(), view()))
    if (G.drag?.kind === 'box' && G.box) {
      items.push(boxDecoration(boxRectOf(G.box.start, G.box.current), view()))
      items.push(...pendingDecorations(state().project, G.box.pending ?? [], view()))
    }
    if (G.drag?.kind === 'move' && G.drag.snapTarget) items.push(...snapDecoration(G.drag.snapTarget, view()))
    if (!G.down && hoverLive() && G.hover) items.push(...snapDecoration(G.hover, view(), { ghost: true }))
    if (!G.down && hoverLive() && G.hoverVirtual) items.push(...virtualDecoration(G.hoverVirtual, view()))
    items.push(...editor.overlay())
    return items
  }

  function status() {
    return {
      hint: G.hint,
      // CSS 光标**只能**出在 `cursorCss`（B2：以前这里也叫 `cursor`，被下面同名的屏幕坐标覆盖，
      // 于是 `input.js · idleCursor()` 拿到的是 `{x,y}` 对象 → `style.cursor` 赋值非法 → 光标卡住）
      cursorCss:
        G.drag?.kind === 'box'
          ? 'crosshair'
          : G.drag?.kind === 'move'
            ? 'grabbing'
            : G.drag?.kind === 'invalid'
              ? 'not-allowed'
              : G.hover?.type === 'node' || G.hoverVirtual
                ? 'pointer'
                : 'default',
      gesture: G.drag?.kind ?? (editor.busy() ? 'handle' : null),
      // 调试：悬停命中 / 吸附目标 / 光标（`?debug=1` 时画面板与编号）
      // 拖动中 HOVER 显示的是**按下那一刻**的命中，容易和当前 SNAP 混读 → 拖动中置空
      hit: G.drag?.kind === 'move' ? null : (G.down?.hit ?? (hoverLive() ? G.hoverHit : null)),
      snap: (hoverLive() ? G.hover : null) ?? G.drag?.snapTarget ?? null,
      // 拖动中"被拖的点"的原始落点（世界坐标）：和 snap 一起看，就能算出偏差
      snapFrom: G.drag?.snapFrom ?? null,
      lastDrag: G.lastDrag ?? null,
      // 屏幕坐标点（调试面板换算世界坐标用；与 `pen.js` 同名字段一致）
      cursor: G.cursor ?? null,
      cursorScreen: G.cursor ?? null,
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
    /** 测试 / 调试用 */
    editor,
  }
}
