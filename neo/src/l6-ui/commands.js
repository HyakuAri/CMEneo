/**
 * l6-ui 命令表
 *
 * 一张表决定三处入口：左工具列、选项栏、以及以后的右键菜单与命令面板。
 * 表里只有外观与入口；能不能用、选没选中，由工具的 status 上报，表不猜。
 *
 * 加一个命令只改这里一行，三处自动同时出现。
 */

/** @typedef {{id:string, action:string, label:string, icon:string, title:string}} Command */

import { REGION_BASE_TYPES, REGION_TYPES as REGION_TYPE_ORDER } from '../l0-model/catalog.js'

/** @type {Command[]} */
export const COMMANDS = [
  { id: 'select', action: 'select', label: '选择', icon: 'select', title: '选择工具' },
  { id: 'pen', action: 'pen', label: '钢笔', icon: 'pen', title: '钢笔工具' },
  { id: 'region', action: 'region', label: '地块', icon: 'region', title: '地块工具' },
  { id: 'fit', action: 'fit', label: '适合画面', icon: 'fit', title: '缩放到全部内容' },
  { id: 'zoom-in', action: 'zoom-in', label: '放大', icon: 'zoom-in', title: '放大视图' },
  { id: 'zoom-out', action: 'zoom-out', label: '缩小', icon: 'zoom-out', title: '缩小视图' },
  { id: 'undo', action: 'undo', label: '撤销', icon: 'undo', title: '撤销上一步' },
  { id: 'redo', action: 'redo', label: '重做', icon: 'redo', title: '重做下一步' },
  { id: 'debug', action: 'debug', label: '调试', icon: 'debug', title: '调试可见性' },
]

const BY_ID = new Map(COMMANDS.map((command) => [command.id, command]))

export function commandById(id) {
  return BY_ID.get(id) ?? null
}

/** 左工具列的分组，每组之间一条分隔线 */
export const RAIL = [
  ['select', 'pen', 'region'],
  ['fit', 'zoom-in', 'zoom-out'],
  ['undo', 'redo'],
  ['debug'],
]

/** 地块的画笔类型（三个基础层；色块 UI 在选项栏，颜色取自 catalog 的唯一权威） */
export const REGION_TYPES = REGION_TYPE_ORDER.map((id) => ({
  id,
  label: REGION_BASE_TYPES[id].name,
  swatch: REGION_BASE_TYPES[id].fill,
}))

/**
 * 选项栏里属于某个工具的参数控件。
 * @param {string} toolId
 * @returns {Array<{id:string, kind:'toggle'|'number'|'enum', label:string, value?:any,
 *   action?:string, choices?:Array<{id:string,label:string,swatch?:string}>}>}
 */
export function toolOptions(toolId) {
  if (toolId === 'region') {
    return [
      {
        id: 'region-type',
        kind: 'enum',
        label: '层',
        action: 'region-type',
        choices: REGION_TYPES,
      },
    ]
  }
  return []
}

/** 工具在选项栏里的显示名 */
export const TOOL_LABEL = {
  select: '选择工具',
  pen: '钢笔工具',
  region: '地块工具',
}
