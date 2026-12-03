/**
 * l0-history · 撤销快照（**结构共享**，决策 D6）
 *
 * 模型：`Project` 是纯函数命令的输入输出（第 4.4 节），所以撤销不需要深拷贝 ——
 * **快照就是"换成了哪一份 Project 对象"**。没被改动的要素对象/数组在各步之间共享同一份内存，
 * 200 万节点下拖一次节点也只多记住"这一条路的新对象"。
 *
 * ```
 *   past:    [P0, P1, …]       present: Pn        future: []
 *   撤销 →  present = past.pop()，future.push(旧 present)
 *   重做 →  present = future.pop()，past.push(旧 present)
 * ```
 *
 * ── 粒度（用户确认过）──────────────────────────────────────────
 * **一次拖拽 = 一个事务**（`pointerup` 才 `push`），不是每帧一个；否则 60 帧就吃掉 60 步。
 * 由 `l5-store` 调用，本模块不管事件。
 *
 * ── 上限 ──────────────────────────────────────────────────────
 * 步数上限 100（可用 `limit` 改）、内存上限 256 MB（`maxBytes`）。超了**丢最老的**。
 * 内存是**估算**（数组长度 × 8 字节 + 固定开销）：结构共享下真实占用只会更少，
 * 用它当上限保守但安全。
 *
 * ── 规则 2（先找轮子）──────────────────────────────────────────
 * 候选：`immer`（结构共享 + 草稿）、`redux-undo`。不用的理由：
 * 1. 命令本身已是纯函数（第 4.4 节），结构共享在"命令只换被改对象"时自动成立，不需要 immer 的代理开销；
 * 2. `redux-undo` 绑定 redux 的 action 模型，本项目是 store + 命令，不是 redux；引它等于引一整套 store。
 * 3. 本模块只有 100 行，测试成本极低。
 *
 * ── 规则 4（可观测）────────────────────────────────────────────
 * `historyStats()` 返回步数 / 估算字节 / 上限，可直接进调试 HUD。
 */

/** 默认保留步数（决策 D6：前 100 步） */
export const DEFAULT_LIMIT = 100

/** 默认内存上限：256 MB（决策 D6 初定值） */
export const DEFAULT_MAX_BYTES = 256 * 1024 * 1024

/** 每个节点/顶点的估算字节（7 个 double） */
const BYTES_PER_NODE = 56

/** 每个要素/对象的固定开销（估算用） */
const BYTES_PER_ELEMENT = 256

/**
 * 节点数（stride 7；不足一组丢弃）。
 * @param {number[]} points
 * @returns {number}
 */
function countNodes(points) {
  return Array.isArray(points) ? Math.floor(points.length / 7) : 0
}

/**
 * 估算一份 Project 的字节数（**只用于上限判断**，不求精确）。
 * @param {Object|null} project
 * @returns {number}
 */
export function estimateProjectBytes(project) {
  if (!project) return 0
  let bytes = BYTES_PER_ELEMENT // 顶层对象
  const countPoints = (points) => countNodes(points) * BYTES_PER_NODE
  for (const road of project.roads ?? []) {
    bytes += BYTES_PER_ELEMENT + countPoints(road.points)
    bytes += (road.spans?.length ?? 0) * 32 + (road.styleRanges?.length ?? 0) * 48
  }
  for (const region of project.regions ?? []) {
    bytes += BYTES_PER_ELEMENT + countPoints(region.points)
    for (const piece of region.pieces ?? []) bytes += countPoints(piece)
    for (const list of region.holes ?? []) for (const hole of list ?? []) bytes += countPoints(hole)
  }
  for (const rail of project.rails ?? []) bytes += BYTES_PER_ELEMENT + countPoints(rail.points)
  bytes += ((project.pois?.length ?? 0) + (project.texts?.length ?? 0)) * BYTES_PER_ELEMENT
  bytes += ((project.basemaps?.length ?? 0) + (project.poiIcons?.length ?? 0)) * BYTES_PER_ELEMENT
  // 路口连接：每条 2 个成员 + 1 个插入记录，按 64 字节/项估
  for (const junction of project.junctions ?? []) {
    bytes += 96 + ((junction.members?.length ?? 0) + (junction.inserted?.length ?? 0)) * 64
  }
  return bytes
}

/**
 * 建立一个空的撤销历史（`present` = 当前 Project）。
 * @param {Object} project
 * @param {{limit?:number, maxBytes?:number}} [options]
 * @returns {{past:Array<Object>, present:Object, future:Array<Object>, bytes:number[], limit:number, maxBytes:number}}
 */
export function createHistory(project, options = {}) {
  return {
    past: [],
    present: project,
    future: [],
    bytes: [], // 与 past 一一对应的估算字节（present 的字节单独算）
    limit: Number.isInteger(options.limit) && options.limit > 0 ? options.limit : DEFAULT_LIMIT,
    maxBytes: Number.isFinite(options.maxBytes) && options.maxBytes > 0 ? options.maxBytes : DEFAULT_MAX_BYTES,
  }
}

/**
 * 记录一步（**事务边界**调用：一次拖拽 / 一条命令结束）。
 *
 * 传进来的 `project` 是命令产出的**新对象**；旧 present 进 past。新的一步会清空 redo。
 * @param {{past:Array<Object>, present:Object, future:Array<Object>, bytes:number[], limit:number, maxBytes:number}} history
 * @param {Object} project
 * @returns {typeof history}
 */
export function push(history, project) {
  if (!project) return history
  const past = [...history.past, history.present]
  // 每一步的"代价"记**新对象**的估算字节（present 是当前，不计入 past 的账）
  const bytes = [...history.bytes, estimateProjectBytes(history.present)]
  let limit = history.limit
  let maxBytes = history.maxBytes

  // 步数上限：丢最老的
  while (past.length > limit) {
    past.shift()
    bytes.shift()
  }
  // 内存上限：也丢最老的（至少留 1 步，否则撤销不可用）
  let total = bytes.reduce((a, b) => a + b, 0)
  while (past.length > 1 && total > maxBytes) {
    total -= bytes.shift()
    past.shift()
  }
  return { ...history, past, present: project, future: [], bytes, limit, maxBytes }
}

/**
 * 撤销一步。
 * @param {ReturnType<typeof createHistory>} history
 * @returns {{history: ReturnType<typeof createHistory>, project: Object}|null}
 */
export function undo(history) {
  if (!history.past.length) return null
  const past = [...history.past]
  const bytes = [...history.bytes]
  const project = past.pop()
  bytes.pop()
  const future = [history.present, ...history.future]
  return { history: { ...history, past, present: project, future, bytes }, project }
}

/**
 * 重做一步。
 * @param {ReturnType<typeof createHistory>} history
 * @returns {{history: ReturnType<typeof createHistory>, project: Object}|null}
 */
export function redo(history) {
  if (!history.future.length) return null
  const future = [...history.future]
  const project = future.shift()
  const past = [...history.past, history.present]
  const bytes = [...history.bytes, estimateProjectBytes(history.present)]
  return { history: { ...history, past, present: project, future, bytes }, project }
}

/**
 * @param {ReturnType<typeof createHistory>} history
 * @returns {boolean}
 */
export function canUndo(history) {
  return history.past.length > 0
}

/**
 * @param {ReturnType<typeof createHistory>} history
 * @returns {boolean}
 */
export function canRedo(history) {
  return history.future.length > 0
}

/**
 * 历史自述（规则 4）。
 * @param {ReturnType<typeof createHistory>} history
 * @returns {{steps:number, redoSteps:number, bytes:number, presentBytes:number, limit:number, maxBytes:number}}
 */
export function historyStats(history) {
  const bytes = history.bytes.reduce((a, b) => a + b, 0)
  return {
    steps: history.past.length,
    redoSteps: history.future.length,
    bytes,
    presentBytes: estimateProjectBytes(history.present),
    limit: history.limit,
    maxBytes: history.maxBytes,
  }
}
