"""1000x1000 区域：道路位图 -> 骨架 -> 节点/边 -> .ofmp  ── 1px = 15m
v2：用 crossing-number 判分支点(避免阶梯假交叉)；不膨胀聚类；宽度取段中位。
"""
import json
import math
import uuid
from collections import Counter

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

X0, Y0, SZ = 2600, 3600, 1000
M_PER_PX = 15.0

Image.MAX_IMAGE_PIXELS = None
a = np.asarray(Image.open("D:/git工作目录/CitiesMapEditor/src/道路.png").getchannel("A"))[Y0:Y0 + SZ, X0:X0 + SZ]
crop = Image.fromarray(a)

road = a > 110
road = ndimage.binary_closing(road, np.ones((3, 3)))
road = ndimage.binary_opening(road, np.ones((2, 2)))


def zhang_suen(mask):
    cur = mask.copy()
    while True:
        prev = cur.copy()
        for step in (0, 1):
            P = np.pad(cur, 1)
            p2 = P[:-2, 1:-1].astype(np.int16); p3 = P[:-2, 2:].astype(np.int16)
            p4 = P[1:-1, 2:].astype(np.int16); p5 = P[2:, 2:].astype(np.int16)
            p6 = P[2:, 1:-1].astype(np.int16); p7 = P[2:, :-2].astype(np.int16)
            p8 = P[1:-1, :-2].astype(np.int16); p9 = P[:-2, :-2].astype(np.int16)
            B = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9
            seq = [p2, p3, p4, p5, p6, p7, p8, p9, p2]
            A = np.zeros(cur.shape, np.int16)
            for i in range(8):
                A += ((seq[i] == 0) & (seq[i + 1] == 1)).astype(np.int16)
            if step == 0:
                cond = cur & (B >= 2) & (B <= 6) & (A == 1) & ~((p2 & p4 & p6) > 0) & ~((p4 & p6 & p8) > 0)
            else:
                cond = cur & (B >= 2) & (B <= 6) & (A == 1) & ~((p2 & p4 & p8) > 0) & ~((p2 & p6 & p8) > 0)
            cur = cur & ~cond
        if np.array_equal(cur, prev):
            return cur


skel = zhang_suen(road)
dist = ndimage.distance_transform_edt(road)

H, W = skel.shape
ring = [(-1, 0), (-1, 1), (0, 1), (1, 1), (1, 0), (1, -1), (0, -1), (-1, -1)]  # N,NE,E,SE,S,SW,W,NW
Pd = np.pad(skel, 1)
M = np.stack([Pd[1 + dr:1 + dr + H, 1 + dc:1 + dc + W] for dr, dc in ring]).astype(np.int8)
cn = 0.5 * np.abs(np.diff(np.concatenate([M, M[:1]]), axis=0)).sum(axis=0)
cn = np.where(skel, cn, 0)

cnt = M.sum(axis=0)
is_end = skel & (cn <= 1) & (cnt == 1)
is_junc = skel & (cn >= 3)
sp = is_junc | is_end

lab, nlab = ndimage.label(sp, structure=np.ones((3, 3)))
on = skel
nbs = [(-1, -1), (-1, 0), (-1, 1), (0, -1), (0, 1), (1, -1), (1, 0), (1, 1)]

clusters = {}
for r, c in zip(*np.nonzero(sp)):
    clusters.setdefault(int(lab[r, c]), []).append((r, c))
node_of_px, node_xy = {}, {}
for k, pts in clusters.items():
    node_xy[k] = (sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts))
    for p in pts:
        node_of_px[p] = k
print("clusters", len(clusters), "skel px", int(skel.sum()), "junctions", int(is_junc.sum()))


def nbrs(p):
    r, c = p
    return [(r + dr, c + dc) for dr, dc in nbs
            if 0 <= r + dr < H and 0 <= c + dc < W and on[r + dr, c + dc]]


def pure_step(cur, nxt):
    """对角步只有在不构成 2x2 冗余块时才允许（把骨架当作 4-连通曲线来走）。"""
    dr, dc = nxt[0] - cur[0], nxt[1] - cur[1]
    if dr == 0 or dc == 0:
        return True
    a = (cur[0] + dr, cur[1])
    b = (cur[0], cur[1] + dc)
    return not (on[a] or on[b])


used, edges = set(), []
for k, pts in clusters.items():
    for p in pts:
        for q in nbrs(p):
            if q in node_of_px:
                continue
            if not pure_step(p, q):
                continue
            e0 = (p, q) if p <= q else (q, p)
            if e0 in used:
                continue
            used.add(e0)
            path = [p, q]
            prev, cur = p, q
            while cur not in node_of_px:
                cand = [t for t in nbrs(cur) if t != prev and pure_step(cur, t)]
                if not cand:
                    break
                cand.sort(key=lambda t: (abs(t[0] - cur[0]) + abs(t[1] - cur[1]),
                                         ((t, cur) if t <= cur else (cur, t)) in used))
                nxt = cand[0]
                ee = (cur, nxt) if cur <= nxt else (nxt, cur)
                if ee in used:
                    break
                used.add(ee)
                path.append(nxt)
                prev, cur = cur, nxt
            if cur in node_of_px:
                edges.append((k, node_of_px[cur], path))
print("raw edges", len(edges))

# 剪毛刺：短且一端是端点
clean = []
for ka, kb, path in edges:
    if len(path) < 10:
        if is_end[path[-1]] or is_end[path[0]] or ka == kb:
            continue
    if len(path) < 5:
        continue
    clean.append((ka, kb, path))
edges = clean


def rdp(points, eps):
    if len(points) < 3:
        return list(points)
    a0 = np.array(points[0], float); b0 = np.array(points[-1], float)
    ab = b0 - a0; L = float(np.hypot(*ab)); Pp = np.array(points, float); rel = Pp - a0
    d = np.hypot(rel[:, 0], rel[:, 1]) if L < 1e-9 else np.abs(ab[0] * rel[:, 1] - ab[1] * rel[:, 0]) / L
    i = int(np.argmax(d))
    if d[i] > eps:
        return rdp(points[:i + 1], eps)[:-1] + rdp(points[i:], eps)
    return [points[0], points[-1]]


def width_of(path):
    n = len(path)
    lo, hi = int(n * 0.2), max(int(n * 0.8), int(n * 0.2) + 1)
    vals = [2.0 * dist[r, c] for r, c in path[lo:hi] if road[r, c] and dist[r, c] < 16]
    return float(np.median(vals)) if vals else 3.0


def fit_edge(path):
    """方向取首尾连线（对骨架阶梯不敏感），直线判定用最大偏离。"""
    P = np.array([(c, r) for r, c in path], float)
    a0, b0 = P[0], P[-1]
    ab = b0 - a0
    L = float(np.hypot(*ab))
    if L < 1e-6:
        return a0, np.array([1.0, 0.0]), 0.0, False
    v = ab / L
    rel = P - a0
    maxdev = float(np.max(np.abs(ab[0] * rel[:, 1] - ab[1] * rel[:, 0])) / L)
    ang = math.degrees(math.atan2(v[1], v[0])) % 180.0
    straight = (L >= 3)  # 强制直线：拓扑来自骨架，形状拉直
    return a0 + ab * 0.5, v, ang, straight


FITS = []
for ka, kb, path in edges:
    c0, v, ang, st = fit_edge(path)
    if st:
        for t in (0.0, 45.0, 90.0, 135.0):
            if min(abs(ang - t), 180 - abs(ang - t)) < 7.0:
                ang = t
                break
        rad = math.radians(ang)
        v = np.array([math.cos(rad), math.sin(rad)])
    FITS.append({"ka": ka, "kb": kb, "c0": c0, "v": v, "straight": st, "ang": ang})

# 节点坐标 = 入射直线的最小二乘交点（≥2 条直线时）
incident = {}
for F in FITS:
    if F["straight"]:
        incident.setdefault(F["ka"], []).append(F)
        incident.setdefault(F["kb"], []).append(F)
for k, pts in clusters.items():
    base = np.array([sum(p[1] for p in pts) / len(pts), sum(p[0] for p in pts) / len(pts)])
    lines = incident.get(k, [])
    if len(lines) >= 2:
        A = np.array([[-F["v"][1], F["v"][0]] for F in lines])
        b2 = np.array([np.dot(np.array([-F["v"][1], F["v"][0]]), F["c0"]) for F in lines])
        sol, *_ = np.linalg.lstsq(A, b2, rcond=None)
        if np.all(np.isfinite(sol)) and np.hypot(sol[0] - base[0], sol[1] - base[1]) < 25:
            node_xy[k] = sol
        else:
            node_xy[k] = base
    else:
        node_xy[k] = base

measured = [(ka, kb, path, width_of(path), F["straight"], F["ang"])
            for (ka, kb, path), F in zip(edges, FITS)]


ws = np.array([m[3] for m in measured]) if measured else np.array([3.0])
q = {p: float(np.percentile(ws, p)) for p in (15, 35, 55, 75, 90)}
print("width px percentiles", {k: round(v, 2) for k, v in q.items()})


def classify(w):
    if w >= q[90]: return "motorway"
    if w >= q[75]: return "trunk"
    if w >= q[55]: return "primary"
    if w >= q[35]: return "secondary"
    if w >= q[15]: return "tertiary"
    return "street"


nodes, features, node_used = {}, [], {}


def node_id(k):
    if k not in node_used:
        px, py = node_xy[k]
        nid = "n%d" % (len(node_used) + 1)
        nodes[nid] = {"x": round(float(px) * M_PER_PX, 1), "y": round(float(py) * M_PER_PX, 1)}
        node_used[k] = nid
    return node_used[k]


for ka, kb, path, wpx, straight, ang in measured:
    if wpx < 1.2:
        continue
    ids = [node_id(ka)]
    if not straight:
        simp = rdp(path, 1.4)
        for p in simp[1:-1]:
            nid = "p%d" % (len(nodes) + 1)
            nodes[nid] = {"x": round(p[1] * M_PER_PX, 1), "y": round(p[0] * M_PER_PX, 1)}
            ids.append(nid)
    ids.append(node_id(kb))
    if len(ids) < 2:
        continue
    features.append({
        "id": str(uuid.uuid4()),
        "category": "street",
        "geometry": "line",
        "nodes": ids,
        "name": "",
        "level": 0,
        "structure": "ground",
        "style": {"widthM": 60.0},
        "tags": {},
        "routeMembers": [],
        "extensions": {},
        "properties": {},
    })

project = {
    "format": "ofmp", "schemaVersion": 5, "id": str(uuid.uuid4()),
    "name": "道路 1000px 试验", "coordinateSystem": {"type": "local", "unit": "m"},
    "extent": {"width": int(SZ * 15), "height": int(SZ * 15)},
    "nodes": nodes, "features": features, "references": [], "relations": [],
    "styles": {}, "extensions": {},
}
json.dump(project, open("out_1k.ofmp", "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))

ref = Image.new("L", (SZ, SZ), 255)
d = ImageDraw.Draw(ref)
for f in sorted(features, key=lambda f: -f["style"]["widthM"]):
    pts = [(nodes[i]["x"] / 15.0, nodes[i]["y"] / 15.0) for i in f["nodes"]]
    d.line(pts, fill=0, width=max(1, int(round(f["style"]["widthM"] / 15.0))), joint="curve")

cmp_img = Image.new("L", (SZ * 2 + 8, SZ), 128)
cmp_img.paste(crop, (0, 0))
cmp_img.paste(ref, (SZ + 8, 0))
cmp_img.resize((1208, 600), Image.LANCZOS).save("cmp_1k.png")

bx, by, bs = 300, 380, 260
z = Image.new("L", (bs * 2 + 8, bs), 128)
z.paste(crop.crop((bx, by, bx + bs, by + bs)), (0, 0))
z.paste(ref.crop((bx, by, bx + bs, by + bs)), (bs + 8, 0))
z.resize(((bs * 2 + 8) * 2, bs * 2), Image.NEAREST).save("cmp_zoom.png")

cat = Counter(f["category"] for f in features)
stats = {"features": len(features), "nodes": len(nodes), "cat": dict(cat),
         "ofmp_kb": round(__import__("os").path.getsize("out_1k.ofmp") / 1024, 1)}
json.dump(stats, open("stats_1k.json", "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print(json.dumps(stats, ensure_ascii=False))
