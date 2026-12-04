/**
 * neo · 调试装饰（`?debug=1`）：把"哪条路、第几段、第几个点、吸到了谁"直接画在画布上
 *
 * 为什么单独一层：状态栏只能给一句话；验收到"吸错点 / 删错点 / 15° 不直"这种级别，
 * 必须能看见**编号与坐标**，否则只能猜。这里只消费 `Project` + `View` + `status`，
 * 产出普通 DrawItem（text / polygon），跟场景一起画，不依赖 DOM。
 *
 * 显示内容（面板里有对应的数字）：
 * - 每条路：`road_1 L0 4n 环`（id / level / 节点数 / 是否闭合）
 * - 每个节点：`#i`（选中绿、悬停橙、其余暗红）+ 小圆点
 * - 每个线段：`s{i}`（有 spans 时带 `L{level}`；选中绿）
 * - junction：`J{i}` 环；pin：`P{i}`
 * - 悬停命中：光标旁 `road_1#n2 d=3.1px`
 * - 吸附目标：目标处 `SNAP node road_1#n3 d=4.2`
 */

import { isDebug } from '../debug.js'
import { getNode, nodeCount } from '../l0-model/nodes.js'
import { screenToWorld } from '../l0-geom/view.js'
import { rangesPerSegment } from '../l5-commands/ranges.js'
import { addressOf } from '../debug-log.js'

export { addressOf }

const ROAD_COLOR = '#7B3FA0'
const NODE_COLOR = '#B03A2E'
const SEG_COLOR = '#1F618D'
const SEL_COLOR = '#0B7A44'
const HOVER_COLOR = '#D35400'
const JUNCTION_COLOR = '#C2185B'
const PIN_COLOR = '#00838F'
const MONO = 'ui-monospace, Consolas, monospace'

function textItem(key, x, y, label, color, size = 10, align = 'center') {
  return {
    key,
    kind: 'text',
    z: [3e6, 0, 0, 0, 0],
    text: label,
    geometry: { type: 'polyline', points: [x, y, 0, x, y, x, y] },
    style: { fill: color, stroke: '#FFFFFF', width: 2.4, fontSize: size, fontFamily: MONO, opacity: 1, textAlign: align },
  }
}

function circleItem(key, x, y, radius, fill, stroke, width = 1.2) {
  const points = []
  const segments = 14
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2
    const px = x + Math.cos(a) * radius
    const py = y + Math.sin(a) * radius
    points.push(px, py, 0, px, py, px, py)
  }
  return { key, kind: 'area', z: [3e6, 0, 0, 0, 0], geometry: { type: 'polygon', points, closed: true }, style: { fill, stroke, width, opacity: 1 } }
}

function inView(view, x, y, pad = 60) {
  const sx = (x - view.baseX) * view.scale + view.offsetX
  const sy = (y - view.baseY) * view.scale + view.offsetY
  return sx >= -pad && sx <= view.width + pad && sy >= -pad && sy <= view.height + pad
}

/** 每条段的 level（没有 spans 时全是 road.level） */
export function segmentLevels(road) {
  const n = Math.round((road?.points?.length ?? 0) / 7)
  const closed = !!road?.closed
  const segCount = Math.max(0, closed ? n : n - 1)
  const per = rangesPerSegment(road?.spans ?? [], segCount)
  return Array.from({ length: segCount }, (_, s) =>
    per[s] && Number.isFinite(per[s].level) ? per[s].level : (road?.level ?? 0),
  )
}

/**
 * @param {object} project @param {object} view
 * @param {{selection?:object, status?:object}} ctx
 * @returns {object[]}
 */
export function debugDecorations(project, view, ctx = {}) {
  if (!isDebug() || !(view?.scale > 0)) return []
  const out = []
  const scale = view.scale
  const status = ctx.status ?? {}
  const hoverEntry = status?.hit?.entry ?? null
  const hoverAddress = hoverEntry ? addressOf(hoverEntry) : ''
  const selected = new Set((ctx.selection?.entries ?? []).map(addressOf))

  const roads = (project?.roads ?? []).filter((road) => {
    if (!road || !Array.isArray(road.points)) return false
    if (road.visible === false) return false
    const n = nodeCount(road.points)
    for (let i = 0; i < n; i += 1) {
      const node = getNode(road.points, i)
      if (node && inView(view, node.x, node.y)) return true
    }
    return false
  })

  const only = roads.length > 24
    ? roads.filter((road) => {
        if (hoverEntry && hoverEntry.id === road.id) return true
        return (ctx.selection?.entries ?? []).some((entry) => entry.id === road.id)
      })
    : roads

  for (const road of only) {
    const n = nodeCount(road.points)
    const closed = !!road.closed
    const levels = segmentLevels(road)
    const uniformLevel = levels.length > 0 && levels.every((level) => level === levels[0])
    const head = getNode(road.points, 0)
    if (head && inView(view, head.x, head.y)) {
      out.push(
        textItem(
          `dbg:road:${road.id}`,
          head.x,
          head.y - 16 / scale,
          `${road.id} L${road.level ?? 0} ${n}n${closed ? ' 环' : ''}${road.locked ? ' 锁' : ''}`,
          ROAD_COLOR,
          11,
        ),
      )
    }
    for (let i = 0; i < n; i++) {
      const node = getNode(road.points, i)
      if (!node || !inView(view, node.x, node.y)) continue
      const key = `road:${road.id}#n${i}`
      const isHover = hoverAddress === key
      const isSel = selected.has(key)
      out.push(
        circleItem(
          `dbg:dot:${road.id}:${i}`,
          node.x,
          node.y,
          3.4 / scale,
          isSel ? SEL_COLOR : isHover ? HOVER_COLOR : '#FFFFFF',
          isSel || isHover ? '#FFFFFF' : NODE_COLOR,
          isSel || isHover ? 2 : 1.2,
        ),
      )
      out.push(
        textItem(
          `dbg:node:${road.id}:${i}`,
          node.x,
          node.y + 11 / scale,
          `#${i}`,
          isSel ? SEL_COLOR : isHover ? HOVER_COLOR : NODE_COLOR,
          10,
        ),
      )
    }
    for (let s = 0; s < levels.length; s++) {
      const a = getNode(road.points, s)
      const b = getNode(road.points, (s + 1) % n)
      if (!a || !b) continue
      const mx = (a.x + b.x) / 2
      const my = (a.y + b.y) / 2
      if (!inView(view, mx, my)) continue
      const key = `road:${road.id}@s${s}`
      const isHover = hoverAddress === key
      const isSel = selected.has(key)
      const label = uniformLevel ? `s${s}` : `s${s} L${levels[s]}`
      out.push(
        textItem(
          `dbg:seg:${road.id}:${s}`,
          mx,
          my - 9 / scale,
          label,
          isSel ? SEL_COLOR : isHover ? HOVER_COLOR : SEG_COLOR,
          10,
        ),
      )
    }
  }

  // junction / pin：同一坐标只标一次
  const junctionSeen = new Set()
  for (const [index, junction] of (project?.junctions ?? []).entries()) {
    for (const member of junction.members ?? []) {
      const road = (project.roads ?? []).find((item) => item.id === member.road)
      const node = road ? getNode(road.points, member.node) : null
      if (!node || !inView(view, node.x, node.y)) continue
      const key = `${node.x.toFixed(6)}:${node.y.toFixed(6)}`
      if (junctionSeen.has(key)) continue
      junctionSeen.add(key)
      out.push(circleItem(`dbg:junction:${index}`, node.x, node.y, 8 / scale, 'none', JUNCTION_COLOR, 2))
      out.push(textItem(`dbg:junction-label:${index}`, node.x, node.y - 13 / scale, `J${index + 1}`, JUNCTION_COLOR, 10))
      break
    }
  }
  for (const [index, pin] of (project?.pins ?? []).entries()) {
    const road = (project.roads ?? []).find((item) => item.id === pin.road)
    const node = road ? getNode(road.points, pin.node) : null
    if (!node || !inView(view, node.x, node.y)) continue
    out.push(textItem(`dbg:pin:${index}`, node.x, node.y + 21 / scale, `P${index + 1}`, PIN_COLOR, 9))
  }

  // 悬停命中：光标旁
  if (hoverEntry && status.cursor) {
    const world = screenToWorld(view, status.cursor.x, status.cursor.y)
    const dist = Number(status.hit?.dist ?? 0)
    out.push(
      textItem('dbg:hover', world.x, world.y - 26 / scale, `${hoverAddress} d=${dist.toFixed(1)}px`, HOVER_COLOR, 11, 'left'),
    )
  }

  // 吸附目标：方框 + 一行字（含距离）
  const snap = status.snap
  if (snap && Number.isFinite(snap.x) && Number.isFinite(snap.y)) {
    const half = 5 / scale
    const corners = [
      [snap.x - half, snap.y - half],
      [snap.x + half, snap.y - half],
      [snap.x + half, snap.y + half],
      [snap.x - half, snap.y + half],
    ]
    const points = []
    for (const [x, y] of corners) points.push(x, y, 0, x, y, x, y)
    out.push({
      key: 'dbg:snap-box',
      kind: 'area',
      z: [3e6, 0, 0, 0, 0],
      geometry: { type: 'polygon', points, closed: true },
      style: { fill: 'none', stroke: '#FF8A00', width: 2, opacity: 1 },
    })
    const target =
      snap.type === 'node'
        ? `${snap.road}#n${snap.node}`
        : snap.type === 'start'
          ? '草稿起点'
          : `${snap.road}@s${snap.segment ?? snap.seg ?? '?'}`
    out.push(
      textItem(
        'dbg:snap-label',
        snap.x,
        snap.y + 20 / scale,
        `SNAP ${snap.type} ${target} d=${Number(snap.dist ?? 0).toFixed(1)}`,
        '#FF8A00',
        10,
      ),
    )
    // 拖动中：**点坐标** 与 **吸附坐标** 两个都写出来 —— 用户要的是"偏差看得见"，不是控制台
    const from = status.snapFrom
    if (from && Number.isFinite(from.x) && Number.isFinite(from.y)) {
      const a = `${from.x.toFixed(4)},${from.y.toFixed(4)}`
      const b = `${snap.x.toFixed(4)},${snap.y.toFixed(4)}`
      const dx = (snap.x - from.x) * scale
      const dy = (snap.y - from.y) * scale
      out.push({
        key: 'dbg:snap-from-line',
        kind: 'casing',
        z: [3e6, 0, 0, 0, 0],
        geometry: {
          type: 'bezier',
          points: [from.x, from.y, 0, from.x, from.y, from.x, from.y, snap.x, snap.y, 0, snap.x, snap.y, snap.x, snap.y],
          closed: false,
        },
        style: { stroke: '#FF8A00', width: 1, opacity: 0.9, dash: [4, 4] },
      })
      out.push(circleItem('dbg:snap-from-dot', from.x, from.y, 3.5 / scale, '#FF8A00', '#FFFFFF', 1.2))
      out.push(textItem('dbg:snap-from', from.x, from.y - 20 / scale, `P (${a})`, '#B35C00', 10, 'left'))
      out.push(textItem('dbg:snap-to', snap.x, snap.y + 34 / scale, `S (${b})  Δ=${Math.hypot(dx, dy).toFixed(1)}px`, '#B35C00', 10, 'left'))
    }
  }

  return out
}
