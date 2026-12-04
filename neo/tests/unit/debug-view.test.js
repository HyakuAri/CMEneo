import { afterEach, describe, expect, it } from 'vitest'
import { createView } from '../../src/l0-geom/view.js'
import { resetDebug, setDebug } from '../../src/debug.js'
import { addressOf, clearLog, formatEvent, logSnapshot, record } from '../../src/debug-log.js'
import { debugDecorations, segmentLevels } from '../../src/l4-tools/debug-decorate.js'

/**
 * 2026-12-04 · 调试可见性（D26）
 *
 * 只测"看得见的东西"：编号文本、段 level、地址写法、事件流。
 * 像素位置不测（那是截图的事）。
 */

const VIEW = createView({ scale: 200, baseX: 0, baseY: 0, offsetX: 0, offsetY: 0, width: 1000, height: 700 })

function n(x, y) {
  return [x, y, 0, x, y, x, y]
}

function project(over = {}) {
  return {
    version: 6,
    roads: [
      {
        id: 'road_1',
        points: [n(0, 0), n(1, 0), n(2, 0)].flat(),
        closed: false,
        level: 0,
        visible: true,
        locked: false,
        spans: [
          { from: 0, to: 0, kind: 'ground', level: 0 },
          { from: 1, to: 1, kind: 'bridge', level: 1 },
        ],
      },
    ],
    regions: [],
    rails: [],
    pois: [],
    texts: [],
    basemaps: [],
    junctions: [],
    pins: [],
    ...over,
  }
}

afterEach(() => {
  setDebug(false)
  resetDebug()
  clearLog()
})

describe('segmentLevels', () => {
  it('有 spans 时按段给 level；没有 spans 时全是 road.level', () => {
    expect(segmentLevels(project().roads[0])).toEqual([0, 1])
    const plain = { ...project().roads[0], spans: [], level: 1 }
    expect(segmentLevels(plain)).toEqual([1, 1])
  })
})

describe('debugDecorations（画布编号）', () => {
  it('关闭调试时什么都不画', () => {
    setDebug(false)
    resetDebug()
    expect(debugDecorations(project(), VIEW, {})).toEqual([])
  })

  it('打开后画出 路名 / 节点号 / 段号（带 level）', () => {
    setDebug(true)
    const items = debugDecorations(project(), VIEW, {})
    const texts = items.filter((item) => item.kind === 'text').map((item) => item.text)
    expect(texts).toContain('road_1 L0 3n')
    expect(texts).toContain('#0')
    expect(texts).toContain('#2')
    expect(texts).toContain('s0 L0')
    expect(texts).toContain('s1 L1')
    expect(items.some((item) => item.key === 'dbg:dot:road_1:1')).toBe(true)
  })

  it('选中 / 悬停的点会换颜色（编号仍在）', () => {
    setDebug(true)
    const selection = { level: 'sub', entries: [{ kind: 'road', id: 'road_1', type: 'node', node: 1 }] }
    const items = debugDecorations(project(), VIEW, { selection })
    const dot = items.find((item) => item.key === 'dbg:dot:road_1:1')
    expect(dot.style.fill).toBe('#0B7A44')
    expect(items.some((item) => item.text === '#1')).toBe(true)
  })

  it('吸附目标画出 SNAP 行与方框', () => {
    setDebug(true)
    const status = { snap: { type: 'node', road: 'road_1', node: 2, x: 2, y: 0, dist: 4.2 } }
    const items = debugDecorations(project(), VIEW, { status })
    expect(items.some((item) => item.key === 'dbg:snap-box')).toBe(true)
    const label = items.find((item) => item.key === 'dbg:snap-label')
    expect(label.text).toBe('SNAP node road_1#n2 d=4.2')
  })
})

describe('debug-log（事件流）', () => {
  it('调试关闭时不记录；打开后能拿到格式化的一行', () => {
    setDebug(false)
    resetDebug()
    record('pointerdown', { x: 1, y: 2 })
    expect(logSnapshot()).toHaveLength(0)

    setDebug(true)
    record('pen.point', { x: 10, y: 20, snap: 'node road_1#n1', ctrl: true })
    const events = logSnapshot()
    expect(events).toHaveLength(1)
    const line = formatEvent(events[0])
    expect(line).toContain('pen.point')
    expect(line).toContain('x=10')
    expect(line).toContain('ctrl=true')
  })

  it('地址写法统一：节点 / 段 / 要素', () => {
    expect(addressOf({ kind: 'road', id: 'road_1', type: 'node', node: 3 })).toBe('road:road_1#n3')
    expect(addressOf({ kind: 'road', id: 'road_1', type: 'segment', seg: 2 })).toBe('road:road_1@s2')
    expect(addressOf({ kind: 'road', id: 'road_1', type: 'feature' })).toBe('road:road_1(feature)')
  })
})
