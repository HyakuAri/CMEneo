import { describe, expect, it, vi } from 'vitest'
import { createBus } from '../../src/l6-ui/bus.js'
import { formatStatus } from '../../src/l6-ui/statusbar.js'
import { nextStep } from '../../src/l6-ui/next-step.js'
import { createToolManager } from '../../src/l4-tools/index.js'
import { emptySelection, featureEntry, nodeEntry, segmentEntry } from '../../src/l4-hit/selection.js'

describe('bus：UI 内部事件（临时契约）', () => {
  it('on / emit / off；负载原样送达', () => {
    const bus = createBus()
    const seen = []
    const off = bus.on('action', (payload) => seen.push(payload))
    expect(bus.emit('action', { action: 'undo' })).toBe(1)
    expect(seen).toEqual([{ action: 'undo' }])
    off()
    expect(bus.emit('action', { action: 'redo' })).toBe(0)
    expect(bus.listeners('action')).toBe(0)
  })

  it('监听器抛错不影响其它监听器（计入 listenerErrors）', () => {
    const bus = createBus()
    const seen = []
    bus.on('state', () => {
      throw new Error('ui boom')
    })
    bus.on('state', () => seen.push('ok'))
    expect(bus.emit('state', {})).toBe(1)
    expect(seen).toEqual(['ok'])
    expect(bus.stats().listenerErrors).toBe(1)
  })

  it('没有频道的 emit 是空操作', () => {
    const bus = createBus()
    expect(bus.emit('nope')).toBe(0)
    expect(bus.stats().channels).toBe(0)
  })
})

describe('formatStatus：状态栏一行字（纯函数）', () => {
  const base = { selection: emptySelection(), snap: true, transaction: null, canUndo: false, canRedo: false, project: {}, filters: { kinds: {} } }

  it('空选 / 要素级 / 子级', () => {
    expect(formatStatus(base)).toContain('选择：空')
    expect(formatStatus({ ...base, selection: { level: 'feature', entries: [featureEntry('road', 'road_1')], active: null } })).toContain('选择：1 个要素')
    const sub = {
      level: 'sub',
      entries: [nodeEntry('road', 'road_1', 0), nodeEntry('road', 'road_1', 1), segmentEntry('road', 'road_1', 0)],
      active: null,
    }
    const text = formatStatus({ ...base, selection: sub })
    expect(text).toContain('子级')
    expect(text).toContain('点 2')
    expect(text).toContain('段 1')
  })

  it('吸附 / 拖动中 / 工具提示', () => {
    expect(formatStatus({ ...base, snap: false })).toContain('吸附 关')
    expect(formatStatus({ ...base, transaction: { active: true, label: 'drag' } })).toContain('拖动中')
    expect(formatStatus(base, { hint: '移动中' })).toContain('移动中')
  })
})

describe('nextStep：操作联想（纯函数）', () => {
  const base = { selection: emptySelection(), snap: true, transaction: null }
  const feature = { level: 'feature', entries: [featureEntry('road', 'road_1')], active: null }

  it('没有进展就不给联想', () => {
    expect(nextStep(base, { toolId: 'select', gesture: null })).toBe('')
    expect(nextStep(base, { toolId: 'pen', gesture: null })).toBe('')
  })

  it('钢笔有草稿才提示提交', () => {
    expect(nextStep(base, { toolId: 'pen', gesture: 'draft', draft: { nodes: 2, closed: false } })).toContain('Enter 提交')
    expect(nextStep(base, { toolId: 'pen', gesture: 'draft', draft: { nodes: 3, closed: true } })).toContain('Enter 提交')
  })

  it('选区进阶：要素级提示进入子级，子级提示移动与删除', () => {
    expect(nextStep({ ...base, selection: feature }, { toolId: 'select' })).toContain('子级')
    const sub = { level: 'sub', entries: [nodeEntry('road', 'road_1', 0), nodeEntry('road', 'road_1', 1)], active: null }
    expect(nextStep({ ...base, selection: sub }, { toolId: 'select' })).toContain('Delete')
  })

  it('手势与事务优先：框选提示确认，事务提示回滚', () => {
    expect(nextStep(base, { toolId: 'select', gesture: 'box' })).toContain('松开确认')
    expect(nextStep({ ...base, transaction: { active: true, label: 'drag' } }, { toolId: 'select' })).toContain('Esc 回滚')
  })
})

describe('tool manager：只转发给当前工具，切换时旧工具自清', () => {
  it('register / activate / 事件转发 / overlay / status', () => {
    const manager = createToolManager()
    const calls = []
    const tool = {
      id: 'select',
      activate: vi.fn(),
      deactivate: vi.fn(),
      pointerDown: vi.fn((event) => {
        calls.push(['down', event.x])
        return true
      }),
      overlay: () => [{ key: 'x' }],
      status: () => ({ hint: 'ok', cursor: 'crosshair', gesture: null }),
    }
    manager.register(tool)
    manager.activate('select')
    expect(tool.activate).toHaveBeenCalledTimes(1)
    expect(manager.activeId).toBe('select')

    expect(manager.pointerDown({ x: 5 })).toBe(true)
    expect(calls).toEqual([['down', 5]])
    expect(manager.overlay()).toEqual([{ key: 'x' }])
    expect(manager.status().cursor).toBe('crosshair')
  })

  it('切换工具时旧工具 deactivate，事件不再送给它', () => {
    const manager = createToolManager()
    const first = { id: 'a', deactivate: vi.fn(), pointerDown: vi.fn(() => true) }
    const second = { id: 'b', deactivate: vi.fn(), pointerDown: vi.fn(() => true) }
    manager.register(first)
    manager.register(second)
    manager.activate('a')
    manager.activate('b')
    expect(first.deactivate).toHaveBeenCalledTimes(1)
    manager.pointerDown({ x: 1 })
    expect(first.pointerDown).not.toHaveBeenCalled()
    expect(second.pointerDown).toHaveBeenCalledTimes(1)
  })

  it('未注册的工具 / 空管理器安全', () => {
    const manager = createToolManager()
    expect(() => manager.activate('nope')).toThrow('没有工具')
    expect(manager.pointerDown({})).toBe(false)
    expect(manager.overlay()).toEqual([])
    expect(manager.status()).toEqual({ hint: '', cursor: 'default', gesture: null })
  })
})
