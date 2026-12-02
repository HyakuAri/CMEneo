"""B 方案：Hough 直线 -> 交点即节点 -> 正交网格 .ofmp  ── 1px=15m

流程
1) alpha>32 -> 闭运算 -> Zhang-Suen 骨架（只用来取"线的证据"，不直接当几何）
2) 对骨架点做 Hough：theta 0..180 步长 0.25°，rho 1px
3) 峰值 + 非极大抑制 -> 候选直线
4) 每条直线取内点、按 t 投影切连续段 -> 线段（丢了太短的）
5) 两两求交，交点必须同时落在两条线段的 t 范围内
6) 线段按交点切分 -> 边；交点去重 -> 节点
7) 宽度统一 60m，等级统一 street
"""
import json
import math
import uuid
from collections import Counter

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage
from scipy.ndimage import maximum_filter

X0, Y0, SZ = 2600, 3600, 1000
M_PER_PX = 15.0
WIDTH_M = 60.0

Image.MAX_IMAGE_PIXELS = None
a = np.asarray(Image.open("D:/git工作目录/CitiesMapEditor/src/道路.png").getchannel("A"))[Y0:Y0 + SZ, X0:X0 + SZ]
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
ys, xs = np.nonzero(skel)
P = np.stack([xs, ys], axis=1).astype(np.float64)
print("skel pts", len(P))

# ---------- Hough ----------
TH_N = 720
thetas = np.deg2rad(np.arange(TH_N) * (180.0 / TH_N))
COS, SIN = np.cos(thetas), np.sin(thetas)
RHO_MAX = int(math.hypot(SZ, SZ)) + 2
RHO_N = 2 * RHO_MAX + 1
acc = np.zeros((TH_N, RHO_N), np.int32)
for i in range(TH_N):
    r = P[:, 0] * COS[i] + P[:, 1] * SIN[i]
    idx = np.rint(r).astype(np.int32) + RHO_MAX
    acc[i] = np.bincount(idx, minlength=RHO_N)
print("hough done, max vote", int(acc.max()))

peaks = (acc == maximum_filter(acc, size=(5, 7))) & (acc >= 45)
pi, pj = np.nonzero(peaks)
votes = acc[pi, pj]
order = np.argsort(votes)[::-1][:500]
cands = [(int(pi[o]), int(pj[o]), int(votes[o])) for o in order]
print("candidate lines", len(cands))

# ---------- 线段抽取 ----------
SEG_MIN = 18.0
lines = []   # (theta, rho, t0, t1, npts)
for ti, ri, v in cands:
    th = thetas[ti]
    rho = ri - RHO_MAX
    r = P[:, 0] * COS[ti] + P[:, 1] * SIN[ti]
    m = np.abs(r - rho) < 1.3
    if m.sum() < SEG_MIN:
        continue
    q = P[m]
    t = -q[:, 0] * SIN[ti] + q[:, 1] * COS[ti]
    t.sort()
    start = t[0]
    prev = t[0]
    for vv in t[1:]:
        if vv - prev > 3.0:
            if prev - start >= SEG_MIN:
                lines.append((th, rho, float(start), float(prev)))
            start = vv
        prev = vv
    if prev - start >= SEG_MIN:
        lines.append((th, rho, float(start), float(prev)))
print("segments", len(lines))

# ---------- 交点 ----------
def point_at(th, rho, t):
    return (rho * math.cos(th) - t * math.sin(th), rho * math.sin(th) + t * math.cos(th))


inter = []   # (line_i, t_i, line_j, t_j, x, y)
for i in range(len(lines)):
    thi, rhoi, a0, a1 = lines[i]
    for j in range(i + 1, len(lines)):
        thj, rhoj, b0, b1 = lines[j]
        d = math.sin(thj - thi)
        if abs(d) < math.sin(math.radians(3.0)):
            continue
        # 解 x cos+y sin = rho 的两条线
        A = np.array([[math.cos(thi), math.sin(thi)], [math.cos(thj), math.sin(thj)]])
        b = np.array([rhoi, rhoj])
        try:
            x, y = np.linalg.solve(A, b)
        except np.linalg.LinAlgError:
            continue
        if not (-2 <= x <= SZ + 2 and -2 <= y <= SZ + 2):
            continue
        ti = -x * math.sin(thi) + y * math.cos(thi)
        tj = -x * math.sin(thj) + y * math.cos(thj)
        if not (a0 - 3 <= ti <= a1 + 3 and b0 - 3 <= tj <= b1 + 3):
            continue
        inter.append((i, ti, j, tj, x, y))
print("intersections", len(inter))

# ---------- 切边 ----------
cuts = {i: [] for i in range(len(lines))}
for i, ti, j, tj, x, y in inter:
    cuts[i].append(ti)
    cuts[j].append(tj)

nodes, features, key2id = {}, [], {}


def nid(x, y):
    k = (round(x * 2) / 2, round(y * 2) / 2)
    if k not in key2id:
        s = "n%d" % (len(key2id) + 1)
        key2id[k] = s
        nodes[s] = {"x": round(x * M_PER_PX, 1), "y": round(y * M_PER_PX, 1)}
    return key2id[k]


edges = 0
for i, (th, rho, t0, t1) in enumerate(lines):
    ts = sorted(set([t0, t1] + [t for t in cuts[i] if t0 - 1 <= t <= t1 + 1]))
    for u, v in zip(ts, ts[1:]):
        if v - u < 4:
            continue
        x1, y1 = point_at(th, rho, u)
        x2, y2 = point_at(th, rho, v)
        if not (-2 <= x1 <= SZ + 2 and -2 <= y1 <= SZ + 2 and -2 <= x2 <= SZ + 2 and -2 <= y2 <= SZ + 2):
            continue
        features.append({
            "id": str(uuid.uuid4()), "category": "street", "geometry": "line",
            "nodes": [nid(x1, y1), nid(x2, y2)],
            "name": "", "level": 0, "structure": "ground",
            "style": {"widthM": WIDTH_M},
            "tags": {}, "routeMembers": [], "extensions": {}, "properties": {},
        })
        edges += 1

project = {
    "format": "ofmp", "schemaVersion": 5, "id": str(uuid.uuid4()),
    "name": "Hough 1000px", "coordinateSystem": {"type": "local", "unit": "m"},
    "extent": {"width": int(SZ * M_PER_PX), "height": int(SZ * M_PER_PX)},
    "nodes": nodes, "features": features, "references": [], "relations": [],
    "styles": {}, "extensions": {},
}
json.dump(project, open("out_hough.ofmp", "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))

ref = Image.new("L", (SZ, SZ), 255)
d = ImageDraw.Draw(ref)
for f in features:
    pts = [(nodes[i]["x"] / M_PER_PX, nodes[i]["y"] / M_PER_PX) for i in f["nodes"]]
    d.line(pts, fill=0, width=4)

cmp_img = Image.new("L", (SZ * 2 + 8, SZ), 128)
cmp_img.paste(crop, (0, 0))
cmp_img.paste(ref, (SZ + 8, 0))
cmp_img.resize((1208, 600), Image.LANCZOS).save("cmp_hough.png")

bx, by, bs = 300, 380, 260
z = Image.new("L", (bs * 2 + 8, bs), 128)
z.paste(crop.crop((bx, by, bx + bs, by + bs)), (0, 0))
z.paste(ref.crop((bx, by, bx + bs, by + bs)), (bs + 8, 0))
z.resize(((bs * 2 + 8) * 2, bs * 2), Image.NEAREST).save("cmp_hough_zoom.png")

print(json.dumps({"lines": len(lines), "features": len(features), "nodes": len(nodes)}, ensure_ascii=False))
