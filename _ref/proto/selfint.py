"""找自交的 feature，裁出对应区域做放大对照。"""
import json
import sys

sys.path.insert(0, r"D:\git工作目录\CitiesMapEditor\_ref\pylibs")

import numpy as np
from PIL import Image, ImageDraw
from shapely.geometry import LineString

TAG = sys.argv[1] if len(sys.argv) > 1 else "dense"
X0, Y0 = int(sys.argv[2]), int(sys.argv[3])
SZ, M = 1000, 15.0

p = json.load(open(f"tk2_{TAG}.ofmp", encoding="utf-8"))
nodes = p["nodes"]
bad = []
for f in p["features"]:
    pts = [(nodes[i]["x"] / M, nodes[i]["y"] / M) for i in f["nodes"]]
    ls = LineString(pts)
    if not ls.is_simple:
        bad.append((f, ls, pts))

print("self-intersect features:", len(bad))
for f, ls, pts in bad:
    xs = [q[0] for q in pts]
    ys = [q[1] for q in pts]
    print(" ", f["category"], "pts", len(pts),
          "bbox", round(min(xs)), round(min(ys)), round(max(xs)), round(max(ys)))

if bad:
    safe = [b for b in bad if min(q[1] for q in b[2]) > 80 and max(q[1] for q in b[2]) < 920
            and min(q[0] for q in b[2]) > 80 and max(q[0] for q in b[2]) < 920]
    f, ls, pts = (safe or bad)[0]
    xs = [q[0] for q in pts]
    ys = [q[1] for q in pts]
    cx, cy = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
    half = 90
    bx, by = int(cx - half), int(cy - half)
    a = np.asarray(Image.open("D:/git工作目录/CitiesMapEditor/src/干道.png").getchannel("A"))[
        Y0:Y0 + SZ, X0:X0 + SZ]
    left = Image.fromarray(a[by:by + 2 * half, bx:bx + 2 * half]).convert("RGB")

    right = Image.new("RGB", (2 * half, 2 * half), (255, 255, 255))
    d = ImageDraw.Draw(right)
    for ff in p["features"]:
        q = [(nodes[i]["x"] / M - bx, nodes[i]["y"] / M - by) for i in ff["nodes"]]
        col = (210, 30, 30) if ff is f else (170, 170, 170)
        d.line(q, fill=col, width=2)
    comp = Image.new("RGB", (4 * half + 8, 2 * half), (120, 120, 120))
    comp.paste(left, (0, 0))
    comp.paste(right, (2 * half + 8, 0))
    comp.resize(((4 * half + 8) * 3, 2 * half * 3), Image.NEAREST).save(f"selfint_{TAG}.png")
    print("wrote", f"selfint_{TAG}.png", "center px", bx + half, by + half)
