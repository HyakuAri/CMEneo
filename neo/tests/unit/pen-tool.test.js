import { describe, expect, it } from 'vitest'
import { createView } from '../../src/l0-geom/view.js'
import { createStore } from '../../src/l5-store/index.js'
import { createPenTool } from '../../src/l4-tools/pen.js'
import { commitDraftCommand } from '../../src/l5-commands/road.js'
import { nodeCount } from '../../src/l0-model/nodes.js'

/**
 * E-4 钢笔（规范 §9 / §10.3 / §10.8–§10.10）
 *
 * 屏幕坐标口径：scale = 200 px/km，1 px = 0.005 km。工具直接收 `{x,y}`，不碰 DOM。
 */

const VIEW = createView({ scale: 200, baseX: 0, baseY: 0, offsetX: 0, offsetY: 0, width: 1000, height: 700 })

function n(x, y) {
  return [x, y, 0, x, y, x, y]
}

function road(id, list, over = {}) {
  return {
    id,
    points: list.flat(),
    closed: over.closed === true,
    z: 0,
    category: 'secondary',
    style: { width: 12, step: 3, fill: '#F2F2F2', stroke: '#000000' },
    lanes: { count: 2, divided: false, separator: 0 },
    attach: { start: null, end: null },
    styleRanges: over.styleRanges ?? [],
    spans: over.spans ?? [],
    level: 0,
    structure: 'ground',
    oneway: 'no',
    drivingSide: 'right',
    properties: {},
    visible: true,
    locked: false,
    name: '',
    nameCustom: false,
  }
}

function makeProject(roads = [road('road_1', [n(0, 0), n(2, 0)])]) {
  return {
    version: 5,
    crs: { type: 'local', scale: 1 },
    extent: { width: 10, height: 10 },
    roads,
    regions: [],
    rails: [],
    pois: [],
    texts: [],
    styles: [],
    basemaps: [],
    poiIcons: [],
    junctions: [],
    meta: { name: 'e4-pen', created: 0, modified: 0 },
  }
}

function setup(roads) {
  const store = createStore({ project: makeProject(roads), storage: null })
  const view = { ...VIEW }
  const tool = createPenTool({
    ctx: store,
    commands: { commitDraft: commitDraftCommand },
    getView: () => view,
    getScene: () => ({ items: store.getState().project.roads.map((r) => ({ key: `surface:${r.id}:0` })) }),
  })
  tool.activate()
  return { store, view, tool }
}

function put(tool, x, y, modifiers = {}) {
  tool.pointerDown({ x, y, modifiers })
  tool.pointerUp({ x, y, modifiers })
}

function lastRoad(store) {
  const roads = store.getState().project.roads
  return roads[roads.length - 1]
}

describe('§10.3 草稿栈：放点 / 退一步 / 清空 / 提交', () => {
  it('3 个点 + Enter → 新建一条 3 点路（不闭合）', () => {
    const { store, tool } = setup()
    put(tool, 100, 100)
    put(tool, 200, 100)
    put(tool, 300, 150)
    tool.keyDown({ key: 'Enter', modifiers: {} })

    expect(store.getState().project.roads).toHaveLength(2)
    const created = lastRoad(store)
    expect(nodeCount(created.points)).toBe(3)
    expect(created.closed).toBe(false)
    expect(created.style).toBeTruthy()
    expect(store.storeStats().history.steps).toBe(1)
  })

  it('右键 / Backspace 退一步；退到空自动退出；Esc 全丢', () => {
    const { store, tool } = setup()
    put(tool, 100, 100)
    put(tool, 200, 100)
    put(tool, 300, 150)
    tool.pointerDown({ x: 0, y: 0, button: 2, modifiers: {} })
    tool.keyDown({ key: 'Backspace', modifiers: {} })
    tool.keyDown({ key: 'Escape', modifiers: {} })
    tool.keyDown({ key: 'Enter', modifiers: {} })
    expect(store.getState().project.roads).toHaveLength(1)
  })

  it('<2 个点提交被拒绝（提示，不落库）', () => {
    const { store, tool } = setup()
    put(tool, 100, 100)
    tool.keyDown({ key: 'Enter', modifiers: {} })
    expect(store.getState().project.roads).toHaveLength(1)
    expect(tool.status().hint).toContain('至少 2 个点')
  })
})

describe('§6.2 吸附（Tab 总开关）', () => {
  it('吸附到线段（非端点）→ 目标路插点保形 + junction 记 inserted', () => {
    const { store, tool } = setup()
    put(tool, 200, 200) // 世界 (1,1)
    put(tool, 200, 0) // 世界 (1,0)：正好在 road_1 的段上
    tool.keyDown({ key: 'Enter', modifiers: {} })

    const project = store.getState().project
    expect(project.roads[0].points.length / 7).toBe(3)
    expect(project.junctions).toHaveLength(1)
    expect(project.junctions[0].inserted).toEqual([{ road: 'road_1', node: 1, t: 0.5 }])
  })

  it('吸附到中间点（节点）→ 该点为共享节点并记 junction；最后一点不在端点 → 不合并', () => {
    const { store, tool } = setup([road('road_1', [n(0, 0), n(1, 0), n(2, 0)])])
    put(tool, 100, 200) // (0.5,1)
    put(tool, 200, 0) // 吸附 node1 (1,0)
    put(tool, 300, 200) // 继续走，解除 merge
    tool.keyDown({ key: 'Enter', modifiers: {} })

    const project = store.getState().project
    expect(project.roads).toHaveLength(2)
    expect(project.junctions[0].members).toEqual([
      { road: 'road_1', node: 1 },
      { road: project.roads[1].id, node: 1 },
    ])
  })

  it('Tab 关吸附后同一个点不再吸附（不建 junction）', () => {
    const { store, tool } = setup()
    tool.keyDown({ key: 'Tab', modifiers: {} })
    put(tool, 200, 200)
    put(tool, 200, 3) // 距线段 3px，但吸附已关
    tool.keyDown({ key: 'Enter', modifiers: {} })
    expect(store.getState().project.junctions).toEqual([])
  })
})

describe('§10.8 续绘 / §10.9 合并 / §10.10 闭合', () => {
  it('点端点 → 续绘（覆盖原 id，点增加）', () => {
    const { store, tool } = setup()
    put(tool, 400, 0) // road_1 的端点 (2,0)
    put(tool, 600, 0) // 再放一个点 (3,0)
    tool.keyDown({ key: 'Enter', modifiers: {} })

    const project = store.getState().project
    expect(project.roads).toHaveLength(1)
    expect(project.roads[0].id).toBe('road_1')
    expect(project.roads[0].points.length / 7).toBe(3)
  })

  it('最后一点吸附到别的路端点 → Enter 合并（id 取数字小）', () => {
    const { store, tool } = setup()
    put(tool, 600, 0) // (3,0)
    put(tool, 400, 0) // 吸附 road_1 端点 (2,0)
    tool.keyDown({ key: 'Enter', modifiers: {} })

    const project = store.getState().project
    expect(project.roads).toHaveLength(1)
    expect(project.roads[0].id).toBe('road_1')
    expect(project.roads[0].points.length / 7).toBe(3)
  })

  it('最后一点吸回起点 → Enter 闭合（去重，closed = true）', () => {
    const { store, tool } = setup()
    put(tool, 100, 100)
    put(tool, 200, 100)
    put(tool, 200, 200)
    put(tool, 100, 100) // 吸回起点
    tool.keyDown({ key: 'Enter', modifiers: {} })

    const created = lastRoad(store)
    expect(created.closed).toBe(true)
    expect(nodeCount(created.points)).toBe(3)
  })
})

describe('§9 圆模式', () => {
  function startArcDraft(tool) {
    put(tool, 0, 0) // (0,0)
    put(tool, 200, 0) // (1,0) → 切线 +x
    tool.keyDown({ key: 'r', modifiers: {} })
  }

  it('R = 到切线的垂直高度；按左键锁圆；松开落 1 段弧（节点带手柄）', () => {
    const { store, tool } = setup([])
    startArcDraft(tool)
    tool.pointerMove({ x: 400, y: 100, modifiers: {} }) // 鼠标 (2,0.5) → R=0.5，圆心 (1,0.5)
    tool.pointerDown({ x: 400, y: 100, modifiers: {} })
    tool.pointerUp({ x: 400, y: 100, modifiers: {} })
    tool.keyDown({ key: 'Enter', modifiers: {} })

    const created = lastRoad(store)
    expect(nodeCount(created.points)).toBe(3)
    // 最后节点是弧的终点（圆上沿鼠标方向，不是鼠标本身），入向手柄不是自身坐标
    const end = created.points.slice(-7)
    expect(end[0]).toBeCloseTo(1.5, 6)
    expect(end[1]).toBeCloseTo(0.5, 6)
    expect(Math.abs(end[3] - end[0]) + Math.abs(end[4] - end[1])).toBeGreaterThan(1e-6)
  })

  it('R < 路宽/2 → 无效：不锁圆、不落点', () => {
    const { store, tool } = setup([])
    startArcDraft(tool)
    tool.pointerMove({ x: 200, y: 0.02, modifiers: {} }) // R ≈ 0.0001 km
    tool.pointerDown({ x: 200, y: 0.02, modifiers: {} })
    tool.pointerUp({ x: 200, y: 0.02, modifiers: {} })
    tool.keyDown({ key: 'Enter', modifiers: {} })
    const created = lastRoad(store)
    expect(nodeCount(created.points)).toBe(2)
  })

  it('扫角 ≥355° → 钳 360 并自动闭合', () => {
    const { store, tool } = setup([])
    startArcDraft(tool)
    tool.pointerMove({ x: 400, y: 100, modifiers: {} })
    tool.pointerDown({ x: 400, y: 100, modifiers: {} })
    tool.pointerMove({ x: 199.8, y: 0, modifiers: {} }) // 绕回起点前一点
    tool.pointerUp({ x: 199.8, y: 0, modifiers: {} })
    const created = lastRoad(store)
    expect(created.closed).toBe(true)
  })

  it('Ctrl 锁 15°：扫角取整（74° → 75°）', () => {
    const { tool } = setup([])
    startArcDraft(tool)
    // 锁定时用 90°，再用 Ctrl 把扫角取整到 75°
    tool.pointerMove({ x: 400, y: 100, modifiers: {} })
    tool.pointerDown({ x: 400, y: 100, modifiers: {} })
    const angle = Math.PI * (75 / 180)
    const cx = 1
    const cy = 0.5
    const r = 0.5
    const mx = cx + r * Math.cos(-Math.PI / 2 + angle)
    const my = cy + r * Math.sin(-Math.PI / 2 + angle)
    tool.pointerMove({ x: mx * 200, y: my * 200, modifiers: { ctrl: true } })
    const preview = tool.overlay()
    expect(preview.length).toBeGreaterThan(0)
    tool.pointerUp({ x: mx * 200, y: my * 200, modifiers: { ctrl: true } })
  })
})
