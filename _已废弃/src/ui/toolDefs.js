/**
 * 工具抽屉定义（第 20 步）：主工具按钮 + 长按展开的子工具。
 *
 * 用户需求：像「选择」分类过滤抽屉那样，长按工具按钮弹出抽屉，
 * 抽屉里放两个新工具：**区域增添**、**区域删除**。
 *
 * 单独成文件的原因：toolbar.js（渲染按钮）与 SelectTool/RegionTool（读取当前工具）
 * 都要用这些 id，集中定义避免循环依赖与拼写分叉。
 */

/** 子工具 id */
export const REGION_ADD_TOOL = 'region-add' // 区域增添：与同色相交区域合并
export const REGION_DEL_TOOL = 'region-del' // 区域删除：按轮廓切掉轮廓内的部分

/** 抽屉子工具（归属主工具 + 图标 + 提示） */
export const DRAWER_TOOLS = [
  {
    id: REGION_ADD_TOOL,
    label: '区域增添',
    hint: '用当前「区域」预设划块（选中哪个预设就画哪个）',
  },
  {
    id: REGION_DEL_TOOL,
    label: '区域删除',
    hint: '像区域一样画一条轮廓，轮廓内的那部分被切掉（可撤销）',
  },
]

/** 主工具 -> 抽屉子工具 id（长按主按钮时展示哪些） */
export const DRAWER_BY_TOOL = {
  region: [REGION_ADD_TOOL, REGION_DEL_TOOL],
}

/** 主工具 -> 带抽屉的主工具集合 */
export const TOOLS_WITH_DRAWER = new Set(Object.keys(DRAWER_BY_TOOL))

/** 区域绘制内核的完成语义（用户确认）：
 *  - 'plain'：区域工具自身 —— 新建一块独立区域；
 *  - 'merge'：区域增添 —— 与**同色且相交**的区域合并成一个；
 *  - 'erase'：区域删除 —— 用这条轮廓**切掉轮廓内那部分**（在原来区域上按轮廓生成新节点）。
 *
 *  三者都由 tools/RegionTool（extends DraftPolygonTool）实现，画法完全一致，
 *  只有 finishOutline 的收尾分支不同。 */
export function regionDrawModeOf(toolId) {
  if (toolId === REGION_ADD_TOOL) return 'merge'
  if (toolId === REGION_DEL_TOOL) return 'erase'
  return 'plain'
}

/** 全部工具 id（含抽屉子工具）：用于合法性校验 */
export const ALL_TOOL_IDS = new Set([
  'select',
  'pen',
  'region',
  'rail',
  'poi',
  'text',
  'basemap',
  'hand',
  ...DRAWER_TOOLS.map((t) => t.id),
])
