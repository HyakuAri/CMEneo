import { describe, expect, it } from 'vitest'
import { createView } from '../../src/l0-geom/view.js'
import { createStore } from '../../src/l5-store/index.js'
import { createSelectTool } from '../../src/l4-tools/select.js'
import { deleteFeaturesCommand, moveFeaturesCommand, moveNodesCommand } from '../../src/l5-commands/common.js'
import { featureEntry, segmentEntry } from '../../src/l4-hit/selection.js'

/**
 * E-3 选择工具测试（规范 §0.1 / §0.2 / §3 / §5 / §6 / §7 / §8）
 *
 * 工具是纯状态机：直接喂 `{x, y, modifiers}`（屏幕 CSS px），不碰 DOM。
 * view.scale = 200 px/km（1 px = 0.005 km），路面宽 20 → 线命中半径 12 px。
 */

const VIEW = createView({ scale: 200, baseX: 0, baseY: 0, offsetX: 0, offsetY: 0, width: 900, height: 600 })

function n(x, y) {
  return [x, y, 0, x, y, x, y]
}

function makeRoad(id, list, over = {}) {
  return {
    id,
    points: list.flat(),
    closed: false,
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
    locked: over.locked === true,
    name: '',
    nameCustom: false,
  }
}

/** road_1 横在 y=0；road_2 横在 y=1（屏幕 200）；road_3 与 road_1 共享 (0,0) 且画在最上层 */
function makeProject(over = {}) {
  return {
    version: 4,
    crs: { type: 'local', scale: 1 },
    extent: { width: 10, height: 10 },
    roads: [
      makeRoad('road_1', [n(0, 0), n(2, 0)]),
      makeRoad('road_2', [n(0, 1), n(2, 1)], { locked: over.lockRoad2 === true }),
      makeRoad('road_3', [n(0, 0), n(0, -1)]),
    ],
    regions: [],
    rails: [],
    pois: [],
    texts: [],
    styles: [],
    basemaps: [],
    poiIcons: [],
    meta: { name: 'e3-select', created: 0, modified: 0 },
  }
}

function setup(over = {}) {
  const project = makeProject(over)
  const store = createStore({ project, storage: null })
  const view = { ...VIEW }
  const scene = {
    items: [{ key: 'surface:road_1:0' }, { key: 'surface:road_2:0' }, { key: 'surface:road_3:0' }],
  }
  const tool = createSelectTool({
    ctx: store,
    commands: { moveFeatures: moveFeaturesCommand, moveNodes: moveNodesCommand, deleteFeatures: deleteFeaturesCommand },
    getView: () => view,
    getScene: () => scene,
    boxLimit: over.boxLimit,
  })
  tool.activate()
  return { project, store, view, scene, tool }
}

function click(tool, x, y, modifiers = {}) {
  tool.pointerDown({ x, y, modifiers })
  tool.pointerUp({ x, y, modifiers })
}

function roadOf(store, id) {
  return store.getState().project.roads.find((road) => road.id === id)
}

function ids(store) {
  return store.getState().selection.entries.map((entry) => entry.id)
}

/* ============================================================
 * 单击 / 两级阶梯
 * ============================================================ */

describe('单击（§3 三个出口 / §7 框选复位）', () => {
  it('点要素 → 选中；再点同一个点 → 深一级；第 3 次不变', () => {
    const { store, tool } = setup()
    click(tool, 100, 0)
    expect(store.getState().selection).toMatchObject({ level: 'feature', entries: [featureEntry('road', 'road_1')] })

    click(tool, 100, 0)
    expect(store.getState().selection.level).toBe('sub')
    expect(store.getState().selection.entries).toEqual([segmentEntry('road', 'road_1', 0)])

    const once = store.getState().selection
    click(tool, 100, 0)
    expect(store.getState().selection).toEqual(once)
  })

  it('Shift 加选 / Alt 减选 / 空地清空', () => {
    const { store, tool } = setup()
    click(tool, 100, 0)
    click(tool, 100, 200, { shift: true })
    expect(ids(store)).toEqual(['road_1', 'road_2'])

    click(tool, 100, 200, { alt: true })
    expect(ids(store)).toEqual(['road_1'])

    click(tool, 100, 0, { alt: true })
    expect(store.getState().selection.entries).toEqual([])
  })

  it('空地：无修饰键清空、带修饰键不变（§3）', () => {
    const { store, tool } = setup()
    click(tool, 100, 0)
    click(tool, 300, 300)
    expect(store.getState().selection.entries).toEqual([])

    click(tool, 100, 0)
    click(tool, 300, 300, { shift: true })
    expect(ids(store)).toEqual(['road_1'])
  })

  it('Ctrl + 单击 = 普通单击（不让 Ctrl 变死键）', () => {
    const { store, tool } = setup()
    click(tool, 100, 0, { ctrl: true })
    expect(ids(store)).toEqual(['road_1'])
  })

  it('Esc 从子级升回要素级；再 Esc 清空', () => {
    const { store, tool } = setup()
    click(tool, 100, 0)
    click(tool, 100, 0)
    expect(store.getState().selection.level).toBe('sub')

    tool.keyDown({ key: 'Escape', modifiers: {} })
    expect(store.getState().selection.level).toBe('feature')
    expect(ids(store)).toEqual(['road_1'])

    tool.keyDown({ key: 'Escape', modifiers: {} })
    expect(store.getState().selection.entries).toEqual([])
  })

  it('Ctrl+A 一次升到要素级', () => {
    const { store, tool } = setup()
    click(tool, 100, 0)
    click(tool, 100, 0)
    tool.keyDown({ key: 'a', modifiers: { ctrl: true } })
    expect(store.getState().selection.level).toBe('feature')
    expect(ids(store)).toEqual(['road_1'])
  })
})

/* ============================================================
 * 4 px 分界 / 拖动
 * ============================================================ */

describe('拖动（§0.2 4px / §6.1 事务 / §6.3 精细 / §5 Ctrl 15°）', () => {
  it('<4 px 仍是点击：选中、不动、不落历史', () => {
    const { store, tool } = setup()
    const before = store.getState().project
    tool.pointerDown({ x: 100, y: 0, modifiers: {} })
    tool.pointerMove({ x: 103, y: 0, modifiers: {} })
    tool.pointerUp({ x: 103, y: 0, modifiers: {} })
    expect(ids(store)).toEqual(['road_1'])
    expect(store.getState().project).toBe(before)
    expect(store.storeStats().history.steps).toBe(0)
  })

  it('空选直接拖要素 = 先选中它再移动；整段只落 1 步', () => {
    const { store, tool } = setup()
    tool.pointerDown({ x: 100, y: 0, modifiers: {} })
    tool.pointerMove({ x: 140, y: 0, modifiers: {} })
    tool.pointerUp({ x: 140, y: 0, modifiers: {} })

    expect(ids(store)).toEqual(['road_1'])
    expect(roadOf(store, 'road_1').points[0]).toBeCloseTo(0.2, 9) // 40 px / 200
    expect(store.storeStats().history.steps).toBe(1)
    expect(store.getState().selection.level).toBe('feature')
  })

  it('Shift 精细：D + 0.2·d，切换不跳变，松开恢复 1×', () => {
    const { store, tool } = setup()
    click(tool, 100, 0) // 先选中 road_1

    tool.pointerDown({ x: 100, y: 0, modifiers: {} })
    tool.pointerMove({ x: 140, y: 0, modifiers: {} })
    expect(roadOf(store, 'road_1').points[0]).toBeCloseTo(0.2, 9)

    tool.keyDown({ key: 'Shift', modifiers: { shift: true } })
    expect(roadOf(store, 'road_1').points[0]).toBeCloseTo(0.2, 9) // 冻结已走位移，不跳

    tool.pointerMove({ x: 180, y: 0, modifiers: { shift: true } })
    expect(roadOf(store, 'road_1').points[0]).toBeCloseTo(0.2 + 0.2 * 0.2, 9) // +0.2×40px

    tool.keyUp({ key: 'Shift', modifiers: {} })
    tool.pointerMove({ x: 190, y: 0, modifiers: {} })
    expect(roadOf(store, 'road_1').points[0]).toBeCloseTo(0.29, 9) // +10px

    tool.pointerUp({ x: 190, y: 0, modifiers: {} })
    expect(store.storeStats().history.steps).toBe(1)
  })

  it('Ctrl 拖动 = 方向固定 15°（45° 保持 45°）', () => {
    const { store, tool } = setup()
    click(tool, 100, 0)

    tool.pointerDown({ x: 100, y: 0, modifiers: {} })
    tool.pointerMove({ x: 110, y: 10, modifiers: { ctrl: true } })
    expect(roadOf(store, 'road_1').points[0]).toBeCloseTo(0.05, 9)
    expect(roadOf(store, 'road_1').points[1]).toBeCloseTo(0.05, 9)
    tool.pointerUp({ x: 110, y: 10, modifiers: { ctrl: true } })
  })

  it('Alt 拖动 / 空地拖动 = 无效（不画框、不动、不开事务）', () => {
    const { store, tool } = setup()
    const before = store.getState().project

    tool.pointerDown({ x: 100, y: 0, modifiers: { alt: true } })
    tool.pointerMove({ x: 140, y: 0, modifiers: { alt: true } })
    expect(tool.status().gesture).toBe('invalid')
    tool.pointerUp({ x: 140, y: 0, modifiers: { alt: true } })

    tool.pointerDown({ x: 300, y: 300, modifiers: {} })
    tool.pointerMove({ x: 340, y: 340, modifiers: {} })
    expect(tool.status().gesture).toBe('invalid')
    tool.pointerUp({ x: 340, y: 340, modifiers: {} })

    expect(store.getState().project).toBe(before)
    expect(store.getState().selection.entries).toEqual([])
    expect(store.storeStats().history.steps).toBe(0)
  })

  it('Esc 拖动中回滚：对象回到拖动前、不落历史', () => {
    const { store, tool } = setup()
    click(tool, 100, 0)
    const before = store.getState().project

    tool.pointerDown({ x: 100, y: 0, modifiers: {} })
    tool.pointerMove({ x: 140, y: 0, modifiers: {} })
    expect(store.getState().project).not.toBe(before)

    tool.keyDown({ key: 'Escape', modifiers: {} })
    expect(store.getState().project).toBe(before)
    expect(store.storeStats().history.steps).toBe(0)

    tool.pointerUp({ x: 140, y: 0, modifiers: {} }) // 手势已取消，安全
  })

  it('Esc 在"按下但还没拖"时取消手势：随后的 pointerup 不再当点击', () => {
    const { store, tool } = setup()
    tool.pointerDown({ x: 100, y: 0, modifiers: {} })
    tool.keyDown({ key: 'Escape', modifiers: {} })
    tool.pointerUp({ x: 100, y: 0, modifiers: {} })
    expect(store.getState().selection.entries).toEqual([])
    expect(store.getState().project.roads).toHaveLength(3)
  })

  it('节点拖动：共享节点组一起走（默认 §6.6 ①）；只落 1 步', () => {
    const { store, tool } = setup()
    click(tool, 0, 0) // road_3（最上层）
    click(tool, 0, 0) // 深一级 → 共享节点代表 road_1#n0
    expect(store.getState().selection.entries).toEqual([{ kind: 'road', id: 'road_1', type: 'node', node: 0 }])

    tool.pointerDown({ x: 0, y: 0, modifiers: {} })
    tool.pointerMove({ x: 20, y: 0, modifiers: {} })
    tool.pointerUp({ x: 20, y: 0, modifiers: {} })

    expect(roadOf(store, 'road_1').points[0]).toBeCloseTo(0.1, 9)
    expect(roadOf(store, 'road_3').points[0]).toBeCloseTo(0.1, 9) // 共享 → 一起动
    expect(store.storeStats().history.steps).toBe(1)
  })
})

/* ============================================================
 * 框选
 * ============================================================ */

describe('框选（§7：Ctrl 入口 / 4 档 / 上限 / 粒度复位）', () => {
  it('Ctrl 拖动 → 框住 road_1；粒度复位到 feature', () => {
    const { store, tool } = setup()
    tool.pointerDown({ x: 50, y: -20, modifiers: { ctrl: true } })
    tool.pointerMove({ x: 250, y: 20, modifiers: { ctrl: true } })
    expect(tool.status().gesture).toBe('box')
    tool.pointerUp({ x: 250, y: 20, modifiers: { ctrl: true } })

    expect(store.getState().selection.level).toBe('feature')
    expect(ids(store)).toEqual(['road_1'])
  })

  it('Ctrl+Shift 框选 = 并（保留原选区）', () => {
    const { store, tool } = setup()
    click(tool, 100, 0)

    tool.pointerDown({ x: 50, y: 180, modifiers: { ctrl: true, shift: true } })
    tool.pointerMove({ x: 250, y: 220, modifiers: { ctrl: true, shift: true } })
    tool.pointerUp({ x: 250, y: 220, modifiers: { ctrl: true, shift: true } })

    expect(ids(store)).toEqual(['road_1', 'road_2'])
  })

  it('超过上限 → 拒绝，选区不变', () => {
    const { store, tool } = setup({ boxLimit: 1 })
    tool.pointerDown({ x: 50, y: -20, modifiers: { ctrl: true } })
    tool.pointerMove({ x: 250, y: 220, modifiers: { ctrl: true } }) // 框住 road_1 + road_2
    tool.pointerUp({ x: 250, y: 220, modifiers: { ctrl: true } })

    expect(store.getState().selection.entries).toEqual([])
    expect(tool.status().hint).toContain('已拒绝')
  })
})

/* ============================================================
 * 删除 / Tab
 * ============================================================ */

describe('删除与吸附开关（§8 / §10.0）', () => {
  it('Delete 删要素（可撤销）；子级 Delete 提示 E-4', () => {
    const { store, tool } = setup()
    click(tool, 100, 0)
    tool.keyDown({ key: 'Delete', modifiers: {} })
    expect(store.getState().project.roads.map((road) => road.id)).toEqual(['road_2', 'road_3'])
    expect(store.getState().selection.entries).toEqual([])
    expect(store.storeStats().history.steps).toBe(1)

    store.undo()
    expect(store.getState().project.roads.map((road) => road.id)).toEqual(['road_1', 'road_2', 'road_3'])

    click(tool, 100, 0)
    click(tool, 100, 0) // 子级
    tool.keyDown({ key: 'Delete', modifiers: {} })
    expect(store.getState().project.roads).toHaveLength(3)
    expect(tool.status().hint).toContain('E-4')
  })

  it('Tab 切换吸附（默认开）', () => {
    const { store, tool } = setup()
    expect(store.getState().snap).toBe(true)
    tool.keyDown({ key: 'Tab', modifiers: {} })
    expect(store.getState().snap).toBe(false)
    tool.keyDown({ key: 'Tab', modifiers: {} })
    expect(store.getState().snap).toBe(true)
  })
})
