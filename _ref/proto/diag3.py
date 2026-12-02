"""诊断 v2：以原图骨架为基准，逐点判定"提到 / 漏掉"，与线宽无关。"""
import json
import sys

sys.path.insert(0, r"D:\git工作目录\CitiesMapEditor\_ref\pylibs")

import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from scipy import ndimage
from skimage.morphology import skeletonize

X0, Y0, SZ = 2600, 3600, 1000
M_PER_PX = 15.0

Image.MAX_IMAGE_PIXELS = None
alpha = np.asarray(
    Image.open("D:/git工作目录/CitiesMapEditor/src/道路.png").getchannel("A")
)[Y0:Y0 + SZ, X0:X0 + SZ]
mask = alpha > 32
mask_c = ndimage.binary_closing(mask, np.ones((3, 3)))
skel = skeletonize(mask_c)
print("skeleton px", int(skel.sum()))

p = json.load(open("out_1k.ofmp", encoding="utf-8"))
draw = Image.new("L", (SZ, SZ), 0)
d = ImageDraw.Draw(draw)
for f in p["features"]:
    pts = [(p["nodes"][i]["x"] / M_PER_PX, p["nodes"][i]["y"] / M_PER_PX) for i in f["nodes"]]
    d.line(pts, fill=255, width=2)
gen = np.asarray(draw) > 0

# 骨架点到"提取线"的距离
dist = ndimage.distance_transform_edt(~gen)
dv = dist[skel]
TOL = 2.0
hit = dv <= TOL
rate = float(hit.mean())
print(json.dumps({
    "features": len(p["features"]),
    "skel_px": int(skel.sum()),
    "hit_px": int(hit.sum()),
    "miss_px": int((~hit).sum()),
    "hit_rate": round(rate, 4),
    "dist_p50": round(float(np.median(dv)), 2),
    "dist_p90": round(float(np.percentile(dv, 90)), 2),
}, ensure_ascii=False))

rgb = np.zeros((SZ, SZ, 3), np.uint8)
rgb[mask_c] = (45, 45, 45)                     # 底：原道路 深灰
sk = np.zeros_like(rgb)
r, c = np.nonzero(skel)
rgb[r[hit], c[hit]] = (60, 220, 120)           # 提到：绿
rgb[r[~hit], c[~hit]] = (255, 70, 70)          # 漏掉：红
ex = gen & ~mask_c
rgb[ex] = (90, 140, 255)                       # 多出来：蓝
Image.fromarray(rgb).resize((900, 900), Image.LANCZOS).save("diag_hit.png")

bx, by, bs = 300, 380, 260
Image.fromarray(rgb[by:by + bs, bx:bx + bs]).resize((bs * 3, bs * 3), Image.NEAREST).save("diag_hit_zoom.png")
print("wrote diag_hit.png / diag_hit_zoom.png")
