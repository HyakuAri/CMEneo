"""位图 -> OFMP 矢量：可行性验证原型。

流程：二值化 -> 道路骨架化(Zhang-Suen) -> 折线追踪 -> RDP 简化 -> 估线宽
      街区色块 -> 连通域 -> 轮廓多边形 -> RDP 简化
      输出标准 .ofmp（schemaVersion 5，官方格式），并把原图内嵌为参考层。

坐标：OFMP 平面坐标以米为单位，原点左上，y 向下，viewBox="0 0 W H"，
所以 像素(col,row) 直接线性映射，无需翻转 y。
"""
import base64
import json
import math
import uuid

import numpy as np
from PIL import Image
from scipy import ndimage

MAP_W_M, MAP_H_M = 12000.0, 8000.0

img = Image.open("in_bitmap.png").convert("L")
arr = np.asarray(img)
H, W = arr.shape
scale = MAP_W_M / W  # 米/像素

# ---------- 1. 道路 ----------
road = arr < 128
road = ndimage.binary_closing(road, np.ones((3, 3)))
road = ndimage.binary_opening(road, np.ones((2, 2)))


def zhang_suen(mask):
    cur = mask.copy()
    while True:
        prev = cur.copy()
        for step in (0, 1):
            P = np.pad(cur, 1)
            p2 = P[:-2, 1:-1]; p3 = P[:-2, 2:]; p4 = P[1:-1, 2:]; p5 = P[2:, 2:]
            p6 = P[2:, 1:-1]; p7 = P[2:, :-2]; p8 = P[1:-1, :-2]; p9 = P[:-2, :-2]
            B = (p2.astype(np.int16) + p3 + p4 + p5 + p6 + p7 + p8 + p9)
            seq = [p2, p3, p4, p5, p6, p7, p8, p9, p2]
            A = np.zeros(cur.shape, np.int16)
            for i in range(8):
                A += ((~seq[i]) & seq[i + 1]).astype(np.int16)
            if step == 0:
                cond = cur & (B >= 2) & (B <= 6) & (A == 1) & (~(p2 & p4 & p6)) & (~(p4 & p6 & p8))
            else:
                cond = cur & (B >= 2) & (B <= 6) & (A == 1) & (~(p2 & p4 & p8)) & (~(p2 & p6 & p8))
            cur = cur & ~cond
        if np.array_equal(cur, prev):
            break
    return cur


skel = zhang_suen(road)
# 线宽：骨架点到背景的距离 * 2
dist = ndimage.distance_transform_edt(road)
srow, scol = np.nonzero(skel)
width_px_at = 2.0 * dist[srow, scol]

pts_set = set(zip(srow.tolist(), scol.tolist()))


def nbrs(p):
    r, c = p
    out = []
    for dr in (-1, 0, 1):
        for dc in (-1, 0, 1):
            if dr == 0 and dc == 0:
                continue
            q = (r + dr, c + dc)
            if q in pts_set:
                out.append(q)
    return out


deg = {p: len(nbrs(p)) for p in pts_set}
visited = set()
paths = []
seeds = [p for p in pts_set if deg[p] != 2]
# 先从端点/交叉点走，覆盖所有"有端点"的线
for s in seeds:
    for n in nbrs(s):
        e = (s, n) if s <= n else (n, s)
        if e in visited:
            continue
        path = [s, n]
        visited.add(e)
        prev, cur = s, n
        while deg.get(cur) == 2:
            nx = [q for q in nbrs(cur) if q != prev]
            if not nx:
                break
            nxt = nx[0]
            ee = (cur, nxt) if cur <= nxt else (nxt, cur)
            if ee in visited:
                break
            visited.add(ee)
            path.append(nxt)
            prev, cur = cur, nxt
        if len(path) >= 2:
            paths.append(path)
# 纯闭环（没有端点的情况）
for p in pts_set:
    if deg.get(p) != 2:
        continue
    for n in nbrs(p):
        e = (p, n) if p <= n else (n, p)
        if e in visited:
            continue
        path = [p, n]
        visited.add(e)
        prev, cur = p, n
        while cur != p:
            nx = [q for q in nbrs(cur) if q != prev]
            if not nx:
                break
            nxt = nx[0]
            ee = (cur, nxt) if cur <= nxt else (nxt, cur)
            if ee in visited:
                break
            visited.add(ee)
            path.append(nxt)
            prev, cur = cur, nxt
        if len(path) >= 4:
            paths.append(path)


def rdp(points, eps):
    if len(points) < 3:
        return list(points)
    a = np.array(points[0], float)
    b = np.array(points[-1], float)
    ab = b - a
    L = np.hypot(*ab)
    P = np.array(points, float)
    rel = P - a
    if L < 1e-9:
        d = np.hypot(rel[:, 0], rel[:, 1])
    else:
        d = np.abs(ab[0] * rel[:, 1] - ab[1] * rel[:, 0]) / L
    i = int(np.argmax(d))
    if d[i] > eps:
        return rdp(points[: i + 1], eps)[:-1] + rdp(points[i:], eps)
    return [points[0], points[-1]]


def _dir(seg, at_start):
    a, b = (seg[0], seg[1]) if at_start else (seg[-1], seg[-2])
    v = np.array([b[0] - a[0], b[1] - a[1]], float)
    n = np.hypot(v[0], v[1])
    return v / n if n else np.zeros(2)


def merge_segments(segs, min_cos=0.8):
    """把在交叉点被切碎、但方向几乎共线的两段接回去（减少碎块）。"""
    segs = [list(s) for s in segs]
    while True:
        index = {}
        for i, s in enumerate(segs):
            index.setdefault(s[0], []).append((i, True))
            index.setdefault(s[-1], []).append((i, False))
        merged = False
        for p, uses in index.items():
            if len(uses) != 2:
                continue
            (i, si), (j, sj) = uses
            if i == j:
                continue
            if float(np.dot(_dir(segs[i], si), _dir(segs[j], sj))) > -min_cos:
                continue
            a = segs[i][::-1] if si else segs[i][:]
            b = segs[j][:] if sj else segs[j][::-1]
            segs[i] = a + b[1:]
            segs.pop(j)
            merged = True
            break
        if not merged:
            return segs


paths = merge_segments(paths)


def path_width(path):
    ws = [2.0 * dist[r, c] for r, c in path if road[r, c]]
    return float(np.median(ws)) if ws else 3.0


lines = []
for path in paths:
    if len(path) < 6:  # 太短的碎片丢掉
        continue
    wpx = path_width(path)
    if wpx < 1.0:
        continue
    simp = rdp(path, 2.5)
    if len(simp) < 2:
        continue
    length_px = sum(math.dist(path[i], path[i + 1]) for i in range(len(path) - 1))
    if length_px < 12:
        continue
    lines.append((simp, wpx, length_px))

# ---------- 2. 街区 ----------
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

block = (arr > 195) & (arr < 250)
block = ndimage.binary_opening(block, np.ones((3, 3)))
block = ndimage.binary_closing(block, np.ones((5, 5)))
lab, n = ndimage.label(block)
blocks = []
for i in range(1, n + 1):
    m = lab == i
    if m.sum() < 800:  # 面积过滤（像素）
        continue
    pad = np.pad(m.astype(float), 1)
    cs = plt.contour(pad, levels=[0.5])
    for seg in cs.allsegs[0]:
        if len(seg) < 8:
            continue
        ring = [(y - 1, x - 1) for x, y in seg]  # contour 给 (x=col, y=row)
        if math.dist(ring[0], ring[-1]) < 1e-6:
            ring = ring[:-1]
        simp = rdp(ring, 2.0)
        if len(simp) < 3:
            continue
        blocks.append(simp)
    plt.close("all")

# ---------- 3. 生成 .ofmp ----------
nodes = {}
features = []


def nid(rc):
    r, c = rc
    key = f"n{len(nodes) + 1}"
    nodes[key] = {"x": round(c * scale, 2), "y": round(r * scale, 2)}
    return key


for simp, wpx, _ in lines:
    ids = [nid(p) for p in simp]
    width_m = round(max(3.0, min(40.0, wpx * scale)), 1)
    cat = "primary" if width_m >= 13 else ("secondary" if width_m >= 8 else "street")
    features.append({
        "id": str(uuid.uuid4()),
        "category": cat,
        "geometry": "line",
        "nodes": ids,
        "name": "",
        "level": 0,
        "structure": "ground",
        "style": {"widthM": width_m},
        "tags": {},
        "routeMembers": [],
        "extensions": {},
        "properties": {},
    })

for simp in blocks:
    ids = [nid(p) for p in simp]
    features.append({
        "id": str(uuid.uuid4()),
        "category": "residential",
        "geometry": "polygon",
        "nodes": ids,
        "holes": [],
        "name": "",
        "level": 0,
        "structure": "ground",
        "style": {},
        "tags": {},
        "routeMembers": [],
        "extensions": {},
        "properties": {},
    })

with open("in_bitmap.png", "rb") as f:
    b64 = base64.b64encode(f.read()).decode()

project = {
    "format": "ofmp",
    "schemaVersion": 5,
    "id": str(uuid.uuid4()),
    "name": "位图导入测试",
    "coordinateSystem": {"type": "local", "unit": "m"},
    "extent": {"width": int(MAP_W_M), "height": int(MAP_H_M)},
    "nodes": nodes,
    "features": features,
    "references": [{
        "id": str(uuid.uuid4()),
        "name": "底图 in_bitmap.png",
        "kind": "image",
        "data": "data:image/png;base64," + b64,
        "x": 0, "y": 0,
        "width": MAP_W_M, "height": MAP_H_M,
        "opacity": 0.5, "visible": True, "rotation": 0, "locked": True,
    }],
    "relations": [],
    "styles": {},
    "extensions": {},
}

with open("out.ofmp", "w", encoding="utf-8") as f:
    json.dump(project, f, ensure_ascii=False, indent=1)

n_line = sum(1 for f in features if f["geometry"] == "line")
n_poly = sum(1 for f in features if f["geometry"] == "polygon")
report = {
    "bitmap_px": [W, H],
    "extent_m": [MAP_W_M, MAP_H_M],
    "meters_per_px": scale,
    "skel_px": int(skel.sum()),
    "raw_paths": len(paths),
    "features_line": n_line,
    "features_polygon": n_poly,
    "nodes": len(nodes),
    "widths_m": sorted({f["style"].get("widthM") for f in features if f["geometry"] == "line"}),
    "ofmp_bytes": __import__("os").path.getsize("out.ofmp"),
}
with open("report.json", "w", encoding="utf-8") as f:
    json.dump(report, f, ensure_ascii=False, indent=1)
print(json.dumps(report, ensure_ascii=False, indent=1))
