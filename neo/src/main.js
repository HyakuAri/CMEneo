/**
 * neo · 入口（波次 0 装配 + E-3 交互接线）
 *
 * 数据流（D10·B6）：
 *   `l5-store` 是 `project` 的**唯一持有者**；`l4-tools` 只把命令交给 store；
 *   store 换一份 `Project` 对象 → 发事件 → 本文件重画（`fake-build` + 选中/框选装饰）
 *   → 工具栏 / 状态栏重读 `state`。工具从不直接改数据。
 *
 * 装配的通路：
 *   ① `l0-model/schema.migrate()`      JSON 存档 -> Project
 *   ② `l2-scene/fake-build.buildFakeScene()`  Project -> Scene（**临时**，波次 2 由 build.js 取代）
 *   ③ `l3-backend/canvas.render()`     Scene -> 屏幕（`scene.decorations` 画选中高亮 / 框选预览）
 *
 * 用法：
 *   http://localhost:5273/?fixture=004-roundabout&debug=1
 *   `?fixture=` 取 `/tests/fixtures/<id>.json`（001–005）；`?debug=1` 开 HUD。
 *
 * 交互（完整口径见 `docs/操作层规范.md`）：
 *   单击选择 / 再点进子级 / Ctrl 拖动框选 / Shift 加选 / Alt 减选 /
 *   拖动（4 px 分界；Shift 精细 0.2×；Ctrl 15° 固定；Esc 回滚）/
 *   空格或中键平移 / 滚轮缩放 / Ctrl+Z·Y / Delete / Tab 吸附开关。
 */

import { createCanvasBackend } from './l3-backend/canvas.js'
import { createStore } from './l5-store/index.js'
import { withRegionSettle } from './l5-commands/region-settle.js'
import { createToolManager } from './l4-tools/index.js'
import { createSelectTool } from './l4-tools/select.js'
import { createPenTool } from './l4-tools/pen.js'
import { createRegionTool } from './l4-tools/region.js'
import { selectionDecorations } from './l4-tools/assumed-decorate.js'
import { deleteFeaturesCommand, moveFeaturesCommand, moveNodesCommand, moveSegmentsCommand } from './l5-commands/common.js'
import { commitDraftCommand } from './l5-commands/road-draft.js'
import { mergeRoadsCommand, reverseRoadCommand, simplifyBlockedReason, simplifyRoadCommand, splitAtSegmentsCommand } from './l5-commands/road.js'
import { deleteNodeCommand, insertPointCommand, setNodeHandlesCommand, setNodeTypeCommand } from './l5-commands/road-nodes.js'
import {
  booleanRegionCommand,
  createRegionCommand,
  insertRegionPointCommand,
  removeRegionPointsCommand,
  setRegionNodeHandlesCommand,
  setRegionNodeTypeCommand,
} from './l5-commands/region.js'
import { deleteEntriesCommand } from './l5-commands/road-delete.js'
import { dropJunctionMemberCommand } from './l5-commands/junction.js'
import {
  dematerializeAllCommand,
  dematerializeCommand,
  materializeAllCommand,
  materializeCommand,
} from './l5-commands/virtual.js'
import { createBus } from './l6-ui/bus.js'
import { createShell } from './l6-ui/shell.js'
import { createRail } from './l6-ui/rail.js'
import { createOptionsbar } from './l6-ui/optionsbar.js'
import { createDock } from './l6-ui/dock.js'
import { TOOL_LABEL } from './l6-ui/commands.js'
import { createStatusbar } from './l6-ui/statusbar.js'
import { createMenu } from './l6-ui/menu.js'
import { attachInputs } from './l6-ui/input.js'
import { createEmptyProject, migrate, projectStats, validate } from './l0-model/schema.js'
import { buildFakeScene, projectBounds, BASE_SCALE } from './l2-scene/fake-build.js'
import { clamp } from './l0-geom/vector.js'
import { zoomBy } from './l0-geom/view.js'
import { isDebug, log, setDebug, warn } from './debug.js'
import { logSnapshot } from './debug-log.js'
import { createDebugPanel, eventLines } from './l6-ui/debug-panel.js'
import { addressOf, debugDecorations, regionDebugLines, regionDebugSnapshot, segmentLevels } from './l4-tools/debug-decorate.js'

const DEFAULT_FIXTURE = '004-roundabout'
/** 手写样本目录，其次生成样本目录（road-lab / 006–008） */
const FIXTURE_DIRS = ['../tests/fixtures/', '../tests/fixtures/generated/']
const MIN_SCALE = 5
const MAX_SCALE = 1000
/** 合法化提示的存活时间（ms）：一句话，过一会儿自己消失（不弹模态） */
const FLASH_MS = 6000

const app = document.getElementById('app')
if (!app) throw new Error('[neo] #app 不存在，index.html 结构被改坏了')
app.dataset.ready = '1'

/* ── ① 载入存档 ─────────────────────────────────────────── */

/**
 * 先找手写样本，再找生成样本（006–008 / road-lab 都在 generated/ 下）。
 * 注意：dev server 的 SPA 回退会把不存在的 `.json` 也返回成 index.html（200），
 * 所以**每次都要真的解析 + validate**，不能只看 res.ok（否则第一个 404 会把整个搜索打断）。
 */
async function loadFixture(id) {
  const tried = []
  for (const dir of FIXTURE_DIRS) {
    const url = new URL(`${dir}${id}.json`, import.meta.url)
    try {
      const res = await fetch(url)
      if (!res.ok) {
        tried.push(`${url.pathname} → ${res.status}`)
        continue
      }
      const raw = await res.json()
      if (!validate(raw)) {
        tried.push(`${url.pathname} → 不是存档结构`)
        continue
      }
      return { project: migrate(raw), url }
    } catch (err) {
      tried.push(`${url.pathname} → ${err.message}`)
    }
  }
  throw new Error(`找不到样本 ${id}（试过：${tried.join(' / ')}）`)
}

/* ── ③ 视图（TODO 波次 1：搬到 l0-geom/view.js，Camera.focusBounds 的数学别重写）── */

function fitView(project, width, height, dpr) {
  const pad = 48
  const b = projectBounds(project)
  if (!b) {
    return { scale: 200, baseX: 0, baseY: 0, offsetX: width / 2, offsetY: height / 2, width, height, dpr }
  }
  const bw = Math.max(1e-6, b.maxX - b.minX)
  const bh = Math.max(1e-6, b.maxY - b.minY)
  const scale = clamp(Math.min((width - pad * 2) / bw, (height - pad * 2) / bh), MIN_SCALE, MAX_SCALE)
  return {
    scale,
    baseX: (b.minX + b.maxX) / 2,
    baseY: (b.minY + b.maxY) / 2,
    offsetX: width / 2,
    offsetY: height / 2,
    width,
    height,
    dpr,
  }
}

function makeHud(mount) {
  if (!isDebug()) return null
  const el = document.createElement('div')
  el.id = 'neo-hud'
  el.className = 'neo-hud'
  ;(mount ?? document.body).appendChild(el)
  return el
}

function safeStorage() {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

/* ── 装配 ───────────────────────────────────────────────── */

async function main() {
  const params = new URLSearchParams(location.search)
  const fixtureId = params.get('fixture') || DEFAULT_FIXTURE

  let project
  let loadNote = null
  try {
    const loaded = await loadFixture(fixtureId)
    project = loaded.project
    loadNote = loaded.url.pathname
    log('main', `样本来自 ${loadNote}`)
  } catch (err) {
    // 失败不藏在控制台里（规则 4）：HUD 上也要看得见
    loadNote = `! ${fixtureId} 载入失败：${err.message}`
    warn('main', `样本 ${fixtureId} 载入失败，改用空地图：`, err.message)
    project = migrate(createEmptyProject({ name: `空地图（${fixtureId} 缺失）` }))
  }
  log('main', 'loaded', projectStats(project))

  const shell = createShell({ mount: app })

  const canvas = document.createElement('canvas')
  canvas.id = 'map'
  shell.regions.canvas.appendChild(canvas)

  const dpr = Math.min(3, Math.max(1, window.devicePixelRatio || 1))

  // 调试用视图覆盖（规则 4：要能按缩放级别看；第 8 章 I 区要求 4 个缩放级别都正确）
  //   ?scale=400      固定 px/km
  //   ?at=8.7,8.5     把这个世界点放到屏幕中央
  const scaleParam = Number(params.get('scale'))
  const overrideScale = scaleParam > 0 ? clamp(scaleParam, MIN_SCALE, MAX_SCALE) : null
  const atParam = (params.get('at') || '').split(',').map(Number)
  const overrideAt = atParam.length === 2 && atParam.every(Number.isFinite) ? atParam : null

  function buildView() {
    const v = fitView(project, shell.regions.canvas.clientWidth || innerWidth, shell.regions.canvas.clientHeight || innerHeight, dpr)
    if (overrideScale) v.scale = overrideScale
    if (overrideAt) {
      v.baseX = overrideAt[0]
      v.baseY = overrideAt[1]
    }
    return v
  }

  let view = buildView()
  const paper = getComputedStyle(document.documentElement).getPropertyValue('--c-paper').trim() || null
  const backend = createCanvasBackend({ canvas, dpr, background: paper })
  const hud = makeHud(shell.regions.canvas)
  let panel = createDebugPanel({ inline: true })

  /* ── E-3：状态中心 + 工具 + UI ───────────────────────── */

  /**
   * E-5 组 2：合法化挂在**装配层**（D48 拍板 1 / D49）。
   * 会改环几何的提交（草稿收尾 / 拖角 / 拖边 / 拖手柄 / 删点 / 插点 / 点型 / 布尔）
   * 全都要经过 store 的 `dispatch` / `commitTransaction`，在这里拦一次就覆盖全部；
   * 逐个工具挂必然漏。非法形状被拆成合法块，状态栏说一句（`Ctrl+Z` 先回麻花）。
   */
  let flash = null
  const store = withRegionSettle(createStore({ project, storage: safeStorage() }), {
    onNotice: (text) => {
      flash = { text, until: Date.now() + FLASH_MS }
      requestRedraw()
    },
  })
  project = store.getState().project

  const bus = createBus()
  const tools = createToolManager()
  const menu = createMenu({ mount: app })
  let lastScene = null
  /** rAF 合并：一次事件循环里多次 requestRedraw 只画一帧 */
  let raf = 0

  /** 右键菜单：工具给屏幕坐标（画布内），这里换成 client 坐标 */
  function requestMenu({ screen, items }) {
    const rect = canvas.getBoundingClientRect()
    menu.open({ clientX: rect.left + screen.x, clientY: rect.top + screen.y, items })
  }

  const selectTool = createSelectTool({
    ctx: store,
    commands: {
      moveFeatures: moveFeaturesCommand,
      moveNodes: moveNodesCommand,
      moveSegments: moveSegmentsCommand,
      deleteFeatures: deleteFeaturesCommand,
      deleteEntries: deleteEntriesCommand,
      mergeRoads: mergeRoadsCommand,
      reverseRoad: reverseRoadCommand,
      simplifyRoad: simplifyRoadCommand,
      simplifyBlockedReason,
      splitSegments: splitAtSegmentsCommand,
      insertPoint: insertPointCommand,
      deleteNode: deleteNodeCommand,
      setHandles: setNodeHandlesCommand,
      setNodeType: setNodeTypeCommand,
      detachJunction: dropJunctionMemberCommand,
      materialize: materializeCommand,
      materializeAll: materializeAllCommand,
      dematerialize: dematerializeCommand,
      dematerializeAll: dematerializeAllCommand,
      // E-5：地块子级的删点 / 删边（同一个原语）
      removeRegionPoints: removeRegionPointsCommand,
      // E-5 收尾：node-edit 的地块分支（插点 / 拖手柄 / 切点型）
      insertRegionPoint: insertRegionPointCommand,
      setRegionHandles: setRegionNodeHandlesCommand,
      setRegionNodeType: setRegionNodeTypeCommand,
    },
    getView: () => view,
    getScene: () => lastScene,
    onOverlayChange: () => requestRedraw(),
    onRequestMenu: requestMenu,
  })

  const penTool = createPenTool({
    ctx: store,
    commands: { commitDraft: commitDraftCommand },
    getView: () => view,
    getScene: () => lastScene,
    onOverlayChange: () => requestRedraw(),
  })

  const regionTool = createRegionTool({
    ctx: store,
    commands: { createRegion: createRegionCommand, booleanRegion: booleanRegionCommand },
    getView: () => view,
    onOverlayChange: () => requestRedraw(),
  })

  tools.register(selectTool)
  tools.register(penTool)
  tools.register(regionTool)
  tools.activate('select')

  const rail = createRail({ mount: shell.regions.rail, bus })
  const optionsbar = createOptionsbar({ mount: shell.regions.options, bus })
  const dock = createDock({ mount: shell.regions.dock })
  const statusbar = createStatusbar({ mount: shell.regions.status })
  dock.setDebug(panel ? panel.element : null)

  function draw() {
    const state = store.getState()
    const status = tools.status()
    project = state.project
    const scene = buildFakeScene(project, view)
    scene.decorations = [
      ...selectionDecorations(project, state.selection, view),
      ...tools.overlay(),
      ...debugDecorations(project, view, { selection: state.selection, status }),
    ]
    const stats = backend.render(scene)
    if (hud) {
      hud.textContent =
        `fixture ${fixtureId}\n` +
        `${loadNote}\n` +
        `items ${stats.items}  draw ${stats.drawCalls}\n` +
        `frame ${stats.ms} ms  fps ${stats.fps}\n` +
        `scale ${Math.round(view.scale)} px/km (${Math.round((view.scale / BASE_SCALE) * 100)}%)\n` +
        `snap ${state.snap === false ? 'OFF' : 'ON'}  ${tools.activeId}`
    }
    if (panel) panel.update(panelData(state, status, stats))
    log('main', 'frame', stats)
    return scene
  }

  /** 调试面板的取数：全部是"能抄进 issue 的数字" */
  function panelData(state, status, stats) {
    const head = [
      `${tools.activeId}  snap ${state.snap === false ? 'OFF' : 'ON'}  ${Math.round(view.scale)} px/km`,
      `view ${Math.round(view.width)}×${Math.round(view.height)}  base ${view.baseX.toFixed(2)},${view.baseY.toFixed(2)}`,
      `items ${stats.items} draw ${stats.drawCalls} ${Math.round(stats.ms)}ms`,
    ]
    // 屏幕坐标点只认 `cursorScreen`（`cursor` 在 select 里是屏幕点、在别的工具里可能是 CSS 值，别混用）
    const cursor = status?.cursorScreen ?? null
    if (cursor) {
      const world = { x: (cursor.x - view.offsetX) / view.scale + view.baseX, y: (cursor.y - view.offsetY) / view.scale + view.baseY }
      head.push(`cursor ${Math.round(cursor.x)},${Math.round(cursor.y)} → ${world.x.toFixed(4)},${world.y.toFixed(4)}`)
    }
    const selection = []
    selection.push(`${state.selection.level} × ${state.selection.entries.length}`)
    for (const entry of state.selection.entries.slice(0, 8)) selection.push(`  ${addressOf(entry)}`)
    const hover = []
    if (status?.hit?.entry) {
      hover.push(`${addressOf(status.hit.entry)}  type=${status.hit.type ?? '?'}  d=${Number(status.hit.dist ?? 0).toFixed(1)}px`)
    } else {
      hover.push('(无命中)')
    }
    const snap = []
    if (status?.snap) {
      const t = status.snap
      snap.push(
        `${t.type} ${t.road ?? ''}${t.node !== undefined ? `#n${t.node}` : ''}${t.segment !== undefined ? `@s${t.segment}` : ''}` +
          `${Number.isFinite(t.t) ? ` t=${t.t.toFixed(3)}` : ''} d=${Number(t.dist ?? 0).toFixed(1)}px`,
      )
    } else {
      snap.push('(无)')
    }
    const drag = []
    drag.push(`gesture ${status?.gesture ?? 'idle'}`)
    if (status?.draft) {
      drag.push(`draft ${status.draft.nodes}点${status.draft.closed ? ' 闭合' : ''}${status.draft.locked ? ' 锁定' : ''}`)
    }
    if (status?.circle) {
      drag.push(`circle r=${status.circle.radius.toFixed(3)}km sweep=${Math.round(status.circle.sweepDeg)}°${status.circle.locked ? ' 锁' : ''}`)
    }
    // 拖动中：点坐标 / 吸附坐标 / 偏差（用户要"两个坐标都写出来"）
    if (status?.snapFrom && status?.snap) {
      drag.push(
        `snap P=${status.snapFrom.x.toFixed(4)},${status.snapFrom.y.toFixed(4)}` +
          ` → S=${status.snap.x.toFixed(4)},${status.snap.y.toFixed(4)} d=${Number(status.snap.dist ?? 0).toFixed(1)}px`,
      )
    }
    const roads = []
    const all = state.project.roads ?? []
    roads.push(
      `roads ${all.length}  regions ${(state.project.regions ?? []).length}  junctions ${(state.project.junctions ?? []).length}  pins ${(state.project.pins ?? []).length}`,
    )
    for (const road of all.slice(0, 12)) {
      const n = Math.round((road.points?.length ?? 0) / 7)
      const levels = segmentLevels(road)
      const uniform = levels.every((level) => level === levels[0])
      roads.push(
        `${road.id} L${road.level ?? 0} ${n}n${road.closed ? ' 环' : ''}${road.locked ? ' 锁' : ''}` +
          `${uniform ? '' : ` segLv[${levels.join(',')}]`}`,
      )
    }
    const regions = regionDebugLines(state.project.regions)
    const refs = []
    for (const [i, junction] of (state.project.junctions ?? []).entries()) {
      refs.push(
        `J${i + 1} ${(junction.members ?? []).map((m) => `${m.road}#n${m.node}`).join(' + ')}` +
          `${(junction.inserted ?? []).length ? `  ins[${(junction.inserted ?? []).map((x) => `${x.road}#n${x.node} t=${Number(x.t).toFixed(3)}`).join(';')}]` : ''}`,
      )
    }
    for (const [i, pin] of (state.project.pins ?? []).entries()) {
      refs.push(`P${i + 1} ${pin.road}#n${pin.node} t=${Number(pin.t).toFixed(3)}`)
    }
    return { head, selection, hover, snap, drag, draft: [], roads, regions, refs, events: eventLines(logSnapshot()) }
  }

  /** 调试开关（工具列「调试」/ F2 / ?debug=1 三条路都走这里）：开关后立刻生效，不用刷新 */
  function toggleDebug() {
    const next = !isDebug()
    setDebug(next)
    if (panel) {
      panel.element.remove()
      panel = null
    }
    if (next) panel = createDebugPanel({ inline: true })
    dock.setDebug(panel ? panel.element : null)
    requestRedraw()
    refreshUi()
    return next
  }

  function refreshUi() {
    const state = store.getState()
    const scale = Math.round((view.scale / BASE_SCALE) * 100)
    const toolStatus = { ...tools.status(), toolId: tools.activeId, debug: isDebug() }
    // 合法化提示（E-5 组 2）：一句话 + 6 s 自动消失；不覆盖工具自己的 hint
    if (flash && Date.now() > flash.until) flash = null
    rail.update(state, toolStatus)
    optionsbar.update({
      toolId: tools.activeId,
      state,
      scale,
      params: { 'region-type': toolStatus.region?.type ?? 'land' },
    })
    statusbar.update(state, toolStatus, flash?.text ?? '')
    shell.setDoc({ name: state.project?.name || '未命名作品', scale })
    const selection = state.selection
    dock.update({
      properties: [
        ['工具', TOOL_LABEL[tools.activeId] ?? tools.activeId],
        ['选择', selection.level === 'sub' ? `子级 ${selection.entries.length}` : `${selection.entries.length} 个要素`],
        ['吸附', state.snap === false ? '关' : '开'],
      ],
      structure: [
        ['道路', (state.project.roads ?? []).length],
        ['地块', (state.project.regions ?? []).length],
        ['路口', (state.project.junctions ?? []).length],
        ['插入点', (state.project.pins ?? []).length],
      ],
    })
  }

  function requestRedraw() {
    if (raf) return
    raf = requestAnimationFrame(() => {
      raf = 0
      lastScene = draw()
      refreshUi()
    })
  }

  lastScene = draw()
  refreshUi()

  store.subscribe(() => {
    project = store.getState().project
    requestRedraw()
  })

  /* ── 工具栏动作（只发 action，执行在装配层）────────────── */

  bus.on('action', ({ action, value } = {}) => {
    if (action === 'select') {
      tools.activate('select')
      requestRedraw()
      return
    }
    if (action === 'pen') {
      tools.activate('pen')
      requestRedraw()
      return
    }
    if (action === 'region') {
      tools.activate('region')
      requestRedraw()
      return
    }
    if (action === 'region-type') {
      regionTool.setPaintType(value)
      requestRedraw()
      return
    }
    if (action === 'undo') {
      store.undo()
      return
    }
    if (action === 'redo') {
      store.redo()
      return
    }
    if (action === 'toggle-snap') {
      store.toggleSnap()
      return
    }
    if (action === 'zoom-in' || action === 'zoom-out') {
      const anchor = { x: view.width / 2, y: view.height / 2 }
      view = zoomBy(view, action === 'zoom-in' ? 1.25 : 1 / 1.25, anchor)
      requestRedraw()
      return
    }
    if (action === 'fit') {
      view = fitView(project, shell.regions.canvas.clientWidth || innerWidth, shell.regions.canvas.clientHeight || innerHeight, dpr)
      requestRedraw()
      return
    }
    if (action === 'debug') {
      toggleDebug()
    }
  })

  /* ── 输入接线（指针 / 键盘 / 空格平移）────────────────── */

  const inputs = attachInputs({
    canvas,
    getView: () => view,
    setView: (next) => {
      view = next
    },
    tools,
    requestRedraw,
  })

  // 调试开关的键盘入口（F2）：与工具栏按钮、?debug=1 等价
  window.addEventListener('keydown', (event) => {
    if (event.key === 'F2') {
      event.preventDefault()
      toggleDebug()
    }
  })

  // 滚轮缩放：以光标为锚点（第 6.1 节）
  canvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault()
      const anchor = { x: e.offsetX, y: e.offsetY }
      const next = clamp(view.scale * Math.exp(-e.deltaY * 0.0015), MIN_SCALE, MAX_SCALE)
      if (next === view.scale) return
      const wx = (anchor.x - view.offsetX) / view.scale + view.baseX
      const wy = (anchor.y - view.offsetY) / view.scale + view.baseY
      view.offsetX = anchor.x - (wx - view.baseX) * next
      view.offsetY = anchor.y - (wy - view.baseY) * next
      view.scale = next
      requestRedraw()
    },
    { passive: false },
  )

  // 画布槽位尺寸变化（窗口缩放、右栏收放、面板折叠）：保留当前缩放与中心
  function syncCanvasSize() {
    const w = shell.regions.canvas.clientWidth || innerWidth
    const h = shell.regions.canvas.clientHeight || innerHeight
    if (w === view.width && h === view.height) return
    const cx = (view.width / 2 - view.offsetX) / view.scale + view.baseX
    const cy = (view.height / 2 - view.offsetY) / view.scale + view.baseY
    view = {
      ...view,
      width: w,
      height: h,
      offsetX: w / 2 - (cx - view.baseX) * view.scale,
      offsetY: h / 2 - (cy - view.baseY) * view.scale,
    }
    requestRedraw()
  }

  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(syncCanvasSize).observe(shell.regions.canvas)
  } else {
    addEventListener('resize', syncCanvasSize)
  }

  // 调试入口：控制台能拿到全部中间产物（规则 4：Scene 可导出检查）
  window.__neo = {
    get project() {
      return store.getState().project
    },
    store,
    tools,
    inputs,
    menu,
    backend,
    getView: () => view,
    getScene: () => lastScene,
    stats: () => backend.stats(),
    projectStats: () => projectStats(store.getState().project),
    /** 一键导出当前调试快照（复制粘贴给 issue / 报告） */
    debug: () => ({
      view: { ...view },
      snap: store.getState().snap,
      tool: tools.activeId,
      status: tools.status(),
      selection: store.getState().selection,
      roads: (store.getState().project.roads ?? []).map((road) => ({
        id: road.id,
        level: road.level,
        closed: !!road.closed,
        nodes: Math.round((road.points?.length ?? 0) / 7),
        segmentLevels: segmentLevels(road),
        spans: road.spans ?? [],
      })),
      regions: regionDebugSnapshot(store.getState().project.regions),
      /** E-5 组 2：最近几次合法化的可观测数据（拆了几块 / 面积 / 手柄） */
      legalize: store.settle.stats(),
      junctions: store.getState().project.junctions ?? [],
      pins: store.getState().project.pins ?? [],
      events: logSnapshot(),
    }),
  }
}

main().catch((err) => {
  console.error('[neo] 装配失败', err)
  const box = document.createElement('pre')
  box.style.cssText = 'padding:16px;color:#b00020;white-space:pre-wrap'
  box.textContent = `neo 启动失败：\n${err?.stack || err}`
  app.appendChild(box)
})
