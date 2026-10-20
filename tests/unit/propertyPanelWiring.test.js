/**
 * 属性面板接线回归（防"整模块语法/接线错误只有 build 才发现"）
 *
 * 起因：给区域面板加"镂空可编辑"的显示时，把 helper 写成了对象方法（语法错误），
 * 而 `npm test` 全绿——因为没有任何测试 import 过 propertyPanel.js。
 * 本测试直接 import 并驱动 `showRegion`（含洞/副块地址），
 * 让这类错误在单测阶段就暴露。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { installMiniDom, clearMiniDom } from '../helpers/miniDom.mjs'
import { initPropertyPanel } from '../../src/ui/propertyPanel.js'
import { createRegion } from '../../src/models/mapData.js'
import { pushNode } from '../../src/models/nodes.js'

const mkPts = (pts) => {
  const out = []
  for (const [x, y] of pts) pushNode(out, { x, y, z: -3 })
  return out
}

function mount() {
  const s = document.createElement('section')
  s.id = 'property-panel-section'
  document.body.appendChild(s)
  return s
}

/** 面板 HTML（miniDom 的 innerHTML 是存储式，textContent 不聚合 -> 直接读 innerHTML） */
const panelHtml = () => document.querySelector('#property-panel-section').innerHTML || ''

describe('属性面板：区域 / 镂空 显示', () => {
  beforeEach(() => {
    installMiniDom()
    mount()
  })
  afterEach(() => {
    clearMiniDom()
  })

  const region = () =>
    createRegion({
      id: 'reg_1',
      preset: 'land',
      type: 'land',
      points: mkPts([[0, 0], [10, 0], [10, 10], [0, 10]]),
    })

  it('★ showRegion 不抛错并渲染区域属性（接线回归）', () => {
    const panel = initPropertyPanel({})
    expect(() => panel.showRegion(region())).not.toThrow()
    const html = panelHtml()
    expect(html).toContain('区域属性')
    expect(html).toContain('reg_1')
  })

  it('★ 选中镂空 -> 面板显示"镂空 N"与洞的节点数', () => {
    const panel = initPropertyPanel({})
    const r = region()
    r.holes = [[mkPts([[3, 3], [7, 3], [7, 7]])]] // 3 个节点的洞
    panel.showRegion(r, { holeIndexOf: 0 })
    const html = panelHtml()
    expect(html).toContain('镂空 1')
    expect(html).toContain('镂空 1（3 个节点') // 用洞的节点数（3），不是主体的 4
  })

  it('★ 选中副块 -> 面板显示"第 N 块"', () => {
    const panel = initPropertyPanel({})
    const r = region()
    r.pieces = [mkPts([[20, 20], [22, 20], [22, 22], [20, 22], [19, 21]])]
    panel.showRegion(r, { ringIndex: 0 })
    const html = panelHtml()
    expect(html).toContain('第 2 块')
    expect(html).toContain('第 2 块（5 个节点')
  })

  it('★ 洞上的节点级选中显示"节点 i / 洞的点数"', () => {
    const panel = initPropertyPanel({})
    const r = region()
    r.holes = [[mkPts([[3, 3], [7, 3], [7, 7]])]]
    panel.showRegion(r, { nodeIndex: 1, holeIndexOf: 0 })
    const html = panelHtml()
    expect(html).toContain('节点 2 / 3')
    expect(html).toContain('镂空 1')
  })

  it('★ 主体选中不带环标签；showNothing 清空', () => {
    const panel = initPropertyPanel({})
    panel.showRegion(region())
    const html = panelHtml()
    expect(html).not.toContain('镂空')
    expect(html).not.toContain('第 2 块')
    panel.showNothing()
    expect(panelHtml()).toContain('未选中对象')
  })
})
