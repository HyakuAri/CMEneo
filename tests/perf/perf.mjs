/**
 * 性能压测（第 17 步：测试与调优）：10 万节点大图
 * 运行：npm run test:perf（已含 --max-old-space-size=8192 --expose-gc）
 *
 * 复用导出离屏场景路径（exportScene.buildExportScene，即正式渲染器全量构建）：
 *   1) 20% 缩放 + 网格全量构建（常规视野，逐段渲染：10 万段 → 20 万 fabric 对象）
 *   2) 0.5% 缩放（每路 1000 节点 > LOD 阈值 200 → 道格拉斯-普克抽稀，对象骤减）
 * 打印：对象数 / 构建耗时 / 堆内存增量。软阈值超限仅告警（避免 CI 抖动与机型差异硬失败）。
 */
import { installDomStubs, clearDomStubs } from '../helpers/domStubs.mjs'
import { pushNode } from '../../src/models/nodes.js'
import { buildExportScene, computeContentBounds, padBounds } from '../../src/core/exportScene.js'

const TOTAL_NODES = 100000
const PER_ROAD = 1000 // 每路节点数 > LOD 阈值 200：低缩放下触发抽稀

/** 蛇形道路生成器：100 条路 × 1000 节点 = 10 万节点（与 src/dev/bench.js 同构） */
function generateMap() {
  const roads = []
  const nRoads = Math.ceil(TOTAL_NODES / PER_ROAD)
  let made = 0
  const cols = Math.ceil(Math.sqrt(nRoads))
  for (let ri = 0; ri < nRoads && made < TOTAL_NODES; ri++) {
    const pts = []
    const x0 = (ri % cols) * 2
    const y0 = Math.floor(ri / cols) * 2
    let x = x0
    let y = y0
    for (let i = 0; i < PER_ROAD && made < TOTAL_NODES; i++) {
      if (i % 20 === 0) y = y0 + (Math.floor(i / 20) % 2 === 0 ? 0 : 1.5)
      pushNode(pts, { x, y, z: 0 })
      x += 0.1
      made++
    }
    roads.push({
      id: `road_${ri + 1}`, z: 0, preset: 'secondary', styleId: 'preset:secondary', width: 8,
      fill: '#ffffff', stroke: '#BBC3BF', closed: false, nodeStyles: [], points: pts,
    })
  }
  return {
    version: 1, crs: { type: 'local', scale: 1 }, background: 'transparent',
    roads, regions: [], rails: [], pois: [], styles: [], basemaps: [], poiIcons: [],
  }
}

const MB = (n) => (n / 1048576).toFixed(1)

installDomStubs()
try {
  const tGen = performance.now()
  const map = generateMap()
  const genMs = performance.now() - tGen
  console.log(`生成地图：${map.roads.length} 条道路 / ${TOTAL_NODES} 节点（${genMs.toFixed(1)}ms）`)

  const before = process.memoryUsage()
  const raw = computeContentBounds(map)
  const bounds = padBounds(raw, 200)

  // 1) 20% 缩放 + 网格（常规视野，逐段渲染；含贝塞尔/轮廓/排序全路径）
  const t0 = performance.now()
  const r1 = await buildExportScene(map, { bounds, scale: 200, includeGrid: true })
  const build20 = performance.now() - t0
  const count20 = r1.canvas.getObjects().length
  const mem1 = process.memoryUsage()

  // 2) 0.5% 缩放（LOD 抽稀：每路 1 组描边+路面）。先释放 20% 场景控制峰值内存
  r1.canvas.dispose()
  if (typeof global.gc === 'function') global.gc()
  const t1 = performance.now()
  const r2 = await buildExportScene(map, { bounds, scale: 5, includeGrid: false })
  const buildLod = performance.now() - t1
  const countLod = r2.canvas.getObjects().length
  const mem2 = process.memoryUsage()

  console.log('\n===== 压测报告（10 万节点） =====')
  console.log(
    `20% 缩放 + 网格：对象 ${count20} 个，构建 ${build20.toFixed(1)}ms，` +
    `堆内存 ${MB(mem1.heapUsed)}MB（增量 ${MB(mem1.heapUsed - before.heapUsed)}MB）`
  )
  console.log(
    `0.5% 缩放 (LOD)：对象 ${countLod} 个，构建 ${buildLod.toFixed(1)}ms，` +
    `堆内存 ${MB(mem2.heapUsed)}MB（增量 ${MB(mem2.heapUsed - before.heapUsed)}MB）`
  )

  // 断言级检查（结构性，不做耗时硬失败）：
  // 每路 1000 节点 > LOD 阈值 200：0.5% 下对象应远少于 20% 逐段渲染
  if (countLod >= count20) {
    console.error('✗ LOD 未生效：0.5% 缩放对象数未减少（每路节点应 > 200 才触发抽稀）')
    process.exitCode = 1
  } else {
    console.log(`✓ LOD 生效：对象 ${count20} → ${countLod}（减少 ${(100 * (1 - countLod / count20)).toFixed(1)}%）`)
  }

  const SOFTS = { build20: 20000, buildLod: 8000 }
  const warns = []
  if (build20 > SOFTS.build20) warns.push(`20% 构建 ${build20.toFixed(0)}ms 超软阈值 ${SOFTS.build20}ms`)
  if (buildLod > SOFTS.buildLod) warns.push(`0.5% 构建 ${buildLod.toFixed(0)}ms 超软阈值 ${SOFTS.buildLod}ms`)
  if (warns.length) {
    console.warn('\n⚠ 软阈值告警（仅提示，不视为失败）：')
    for (const w of warns) console.warn('  - ' + w)
  } else {
    console.log('\n完成：全部在软阈值内')
  }
} finally {
  clearDomStubs()
}
