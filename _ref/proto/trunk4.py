"""干道图层 -> OFMP：按链分类（同一条路不因路口被切成两色）

1 alpha>32 -> 闭 -> skeletonize
2 CN 判端点/交叉 -> 簇；4-连通追踪 -> 边
3 每条边沿路径采样宽度（距离变换 x2）
4 链合并：节点处取最"直"的一对边（夹角 >150°）且宽度相近（差 <4px）→ 串成一条
5 按链的宽度中位数分类：>=13px trunk，否则 secondary；widthM 用链实测
6 补漏：未覆盖骨架 BFS 追踪（点列有序）
"""
import json
import math
import sys
import uuid
from collections import Counter

sys.path.insert(0, r"D:\git工作目录\CitiesMapEditor\_ref\pylibs")

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage
from skimage.morphology import skeletonize
from shapely.geometry import LineString

X0, Y0 = int(sys.argv[1]), int(sys.argv[2])
TAG = sys.argv[3]
SZ = 1000
M = 15.0
TRUNK_PX = 13.0
WIDTH_TOL = 4.0

Image.MAX_IMAGE_PIXELS = None
alpha = np.asarray(
    Image.open("D:/git工作目录/CitiesMapEditor/src/道路.png").getchannel("A")
)[Y0:Y0 + SZ, X0:X0 + SZ]

mask = alpha > 32
mask = ndimage.binary_closing(mask, np.ones((3, 3)))
mask = ndimage.binary_opening(mask, np.ones((2, 2)))
dt = ndimage.distance_transform_edt(mask)
skel = skeletonize(mask)
H, W = skel.shape

trunk_alpha = np.asarray(
    Image.open("D:/git工作目录/CitiesMapEditor/src/干道.png").getchannel("A")
)[Y0:Y0 + SZ, X0:X0 + SZ]
trunk_bin = ndimage.binary_closing(trunk_alpha > 32, np.ones((3, 3)))
trunk_sk = skeletonize(trunk_bin)
dist_t = ndimage.distance_transform_edt(~trunk_sk)


def on_trunk(path):
    d = [float(dist_t[r, c]) for r, c in path]
    return float(np.median(d)) < 2.5


ring = [(-1, 0), (-1, 1), (0, 1), (1, 1), (1, 0), (1, -1), (0, -1), (-1, -1)]
Pd = np.pad(skel, 1)
Mb = np.stack([Pd[1 + dr:1 + dr + H, 1 + dc:1 + dc + W] for dr, dc in ring]).astype(np.int8)
cn = 0.5 * np.abs(np.diff(np.concatenate([Mb, Mb[:1]]), axis=0)).sum(axis=0)
cn = np.where(skel, cn, 0)
cnt = Mb.sum(axis=0).astype(np.int16)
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
    ok_a = 0 <= a[0] < H and 0 <= a[1] < W and on[a[0]][a[1]]
    ok_b = 0 <= b[0] < H and 0 <= b[1] < W and on[b[0]][b[1]]
    return not (ok_a or ok_b)


used = set()
edges = []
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
                edges.append([k, node_of_px[cur], path])

edges = [e for e in edges if len(e[2]) >= 5 and not (len(e[2]) < 10 and (is_end[e[2][0]] or is_end[e[2][-1]]))]


def edge_width(path):
    vals = [2.0 * dt[r, c] for r, c in path if mask[r, c] and 0.5 < dt[r, c] < 20]
    return float(np.median(vals)) if vals else 6.0


edges = [[a, b, p, edge_width(p)] for a, b, p in edges]
print("edges", len(edges))


def tangent(path, at_start, span=6):
    if at_start:
        a, b = path[0], path[min(span, len(path) - 1)]
    else:
        a, b = path[-1], path[max(0, len(path) - 1 - span)]
    v = np.array([b[1] - a[1], b[0] - a[0]], float)
    n = np.linalg.norm(v)
    return v / n if n else np.array([1.0, 0.0])


def chain(edges):
    edges = [list(e) for e in edges]
    while True:
        deg = Counter()
        for a, b, p, w in edges:
            deg[a] += 1
            deg[b] += 1
        cands = []
        for node, d in deg.items():
            if d < 2:
                continue
            inc = []
            for i, (a, b, p, w) in enumerate(edges):
                if a == node:
                    inc.append((i, True, w))
                elif b == node:
                    inc.append((i, False, w))
            for x in range(len(inc)):
                for y in range(x + 1, len(inc)):
                    i1, at1, w1 = inc[x]
                    i2, at2, w2 = inc[y]
                    if i1 == i2 or abs(w1 - w2) > WIDTH_TOL:
                        continue
                    dot = float(np.dot(tangent(edges[i1][2], at1), tangent(edges[i2][2], at2)))
                    if dot <= -0.866:
                        cands.append((dot, i1, at1, i2, at2))
        if not cands:
            return edges
        cands.sort()
        merged = False
        for _, i1, at1, i2, at2 in cands:
            if i1 == i2:
                continue
            a1, b1, p1, w1 = edges[i1]
            a2, b2, p2, w2 = edges[i2]
            q1 = p1[::-1] if at1 else p1[:]
            q2 = p2[:] if at2 else p2[::-1]
            new_path = q1 + q2[1:]
            na = b1 if at1 else a1
            nb = a2 if at2 else b2
            if na == nb and len(new_path) < 12:
                continue
            if not LineString([(c, r) for r, c in new_path]).is_simple:
                continue
            edges[i1] = [na, nb, new_path, edge_width(new_path)]
            edges.pop(i2)
            merged = True
            break
        if not merged:
            return edges


edges = chain(edges)
print("chains", len(edges))


def smooth(pts, w=5):
    if len(pts) < 5:
        return pts
    P = np.array(pts, float)
    out = P.copy()
    for i in range(1, len(P) - 1):
        lo, hi = max(0, i - w), min(len(P), i + w + 1)
        out[i] = P[lo:hi].mean(axis=0)
    return out


def rdp(pts, eps):
    P = np.asarray(pts, float)
    if len(P) < 3:
        return P
    a, b = P[0], P[-1]
    ab = b - a
    L = float(np.hypot(*ab))
    rel = P - a
    d = np.hypot(rel[:, 0], rel[:, 1]) if L < 1e-9 else np.abs(ab[0] * rel[:, 1] - ab[1] * rel[:, 0]) / L
    i = int(np.argmax(d))
    if d[i] > eps:
        return np.vstack([rdp(P[:i + 1], eps)[:-1], rdp(P[i:], eps)])
    return np.vstack([a, b])


nodes, features, node_used = {}, [], {}


def node_id(k):
    if k not in node_used:
        pts = clusters[k]
        x = sum(p[1] for p in pts) / len(pts)
        y = sum(p[0] for p in pts) / len(pts)
        nid = "n%d" % (len(node_used) + 1)
        nodes[nid] = {"x": round(x * M, 1), "y": round(y * M, 1)}
        node_used[k] = nid
    return node_used[k]


def new_point(x, y):
    nid = "p%d" % (len(nodes) + 1)
    nodes[nid] = {"x": round(x * M, 1), "y": round(y * M, 1)}
    return nid


def add_feature(ids, wpx, trunk):
    cat = "trunk" if trunk else "secondary"
    features.append({
        "id": str(uuid.uuid4()), "category": cat, "geometry": "line", "nodes": ids,
        "name": "", "level": 0, "structure": "ground",
        "style": {"widthM": round(wpx * M, 1)},
        "tags": {}, "routeMembers": [], "extensions": {}, "properties": {},
    })


def safe_simplify(xy, eps=2.0):
    sm = smooth(xy, 5)
    simp = rdp(sm, eps)
    for e in (1.2, 0.6, 0.2):
        if LineString([tuple(q) for q in simp]).is_simple:
            return simp
        simp = rdp(sm, e)
    return simp


for a, b, path, wpx in edges:
    xy = np.array([(c, r) for r, c in path], float)
    simp = safe_simplify(xy, 2.0)
    ids = [node_id(a)]
    for x, y in simp[1:-1]:
        ids.append(new_point(x, y))
    ids.append(node_id(b))
    if len(ids) >= 2:
        add_feature(ids, wpx, on_trunk(path))
print("features", len(features), "nodes", len(nodes))

# 补漏
draw = Image.new("L", (SZ, SZ), 0)
d = ImageDraw.Draw(draw)
for f in features:
    pts = [(nodes[i]["x"] / M, nodes[i]["y"] / M) for i in f["nodes"]]
    d.line(pts, fill=255, width=max(2, int(f["style"]["widthM"] / M)))
gen = np.asarray(draw) > 0
dist = ndimage.distance_transform_edt(~gen)
miss = skel & (dist > 2.0)
mlab, mn = ndimage.label(miss, structure=np.ones((3, 3)))

patched = 0
for bi in range(1, mn + 1):
    m = mlab == bi
    if m.sum() < 15:
        continue
    pts = [(int(r), int(c)) for r, c in zip(*np.nonzero(m))]
    pset = set(pts)
    sub = {p: [q for q in nbrs(p) if q in pset] for p in pts}
    ends = [p for p in pts if len(sub[p]) <= 1]
    vis, chains = set(), []
    for s in ends or pts[:1]:
        for q in sub[s]:
            e0 = (s, q) if s <= q else (q, s)
            if e0 in vis:
                continue
            vis.add(e0)
            ch = [s, q]
            prev, cur = s, q
            while True:
                nx = [t for t in sub[cur] if t != prev]
                if not nx:
                    break
                nxt = nx[0]
                ee = (cur, nxt) if cur <= nxt else (nxt, cur)
                if ee in vis:
                    break
                vis.add(ee)
                ch.append(nxt)
                prev, cur = cur, nxt
            if len(ch) >= 10:
                chains.append(ch)
    for ch in chains:
        xy = np.array([(c, r) for r, c in ch], float)
        simp = safe_simplify(xy, 2.0)
        ids = [new_point(*simp[0])]
        for x, y in simp[1:-1]:
            ids.append(new_point(x, y))
        ids.append(new_point(*simp[-1]))
        if len(ids) >= 2 and ids[0] != ids[-1]:
            add_feature(ids, edge_width(ch), on_trunk(ch))
            patched += 1
print("patched", patched)

self_int = sum(1 for f in features
               if not LineString([(nodes[i]["x"], nodes[i]["y"]) for i in f["nodes"]]).is_simple)

draw2 = Image.new("L", (SZ, SZ), 0)
d2 = ImageDraw.Draw(draw2)
for f in features:
    pts = [(nodes[i]["x"] / M, nodes[i]["y"] / M) for i in f["nodes"]]
    d2.line(pts, fill=255, width=4)
g2 = np.asarray(draw2) > 0
blobs = int((ndimage.uniform_filter(g2.astype(float), size=20) > 0.7).sum())

cat = Counter(f["category"] for f in features)
project = {
    "format": "ofmp", "schemaVersion": 5, "id": str(uuid.uuid4()),
    "name": f"干道 {TAG}", "coordinateSystem": {"type": "local", "unit": "m"},
    "extent": {"width": int(SZ * M), "height": int(SZ * M)},
    "nodes": nodes, "features": features, "references": [], "relations": [],
    "styles": {}, "extensions": {},
}
json.dump(project, open(f"tk4_{TAG}.ofmp", "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))

rgb = Image.new("RGB", (SZ, SZ), (255, 255, 255))
d4 = ImageDraw.Draw(rgb)
for f in sorted(features, key=lambda q: q["style"]["widthM"]):
    pts = [(nodes[i]["x"] / M, nodes[i]["y"] / M) for i in f["nodes"]]
    w = max(1, int(round(f["style"]["widthM"] / M)))
    d4.line(pts, fill=(200, 30, 30) if f["category"] == "trunk" else (40, 40, 40), width=w)
cmp2 = Image.new("RGB", (SZ * 2 + 8, SZ), (128, 128, 128))
cmp2.paste(Image.fromarray(alpha).convert("RGB"), (0, 0))
cmp2.paste(rgb, (SZ + 8, 0))
cmp2.resize((1208, 600), Image.LANCZOS).save(f"tk4_{TAG}.png")

print(json.dumps({
    "tag": TAG, "features": len(features), "nodes": len(nodes),
    "cat": dict(cat), "patched": patched,
    "self_intersect": self_int, "blob_px": blobs,
}, ensure_ascii=False))
