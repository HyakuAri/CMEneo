"""道路位图 -> OFMP（面向 OFMP 读取：整条街一个 feature，点列有序）

步骤
 1 alpha>32 -> 闭运算 -> skeletonize
 2 CN 判端点/交叉 -> 簇 -> 节点；4-连通追踪 -> 边
 3 合并：度 2 且直穿(>160°)的相邻边串成一条街
 4 每条街：滑动平均去手抖 -> RDP 简化（端点不动）
 5 补漏：未被覆盖的骨架 -> 骨架 BFS 追踪（保证点列有序）
 6 自检：自交 / 黑块密度 / 拓扑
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
WIDTH_M = 60.0

Image.MAX_IMAGE_PIXELS = None
alpha = np.asarray(
    Image.open("D:/git工作目录/CitiesMapEditor/src/干道.png").getchannel("A")
)[Y0:Y0 + SZ, X0:X0 + SZ]
crop = Image.fromarray(alpha)

mask = alpha > 32
mask = ndimage.binary_closing(mask, np.ones((3, 3)))
mask = ndimage.binary_opening(mask, np.ones((2, 2)))
skel = skeletonize(mask)
H, W = skel.shape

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
print("edges", len(edges))


def tangent(path, at_start, span=6):
    if at_start:
        a, b = path[0], path[min(span, len(path) - 1)]
    else:
        a, b = path[-1], path[max(0, len(path) - 1 - span)]
    v = np.array([b[1] - a[1], b[0] - a[0]], float)  # x,y
    n = np.linalg.norm(v)
    return v / n if n else np.array([1.0, 0.0])


# ---------- 合并成街道 ----------
def merge_streets(edges):
    edges = [list(e) for e in edges]
    while True:
        deg = Counter()
        for a, b, _ in edges:
            deg[a] += 1
            deg[b] += 1
        joined = False
        for k, d in list(deg.items()):
            if d != 2:
                continue
            inc = []
            for i, (a, b, p) in enumerate(edges):
                if a == k:
                    inc.append((i, True))
                if b == k:
                    inc.append((i, False))
            if len(inc) != 2 or inc[0][0] == inc[1][0]:
                continue
            i1, at1 = inc[0]
            i2, at2 = inc[1]
            p1, p2 = edges[i1][2], edges[i2][2]
            v1 = tangent(p1, at1)
            v2 = tangent(p2, at2)
            if float(np.dot(v1, v2)) > -0.985:      # 夹角 <160° 不合并
                continue
            a1, b1, _ = edges[i1]
            a2, b2, _ = edges[i2]
            q1 = p1[::-1] if at1 else p1[:]
            q2 = p2[:] if at2 else p2[::-1]
            new_path = q1 + q2[1:]
            na = b1 if at1 else a1
            nb = a2 if at2 else b2
            if na == nb and len(new_path) < 12:
                continue
            edges[i1] = [na, nb, new_path]
            edges.pop(i2)
            joined = True
            break
        if not joined:
            return edges


edges = merge_streets(edges)
print("streets after merge", len(edges))


def smooth(pts, w=5):
    if len(pts) < 5:
        return pts
    P = np.array(pts, float)
    n = len(P)
    out = P.copy()
    for i in range(1, n - 1):
        lo, hi = max(0, i - w), min(n, i + w + 1)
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


def node_pos(k):
    pts = clusters[k]
    return (sum(p[1] for p in pts) / len(pts), sum(p[0] for p in pts) / len(pts))


nodes, features, node_used = {}, [], {}


def node_id(k):
    if k not in node_used:
        x, y = node_pos(k)
        nid = "n%d" % (len(node_used) + 1)
        nodes[nid] = {"x": round(x * M, 1), "y": round(y * M, 1)}
        node_used[k] = nid
    return node_used[k]


def new_point(x, y):
    nid = "p%d" % (len(nodes) + 1)
    nodes[nid] = {"x": round(x * M, 1), "y": round(y * M, 1)}
    return nid


def add_feature(ids):
    features.append({
        "id": str(uuid.uuid4()), "category": "street", "geometry": "line", "nodes": ids,
        "name": "", "level": 0, "structure": "ground",
        "style": {"widthM": WIDTH_M},
        "tags": {}, "routeMembers": [], "extensions": {}, "properties": {},
    })


# ---------- 输出街道 ----------
for a, b, path in edges:
    xy = np.array([(c, r) for r, c in path], float)
    sm = smooth(xy, 5)
    simp = rdp(sm, 2.0)
    ids = [node_id(a)]
    for x, y in simp[1:-1]:
        ids.append(new_point(x, y))
    ids.append(node_id(b))
    if len(ids) < 2:
        continue
    add_feature(ids)
print("streets features", len(features), "nodes", len(nodes))

# ---------- 补漏：未覆盖骨架，BFS 追踪 ----------
draw = Image.new("L", (SZ, SZ), 0)
d = ImageDraw.Draw(draw)
for f in features:
    pts = [(nodes[i]["x"] / M, nodes[i]["y"] / M) for i in f["nodes"]]
    d.line(pts, fill=255, width=4)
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
    vis = set()
    chains = []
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
        simp = rdp(xy, 2.0)
        ids = [new_point(*simp[0])]
        for x, y in simp[1:-1]:
            ids.append(new_point(x, y))
        ids.append(new_point(*simp[-1]))
        if len(ids) >= 2 and ids[0] != ids[-1]:
            add_feature(ids)
            patched += 1
print("patched", patched, "features", len(features))

# ---------- 自检 ----------
simple = 0
for f in features:
    pts = [(nodes[i]["x"], nodes[i]["y"]) for i in f["nodes"]]
    if not LineString(pts).is_simple:
        simple += 1

draw2 = Image.new("L", (SZ, SZ), 0)
d2 = ImageDraw.Draw(draw2)
for f in features:
    pts = [(nodes[i]["x"] / M, nodes[i]["y"] / M) for i in f["nodes"]]
    d2.line(pts, fill=255, width=4)
g2 = np.asarray(draw2) > 0
dens = ndimage.uniform_filter(g2.astype(float), size=20)
blobs = int((dens > 0.7).sum())

degc = Counter()
for f in features:
    for n in (f["nodes"][0], f["nodes"][-1]):
        degc[n] += 1
dh = Counter(degc.values())

project = {
    "format": "ofmp", "schemaVersion": 5, "id": str(uuid.uuid4()),
    "name": f"{TAG} 街道", "coordinateSystem": {"type": "local", "unit": "m"},
    "extent": {"width": int(SZ * M), "height": int(SZ * M)},
    "nodes": nodes, "features": features, "references": [], "relations": [],
    "styles": {}, "extensions": {},
}
json.dump(project, open(f"tk_{TAG}.ofmp", "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))

ref = Image.new("L", (SZ, SZ), 255)
d3 = ImageDraw.Draw(ref)
for f in features:
    pts = [(nodes[i]["x"] / M, nodes[i]["y"] / M) for i in f["nodes"]]
    d3.line(pts, fill=0, width=4)
cmp_i = Image.new("L", (SZ * 2 + 8, SZ), 128)
cmp_i.paste(crop, (0, 0))
cmp_i.paste(ref, (SZ + 8, 0))
cmp_i.resize((1208, 600), Image.LANCZOS).save(f"tk_{TAG}.png")

print(json.dumps({
    "tag": TAG,
    "features": len(features), "nodes": len(nodes),
    "skel_px": int(skel.sum()),
    "self_intersect": simple, "blob_px": blobs,
    "degree_hist": dict(sorted(dh.items())),
    "dangling": dh.get(1, 0),
    "avg_pts": round(len(nodes) / max(len(features), 1), 2),
}, ensure_ascii=False))


# ---------- 按粗细分层 ----------
a2 = np.asarray(Image.open("D:/git工作目录/CitiesMapEditor/src/干道.png").getchannel("A"))[Y0:Y0 + SZ, X0:X0 + SZ]
m2 = ndimage.binary_closing(a2 > 32, np.ones((3, 3)))
dt2 = ndimage.distance_transform_edt(m2)


def sample_width(f):
    pts = [(nodes[i]["x"] / M, nodes[i]["y"] / M) for i in f["nodes"]]
    vals = []
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        L = ((x1 - x0) ** 2 + (y1 - y0) ** 2) ** 0.5
        n = max(2, int(L / 2))
        for k in range(n + 1):
            t = k / n
            c, r = int(round(x0 + (x1 - x0) * t)), int(round(y0 + (y1 - y0) * t))
            if 0 <= r < SZ and 0 <= c < SZ and m2[r, c]:
                vals.append(2.0 * dt2[r, c])
    return float(np.median(vals)) if vals else 6.0


for f in features:
    w = sample_width(f)
    f["category"] = "trunk" if w >= 13 else "secondary"
    f["style"]["widthM"] = round(w * M, 1)

from collections import Counter as C2
cat = C2(f["category"] for f in features)
json.dump(project, open(f"tk_{TAG}.ofmp", "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))

rgb = Image.new("RGB", (SZ, SZ), (255, 255, 255))
d4 = ImageDraw.Draw(rgb)
for f in sorted(features, key=lambda q: q["style"]["widthM"]):
    pts = [(nodes[i]["x"] / M, nodes[i]["y"] / M) for i in f["nodes"]]
    w = max(1, int(round(f["style"]["widthM"] / M)))
    col = (200, 30, 30) if f["category"] == "trunk" else (30, 30, 30)
    d4.line(pts, fill=col, width=w)
cmp2 = Image.new("RGB", (SZ * 2 + 8, SZ), (128, 128, 128))
cmp2.paste(Image.fromarray(a2).convert("RGB"), (0, 0))
cmp2.paste(rgb, (SZ + 8, 0))
cmp2.resize((1208, 600), Image.LANCZOS).save(f"tk_{TAG}.png")
print(json.dumps({"cat": dict(cat), "features": len(features)}, ensure_ascii=False))
