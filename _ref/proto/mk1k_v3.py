"""1000x1000 v3锛氱洿绾挎嫙鍚?+ 浜ょ偣瀹氳妭鐐?+ 瑙掑害鍚搁檮锛屼笓娌绘浜よ矾缃戣缁嗗寲鎵撶銆?
鍏抽敭鏀瑰姩
1) 闃堝€奸檷鍒?alpha>8銆乧losing 5x5 鈥斺€?缁嗙嚎涓嶅啀鏂?2) 姣忔潯杈瑰仛 PCA锛氭畫宸皬 = 鐩寸嚎锛岃搴﹀惛闄勫埌 0/45/90/135掳
3) 鑺傜偣鍧愭爣 = 鎵€鏈夊叆灏勮竟鐨勬嫙鍚堢嚎鍦ㄨ鐐圭殑鏈€灏忎簩涔樻姇褰卞钩鍧囷紙涓嶅啀鐢ㄧ皣璐ㄥ績锛?4) 绔偣 8px 鍐呭惛闄勯棴鍚?"""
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
a = np.asarray(Image.open("D:/git宸ヤ綔鐩綍/CitiesMapEditor/src/閬撹矾.png").getchannel("A"))[Y0:Y0 + SZ, X0:X0 + SZ]
crop = Image.fromarray(a)

road = a > 32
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
ring = [(-1, 0), (-1, 1), (0, 1), (1, 1), (1, 0), (1, -1), (0, -1), (-1, -1)]
Pd = np.pad(skel, 1)
M = np.stack([Pd[1 + dr:1 + dr + H, 1 + dc:1 + dc + W] for dr, dc in ring]).astype(np.int8)
cn = 0.5 * np.abs(np.diff(np.concatenate([M, M[:1]]), axis=0)).sum(axis=0)
cn = np.where(skel, cn, 0)
cnt = M.sum(axis=0)

is_end = skel & (cn <= 1) & (cnt == 1)
is_junc = skel & (cn >= 3)
sp = is_junc | is_end
lab, _ = ndimage.label(sp, structure=np.ones((3, 3)))

on = skel
nbs = [(-1, -1), (-1, 0), (-1, 1), (0, -1), (0, 1), (1, -1), (1, 0), (1, 1)]
clusters = {}
for r, c in zip(*np.nonzero(sp)):
    clusters.setdefault(int(lab[r, c]), []).append((int(r), int(c)))
node_of_px = {}
for k, pts in clusters.items():
    for p in pts:
        node_of_px[p] = k


def nbrs(p):
    r, c = p
    return [(r + dr, c + dc) for dr, dc in nbs
            if 0 <= r + dr < H and 0 <= c + dc < W and on[r + dr, c + dc]]


used, edges = set(), []
for k, pts in clusters.items():
    for p in pts:
        for q in nbrs(p):
            if q in node_of_px:
                continue
            e0 = (p, q) if p <= q else (q, p)
            if e0 in used:
                continue
            used.add(e0)
            path = [p, q]
            prev, cur = p, q
            while cur not in node_of_px:
                cand = [t for t in nbrs(cur) if t != prev]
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
print("raw edges", len(edges))

# ---------- 绔偣鍚搁檮锛堣ˉ鏂級----------
deg_use = Counter()
for ka, kb, _ in edges:
    deg_use[ka] += 1
    deg_use[kb] += 1
tips = [k for k in clusters if deg_use[k] == 1]
merged_into = {}


def tip_xy(k):
    pts = clusters[k]
    return (sum(p[1] for p in pts) / len(pts), sum(p[0] for p in pts) / len(pts))


for i, k1 in enumerate(tips):
    if k1 in merged_into:
        continue
    x1, y1 = tip_xy(k1)
    best, bd = None, 9.0
    for k2 in tips:
        if k2 == k1 or k2 in merged_into:
            continue
        x2, y2 = tip_xy(k2)
        d = math.hypot(x1 - x2, y1 - y2)
        if d < bd:
            best, bd = k2, d
    if best is not None:
        merged_into[k1] = best
for ka, kb, path in edges:
    while ka in merged_into:
        ka = merged_into[ka]
    while kb in merged_into:
        kb = merged_into[kb]

# ---------- 鎷熷悎姣忔潯杈?----------
def fit(edge):
    ka, kb, path = edge
    P = np.array([(c, r) for r, c in path], float)  # (x=col, y=row)
    c0 = P.mean(0)
    u, s, vt = np.linalg.svd(P - c0, full_matrices=False)
    resid = float(s[1] / math.sqrt(max(len(P), 1)))
    v = vt[0]
    ang = math.degrees(math.atan2(v[1], v[0])) % 180.0
    return {"ka": ka, "kb": kb, "P": P, "c0": c0, "v": v, "ang": ang, "resid": resid,
            "straight": resid < 1.1 and len(P) >= 6}


fits = [fit(e) for e in edges]
STRAIGHT = 0.62  # 娈嬪樊 / 闀垮闃堝€?

def snap_ang(ang):
    for t in (0.0, 45.0, 90.0, 135.0):
        d = abs(ang - t)
        if min(d, 180 - d) < 7.0:
            return t
    return ang


for F in fits:
    if F["straight"]:
        F["ang"] = snap_ang(F["ang"])
        rad = math.radians(F["ang"])
        F["v"] = np.array([math.cos(rad), math.sin(rad)])
    else:
        F["straight"] = F["resid"] < 2.2 and len(F["P"]) >= 6

# ---------- 鑺傜偣鍧愭爣锛氬叆灏勭洿绾跨殑鎶曞奖骞冲潎 ----------
incident = {}
for F in fits:
    if F["straight"]:
        incident.setdefault(F["ka"], []).append(F)
        incident.setdefault(F["kb"], []).append(F)

node_xy = {}
for k, pts in clusters.items():
    base = np.array([sum(p[1] for p in pts) / len(pts), sum(p[0] for p in pts) / len(pts)])
    lines = incident.get(k, [])
    if lines:
        acc = []
        for F in lines:
            v = F["v"]
            acc.append(F["c0"] + v * np.dot(base - F["c0"], v))
        node_xy[k] = np.mean(acc, axis=0)
    else:
        node_xy[k] = base

# ---------- 鐢熸垚 ----------
nodes, features, node_used = {}, [], {}


def node_id(k):
    if k not in node_used:
        x, y = node_xy[k]
        nid = "n%d" % (len(node_used) + 1)
        nodes[nid] = {"x": round(x * M_PER_PX, 1), "y": round(y * M_PER_PX, 1)}
        node_used[k] = nid
    return node_used[k]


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
    lo, hi = int(n * 0.15), max(int(n * 0.85), int(n * 0.15) + 1)
    vals = [2.0 * dist[r, c] for r, c in path[lo:hi] if road[r, c]]
    return float(np.median(vals)) if vals else 3.0


ws = np.array([width_of(e[2]) for e in edges])
q = {p: float(np.percentile(ws, p)) for p in (15, 35, 55, 75, 90)}


def classify(w):
    if w >= q[90]: return "motorway"
    if w >= q[75]: return "trunk"
    if w >= q[55]: return "primary"
    if w >= q[35]: return "secondary"
    if w >= q[15]: return "tertiary"
    return "street"


n_straight = 0
for F, (ka, kb, path) in zip(fits, edges):
    wpx = width_of(path)
    if wpx < 1.2:
        continue
    if len(path) < 6 and F["ka"] == F["kb"]:
        continue
    ids = [node_id(ka)]
    if F["straight"]:
        n_straight += 1
    else:
        mid = rdp(path, 1.4)
        for p in mid[1:-1]:
            nid = "p%d" % (len(nodes) + 1)
            nodes[nid] = {"x": round(p[1] * M_PER_PX, 1), "y": round(p[0] * M_PER_PX, 1)}
            ids.append(nid)
    ids.append(node_id(kb))
    if ids[0] == ids[-1] and len(ids) < 3:
        continue
    features.append({
        "id": str(uuid.uuid4()), "category": classify(wpx), "geometry": "line", "nodes": ids,
        "name": "", "level": 0, "structure": "ground",
        "style": {"widthM": round(wpx * M_PER_PX, 1)},
        "tags": {}, "routeMembers": [], "extensions": {}, "properties": {},
    })

project = {
    "format": "ofmp", "schemaVersion": 5, "id": str(uuid.uuid4()),
    "name": "閬撹矾 1000px v3", "coordinateSystem": {"type": "local", "unit": "m"},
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

# 灞€閮ㄦ斁澶у鐓э紙鐢板瓧鏍煎尯鍩燂級
bx, by, bs = 300, 380, 260
z = 2
zoom = Image.new("L", (bs * 2 + 8, bs), 128)
zoom.paste(crop.crop((bx, by, bx + bs, by + bs)), (0, 0))
zoom.paste(ref.crop((bx, by, bx + bs, by + bs)), (bs + 8, 0))
zoom.resize((bs * 2 * z + 8 * z, bs * z), Image.NEAREST).save("cmp_zoom.png")

cat = Counter(f["category"] for f in features)
stats = {"features": len(features), "nodes": len(nodes), "straight": n_straight,
         "cat": dict(cat), "ofmp_kb": round(__import__("os").path.getsize("out_1k.ofmp") / 1024, 1)}
print(json.dumps(stats, ensure_ascii=False))

