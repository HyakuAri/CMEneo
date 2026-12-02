// 对等压测：同样 10 万节点，只测"生成 SVG path 字符串"的成本
// 对照 tests/perf/perf.mjs 的 fabric 全量构建结果
const TOTAL = 100000
const PER_ROAD = 1000
const N_ROADS = Math.ceil(TOTAL / PER_ROAD)

function generate() {
  const roads = []
  let made = 0
  const cols = Math.ceil(Math.sqrt(N_ROADS))
  for (let ri = 0; ri < N_ROADS && made < TOTAL; ri++) {
    const pts = []
    const x0 = (ri % cols) * 2
    const y0 = Math.floor(ri / cols) * 2
    let x = x0, y = y0
    for (let i = 0; i < PER_ROAD && made < TOTAL; i++) {
      if (i % 20 === 0) y = y0 + (Math.floor(i / 20) % 2 === 0 ? 0 : 1.5)
      pts.push([x, y])
      x += 0.1
      made++
    }
    roads.push(pts)
  }
  return roads
}

const roads = generate()
const r2 = (v) => Math.round(v * 100) / 100

function dOf(pts) {
  let d = 'M' + r2(pts[0][0]) + ' ' + r2(pts[0][1])
  for (let i = 1; i < pts.length; i++) d += 'L' + r2(pts[i][0]) + ' ' + r2(pts[i][1])
  return d
}

const t0 = performance.now()
const ds = roads.map(dOf)
const tStr = performance.now() - t0

// 模拟 OFMP：每条路 casing + surface 两层
let bytes = 0
for (const d of ds) bytes += d.length * 2
const t1 = performance.now()

// 模拟"拼接成完整 scene 字符串"
const parts = []
for (const d of ds) {
  parts.push('<path d="' + d + '" fill="none" stroke="#c5bcb0" stroke-width="10"/>')
  parts.push('<path d="' + d + '" fill="none" stroke="#fff" stroke-width="8"/>')
}
const markup = parts.join('')
const tJoin = performance.now() - t1

const heap = process.memoryUsage().heapUsed / 1048576

console.log('===== SVG 字符串路径（同样 10 万节点 / 100 路 x 1000 节点）=====')
console.log('生成 d 字符串      : ' + tStr.toFixed(1) + ' ms')
console.log('拼接 scene markup  : ' + tJoin.toFixed(1) + ' ms')
console.log('markup 总长度      : ' + (markup.length / 1048576).toFixed(2) + ' MB')
console.log('DOM 节点数(估算)   : ' + (N_ROADS * 2) + ' 个 <path>（不是 20 万个）')
console.log('Node 堆占用        : ' + heap.toFixed(1) + ' MB')
console.log('')
console.log('对照 fabric 实测   : 204542 对象 / 12126.6 ms / 2849.9 MB')
