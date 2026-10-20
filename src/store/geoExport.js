/**
 * GeoJSON 导出（第 16 步：导出与分享 · 可选扩展，用户确认只做 GeoJSON）
 *
 * 纯数据转换（无 DOM 依赖，可单测）：
 *   道路（开环 LineString / 闭环 Polygon）、区域（Polygon，恒闭合）、
 *   铁路（同道路）、POI（Point，尖端锚点）。
 * 坐标为世界单位（虚构本地坐标系）：1 世界单位 = crs.scale km；
 * FeatureCollection 以 crs 注明本地单位，不做经纬度换算。
 */

import { nodeList } from '../models/nodes.js'
import { regionPieces, regionHolesOf } from '../core/regionBoolean.js'

/** 节点数组 -> 坐标对 [[x,y],...]（只取节点坐标，不含贝塞尔手柄） */
function toCoords(points) {
  return nodeList(points).map((n) => [n.x, n.y])
}

/** 线/面几何：开环 -> LineString；闭环 -> Polygon（首尾闭合环） */
function lineOrPolygon(coords, closed) {
  if (closed && coords.length >= 3) {
    return {
      type: 'Polygon',
      coordinates: [[...coords, coords[0]]],
    }
  }
  return { type: 'LineString', coordinates: coords }
}

/** 道路 -> Feature（properties 含 id/z/样式/宽度/闭合） */
export function roadToGeoJson(road) {
  return {
    type: 'Feature',
    properties: {
      kind: 'road',
      id: road.id,
      z: road.z ?? 0,
      preset: road.preset ?? null,
      styleId: road.styleId ?? null,
      width: road.width ?? null,
      fill: road.fill ?? null,
      stroke: road.stroke ?? null,
      closed: !!road.closed,
    },
    geometry: lineOrPolygon(toCoords(road.points), road.closed),
  }
}

/** 区域 -> Feature（单块 = Polygon；多块（第 21 步合并产物）= MultiPolygon；第 22 步含洞） */
export function regionToGeoJson(region) {
  const pieces = regionPieces(region)
  const holesOf = regionHolesOf(region)
  const polys = []
  for (let i = 0; i < pieces.length; i++) {
    const ring = toCoords(pieces[i])
    if (ring.length < 3) continue
    const poly = [[...ring, ring[0]]]
    for (const hraw of holesOf[i] || []) {
      const h = toCoords(hraw)
      if (h.length >= 3) poly.push([...h, h[0]])
    }
    polys.push(poly)
  }
  const geometry =
    polys.length > 1
      ? { type: 'MultiPolygon', coordinates: polys }
      : polys.length === 1
        ? { type: 'Polygon', coordinates: polys[0] }
        : { type: 'Polygon', coordinates: [] }
  return {
    type: 'Feature',
    properties: {
      kind: 'region',
      id: region.id,
      type: region.type ?? 'land',
      preset: region.preset ?? region.type ?? 'land',
      z: region.z ?? 0,
      fill: region.fill ?? null,
      opacity: region.opacity ?? 1,
      pieces: polys.length,
      holes: polys.reduce((n, p) => n + p.length - 1, 0),
    },
    geometry,
  }
}

/** 铁路 -> Feature（同道路几何规则） */
export function railToGeoJson(rail) {
  return {
    type: 'Feature',
    properties: {
      kind: 'rail',
      id: rail.id,
      z: rail.z ?? 0,
      preset: rail.preset ?? null,
      width: rail.width ?? null,
      fill: rail.fill ?? null,
      stroke: rail.stroke ?? null,
      dashed: !!rail.dashed,
      closed: !!rail.closed,
    },
    geometry: lineOrPolygon(toCoords(rail.points), rail.closed),
  }
}

/** POI -> Feature（Point，尖端锚点 = poi.x/y） */
export function poiToGeoJson(poi) {
  return {
    type: 'Feature',
    properties: {
      kind: 'poi',
      id: poi.id,
      icon: poi.icon ?? 'default',
      label: poi.label ?? '',
      color: poi.color ?? null,
      fixed: !!poi.fixed,
    },
    geometry: { type: 'Point', coordinates: [poi.x, poi.y] },
  }
}

/** 整张地图 -> GeoJSON FeatureCollection */
export function mapToGeoJSON(map) {
  map = map || {}
  const asArray = (v) => (Array.isArray(v) ? v : [])
  const features = []
  for (const r of asArray(map.roads)) features.push(roadToGeoJson(r))
  for (const r of asArray(map.regions)) features.push(regionToGeoJson(r))
  for (const r of asArray(map.rails)) features.push(railToGeoJson(r))
  for (const p of asArray(map.pois)) features.push(poiToGeoJson(p))
  return {
    type: 'FeatureCollection',
    crs: {
      type: 'name',
      properties: { name: 'urn:cities-map-editor:local' },
    },
    features,
  }
}

/** 导出 GeoJSON 文件（下载 .geojson） */
export function downloadGeoJSON(map, name = 'cities-map.geojson') {
  const blob = new Blob([JSON.stringify(mapToGeoJSON(map), null, 2)], {
    type: 'application/geo+json',
  })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  URL.revokeObjectURL(url)
}
