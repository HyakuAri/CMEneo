/**
 * 导出弹窗**接线**回归测试（第 16 步修复）
 *
 * 历史缺陷：只测了纯函数 parseExportOption，没测"弹窗真实 DOM → 导出回调"的接线，
 * 于是"取消勾选网格 / 选 2x 倍率"在真实交互中失效时测试全绿（假绿）。
 * 本测试用极简 DOM 桩跑**真实弹窗代码**：
 *   打开 → 改勾选（派发 change）→ 点导出 → 断言 onExport 收到的选项与勾选一致；
 *   并断言弹窗每次打开重建（旧 DOM 残留不再复用）。
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { installMiniDom, clearMiniDom, stubEvent } from '../helpers/miniDom.mjs'
import { openExportDialog, closeExportDialog, readOptionsFromForm } from '../../src/ui/exportDialog.js'

beforeEach(() => {
  installMiniDom()
    // rAF/cAF 都补桩：closeExportDialog 会取消挂起的预览帧（缺桩会掩盖导出动作）
    global.requestAnimationFrame = (fn) => { fn(); return 1 }
    global.cancelAnimationFrame = () => {}
  })

afterEach(() => {
  closeExportDialog()
  clearMiniDom()
  delete global.requestAnimationFrame
  delete global.cancelAnimationFrame
})

/** 模拟用户操作：勾选/取消控件并派发 change（与浏览器一致冒泡）
 *  radio：先清同组再置本项（浏览器行为），避免依赖 stub 的分组实现 */
function userChange(el, checked) {
  if (checked !== undefined || el.tagName === 'INPUT') {
    const next = checked !== undefined ? checked : !el.checked
    if (el.attrs && el.attrs.get('type') === 'radio' && next) {
      const group = document.querySelectorAll(`[name="${el.attrs.get('name')}"]`)
      for (const r of group) r.checked = false
    }
    el.checked = next
  }
  el.dispatchEvent(stubEvent('change', el))
}

/** 点击某个元素（事件 target = 该元素） */
function userClick(el) {
  el.dispatchEvent(stubEvent('click'))
}

describe('导出弹窗接线（真实 DOM 路径）', () => {
  it('取消勾选"包含网格" -> onExport 收到 grid=false（无法去掉网格回归）', () => {
    let got = null
    openExportDialog({ grid: true, onExport: (kind, opts) => { got = { kind, opts } } })
    const gridEl = document.querySelector('#export-modal [data-role="grid"]')
    expect(gridEl.checked).toBe(true) // 弹窗打开时按当前网格状态预勾选
    userChange(gridEl, false)
    userClick(document.querySelector('#export-modal [data-export="png"]'))
    expect(got).not.toBe(null)
    expect(got.opts.grid).toBe(false)
    expect(got.opts.includeGrid).toBeUndefined() // 字段名统一为 grid（弹窗语义）
    expect(got.kind).toBe('png')
  })

  it('选 2x 倍率 -> onExport 收到 multiplier=2（倍率无效回归）', () => {
    let got = null
    openExportDialog({ onExport: (kind, opts) => { got = opts } })
    const multEl = document.querySelector('#export-modal [data-role="mult"][value="2"]')
    userChange(multEl, true)
    userClick(document.querySelector('#export-modal [data-export="png"]'))
    expect(got.multiplier).toBe(2)
  })

  it('范围切"全部内容" + 背景关闭 -> 两项都进 onExport', () => {
    let got = null
    openExportDialog({ onExport: (kind, opts) => { got = opts } })
    userChange(document.querySelector('#export-modal [data-role="scope"][value="content"]'))
    userChange(document.querySelector('#export-modal [data-role="background"]'), false)
    userClick(document.querySelector('#export-modal [data-export="png"]'))
    expect(got.scope).toBe('content')
    expect(got.background).toBe(false)
  })

  it('导出 SVG：倍率归 1（矢量无像素密度语义）', () => {
    let got = null
    openExportDialog({ onExport: (kind, opts) => { got = { kind, opts } } })
    userChange(document.querySelector('#export-modal [data-role="mult"][value="4"]'))
    userClick(document.querySelector('#export-modal [data-export="svg"]'))
    expect(got.kind).toBe('svg')
    expect(got.opts.multiplier).toBe(1)
  })

  it('readOptionsFromForm 是唯一真源：直接反映控件状态', () => {
    openExportDialog({ scope: 'view', multiplier: 4, grid: false, background: false })
    expect(readOptionsFromForm()).toEqual({ scope: 'view', multiplier: 4, grid: false, background: false, labels: true })
    userChange(document.querySelector('#export-modal [data-role="grid"]'), true)
    expect(readOptionsFromForm().grid).toBe(true)
  })

  it('注记开关：取消"包含名称/文字注记" -> onExport 收到 labels=false（第 19 步）', () => {
    let got = null
    openExportDialog({ onExport: (kind, opts) => { got = opts } })
    const el = document.querySelector('#export-modal [data-role="labels"]')
    expect(el.checked).toBe(true)
    userChange(el, false)
    userClick(document.querySelector('#export-modal [data-export="png"]'))
    expect(got.labels).toBe(false)
  })

  it('每次打开重建弹窗 DOM（旧标记/旧监听不复用）', () => {
    const seen = []
    openExportDialog({ onExport: (kind, opts) => seen.push(opts.grid) })
    const first = document.querySelector('#export-modal')
    const firstGrid = document.querySelector('#export-modal [data-role="grid"]')
    userChange(firstGrid, false)
    closeExportDialog()

    openExportDialog({ grid: true, onExport: (kind, opts) => seen.push(opts.grid) })
    const second = document.querySelector('#export-modal')
    expect(second).not.toBe(first) // 新节点
    expect(document.querySelectorAll('#export-modal').length).toBe(1) // 不残留多份
    // 新弹窗按传入的 grid=true 预勾选（旧弹窗的 false 状态不残留）
    expect(document.querySelector('#export-modal [data-role="grid"]').checked).toBe(true)
    userClick(document.querySelector('#export-modal [data-export="png"]'))
    expect(seen).toEqual([true])
  })

  it('关闭后弹窗从 DOM 移除（不留隐藏残留）', () => {
    openExportDialog({ onExport: () => {} })
    expect(document.querySelector('#export-modal')).not.toBe(null)
    closeExportDialog()
    expect(document.querySelector('#export-modal')).toBe(null)
  })

  it('预览：宿主 prepare 返回方案与缩略图时填入预览区', async () => {
    const { refreshPreview } = await import('../../src/ui/exportDialog.js')
    openExportDialog({
      onExport: () => {},
      prepare: async () => ({
        plan: { ok: true, warnings: ['图幅较大：将分 2 块渲染后拼接'] },
        dataUrl: 'data:image/png;base64,AAAA',
        message: 'PNG 1200×800px · 当前视图 · 2x · 不含网格',
      }),
    })
    await refreshPreview()
    expect(document.querySelector('#export-modal [data-preview-info]').textContent).toContain('1200×800')
    const warn = document.querySelector('#export-modal [data-preview-warn]')
    expect(warn.hidden).toBe(false)
    expect(warn.textContent).toContain('2 块')
    expect(document.querySelector('#export-modal [data-preview-img]').hidden).toBe(false)
  })

  it('预览：空地图时不显示图片只给提示', async () => {
    const { refreshPreview } = await import('../../src/ui/exportDialog.js')
    openExportDialog({
      onExport: () => {},
      prepare: async () => ({ plan: { ok: false, warnings: [] }, dataUrl: null, message: '地图为空：没有可导出的内容' }),
    })
    await refreshPreview()
    expect(document.querySelector('#export-modal [data-preview-img]').hidden).toBe(true)
    expect(document.querySelector('#export-modal [data-preview-empty]').textContent).toContain('地图为空')
  })
})
