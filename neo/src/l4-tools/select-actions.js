/**
 * l4-tools · 选择工具的**命令型动作**（从 `select.js` 拆出，守住单文件 ≤600 行）
 *
 * 三个键：`Delete`（§10.0 三个范围）、`X`（实体化）、`Z`（解除实体化）。
 * 都是"读选区 → 组命令 → dispatch"，不改手势状态；`G` 只用来拿当前 hint / 清手势。
 *
 * 为什么单独一个文件：Delete 要处理"要素 / 点 / 段 / 虚拟节点"四类混合选区，
 * 和拖动的状态机没有关系；放在一起会让 `select.js` 越过 600 行上限。
 */

import { featureEntry, nodeEntry } from '../l4-hit/selection.js'
import { clusterOfEntry, virtualNodes } from '../l4-hit/virtual.js'
import { nodeIndexAt } from './select-drag.js'

function reasonLabel(reason) {
  return (
    {
      edited: '插入点已编辑（还原不精确，已拒绝）',
      'junction-too-big': '>2 路路口不能解除（只能 Ctrl+Z）',
      'not-inserted': '这个点不是 X 插出来的',
      endpoint: '端点不能解除',
      'bad-t': 't 越界',
    }[reason] ?? `不能解除（${reason}）`
  )
}

/**
 * @param {{ctx: object, commands: object, G: object, state: () => object,
 *          setHint: (text:string) => void, onOverlayChange: () => void}} env
 */
export function createActions(env) {
  const { ctx, commands, G, state, setHint, onOverlayChange } = env

  function activeRoadId() {
    const s = state()
    if (s.selection.entries.length !== 1) return null
    const entry = s.selection.entries[0]
    return entry.kind === 'road' ? entry.id : null
  }

  /**
   * 删整条要素：道路 / 铁路走 `deleteEntries`（它会一并清 junction / pin 引用，§10.0），
   * 其余类型（区域 / POI / 文字 / 底图）走 `deleteFeatures`。
   * @param {object[]} features 要素级条目
   * @returns {Array<() => object|null>} 命令步骤
   */
  function featureDeleteSteps(features) {
    const roads = features.filter((entry) => entry.kind === 'road')
    const rails = features.filter((entry) => entry.kind === 'rail')
    const others = features.filter((entry) => entry.kind !== 'road' && entry.kind !== 'rail')
    const steps = []
    if (others.length) steps.push(() => ctx.dispatch(commands.deleteFeatures(others.map((entry) => entry.id))))
    if (roads.length) steps.push(() => ctx.dispatch(commands.deleteEntries(roads, { scope: 'all' })))
    if (rails.length) steps.push(() => ctx.dispatch(commands.deleteEntries(rails, { kind: 'rail' })))
    return steps
  }

  function runSteps(steps) {
    if (!steps.length) return 0
    const multi = steps.length > 1
    if (multi) ctx.beginTransaction('delete')
    let changed = 0
    for (const step of steps) {
      if (step()) changed += 1
    }
    if (multi) ctx.commitTransaction()
    return changed
  }

  /**
   * 地块子级删除（E-5 定稿 §5）：**同一个原语**。
   * - 选中**点** → 删这个点；
   * - 选中**边** → 合并两端点 = 删掉这条边的后一个端点（保留前一个）；
   * - 环 < 3 点 → 整条环消失（主块 → 删区域、洞 → 填回来），由命令层处理；
   * - 删完**清空选区**（验收 H：下标会前移，不许静默指到另一个环）。
   * @param {object[]} entries `kind:'region'` 的子级条目
   * @returns {number} 改了几步
   */
  function deleteRegionEntries(entries) {
    if (!commands.removeRegionPoints) return 0
    // 按 (id / ring / hole) 分组；同一环里**按下标从大到小**删，前面的下标不会被打乱
    const groups = new Map()
    for (const entry of entries) {
      if (!entry || entry.kind !== 'region') continue
      const ring = entry.ring ?? 0
      const hole = entry.hole ?? null
      const key = `${entry.id}|${ring}|${hole ?? ''}`
      let group = groups.get(key)
      if (!group) groups.set(key, (group = { id: entry.id, ring, hole, nodes: [], segs: [] }))
      if (entry.type === 'node' && Number.isInteger(entry.node)) group.nodes.push(entry.node)
      if (entry.type === 'segment' && Number.isInteger(entry.seg)) group.segs.push(entry.seg)
    }
    if (!groups.size) return 0

    ctx.beginTransaction('delete-region-points')
    let changed = 0
    for (const group of groups.values()) {
      const region = (state().project.regions ?? []).find((item) => item?.id === group.id)
      if (!region) continue
      const ringPoints =
        group.hole === null
          ? group.ring === 0
            ? region.points
            : region.pieces?.[group.ring - 1]
          : region.holes?.[group.ring]?.[group.hole]
      const n = Array.isArray(ringPoints) ? Math.floor(ringPoints.length / 7) : 0
      if (n < 3) continue
      // 删边 = 删这条边的**后一个端点**（环恒闭合：`(seg + 1) % n`）
      const indices = [...group.nodes, ...group.segs.map((seg) => (seg + 1) % n)]
      const unique = [...new Set(indices)].sort((a, b) => b - a)
      for (const index of unique) {
        const before = state().project
        ctx.dispatch(commands.removeRegionPoints(group.id, { ring: group.ring, hole: group.hole }, [index]))
        if (state().project !== before) changed += 1
      }
    }
    ctx.commitTransaction()
    if (changed) {
      ctx.setSelection({ level: 'feature', entries: [], active: null })
      setHint(`已删除地块上的 ${changed} 个点（Ctrl+Z 撤销）`)
    } else {
      setHint('没有可删的东西')
    }
    onOverlayChange()
    return changed
  }


  /**
   * `Delete` / `Backspace`（§10.0）：
   * - `Shift` = 整条要素；
   * - `Alt` = 只当前这条路（单选时；多选时退化为普通 Del）；
   * - 无修饰 = 当前粒度（点 / 段走连通分量删除；路口点波及全部成员路）；
   * - 虚拟节点不删（D7），只提示。
   */
  function deleteSelection(modifiers) {
    const s = state()
    const entries = s.selection.entries
    if (!entries.length) return true

    if (modifiers.shift) {
      const unique = []
      const seen = new Set()
      for (const entry of entries) {
        if (!entry || seen.has(entry.id)) continue
        seen.add(entry.id)
        unique.push(featureEntry(entry.kind, entry.id))
      }
      const changed = runSteps(featureDeleteSteps(unique))
      setHint(changed ? `已删除 ${unique.length} 个要素（Ctrl+Z 撤销）` : '没有可删的东西')
      return true
    }

    const real = entries.filter((entry) => entry.type !== 'virtual')
    const virtuals = entries.length - real.length
    const features = real.filter((entry) => entry.type === 'feature')
    const subRoad = real.filter((entry) => entry.kind === 'road' && entry.type !== 'feature')
    const subRail = real.filter((entry) => entry.kind === 'rail' && entry.type !== 'feature')
    // E-5：地块的子级（角 / 环上的边）—— `Alt` 在环上没有"切断"的几何定义，等同全删（定稿 §5）
    const subRegion = real.filter((entry) => entry.kind === 'region' && entry.type !== 'feature')
    if (modifiers.alt && subRegion.length === entries.length) {
      const unique = []
      const seen = new Set()
      for (const entry of subRegion) {
        if (!entry || seen.has(entry.id)) continue
        seen.add(entry.id)
        unique.push(featureEntry(entry.kind, entry.id))
      }
      const changed = runSteps(featureDeleteSteps(unique))
      setHint(changed ? `已删除 ${unique.length} 块地（闭合环没有"切断"，等同 Shift+Del）` : '没有可删的东西')
      return true
    }
    const scope = modifiers.alt && entries.length === 1 ? 'active' : 'all'
    const activeRoad = scope === 'active' ? activeRoadId() : null

    const steps = featureDeleteSteps(features)
    if (subRoad.length) steps.push(() => ctx.dispatch(commands.deleteEntries(subRoad, { scope, activeRoad })))
    if (subRail.length) steps.push(() => ctx.dispatch(commands.deleteEntries(subRail, { kind: 'rail' })))
    if (subRegion.length) steps.push(() => deleteRegionEntries(subRegion))
    if (!steps.length) {
      setHint(virtuals ? '虚拟节点不可删（派生对象，D7）' : '没有可删的东西')
      return true
    }
    const changed = runSteps(steps)
    setHint(
      (changed ? '已删除' : '没有可删的东西') +
        (virtuals ? `（虚拟节点 ${virtuals} 个不可删）` : '') +
        (modifiers.alt && entries.length > 1 ? '（多选不看 Alt）' : ''),
    )
    return true
  }

  /** `X`：虚拟节点实体化（P1/P2） */
  function materialize(modifiers) {
    const s = state()
    const entries = s.selection.entries
    if (!entries.length) {
      setHint('X：先选中一个虚拟节点（或一条路 + Shift+X）')
      return true
    }
    const roadFeatureOnly =
      modifiers.shift && entries.length === 1 && entries[0].kind === 'road' && entries[0].type === 'feature'
    if (roadFeatureOnly) {
      const roadId = entries[0].id
      const clusters = virtualNodes(s.project, { roadId })
      ctx.beginTransaction('materialize')
      const command = commands.materializeAll(roadId, clusters)
      ctx.dispatch(command)
      const committed = ctx.commitTransaction()
      setHint(committed.committed ? `Shift+X：实体化 ${command.result.count} 个交点` : 'Shift+X：这条路上没有可实体化的虚拟节点')
      return true
    }
    const virtuals = entries.filter((entry) => entry.type === 'virtual')
    if (!virtuals.length) {
      setHint('X：选中的不是虚拟节点（Shift+X = 整条路的虚拟节点）')
      return true
    }
    const targets = virtuals.map((entry) => ({ entry, original: clusterOfEntry(s.project, entry) }))
    ctx.beginTransaction('materialize')
    let count = 0
    for (const { entry, original } of targets) {
      if (!original) continue
      const before = state().project
      const cluster = before === s.project ? original : clusterOfEntry(before, entry, original)
      if (!cluster) continue
      ctx.dispatch(commands.materialize(cluster, { roads: [entry.id] }))
      if (before === state().project) continue
      const index = nodeIndexAt(state().project, entry.id, cluster.x, cluster.y)
      if (index >= 0) {
        const node = nodeEntry('road', entry.id, index)
        ctx.setSelection({ level: 'sub', entries: [node], active: node })
      }
      count += 1
    }
    const committed = ctx.commitTransaction()
    setHint(count && committed.committed ? `X：实体化 ${count} 个插入点` : 'X：没有可实体化的虚拟节点')
    return true
  }

  /** `Z`：解除实体化（P3/P4/P5） */
  function dematerialize(modifiers) {
    const s = state()
    const entries = s.selection.entries
    if (!entries.length) {
      setHint('Z：先选中一个插入点（或一条路 + Shift+Z）')
      return true
    }
    const roadFeatureOnly =
      modifiers.shift && entries.length === 1 && entries[0].kind === 'road' && entries[0].type === 'feature'
    if (roadFeatureOnly) {
      ctx.beginTransaction('dematerialize')
      const command = commands.dematerializeAll(entries[0].id)
      ctx.dispatch(command)
      const committed = ctx.commitTransaction()
      const { count, remaining, reason } = command.result
      if (committed.committed) {
        setHint(`Shift+Z：已解除 ${count} 个插入点${remaining ? `，${remaining} 个未解除` : ''}`)
      } else {
        setHint(reason ? `Shift+Z：${reasonLabel(reason)}` : 'Shift+Z：这条路上没有插入点')
      }
      return true
    }
    const nodes = entries.filter((entry) => entry.type === 'node' && entry.kind === 'road')
    if (!nodes.length) {
      setHint('Z：选中的不是节点')
      return true
    }
    ctx.beginTransaction('dematerialize')
    let ok = 0
    let reason = null
    nodes.sort((a, b) => a.id.localeCompare(b.id) || b.node - a.node)
    for (const entry of nodes) {
      const command = commands.dematerialize(entry.id, entry.node)
      const before = state().project
      ctx.dispatch(command)
      if (command.result?.ok) ok += 1
      else reason = command.result?.reason ?? (before === state().project ? 'not-inserted' : null)
    }
    const committed = ctx.commitTransaction()
    setHint(ok && committed.committed ? `Z：已解除 ${ok} 个插入点` : reasonLabel(reason ?? 'not-inserted'))
    return true
  }

  return { deleteSelection, materialize, dematerialize }
}
