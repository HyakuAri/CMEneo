"""道路位图 -> OFMP 线段（最终版，一次成）

库：scikit-image 0.26（skeletonize / medial 距离）+ scipy
策略（保守，不再全局强制拉直）：
  1 alpha>32 -> 闭运算 -> skeletonize(lee)
  2 crossing-number 判端点/交叉 -> 簇 -> 节点
  3 4-连通追踪 -> 边 -> 剪毛刺
  4 每条边局部拟合：maxdev<1.5 且长度>=12 才拉直，否则 RDP 折线
  5 节点坐标：>=2 条直线取最小二乘交点（限 20px），否则用簇质心
  6 补漏：骨架中距离已有线 >2px 的点聚类，长段直接补成线
  7 输出 .ofmp（统一 60m / street）
"""
import json
import math
import sys
import uuid

sys.path.insert(0, r"D:\git工作目录\CitiesMapEditor\_ref\pylibs")

import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from scipy import ndimage
from skimage.morphology import skeletonize

X0, Y0 = int(sys.argv[1]), int(sys.argv[2])
SZ = 1000
TAG = sys.argv[3]
M_PER_PX = 15.0
WIDTH_M = 60.0
ALPHA_T = 32
STRAIGHT_MAXDEV = 1.5
STRAIGHT_MINLEN = 12.0
TIP_MERGE = 9.0
COVER_TOL = 2.0
PATCH_MIN = 25.0

Image.MAX_IMAGE_PIXELS = None
alpha = np.asarray(
    Image.open("D:/git工作目录/CitiesMapEditor/src/道路.png").getchannel("A")
)[Y0:Y0 + SZ, X0:X0 + SZ]
crop = Image.fromarray(alpha)

mask = alpha > ALPHA_T
mask = ndimage.binary_closing(mask, np.ones((3, 3)))
mask = ndimage.binary_opening(mask, np.ones((2, 2)))

skel = skeletonize(mask)
H, W = skel.shape
print("skeleton px", int(skel.sum()))

# ---- crossing number ----
ring = [(-1, 0), (-1, 1), (0, 1), (1, 1), (1, 0), (1, -1), (0, -1), (-1, -1)]
Pd = np.pad(skel, 1)
M = np.stack([Pd[1 + dr:1 + dr + H, 1 + dc:1 + dc + W] for dr, dc in ring]).astype(np.int8)
cn = 0.5 * np.abs(np.diff(np.concatenate([M, M[:1]]), axis=0)).sum(axis=0)
cn = np.where(skel, cn, 0)
cnt = M.sum(axis=0).astype(np.int16)
is_end = skel & (cn <= 1) & (cnt == 1)
is_junc = skel & (cn >= 3)
sp = is_end | is_junc

lab, _ = ndimage.label(sp, structure=np.ones((3, 3)))
clusters = {}
for r, c in zip(*np.nonzero(sp)):
    clusters.setdefault(int(lab[r, c]), []).append((int(r), int(c)))
node_of_px = {}
for k, pts in clusters.items():
    for p in pts:
        node_of_px[p] = k

on = [[False] * W for _ in range(H)]
for r, c in zip(*np.nonzero(skel)):
    on[r][c] = True
nbs = [(-1, -1), (-1, 0), (-1, 1), (0, -1), (0, 1), (1, -1), (1, 0), (1, 1)]


def nbrs(p):
    r, c = p
    return [(r + dr, c + dc) for dr, dc in nbs
            if 0 <= r + dr < H and 0 <= c + dc < W and on[r + dr][c + dc]]


def pure_step(cur, nxt):
    dr, dc = nxt[0] - cur[0], nxt[1] - cur[1]
    if dr == 0 or dc == 0:
        return True
    a = (cur[0] + dr, cur[1])
    b = (cur[0], cur[1] + dc)
    return not (0 <= a[0] < H and 0 <= a[1] < W and on[a[0]][a[1]]) and not (
        0 <= b[0] < H and 0 <= b[1] < W and on[b[0]][b[1]])


used, edges = set(), []
for k, pts in clusters.items():
    for p in pts:
        for q in nbrs(p):
            if q in node_of_px or not pure_step(p, q):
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

clean = []
for ka, kb, path in edges:
    if len(path) < 5:
        continue
    if len(path) < 10 and (is_end[path[0]] or is_end[path[-1]] or ka == kb):
        continue
    clean.append((ka, kb, path))
edges = clean
print("edges", len(edges))


def rdp(points, eps):
    if len(points) < 3:
        return list(points)
    a0 = np.array(points[0], float)
    b0 = np.array(points[-1], float)
    ab = b0 - a0
    L = float(np.hypot(*ab))
    Pp = np.array(points, float)
    rel = Pp - a0
    d = np.hypot(rel[:, 0], rel[:, 1]) if L < 1e-9 else np.abs(ab[0] * rel[:, 1] - ab[1] * rel[:, 0]) / L
    i = int(np.argmax(d))
    if d[i] > eps:
        return rdp(points[:i + 1], eps)[:-1] + rdp(points[i:], eps)
    return [points[0], points[-1]]


# ---- 拟合 + 节点 ----
FITS = []
for ka, kb, path in edges:
    P = np.array([(c, r) for r, c in path], float)
    a0, b0 = P[0], P[-1]
    ab = b0 - a0
    L = float(np.hypot(*ab))
    if L < 1e-6:
        FITS.append({"ka": ka, "kb": kb, "c": P.mean(0), "v": np.array([1.0, 0.0]), "straight": False})
        continue
    v = ab / L
    rel = P - a0
    maxdev = float(np.max(np.abs(ab[0] * rel[:, 1] - ab[1] * rel[:, 0])) / L)
    st = (maxdev < STRAIGHT_MAXDEV) and (L >= STRAIGHT_MINLEN)
    FITS.append({"ka": ka, "kb": kb, "c": a0 + ab * 0.5, "v": v, "straight": st})

incident = {}
for F in FITS:
    if F["straight"]:
        incident.setdefault(F["ka"], []).append(F)
        incident.setdefault(F["kb"], []).append(F)

node_xy = {}
for k, pts in clusters.items():
    base = np.array([sum(p[1] for p in pts) / len(pts), sum(p[0] for p in pts) / len(pts)])
    lines = incident.get(k, [])
    solved = None
    if len(lines) >= 2:
        A = np.array([[-F["v"][1], F["v"][0]] for F in lines])
        b2 = np.array([np.dot([-F["v"][1], F["v"][0]], F["c"]) for F in lines])
        sol, *_ = np.linalg.lstsq(A, b2, rcond=None)
        if np.all(np.isfinite(sol)) and math.hypot(sol[0] - base[0], sol[1] - base[1]) < 20:
            solved = sol
    node_xy[k] = solved if solved is not None else base

nodes, features, node_used = {}, [], {}


def node_id(k):
    if k not in node_used:
        x, y = float(node_xy[k][0]), float(node_xy[k][1])
        nid = "n%d" % (len(node_used) + 1)
        nodes[nid] = {"x": round(x * M_PER_PX, 1), "y": round(y * M_PER_PX, 1)}
        node_used[k] = nid
    return node_used[k]


def new_point(px, py):
    nid = "p%d" % (len(nodes) + 1)
    nodes[nid] = {"x": round(px * M_PER_PX, 1), "y": round(py * M_PER_PX, 1)}
    return nid


def add_feature(ids):
    features.append({
        "id": str(uuid.uuid4()), "category": "street", "geometry": "line", "nodes": ids,
        "name": "", "level": 0, "structure": "ground",
        "style": {"widthM": WIDTH_M},
        "tags": {}, "routeMembers": [], "extensions": {}, "properties": {},
    })


for F, (ka, kb, path) in zip(FITS, edges):
    ids = [node_id(ka)]
    if not F["straight"]:
        for p in rdp(path, 1.4)[1:-1]:
            ids.append(new_point(p[1], p[0]))
    ids.append(node_id(kb))
    if len(ids) < 2 or (ids[0] == ids[-1] and len(ids) < 3):
        continue
    add_feature(ids)
print("features (skeleton)", len(features), "nodes", len(nodes))

# ---- 补漏：未被覆盖的骨架长段 ----
draw = Image.new("L", (SZ, SZ), 0)
d = ImageDraw.Draw(draw)
for f in features:
    pts = [(nodes[i]["x"] / M_PER_PX, nodes[i]["y"] / M_PER_PX) for i in f["nodes"]]
    d.line(pts, fill=255, width=max(2, int(WIDTH_M / M_PER_PX)))
gen = np.asarray(draw) > 0
dist = ndimage.distance_transform_edt(~gen)
miss = skel & (dist > COVER_TOL)
mlab, mn = ndimage.label(miss, structure=np.ones((3, 3)))
print("miss blobs", mn, "miss px", int(miss.sum()))

patched = 0
for i in range(1, mn + 1):
    ys, xs = np.nonzero(mlab == i)
    if len(ys) < 12:
        continue
    pts = np.stack([xs, ys], axis=1).astype(float)
    c0 = pts.mean(0)
    _, _, vt = np.linalg.svd(pts - c0, full_matrices=False)
    pts = pts[np.argsort((pts - c0) @ vt[0])]
    a0, b0 = pts[0], pts[-1]
    L = math.hypot(*(b0 - a0))
    if L < PATCH_MIN:
        continue
    # 端点吸附到已有节点
    def snap(p):
        best, bd = None, TIP_MERGE
        for k, xy in node_xy.items():
            dd = math.hypot(xy[0] - p[0], xy[1] - p[1])
            if dd < bd:
                best, bd = k, dd
        return (best, None) if best is not None else (None, p)

    k1, p1 = snap(a0)
    k2, p2 = snap(b0)
    ids = [node_id(k1) if k1 is not None else new_point(*p1)]
    ab = b0 - a0
    rel = pts - a0
    dev = float(np.max(np.abs(ab[0] * rel[:, 1] - ab[1] * rel[:, 0])) / max(L, 1e-6))
    if dev > 2.5:
        for p in rdp([tuple(q) for q in pts], 1.6)[1:-1]:
            ids.append(new_point(p[0], p[1]))
    ids.append(node_id(k2) if k2 is not None else new_point(*p2))
    if len(ids) < 2 or ids[0] == ids[-1]:
        continue
    add_feature(ids)
    patched += 1
print("patched segments", patched, "features total", len(features), "nodes", len(nodes))

project = {
    "format": "ofmp", "schemaVersion": 5, "id": str(uuid.uuid4()),
    "name": f"1000px {TAG}", "coordinateSystem": {"type": "local", "unit": "m"},
    "extent": {"width": int(SZ * M_PER_PX), "height": int(SZ * M_PER_PX)},
    "nodes": nodes, "features": features, "references": [], "relations": [],
    "styles": {}, "extensions": {},
}
json.dump(project, open(f"out_{TAG}.ofmp", "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))

# ---- 诊断 ----
draw2 = Image.new("L", (SZ, SZ), 0)
d2 = ImageDraw.Draw(draw2)
for f in features:
    pts = [(nodes[i]["x"] / M_PER_PX, nodes[i]["y"] / M_PER_PX) for i in f["nodes"]]
    d2.line(pts, fill=255, width=2)
gen2 = np.asarray(draw2) > 0
dist2 = ndimage.distance_transform_edt(~gen2)
dv = dist2[skel]
hit = dv <= 2.0
hit_rate = float(hit.mean())

extra = gen2 & ~ndimage.binary_dilation(mask, np.ones((3, 3)))
extra_ratio = float(extra.sum() / max(gen2.sum(), 1))

deg = {}
for f in features:
    for n in (f["nodes"][0], f["nodes"][-1]):
        deg[n] = deg.get(n, 0) + 1
dangling = sum(1 for v in deg.values() if v == 1)

rgb = np.zeros((SZ, SZ, 3), np.uint8)
rgb[mask] = (45, 45, 45)
r, c = np.nonzero(skel)
rgb[r[hit], c[hit]] = (60, 220, 120)
rgb[r[~hit], c[~hit]] = (255, 70, 70)
rgb[extra] = (90, 140, 255)
Image.fromarray(rgb).resize((900, 900), Image.LANCZOS).save(f"diag_{TAG}.png")

bx, by, bs = 300, 380, 260
Image.fromarray(rgb[by:by + bs, bx:bx + bs]).resize((bs * 3, bs * 3), Image.NEAREST).save(f"diag_{TAG}_zoom.png")

ref = Image.new("L", (SZ, SZ), 255)
d3 = ImageDraw.Draw(ref)
for f in features:
    pts = [(nodes[i]["x"] / M_PER_PX, nodes[i]["y"] / M_PER_PX) for i in f["nodes"]]
    d3.line(pts, fill=0, width=max(1, int(WIDTH_M / M_PER_PX)))
cmp_img = Image.new("L", (SZ * 2 + 8, SZ), 128)
cmp_img.paste(crop, (0, 0))
cmp_img.paste(ref, (SZ + 8, 0))
cmp_img.resize((1208, 600), Image.LANCZOS).save(f"cmp_{TAG}.png")

stats = {
    "features": len(features), "nodes": len(nodes),
    "skel_px": int(skel.sum()), "hit_rate": round(hit_rate, 4),
    "extra_ratio": round(extra_ratio, 4), "dangling_ends": dangling,
    "patched": patched,
    "ofmp_kb": round(__import__("os").path.getsize(f"out_{TAG}.ofmp") / 1024, 1),
}
stats["tag"] = TAG
print(json.dumps(stats, ensure_ascii=False))
