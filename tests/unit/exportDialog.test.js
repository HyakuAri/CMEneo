/**
 * 导出弹窗选项解析回归测试（用户定位：倍率无效 / 开关网格无效）
 *
 * 根因：弹窗 change 处理器用 data-* 无值属性，`dataset.xxx` 为空字符串（falsy），
 * 三个分支全不执行 -> multiplier 恒 1、grid 恒 true。
 * 修复：改为 data-role="mult|scope|grid|background" 取值 + 纯函数 parseExportOption
 * （此处直接回归各角色解析，防再次失效）。
 */
import { describe, it, expect } from 'vitest'
import { parseExportOption } from '../../src/ui/exportDialog.js'

const base = { scope: 'view', multiplier: 1, grid: true, background: true }

describe('parseExportOption（导出弹窗选项解析）', () => {
  it('倍率 radio：value → multiplier（曾恒为 1）', () => {
    expect(parseExportOption({ dataset: { role: 'mult' }, value: '4' }, base).multiplier).toBe(4)
    expect(parseExportOption({ dataset: { role: 'mult' }, value: '2' }, base).multiplier).toBe(2)
    expect(parseExportOption({ dataset: { role: 'mult' }, value: '1' }, base).multiplier).toBe(1)
  })

  it('范围 radio：value → scope', () => {
    expect(parseExportOption({ dataset: { role: 'scope' }, value: 'content' }, base).scope).toBe('content')
    expect(parseExportOption({ dataset: { role: 'scope' }, value: 'view' }, base).scope).toBe('view')
  })

  it('网格 checkbox：checked → grid（曾恒为 true 无法关闭）', () => {
    expect(parseExportOption({ dataset: { role: 'grid' }, checked: false }, base).grid).toBe(false)
    expect(parseExportOption({ dataset: { role: 'grid' }, checked: true }, base).grid).toBe(true)
  })

  it('背景 checkbox：checked → background（新增）', () => {
    expect(parseExportOption({ dataset: { role: 'background' }, checked: false }, base).background).toBe(false)
    expect(parseExportOption({ dataset: { role: 'background' }, checked: true }, base).background).toBe(true)
  })

  it('未知/无 role 不改变选项（不污染其他分支）', () => {
    expect(parseExportOption({ dataset: {} }, base)).toEqual(base)
    expect(parseExportOption({ dataset: { role: 'bogus' }, value: 'x' }, base)).toEqual(base)
    expect(parseExportOption(null, base)).toEqual(base)
  })

  it('不修改入参（返回新对象）', () => {
    const before = { ...base }
    parseExportOption({ dataset: { role: 'mult' }, value: '4' }, base)
    expect(base).toEqual(before)
  })
})
