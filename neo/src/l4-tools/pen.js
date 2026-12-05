/**
 * l4-tools · 钢笔工具（规范 §9 圆模式 / §10.3 草稿栈 / §10.8 续绘 / §10.9 合并 / §10.10 闭合）
 *
 * 纯状态机、零 DOM：主线程把 PointerEvent 归一化成 `{x, y, modifiers, button}` 再喂进来。
 * 落库只发**一条命令**（`commitDraft`，一个事务）：建路 + 在目标路上插共享节点 + 记 junction。
 *
 * ── E-4.1 改的五件事（C1–C7）───────────────────────────────────
 * C1 点击 = 角点；**按下拖动 ≥4px = 拉出对称手柄**（松手才写进草稿）。
 * C2 切线看上一段的 `in` 把手（`normalize(P_n − in_n)`），不看两个节点的弦。
 * C3 接弧**接管已有末点的 `out`**，不丢弧起点节点（不再 `slice(7)` 写不出把手）。
 * C4 360° 闭合：首点 `in` = 弧末 `in`、`out` = 弧起 `out`，不追加重复节点。
 * C5 续绘中画 360° → **新建一条独立 closed 路** + 起点与原路端点写 junction（原路不动）。
 * C6 吸回起点后**锁定草稿**：只接受 Enter / Backspace / Esc。
 *
 * ── 草稿栈（§10.3）──────────────────────────────────────────────
 * 左键 push；右键 / Backspace pop；Esc 全丢；Enter 提交。**不支持删中间点**。
 *
 * ── 记录（D14 / D20）────────────────────────────────────────────
 * 每个草稿点带一个 snap：`node`（直接共享）/`segment`（提交时在目标路上插点，保形）；
 * 提交时把"目标节点 + 新路节点"写成一条 junction（`Project.junctions`）。
 */

import { arcToBezier } from '../l0-geom/arc.js'
import { screenToWorld } from '../l0-geom/view.js'
import { nodeCount } from '../l0-model/nodes.js'
import { DEFAULT_ROAD_CATEGORY, defaultLanes, defaultStyle } from '../l0-model/catalog.js'
import { sectionOf } from '../l1-profile/section.js'
import { scaledSectionWidths } from '../l1-style/width.js'
import { draftDecorations } from './assumed-decorate.js'
import {
  DRAG_THRESHOLD,
  appendArcToDraft,
  handlesFromDrag,
  lastNodeOf,
  modifiersOf,
  previewNode,
  projectOnRays,
  rayFanInfo,
} from './draft-kernel.js'
import { TAU, computeCircle, updateLockedSweep } from './pen-arc.js'
import {
  buildCommitPayload,
  emptyDraft,
  popPoint as popDraftPoint,
  pushPoint as pushDraftPoint,
  ringPayload,
  startContinueDraft,
} from './pen-draft.js'
import { findSnapTarget, isEndpoint } from './snap.js'
import { addressOf, record } from '../debug-log.js'

const DEFAULT_SNAP = 12

/**
 * 钢笔的 `Ctrl` 射线：从"下一段会出发的位置"画 24 条 15° 射线（内核只给数据，不画）。
 * @returns {object|null}
 */
function raysOf(origin, view, cursor) {
  if (!origin) return null
  return rayFanInfo({ origin, view, cursor })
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

  /** @type {{points:number[], snaps:Array, roadId:string|null, mode:'new'|'continue',
   *  closed:boolean, locked:boolean, mergeTarget:string|null, baseCount:number,
   *  anchor:{road:string,node:number}|null, source:object|null, reversed:boolean,
   *  sourceNodeCount:number}|null} */
  let draft = null
  let circleMode = false
  /** B-4 诊断：按住 Ctrl 时把 24 条 15° 射线画出来（见 overlay） */
  let ctrlHeld = false
  /** B-2：`Tab` 是**按住**临时关吸附（不是切换） */
  let tabHeld = false
  let snapBeforeTab = true
  /** 圆模式预览 / 锁定 */
  let arc = null
  let cursor = null
  let snap = null
  /** C1：左键按下但还没抬（点击 vs 拉动） */
  let pending = null
  let hint = '单击放点，拖动拉手柄，Enter 提交，右键退一步，按住 R 画弧'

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
  function roadAt(project, id) {
    return (project.roads ?? []).find((road) => road?.id === id) ?? null
  }
  function draftNodeCount() {
    return draft ? nodeCount(draft.points) : 0
  }

  /** 当前道路（新建时用默认样式）的半宽（世界 km） */
  function halfWidthKm() {
    const { section } = sectionOf({ style, lanes })
    const px = scaledSectionWidths(section, view()).total
    const scale = view().scale > 0 ? view().scale : 1
    return px / 2 / scale
  }

  function allowRoad(road) {
    const filters = state().filters
    if (filters?.kinds?.road === false) return false
    if (filters?.roadCategories && !filters.roadCategories.has(road.category)) return false
    return true
  }

  /* ============================================================
   * 吸附
   * ============================================================ */

  function findSnap(screen) {
    const start = draftNodeCount() >= 2 ? { x: draft.points[0], y: draft.points[1] } : null
    return findSnapTarget(state().project, view(), screen, {
      radius: snapRadius,
      // §6.2 优先级：`Ctrl` 固定（15°）期间不吸附；`Tab` 按住关（B-2）
      snap: state().snap !== false && !ctrlHeld,
      excludeRoads: draft?.roadId ? [draft.roadId] : [],
      draftStart: start,
      allowRoad,
    })
  }

  /** 草稿的最后一个点（下一段/下一个点的出发点） */
  function lastDraftPoint() {
    return draft ? lastNodeOf(draft) : null
  }

  /**
   * B-4（2026-12-04 用户口径）：`Ctrl` 时把**落点/预览**投影到「上一个草稿点」发出的
   * 15° 射线上 —— 与拖节点同一套（线段必须落在某条射线上，而不是只锁位移方向）。
   * @param {{x:number,y:number}} world
   */
  function projectOnLastRay(world) {
    return projectOnRays(lastDraftPoint(), world)
  }

  /* ============================================================
   * 圆模式（几何在 `pen-arc.js`；这里只管锁圆 / 改扫角 / 落弧）
   * ============================================================ */

  function previewCircle(mouseWorld) {
    return computeCircle(draft.points, mouseWorld, halfWidthKm())
  }

  /**
   * 落弧（C3 / C4 / C5）。道路独有的只有 C5（续绘里 360° → 独立新环），
   * 其余"末点接管弧起点 out、360° 丢重合终点"与地块共用内核。
   */
  function appendArc() {
    if (!arc || !arc.valid || !draft) return false
    const full = Math.abs(arc.sweep) >= TAU - 1e-9
    if (full && draft.mode === 'continue' && draft.anchor) {
      // C5：续绘里画 360° → 独立新环（原路一个字节不改）
      const nodes = arcToBezier(arc.center, arc.radius, arc.startAngle, arc.startAngle + arc.sweep)
      const m = nodeCount(nodes)
      const ring = nodes.slice(0, (m - 1) * 7)
      // 首点 = 原路端点：in = 弧末 in、out = 弧起 out
      ring[3] = nodes[(m - 1) * 7 + 3]
      ring[4] = nodes[(m - 1) * 7 + 4]
      ring[5] = nodes[5]
      ring[6] = nodes[6]
      const snaps = new Array(nodeCount(ring)).fill(null)
      snaps[0] = { type: 'node', road: draft.anchor.road, node: draft.anchor.node }
      commitPayload(ringPayload(draft, ring, snaps))
      draft = null
      arc = null
      snap = null
      hint = '360°：已新建独立环路（起点与原路端点写 junction）'
      onOverlayChange()
      return true
    }

    const result = appendArcToDraft(draft, arc)
    if (!result.ok) return false
    arc = null
    if (result.full) {
      commit()
      return true
    }
    draft.closed = false
    draft.mergeTarget = null
    hint = '已接弧（继续放点 / Enter 提交）'
    onOverlayChange()
    return true
  }

  /* ============================================================
   * 草稿（结构在 `pen-draft.js`，这里只接事件 / 发命令）
   * ============================================================ */

  function startContinue(road, node) {
    draft = startContinueDraft(road, node)
    hint = `继续绘制 ${road.id}（Enter 提交 / Esc 取消）`
    onOverlayChange()
  }

  function popPoint() {
    if (!draft) return false
    const result = popDraftPoint(draft)
    draft = result.draft
    hint = result.hint
    onOverlayChange()
    return true
  }

  function commitPayload(payload) {
    ctx.dispatch(commands.commitDraft(payload))
  }

  function commit() {
    if (!draft) return false
    const result = buildCommitPayload(draft)
    if (!result.ok) {
      hint = result.hint
      onOverlayChange()
      return false
    }
    if (result.payload) commitPayload(result.payload)
    draft = null
    arc = null
    snap = null
    pending = null
    hint = result.closed ? '已提交（闭合路）' : '已提交道路'
    onOverlayChange()
    return true
  }

  /* ============================================================
   * 指针：C1 点击 = 角点 / 拖动 = 对称手柄（几何在内核 `draft-kernel.js`）
   * ============================================================ */

  function pointerDown(input) {
    if (input?.rightChord) return
    if (input?.button === 2) {
      if (draft) popPoint()
      return
    }
    if (input?.button !== undefined && input.button !== 0) return
    const screen = { x: Number(input?.x) || 0, y: Number(input?.y) || 0 }
    const modifiers = modifiersOf(input)
    cursor = screen
    const s = state()

    // 圆模式：按下左键锁定 R / 圆心（§9.2）
    if (circleMode && draft && draftNodeCount() >= 1) {
      if (!arc?.locked) {
        const circle = previewCircle(worldOf(screen))
        if (!circle) return
        if (!circle.valid) {
          arc = { ...circle, valid: false }
          hint = `R 太小（< 路宽/2 = ${(halfWidthKm() * 1000).toFixed(1)} m）`
          onOverlayChange()
          return
        }
        arc = { ...circle, locked: true }
        hint = '圆弧已锁定，拖鼠标改扫角，Ctrl 15°，松开左键落弧'
        onOverlayChange()
      }
      return
    }

    snap = findSnap(screen)

    // 没有草稿时：点到其它路的**端点** = 续绘（§10.8）
    if (!draft && snap?.type === 'node') {
      const road = roadAt(s.project, snap.road)
      if (isEndpoint(road, snap.node)) {
        startContinue(road, snap.node)
        return
      }
    }

    if (draft?.locked) {
      hint = '草稿已闭合（Enter 提交 / 右键退一步 / Esc 取消）'
      onOverlayChange()
      return
    }

    if (!draft) draft = emptyDraft()
    let world = snap ? { x: snap.x, y: snap.y } : worldOf(screen)
    if (modifiers.ctrl) world = projectOnLastRay(world)
    // C1：先只记下"按下"，抬起时再决定是角点还是曲线点
    pending = { screen, world, snap, handles: null }
    hint = '放点中（拖动 = 拉手柄）'
    record('pen.point', {
      x: Math.round(screen.x),
      y: Math.round(screen.y),
      world: `${world.x.toFixed(4)},${world.y.toFixed(4)}`,
      snap: snap ? `${snap.type} ${addressOf({ kind: 'road', id: snap.road, type: 'node', node: snap.node })}` : 'none',
      ctrl: modifiers.ctrl,
      shift: modifiers.shift,
      nodes: draftNodeCount(),
    })
    onOverlayChange()
  }

  function pointerMove(input) {
    const screen = { x: Number(input?.x) || 0, y: Number(input?.y) || 0 }
    const modifiers = modifiersOf(input)
    cursor = screen

    if (pending) {
      const dist = Math.hypot(screen.x - pending.screen.x, screen.y - pending.screen.y)
      pending.handles = dist >= DRAG_THRESHOLD ? handlesFromDrag(pending.screen, screen, pending.world, modifiers, view()) : null
      hint = pending.handles ? '拉手柄，松手落点，Shift 精细，Ctrl 15°' : '单击 = 角点'
      onOverlayChange()
      return
    }

    if (arc?.locked) {
      arc = updateLockedSweep(arc, worldOf(screen), modifiers, halfWidthKm(), {
        // B-2：吸附关掉（Tab 按住）时不做 355° → 360° 的近似
        clampClose: state().snap !== false,
      })
      onOverlayChange()
      return
    }
    if (circleMode && draft && draftNodeCount() >= 1) {
      arc = previewCircle(worldOf(screen))
      if (arc) {
        hint = arc.valid
          ? `圆弧 R ${(arc.radius * 1000).toFixed(0)} m，${Math.round((arc.sweep * 180) / Math.PI)}°`
          : 'R 太小（无效）'
      }
      onOverlayChange()
      return
    }
    snap = findSnap(screen)
    if (snap) {
      hint =
        snap.type === 'start'
          ? '可闭合（Enter）'
          : `吸附：${snap.type === 'node' ? `${snap.road}#n${snap.node}` : snap.road}`
    }
    onOverlayChange()
  }

  function pointerUp(input) {
    const screen = { x: Number(input?.x) || 0, y: Number(input?.y) || 0 }
    const modifiers = modifiersOf(input)
    if (arc?.locked) {
      appendArc()
      onOverlayChange()
      return
    }
    if (pending) {
      const dist = Math.hypot(screen.x - pending.screen.x, screen.y - pending.screen.y)
      const handles = dist >= DRAG_THRESHOLD ? handlesFromDrag(pending.screen, screen, pending.world, modifiers, view()) : null
      hint = pushDraftPoint(draft, state().project, pending.world, pending.snap, handles)
      pending = null
      onOverlayChange()
    }
  }

  /* ============================================================
   * 键盘
   * ============================================================ */

  function keyDown(input) {
    const key = String(input?.key ?? '')
    if (key === 'Control') {
      // B-4 诊断：Ctrl 是"15° 固定"的修饰键，按住时把 24 条射线画出来（不消费按键）
      ctrlHeld = true
      onOverlayChange()
      return false
    }
    if (key === 'r' || key === 'R') {
      circleMode = true
      if (draft && draftNodeCount() >= 1) hint = '圆模式：按住 R 移动鼠标定 R，按下左键锁圆'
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
      } else if (pending) {
        pending = null
        hint = '取消这个点'
      } else if (draft) {
        draft = null
        hint = '草稿已清空'
      }
      onOverlayChange()
      return true
    }
    if (key === 'Backspace') {
      // 2026-12-04 验收：`Backspace` 这条额外操作撤掉 —— 右键退一步已经够用，
      // 也不再需要"用退一步把闭合草稿重新开环"这个隐藏功能。
      return false
    }
    if (key === 'Tab') {
      // B-2（2026-12-04 用户口径）：`Tab` = **按住**关吸附，松开恢复；不再"按一次切一次"
      if (!tabHeld) {
        tabHeld = true
        snapBeforeTab = state().snap !== false
        ctx.setSnap(false)
      }
      hint = '吸附 关（按住 Tab 临时关；松开恢复）'
      onOverlayChange()
      return true
    }
    if (input?.modifiers?.ctrl && key.toLowerCase() === 'z') {
      // 2026-12-04 用户定：**绘制中 Ctrl+Z = 退一步（与右键同一动作）**，
      // 不是全局撤销 —— 草稿还没落库，撤全局会把之前画好的路删掉。
      if (draft) {
        popPoint()
        hint = draft ? '撤销这一笔，再按继续退，Enter 提交，Esc 全丢' : '草稿已退到空（已退出绘制）'
      } else {
        const result = ctx.undo()
        hint = result?.ok ? '撤销' : result?.reason === 'transaction' ? '拖动中不能撤销' : '没有可撤销的'
      }
      onOverlayChange()
      return true
    }
    if (input?.modifiers?.ctrl && key.toLowerCase() === 'y') {
      // 草稿不进历史 → 绘制中没有可重做的东西；不给全局重做，免得把旧路"复活"在草稿下面
      if (draft) {
        hint = '绘制中不能重做，Ctrl+Z 退一步，Enter 提交'
      } else {
        const result = ctx.redo()
        hint = result?.ok ? '重做' : '没有可重做的'
      }
      onOverlayChange()
      return true
    }
    return false
  }

  function keyUp(input) {
    if (String(input?.key) === 'Tab') {
      if (tabHeld) {
        tabHeld = false
        ctx.setSnap(snapBeforeTab)
        hint = `吸附 ${snapBeforeTab ? '开' : '关'}（松开 Tab）`
        onOverlayChange()
      }
      return true
    }
    if (String(input?.key) === 'Control') {
      ctrlHeld = false
      onOverlayChange()
      return false
    }
    if (String(input?.key) === 'r' || String(input?.key) === 'R') {
      circleMode = false
      if (!arc?.locked) arc = null
      onOverlayChange()
      return false
    }
    if (String(input?.key) === 'Shift' && pending) {
      pending.handles = null
      onOverlayChange()
      return false
    }
    return false
  }

  function activate() {
    draft = null
    arc = null
    snap = null
    pending = null
    ctrlHeld = false
    hint = '单击放点，拖动拉手柄，Enter 提交，右键退一步，按住 R 画弧'
    onOverlayChange()
  }

  function deactivate() {
    draft = null
    arc = null
    snap = null
    pending = null
    ctrlHeld = false
    if (tabHeld) {
      tabHeld = false
      ctx.setSnap(snapBeforeTab)
    }
  }

  /**
   * B-4 诊断：按住 `Ctrl` 时，从"下一段会出发的位置"画 24 条 15° 射线。
   * 下一个落点应当落在这 24 条之一上（含预览）；射线只做可视化，不改变数据。
   */
  function raysInfo() {
    if (!ctrlHeld || !draft || draft.locked) return null
    return raysOf(pending?.world ?? lastDraftPoint(), view(), cursor)
  }

  function overlay() {
    const items = []
    if (draft) {
      const preview = previewNode(pending)
      const points = preview ? [...draft.points, ...preview] : draft.points
      const cursorWorld = cursor ? worldOf(cursor) : null
      // B-1：**预览 = 落点** —— 有吸附目标时橡皮筋停在吸附点，而不是原始光标（两套坐标是 B-1 的第二个病根）
      const target = snap ? { x: snap.x, y: snap.y } : cursorWorld
      // B-4：按住 Ctrl 时，橡皮筋端点也投影到 15° 射线上（预览 = 落点）
      const shownCursor = target && ctrlHeld ? projectOnLastRay(target) : target
      items.push(
        ...draftDecorations(
          {
            points,
            activeHandleIndex: pending?.handles ? nodeCount(points) - 1 : null,
            cursor: draft.locked ? null : preview ? null : shownCursor,
            snap: snap && !pending ? { x: snap.x, y: snap.y, kind: snap.type } : pending?.snap ? { x: pending.snap.x, y: pending.snap.y, kind: pending.snap.type } : null,
            circle: arc,
            hideDraftPath: circleMode,
            rays: raysInfo(),
          },
          view(),
        ),
      )
    } else if (snap) {
      items.push(...draftDecorations({ points: [], snap: { x: snap.x, y: snap.y, kind: snap.type } }, view()))
    }
    return items
  }

  function status() {
    return {
      hint,
      // 调试面板要的是"光标屏幕坐标"（它自己再换算世界坐标）；CSS 光标由 input.js 管
      cursor: cursor ? { ...cursor } : null,
      gesture: draft ? 'draft' : null,
      draft: draft
        ? {
            nodes: nodeCount(draft.points),
            closed: !!draft.closed,
            locked: !!draft.locked,
            roadId: draft.roadId ?? null,
          }
        : null,
      snap: snap ?? null,
      cursorScreen: cursor ? { ...cursor } : null,
      circle: arc
        ? { valid: !!arc.valid, locked: !!arc.locked, radius: arc.radius, sweepDeg: (arc.sweep * 180) / Math.PI }
        : null,
    }
  }

  return { id: 'pen', activate, deactivate, pointerDown, pointerMove, pointerUp, keyDown, keyUp, overlay, status, cancel: deactivate }
}
