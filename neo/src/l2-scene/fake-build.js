/**
 * l2-scene · 临时假 Scene 构建器（**波次 2 由 `build.js` 取代，届时删除本文件**）
 *
 * 为什么现在要有它：波次 0 的目标是"第 5 个文件写完就有一个能看的系统"，
 * 但真正的 `buildScene`（LOD / 裁剪 / 排序 / 样式解析）是波次 2 的活。
 * 所以这里放一个**只够画出图**的最小实现：
 *   可见要素 -> DrawItem -> 按 z 字典序排好
 *
 * 它**不是** buildScene 的雏形，故意不做的事（避免被误当成实现基线）：
 * - 不查 catalog、不算断面 band（`profile` 不为 null 的路也按总宽画一条带子）
 * - 不裁剪（视口外也进 items）、不选 LOD、不做端帽压制、不做重叠求交
 * - 不算路名（第 6.12 节的 textPath 是波次 3）
 *
 * 纯函数、零 DOM：可以纯 node 测试（`tests/unit/fake-build.test.js`），
 * 这是它能被信任的前提 —— 否则"能看"只是我自己说能看。
 */

import { boundsOfPoints, mergeBounds } from '../l0-geom/vector.js'
import { sectionOf, shiftPath } from '../l1-profile/section.js'
import { edgeWidth, scaledSectionWidths } from '../l1-style/width.js'

/** 100% 缩放（附录 B） */
export const BASE_SCALE = 1000

// 描边外扩宽度统一由 `l1-style/width` 提供（第 5.4 节 edge 钳制），这里只是转出去给旧调用方
export { edgeWidth }

/**
 * 排序分组（真正的 paintClass 分层在波次 2 的 `l2-scene/sort`）：
 * 面 < 所有 casing < 所有 surface < 铁路 < 标注/图标。
 * casing 全部先于 surface 画，是为了让描边不压住别人的路面（第 2.4 节：不用宽度差补偿）。
 */
/**
 * 排序分层。
 *
 * **最外层是"层"（layer），不是"描边/路面"** —— 这一条是跨层覆盖的本质：
 * 桥在地面路之上时，桥的**整条（casing + surface）**都要盖住地面路的 casing 与 surface；
 * 如果先把"所有 casing"画完再画"所有 surface"，地面路的路面会反过来切进桥的描边，
 * 看着就像桥被挖了一条缝（第一批 005 的样子）。
 *
 * 层内仍然 casing 全部先于 surface：这样同层路口不会互相压出描边双重线
 * （真正的 casing mask 在波次 1 的 l1-derive，这里只是"同层不糊"的最小保证）。
 *
 * 真值来源是第 4.7 节的 paintClass 分层（9 带 × 3 结构 × level）；
 * 本文件的 LAYER/GROUP 只是它的临时替身，波次 2 的 `l2-scene/sort` 接管。
 */
export const LAYER = { area: -10, tunnel: -1, ground: 0, bridge: 1, top: 9 }
export const GROUP = { area: 0, casing: 1, surface: 2, rail: 3, label: 4 }

/** 描边外扩宽度（第 5.4 节）：**线宽与道路多宽无关**，只随缩放变 —— 实现在 `l1-style/width` */

function gradeRank(category) {
  return { expressway: 3, motorway: 3, primary: 2, secondary: 1, branch: 0 }[category] ?? 0
}

/**
 * 一行 z 是字典序比较键（types.js：z 按数组字典序升序绘制）：
 * `[层, 层内阶段, 高度z, -等级, 序号]`
 * 层 → 阶段（casing < surface）→ 段级 z → 等级（高的后画）→ 稳定序号。
 */
function zKey(layer, group, z, grade, seq) {
  return [layer, group, Math.round((z ?? 0) * 1e6) / 1e6, -grade, seq]
}

function compareZ(a, b) {
  const n = Math.min(a.length, b.length)
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return a[i] - b[i]
  return a.length - b.length
}

function baseStyle(over) {
  return {
    fill: 'none',
    stroke: 'none',
    width: 0,
    dash: null,
    opacity: 1,
    lineCap: 'round',
    lineJoin: 'round',
    fontSize: 17,
    fontFamily: 'system-ui, -apple-system, "Segoe UI", "Noto Sans SC", sans-serif',
    ...over,
  }
}

function averageZ(points) {
  let sum = 0
  let n = 0
  for (let k = 2; k < points.length; k += 7) {
    sum += points[k]
    n += 1
  }
  return n ? sum / n : 0
}

/**
 * 内容包围盒（区域/道路/铁路/POI）。
 * TODO 波次 1：搬到 l0-geom/view.js（与 Camera.viewportWorldBounds 同族）。
 * @returns {{minX:number,minY:number,maxX:number,maxY:number}|null}
 */
export function projectBounds(project) {
  let b = null
  for (const r of project.regions) {
    b = mergeBounds(b, boundsOfPoints(r.points))
    for (const p of r.pieces ?? []) b = mergeBounds(b, boundsOfPoints(p))
  }
  for (const r of project.roads) b = mergeBounds(b, boundsOfPoints(r.points))
  for (const r of project.rails) b = mergeBounds(b, boundsOfPoints(r.points))
  for (const p of project.pois) b = mergeBounds(b, { minX: p.x, minY: p.y, maxX: p.x, maxY: p.y })
  return b
}

/**
 * Project -> Scene（假实现，见文件头）。
 * @param {import('./types.js').Project} project
 * @param {import('./types.js').View} view
 * @returns {import('./types.js').Scene}
 */
export function buildFakeScene(project, view) {
  const items = []
  let seq = 0

  for (const region of project.regions) {
    if (!region.visible) continue
    const subpaths = []
    for (const piece of region.pieces ?? []) subpaths.push(piece)
    for (const rings of region.holes ?? []) for (const hole of rings) subpaths.push(hole)
    items.push({
      key: `area:${region.id}:0`,
      kind: 'area',
      z: zKey(LAYER.area, GROUP.area, region.z, 0, seq++),
      // E-5：**地块的环带手柄**，所以走 `bezier`（`polygon` 会忽略手柄、把曲线拍成多边形）；
      // 填充语义不变（`closed` + `subpaths` 按 evenodd 挖洞，第 4.3 节）。
      geometry: { type: 'bezier', points: region.points, closed: true, subpaths },
      // 区域常态无描边（第 2.4 节 E6）；选中强调边框属于 decorations
      style: baseStyle({ fill: region.fill, opacity: region.opacity }),
    })
  }

  for (const road of project.roads) {
    if (!road.visible) continue
    // 决策 D12：宽度与车道由 l1-profile 展开，D4 曲线由 l1-style 逐分量折算成屏幕 px
    const { section } = sectionOf(road)
    const px = scaledSectionWidths(section, view)
    const grade = gradeRank(road.category)
    const z = averageZ(road.points)
    // 两段独立道路：每条车行道各自 casing + surface；中间那道缝**什么都不画**（D12 · 12.3）
    // 结构（桥/隧/地面）永远是整条路的属性，两条车行道同结构，不允许单边改
    for (const cw of px.carriageways) {
      // 未分离路只有一段，key 沿用历史的 `:0`（`casing:road_1:0`）；
      // 分离路两段，key 用 `:L` / `:R` 区分（波次 2 的 build 还会再拼上 level 段号）
      const part = px.carriageways.length === 1 ? '0' : cw.side
      const worldOffset = view.scale > 0 ? cw.offset / view.scale : 0
      const points = worldOffset !== 0 ? shiftPath(road.points, worldOffset, { closed: road.closed }) : road.points
      const geometry = { type: 'bezier', points, closed: road.closed }
      items.push({
        key: `casing:${road.id}:${part}`,
        kind: 'casing',
        z: zKey(road.level, GROUP.casing, z, grade, seq++),
        geometry,
        style: baseStyle({ stroke: road.style.stroke, width: cw.width + 2 * edgeWidth(view) }),
      })
      items.push({
        key: `surface:${road.id}:${part}`,
        kind: 'surface',
        z: zKey(road.level, GROUP.surface, z, grade, seq++),
        geometry,
        style: baseStyle({ fill: road.style.fill, width: cw.width }),
      })
    }
  }

  for (const rail of project.rails) {
    if (!rail.visible) continue
    items.push({
      key: `surface:${rail.id}:0`,
      kind: 'surface',
      z: zKey(LAYER.ground, GROUP.rail, rail.z, 9, seq++),
      geometry: { type: 'bezier', points: rail.points, closed: rail.closed },
      style: baseStyle({
        fill: rail.style.fill,
        stroke: rail.style.stroke,
        width: rail.style.width,
        dash: rail.style.dash,
      }),
    })
  }

  for (const poi of project.pois) {
    if (!poi.visible) continue
    items.push({
      key: `icon:${poi.id}`,
      kind: 'icon',
      z: zKey(LAYER.top, GROUP.label, 0, 0, seq++),
      geometry: { type: 'point', points: [poi.x, poi.y], closed: false },
      style: baseStyle({ fill: poi.color }),
    })
  }

  items.sort((a, b) => compareZ(a.z, b.z))
  return {
    view,
    zoom: view.scale / BASE_SCALE,
    lodLevel: 0,
    key: `fake:${project.meta?.name ?? ''}:${items.length}`,
    items,
    decorations: [],
    images: [],
  }
}
