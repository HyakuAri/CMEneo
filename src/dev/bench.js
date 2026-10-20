/**
 * 性能基准（第 14 步，仅开发用）：URL 带 ?bench=1 时启用。
 *
 * 生成可调规模大图（道路网格 / 区域 / 铁路 / POI），挂 window.__bench：
 *   - generate(totalNodes): 生成并载入大图（道路蛇形折线，总节点数可调）
 *   - measure(): 测 全量 sync 耗时 / 拖拽帧耗时（updateRoad×20）/ 命中耗时（_hitTest×100）
 *                / rebase 重建耗时 / 对象总数，输出 console + 状态栏
 * 用于验证"视口裁剪已实现后的真瓶颈"并对比各优化前后数值。
 */
import { pushNode } from '../models/nodes.js'
import { updateStatus } from '../ui/statusbar.js'

const BENCH_ON = typeof location !== 'undefined' && new URLSearchParams(location.search).has('bench')

export function initBench({ store, camera, roadRenderer, regionRenderer, railRenderer, poiRenderer, renderer, selectTool }) {
  if (!BENCH_ON) return

  /** 生成大图：n 条蛇形道路（共约 totalNodes 节点）+ 区域 + 铁路 + POI */
  function generate(totalNodes = 50000) {
    const roads = []
    const perRoad = 100
    const nRoads = Math.max(1, Math.ceil(totalNodes / perRoad))
    let made = 0
    const cols = Math.ceil(Math.sqrt(nRoads))
    for (let ri = 0; ri < nRoads && made < totalNodes; ri++) {
      const pts = []
      const x0 = (ri % cols) * 2
      const y0 = Math.floor(ri / cols) * 2
      let x = x0
      let y = y0
      for (let i = 0; i < perRoad && made < totalNodes; i++) {
        // 蛇形：奇数段上下折返
        if (i % 20 === 0) y = y0 + (Math.floor(i / 20) % 2 === 0 ? 0 : 1.5)
        pushNode(pts, { x, y, z: 0 })
        x += 0.1
        made++
      }
      roads.push({
        id: `road_${ri + 1}`,
        z: 0,
        preset: 'secondary',
        styleId: 'preset:secondary',
        width: 8,
        fill: '#ffffff',
        stroke: '#BBC3BF',
        closed: false,
        nodeStyles: [],
        points: pts,
      })
    }
    const regions = [
      {
        id: 'region_1', type: 'land', z: -3, fill: '#F1F3F9', stroke: '#CDCFD4', opacity: 1, closed: true,
        points: (() => { const p = []; for (let i = 0; i <= 200; i++) pushNode(p, { x: Math.cos(i / 200 * Math.PI * 2) * 20, y: Math.sin(i / 200 * Math.PI * 2) * 20, z: -3 }); return p })(),
      },
    ]
    const rails = [
      { id: 'rail_1', z: 0, preset: 'metro', width: 3, fill: '#4A5F70', stroke: '#4A5F70', dashed: false, closed: false, points: (() => { const p = []; for (let i = 0; i < 500; i++) pushNode(p, { x: i * 0.2, y: 3, z: 0 }); return p })() },
    ]
    const pois = []
    for (let i = 0; i < 200; i++) {
      pois.push({ id: `poi_${i + 1}`, x: (i % 20) * 1.1, y: Math.floor(i / 20) * 1.1, icon: 'school', label: `POI${i}`, color: '#2EC4D5', fixed: false })
    }
    const map = {
      version: 1,
      crs: { type: 'local', scale: 1 },
      background: 'transparent',
      roads, regions, rails, pois,
      styles: [],
      basemaps: [],
      poiIcons: [],
    }
    const t0 = performance.now()
    store.setMap(map)
    const syncMs = performance.now() - t0
    console.log(`[bench] generate(${totalNodes}): 载入+全量渲染 ${syncMs.toFixed(1)}ms（道路 ${roads.length} 条，节点 ${made}）`)
    updateStatus({ message: `[bench] 已生成 ${roads.length} 条道路（${made} 节点），全量渲染 ${syncMs.toFixed(1)}ms` })
    return { syncMs, roads: roads.length, nodes: made }
  }

  /** 测量各项耗时（相对值，前后对比用） */
  function measure() {
    const out = {}
    const map = store.getMap()
    // 1) 全量 sync（数据不变，模拟编辑提交后的重建）
    let t0 = performance.now()
    roadRenderer.sync(map.roads)
    regionRenderer.sync(map.regions)
    railRenderer.sync(map.rails)
    poiRenderer.sync(map.pois)
    out.fullSync = performance.now() - t0
    // 2) 拖拽帧：模拟单路几何更新（updateRoad × 20）
    const road = map.roads[Math.floor(map.roads.length / 2)]
    if (road) {
      t0 = performance.now()
      for (let i = 0; i < 20; i++) roadRenderer.updateRoad(road)
      out.dragFrame20 = performance.now() - t0
    }
    // 3) 命中：_hitTest × 100 随机屏幕点（选择工具热点路径）
    if (selectTool && typeof selectTool._hitTest === 'function') {
      const w = renderer.width
      const h = renderer.height
      t0 = performance.now()
      for (let i = 0; i < 100; i++) {
        selectTool._hitTest({ x: Math.random() * w, y: Math.random() * h })
      }
      out.hitTest100 = performance.now() - t0
    }
    // 4) rebase 重建（基准点跳变 -> 全部渲染器全量重建）
    t0 = performance.now()
    camera.rebaseTo(camera.baseX + 100, camera.baseY + 100)
    camera.rebaseTo(camera.baseX - 100, camera.baseY - 100)
    out.rebase2 = performance.now() - t0
    // 5) 对象总数（fabric 对象）
    out.objects = renderer.canvas.getObjects().length
    const fmt = (k, v) => `${k}: ${typeof v === 'number' ? Number(v).toFixed(2) : v}`
    const msg = Object.entries(out).map(([k, v]) => fmt(k, v)).join('，')
    console.log(`[bench] ${msg}`)
    updateStatus({ message: `[bench] ${msg}` })
    return out
  }

  window.__bench = { generate, measure, generate100k: () => generate(100000) }
  console.log('[bench] 已启用：window.__bench.generate(50000) / window.__bench.generate100k() / window.__bench.measure()')
  updateStatus({ message: '[bench] 已启用（?bench=1）——控制台 window.__bench 可生成大图与测速（第 17 步：10 万节点压测用 generate100k）' })
}
