"""拓扑体检：节点度数分布 / 视觉相交但未共享节点的边对 / 角度分布。"""
import json
import sys
from collections import Counter

sys.path.insert(0, r"D:\git工作目录\CitiesMapEditor\_ref\pylibs")

import numpy as np
from PIL import Image, ImageDraw
from shapely.geometry import LineString
from shapely.strtree import STRtree

TAG = sys.argv[1] if len(sys.argv) > 1 else "dense"
p = json.load(open(f"out_{TAG}.ofmp", encoding="utf-8"))

pos = {k: (v["x"], v["y"]) for k, v in p["nodes"].items()}
lines, fids = [], []
for f in p["features"]:
    pts = [pos[i] for i in f["nodes"]]
    if len(pts) >= 2:
        lines.append(LineString(pts))
        fids.append(f["id"])

# 度数
deg = Counter()
for f in p["features"]:
    for n in (f["nodes"][0], f["nodes"][-1]):
        deg[n] += 1
dcount = Counter(deg.values())

# 角度
angs = []
for ls in lines:
    c = list(ls.coords)
    dx, dy = c[-1][0] - c[0][0], c[-1][1] - c[0][1]
    angs.append(abs(np.degrees(np.arctan2(dy, dx))) % 180)
angs = np.array(angs)

# 相交但无共享节点
tree = STRtree(lines)
unconnected = []
for i, ls in enumerate(lines):
    for j in tree.query(ls):
        j = int(j)
        if j <= i:
            continue
        shared = set(p["features"][i]["nodes"]) & set(p["features"][j]["nodes"])
        if shared:
            continue
        if ls.intersects(lines[j]) and not ls.touches(lines[j]):
            pt = ls.intersection(lines[j])
            if pt.geom_type == "Point":
                unconnected.append((i, j, pt.x, pt.y))

print(json.dumps({
    "tag": TAG,
    "features": len(p["features"]),
    "nodes": len(p["nodes"]),
    "degree_hist": dict(sorted(dcount.items())),
    "dangling": dcount.get(1, 0),
    "cross_unconnected": len(unconnected),
    "angle_hist_10deg": np.histogram(angs, bins=18, range=(0, 180))[0].tolist(),
}, ensure_ascii=False))

# 标图
W = H = 1000
img = Image.new("RGB", (W, H), (0, 0, 0))
d = ImageDraw.Draw(img)
for ls in lines:
    c = [(x / 15, y / 15) for x, y in ls.coords]
    d.line(c, fill=(70, 190, 120), width=2)
for i, j, x, y in unconnected:
    px, py = x / 15, y / 15
    d.ellipse([px - 5, py - 5, px + 5, py + 5], outline=(255, 60, 60), width=2)
img.resize((900, 900), Image.LANCZOS).save(f"topo_{TAG}.png")
print("wrote", f"topo_{TAG}.png")
