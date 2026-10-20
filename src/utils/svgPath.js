/**
 * SVG path 数值变换（第 11 步 POI 用）
 *
 * transformPathD(d, { sx, sy, tx, ty })：把 path 命令串中的每个坐标点做仿射变换
 *   x' = x * sx + tx，y' = y * sy + ty。输出统一为绝对坐标（大写命令）。
 *
 * 用途：
 *   - 内置图标（Remix Icon，24×24 viewBox）缩放平移到水滴头部圆心；
 *   - 用户导入的自定义 SVG path 归一化到目标区域。
 *
 * 支持命令：M L H V C S Q T A Z（含相对小写）；S/T 的"反射控制点"按规范推导
 * （前一命令为 C/S 或 Q/T 时取镜像，否则取当前点）；A（椭圆弧）变换 rx/ry 与终点。
 * 数值输出统一 round 3 位小数。
 */

function tokenize(d) {
  const out = []
  const re = /[a-zA-Z]|-?\d*\.?\d+(?:e[+-]?\d+)?/g
  let m
  while ((m = re.exec(d))) out.push(m[0])
  return out
}

/** 每个命令的坐标参数个数（绝对/相对共用同一计数） */
const ARGS = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 }

export function transformPathD(d, { sx = 1, sy = sx, tx = 0, ty = 0 } = {}) {
  if (typeof d !== 'string' || !d) return ''
  const tokens = tokenize(d)
  const out = []
  let i = 0
  let cmd = null
  let x = 0 // 当前绝对点
  let y = 0
  let prevCtl = null // 上一 C/S/Q/T 的末控制点（绝对）
  let prevCtlCmd = null // 'c' | 's' | 'q' | 't'

  const F = (v) => Math.round(v * 1000) / 1000
  const PT = (px, py) => `${F(px * sx + tx)},${F(py * sy + ty)}`

  // S/T 反射控制点：前一命令匹配时取当前点镜像，否则=当前点
  const reflect = (kinds) =>
    prevCtl && kinds.includes(prevCtlCmd) ? { x: 2 * x - prevCtl.x, y: 2 * y - prevCtl.y } : { x, y }

  while (i < tokens.length) {
    const tok = tokens[i]
    if (/[a-zA-Z]/.test(tok)) {
      cmd = tok
      i++
      if (cmd.toLowerCase() === 'z') {
        out.push('Z')
        prevCtl = null
        prevCtlCmd = null
        continue
      }
    } else if (!cmd) {
      break
    }
    const lower = cmd.toLowerCase()
    const abs = cmd === cmd.toUpperCase()
    const n = ARGS[lower]
    if (n == null) {
      cmd = null
      continue
    }
    if (i + n > tokens.length) break
    const a = tokens.slice(i, i + n).map(Number)
    i += n

    // 相对命令链式累加：依次把每个点加到上一个绝对点上
    const chain = (count) => {
      const pts = []
      let px = x
      let py = y
      for (let k = 0; k < count; k++) {
        px = abs ? a[k * 2] : px + a[k * 2]
        py = abs ? a[k * 2 + 1] : py + a[k * 2 + 1]
        pts.push({ x: px, y: py })
      }
      return pts
    }

    if (lower === 'm') {
      const p = chain(1)[0]
      out.push('M', PT(p.x, p.y))
      x = p.x
      y = p.y
      prevCtl = null
      prevCtlCmd = null
    } else if (lower === 'l') {
      const p = chain(1)[0]
      out.push('L', PT(p.x, p.y))
      x = p.x
      y = p.y
      prevCtl = null
      prevCtlCmd = null
    } else if (lower === 'h') {
      const ax = abs ? a[0] : x + a[0]
      out.push('L', PT(ax, y))
      x = ax
      prevCtl = null
      prevCtlCmd = null
    } else if (lower === 'v') {
      const ay = abs ? a[0] : y + a[0]
      out.push('L', PT(x, ay))
      y = ay
      prevCtl = null
      prevCtlCmd = null
    } else if (lower === 'c') {
      const pts = chain(3)
      out.push('C', pts.map((p) => PT(p.x, p.y)).join(' '))
      x = pts[2].x
      y = pts[2].y
      prevCtl = pts[1]
      prevCtlCmd = 'c'
    } else if (lower === 's') {
      const c1 = reflect(['c', 's'])
      const pts = chain(2)
      out.push('C', `${PT(c1.x, c1.y)} ${PT(pts[0].x, pts[0].y)} ${PT(pts[1].x, pts[1].y)}`)
      x = pts[1].x
      y = pts[1].y
      prevCtl = pts[0]
      prevCtlCmd = 's'
    } else if (lower === 'q') {
      // 规范：Q 的 ctl 与终点都相对"当前点"（相对命令时）
      const ctl = abs ? { x: a[0], y: a[1] } : { x: x + a[0], y: y + a[1] }
      const ex = abs ? a[2] : x + a[2]
      const ey = abs ? a[3] : y + a[3]
      out.push('Q', `${PT(ctl.x, ctl.y)} ${PT(ex, ey)}`)
      x = ex
      y = ey
      prevCtl = ctl
      prevCtlCmd = 'q'
    } else if (lower === 't') {
      const ctl = reflect(['q', 't'])
      const ex = abs ? a[0] : x + a[0]
      const ey = abs ? a[1] : y + a[1]
      out.push('Q', `${PT(ctl.x, ctl.y)} ${PT(ex, ey)}`)
      x = ex
      y = ey
      prevCtl = ctl
      prevCtlCmd = 't'
    } else if (lower === 'a') {
      const rx0 = a[0] * sx
      const ry0 = a[1] * sy
      const ax = abs ? a[5] : x + a[5]
      const ay = abs ? a[6] : y + a[6]
      out.push('A', `${F(rx0)},${F(ry0)} ${a[2]} ${a[3]} ${a[4]} ${PT(ax, ay)}`)
      x = ax
      y = ay
      prevCtl = null
      prevCtlCmd = null
    }
  }
  return out.join(' ')
}
