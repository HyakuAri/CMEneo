// Canvas 2D 描边性能实测（Skia，与浏览器同引擎）
// 回答：200 万节点在 Canvas 2D 下能不能 24fps
import { createCanvas } from '../../_已废弃/node_modules/@napi-rs/canvas/index.js'

const W = 1920, H = 1080
const canvas = createCanvas(W, H)
const ctx = canvas.getContext('2d')

// 生成 n 条路，每条 pts 点，随机游走铺满画布
function makeRoads(n, pts, seed = 1) {
  let s = seed
  const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648
  const roads = []
  for (let r = 0; r < n; r++) {
    const x0 = rnd() * W, y0 = rnd() * H
    let x = x0, y = y0, d = rnd() * Math.PI * 2
    const p = [[x, y]]
    for (let i = 1; i < pts; i++) {
      d += (rnd() - 0.5) * 0.6
      x += Math.cos(d) * 4
      y += Math.sin(d) * 4
      p.push([x, y])
    }
    roads.push(p)
  }
  return roads
}

function frame(roads, width, color) {
  ctx.clearRect(0, 0, W, H)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.strokeStyle = color
  ctx.lineWidth = width
  for (const p of roads) {
    ctx.beginPath()
    ctx.moveTo(p[0][0], p[0][1])
    for (let i = 1; i < p.length; i++) ctx.lineTo(p[i][0], p[i][1])
    ctx.stroke()
  }
}

function bench(n, pts, frames = 12) {
  const roads = makeRoads(n, pts)
  // 预热
  frame(roads, 6, '#c5bcb0')
  const t0 = performance.now()
  for (let i = 0; i < frames; i++) frame(roads, 6, '#c5bcb0')
  const ms = (performance.now() - t0) / frames
  return { n, pts, ms, fps: 1000 / ms }
}

console.log('Canvas 2D @ 1920x1080 · 单层描边（Skia）')
console.log('道路数    每路点数   总节点     每帧      帧率')
for (const [n, pts] of [[2000, 50], [5000, 50], [10000, 50], [20000, 50], [40000, 50]]) {
  const r = bench(n, pts)
  console.log(
    String(r.n).padEnd(10) + String(r.pts).padEnd(10) +
    String(r.n * r.pts).padEnd(10) +
    (r.ms.toFixed(1) + ' ms').padEnd(10) +
    r.fps.toFixed(1) + ' fps'
  )
}

// 极端：200 万节点 = 40000 路 × 50 点
const big = bench(40000, 50, 4)
console.log('')
console.log('200 万节点（40000 路 × 50 点）: ' + big.ms.toFixed(0) + ' ms/帧 = ' + big.fps.toFixed(1) + ' fps')
