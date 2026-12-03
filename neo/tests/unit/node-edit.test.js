import { describe, expect, it } from 'vitest'
import { createView } from '../../src/l0-geom/view.js'
import { createStore } from '../../src/l5-store/index.js'
import { createNodeEditTool } from '../../src/l4-tools/node-edit.js'
import { insertPointCommand, deleteNodeCommand, setNodeHandlesCommand, setNodeTypeCommand } from '../../src/l5-commands/road-nodes.js'
import { moveNodesCommand } from '../../src/l5-commands/common.js'
import { splitRoadCommand } from '../../src/l5-commands/road.js'
import { featureEntry, nodeEntry, segmentEntry } from '../../src/l4-hit/selection.js'
import { nodeCount } from '../../src/l0-model/nodes.js'

/**
 * E-4 节点编辑（§6.5 手柄 / §6.6 节点组 / §6.7 右键增删点 / §0.5）
 * scale = 200 px/km。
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
    category: 'primary',
    style: { width: 20, step: 3, fill: '#F2F2F2', stroke: '#000000' },
    lanes: { count: 1, divided: false, separator: 0 },
    attach: { start: null, end: null },
    styleRanges: [],
    spans: [],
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

function makeProject(roads) {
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
    meta: { name: 'e4-node', created: 0, modified: 0 },
  }
}

function setup(roads, selection = null) {
  const store = createStore({ project: makeProject(roads), storage: null })
  const view = { ...VIEW }
  const tool = createNodeEditTool({
    ctx: store,
    commands: {
      insertPoint: insertPointCommand,
      deleteNode: deleteNodeCommand,
      setHandles: setNodeHandlesCommand,
      setNodeType: setNodeTypeCommand,
      moveNodes: moveNodesCommand,
      splitRoad: splitRoadCommand,
    },
    getView: () => view,
    getScene: () => ({ items: store.getState().project.roads.map((r) => ({ key: `surface:${r.id}:0` })) }),
  })
  tool.activate()
  if (selection) store.setSelection(selection)
  return { store, view, tool }
}

const subSel = (...entries) => ({ level: 'sub', entries, active: entries[entries.length - 1] ?? null })

function roadOf(store, id) {
  return store.getState().project.roads.find((item) => item.id === id)
}

describe('§6.5 手柄拖动', () => {
  // 中间节点带真实手柄：出向 (1.4,0.2) → 屏幕 (280,-40)
  const shaped = [
    road('road_1', [
      n(0, 0),
      [1, 0, 0, 0.6, -0.2, 1.4, 0.2],
      n(2, 0),
    ]),
  ]

  it('拖出向手柄 20px：出向跟手，入向按对称反向延长（长度保持）', () => {
    const { store, tool } = setup(shaped, subSel(nodeEntry('road', 'road_1', 1)))
    tool.pointerDown({ x: 280, y: 40, modifiers: {} })
    tool.pointerMove({ x: 300, y: 40, modifiers: {} })
    tool.pointerUp({ x: 300, y: 40, modifiers: {} })

    const pts = roadOf(store, 'road_1').points
    expect(pts[7 + 5]).toBeCloseTo(1.5, 6) // 出向 x = 1.4 + 0.1
    expect(pts[7 + 6]).toBeCloseTo(0.2, 6)
    // 入向反向：node(1,0) - normalize(out-node) * 原长
    const len = Math.hypot(0.5, 0.2)
    const old = Math.hypot(0.4, 0.2)
    expect(pts[7 + 3]).toBeCloseTo(1 - (0.5 / len) * old, 6)
    expect(pts[7 + 4]).toBeCloseTo(0 - (0.2 / len) * old, 6)
    expect(store.storeStats().history.steps).toBe(1)
  })

  it('Alt 只动这一侧（入向不动）', () => {
    const { store, tool } = setup(shaped, subSel(nodeEntry('road', 'road_1', 1)))
    tool.pointerDown({ x: 280, y: 40, modifiers: { alt: true } })
    tool.pointerMove({ x: 300, y: 40, modifiers: { alt: true } })
    tool.pointerUp({ x: 300, y: 40, modifiers: { alt: true } })

    const pts = roadOf(store, 'road_1').points
    expect(pts[7 + 5]).toBeCloseTo(1.5, 6)
    expect(pts[7 + 3]).toBeCloseTo(0.6, 6) // 入向保持
    expect(pts[7 + 4]).toBeCloseTo(-0.2, 6)
  })
})

describe('§6.6 节点拖动 / 共享节点', () => {
  const shared = [road('road_1', [n(0, 0), n(2, 0)]), road('road_2', [n(0, 0), n(0, 2)])]

  it('默认：共享节点组一起走', () => {
    const { store, tool } = setup(shared, subSel(nodeEntry('road', 'road_1', 0)))
    tool.pointerDown({ x: 0, y: 0, modifiers: {} })
    tool.pointerMove({ x: 20, y: 0, modifiers: {} })
    tool.pointerUp({ x: 20, y: 0, modifiers: {} })

    expect(roadOf(store, 'road_1').points[0]).toBeCloseTo(0.1, 6)
    expect(roadOf(store, 'road_2').points[0]).toBeCloseTo(0.1, 6)
    expect(store.storeStats().history.steps).toBe(1)
  })

  it('Alt：只动这条路的这个点（路口解体）', () => {
    const { store, tool } = setup(shared, subSel(nodeEntry('road', 'road_1', 0)))
    tool.pointerDown({ x: 0, y: 0, modifiers: { alt: true } })
    tool.pointerMove({ x: 20, y: 0, modifiers: { alt: true } })
    tool.pointerUp({ x: 20, y: 0, modifiers: { alt: true } })

    expect(roadOf(store, 'road_1').points[0]).toBeCloseTo(0.1, 6)
    expect(roadOf(store, 'road_2').points[0]).toBe(0)
  })

  it('Esc 拖动中回滚', () => {
    const { store, tool } = setup(shared, subSel(nodeEntry('road', 'road_1', 0)))
    const before = store.getState().project
    tool.pointerDown({ x: 0, y: 0, modifiers: {} })
    tool.pointerMove({ x: 20, y: 0, modifiers: {} })
    tool.keyDown({ key: 'Escape', modifiers: {} })
    expect(store.getState().project).toBe(before)
    expect(store.storeStats().history.steps).toBe(0)
  })
})

describe('§6.7 右键插点 / 删点', () => {
  it('右键+Shift：投影到选中路的段上插点（保形）', () => {
    const { store, tool } = setup([road('road_1', [n(0, 0), n(2, 0)])], subSel(featureEntry('road', 'road_1')))
    tool.pointerDown({ x: 100, y: 10, button: 2, modifiers: { shift: true } })
    const pts = roadOf(store, 'road_1').points
    expect(nodeCount(pts)).toBe(3)
    expect(pts[7 + 0]).toBeCloseTo(0.5, 6)
    expect(pts[7 + 1]).toBeCloseTo(0, 6)
    expect(store.storeStats().history.steps).toBe(1)
  })

  it('右键+Alt：删 6px 内的点；删到 <2 → 删整条', () => {
    const { store, tool } = setup([road('road_1', [n(0, 0), n(1, 0), n(2, 0)])], subSel(featureEntry('road', 'road_1')))
    tool.pointerDown({ x: 0, y: 0, button: 2, modifiers: { alt: true } })
    expect(nodeCount(roadOf(store, 'road_1').points)).toBe(2)

    tool.pointerDown({ x: 200, y: 0, button: 2, modifiers: { alt: true } })
    expect(store.getState().project.roads).toEqual([])
  })

  it('右键无修饰：无动作（只提示）', () => {
    const { store, tool } = setup([road('road_1', [n(0, 0), n(2, 0)])])
    const before = store.getState().project
    tool.pointerDown({ x: 100, y: 0, button: 2, modifiers: {} })
    expect(store.getState().project).toBe(before)
    expect(tool.status().hint).toContain('右键无动作')
  })
})

describe('§6.5 C / S 切点型', () => {
  const line = [road('road_1', [n(0, 0), n(1, 0), n(2, 0)])]

  it('S = 平滑（d = normalize(B-A)，入/出 = P ∓ d·|PA|/3）', () => {
    const { store, tool } = setup(line, subSel(nodeEntry('road', 'road_1', 1)))
    tool.keyDown({ key: 's', modifiers: {} })
    const pts = roadOf(store, 'road_1').points
    expect(pts[7 + 3]).toBeCloseTo(1 - 1 / 3, 9)
    expect(pts[7 + 5]).toBeCloseTo(1 + 1 / 3, 9)
  })

  it('C = 角点（两侧归零）', () => {
    const { store, tool } = setup(line, subSel(nodeEntry('road', 'road_1', 1)))
    tool.keyDown({ key: 's', modifiers: {} })
    tool.keyDown({ key: 'c', modifiers: {} })
    const pts = roadOf(store, 'road_1').points
    expect([pts[7 + 3], pts[7 + 4], pts[7 + 5], pts[7 + 6]]).toEqual([1, 0, 1, 0])
  })
})

describe('Delete：点删 / 段拆', () => {
  it('选中节点 Delete → 删点', () => {
    const { store, tool } = setup([road('road_1', [n(0, 0), n(1, 0), n(2, 0)])], subSel(nodeEntry('road', 'road_1', 1)))
    tool.keyDown({ key: 'Delete', modifiers: {} })
    expect(nodeCount(roadOf(store, 'road_1').points)).toBe(2)
  })

  it('选中段 Delete → 拆分（两条路）', () => {
    const { store, tool } = setup([road('road_1', [n(0, 0), n(1, 0), n(2, 0), n(3, 0)])], subSel(segmentEntry('road', 'road_1', 1)))
    tool.keyDown({ key: 'Delete', modifiers: {} })
    expect(store.getState().project.roads).toHaveLength(2)
  })
})

describe('空地点选', () => {
  it('空地点击清空选区', () => {
    const { store, tool } = setup([road('road_1', [n(0, 0), n(2, 0)])], subSel(featureEntry('road', 'road_1')))
    tool.pointerDown({ x: 500, y: 500, modifiers: {} })
    tool.pointerUp({ x: 500, y: 500, modifiers: {} })
    expect(store.getState().selection.entries).toEqual([])
  })
})
