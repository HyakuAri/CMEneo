/**
 * ★ 启动回归（重放真实崩溃）：`main.js` 导入期不得抛错
 *
 * 真实事故：为"样式库卡片跟随选择"加了 `getSelectedCardIds`，里面引用 `selectTool`；
 * 而 `initStylePanel()` 在**模块初始化阶段就同步刷新一次卡片**，
 * 那时 `const selectTool` 还没求值 -> TDZ：
 *
 *   main.js:448 Uncaught ReferenceError: Cannot access 'selectTool' before initialization
 *     at getSelectedCardIds (main.js:448:20)
 *     at refreshStylePanel (stylePanel.js:284:39)
 *     at initStylePanel (stylePanel.js:219:3)
 *     at main.js:433:20
 *
 * → **整个应用白屏**。而 `npm test` 当时全绿：没有任何测试 import 过 `main.js`，
 *   这套"导入期的初始化顺序"从来没被验证。本测试就是补上它。
 *
 * 做法：用 miniDom 造出 index.html 的全部必需元素，然后 **动态 import `main.js`**。
 * 导入期（含 initStylePanel / initToolbar / initPropertyPanel / initLayerPanel …）
 * 抛任何错都会让本测试失败。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { installMiniDom, clearMiniDom } from '../helpers/miniDom.mjs'

/** 与 index.html 对齐的必需元素（缺一个就会走"面板 return 空壳"分支，测不到接线） */
const REQUIRED_IDS = [
  'app',
  'menu-bar',
  'tool-bar',
  'workspace',
  'canvas-container',
  'property-panel',
  'layer-panel',
  'property-panel-section',
  'property-hint',
  'styles-panel',
  'status-bar',
]

function mountIndexHtml() {
  for (const id of REQUIRED_IDS) {
    const tag = id === 'canvas-container' || id === 'workspace' ? 'div' : 'div'
    const el = document.createElement(tag)
    el.id = id
    document.body.appendChild(el)
  }
  const container = document.querySelector('#canvas-container')
  if (container) {
    container.clientWidth = 1000
    container.clientHeight = 700
    container.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 700 })
  }
}

describe('启动：main.js 导入期不抛错', () => {
  beforeEach(() => {
    installMiniDom()
    mountIndexHtml()
    // main.js 依赖的浏览器全局（node 下没有）
    global.requestAnimationFrame = (fn) => {
      fn()
      return 0
    }
    global.cancelAnimationFrame = () => {}
    global.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    global.fetch = () => Promise.resolve({ ok: false, json: () => Promise.resolve(null) })
    global.localStorage = {
      _m: new Map(),
      getItem(k) {
        return this._m.has(k) ? this._m.get(k) : null
      },
      setItem(k, v) {
        this._m.set(k, String(v))
      },
      removeItem(k) {
        this._m.delete(k)
      },
    }
  })

  afterEach(() => {
    clearMiniDom()
    delete global.requestAnimationFrame
    delete global.cancelAnimationFrame
    delete global.ResizeObserver
    delete global.fetch
    delete global.localStorage
  })

  it('★ 动态 import main.js 不抛错（重放 TDZ 白屏事故）', async () => {
    // 诊断：canvas 的 ownerDocument.defaultView 必须可用（fabric addOrRemove 会往 window 注册）
    const cv = document.createElement('canvas')
    // eslint-disable-next-line no-console
    console.log('DBG ownerDocument?', !!cv.ownerDocument, 'defaultView?', !!cv.ownerDocument?.defaultView, 'win===global?', cv.ownerDocument?.defaultView === global)
    // 只断言"导入期没有异常"——这正是白屏事故的判据
    await expect(import('../../src/main.js')).resolves.toBeTruthy()
  })

  it('★ 导入后样式库面板已渲染出四类卡片（说明 initStylePanel 真的跑完了）', async () => {
    await import('../../src/main.js')
    const panel = document.querySelector('#styles-panel')
    const html = panel?.innerHTML || ''
    expect(html).toContain('道路')
    expect(html).toContain('铁路')
    expect(html).toContain('区域')
    expect(html).toContain('POI')
  })
})
