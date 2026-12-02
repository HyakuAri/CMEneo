"""诊断：把 .ofmp 栅格化，与原图 mask 做三色差异 + 覆盖率统计。"""
import json

import numpy as np
from PIL import Image, ImageDraw

X0, Y0, SZ = 2600, 3600, 1000
M_PER_PX = 15.0

Image.MAX_IMAGE_PIXELS = None
alpha = np.asarray(
    Image.open("D:/git工作目录/CitiesMapEditor/src/道路.png").getchannel("A")
)[Y0:Y0 + SZ, X0:X0 + SZ]
mask = alpha > 32

p = json.load(open("out_1k.ofmp", encoding="utf-8"))
draw = Image.new("L", (SZ, SZ), 0)
d = ImageDraw.Draw(draw)
for f in p["features"]:
    pts = [(p["nodes"][i]["x"] / M_PER_PX, p["nodes"][i]["y"] / M_PER_PX) for i in f["nodes"]]
    w = max(1, int(round(f["style"].get("widthM", 60) / M_PER_PX)))
    d.line(pts, fill=255, width=w)
gen = np.asarray(draw) > 0

# 提取结果向外扩 1px 再比，容忍亚像素偏差
gen_d = np.asarray(Image.fromarray((gen * 255).astype(np.uint8)).filter(
    __import__("PIL.ImageFilter", fromlist=["MaxFilter"]).MaxFilter(3))) > 0
mask_d = np.asarray(Image.fromarray((mask * 255).astype(np.uint8)).filter(
    __import__("PIL.ImageFilter", fromlist=["MaxFilter"]).MaxFilter(3))) > 0

both = gen_d & mask_d
miss = mask_d & ~gen_d          # 原图有、没提取（红）
extra = gen_d & ~mask_d         # 提取了、原图没有（蓝）

cover = both.sum() / max(mask_d.sum(), 1)
print(json.dumps({
    "features": len(p["features"]),
    "mask_px": int(mask_d.sum()),
    "covered_px": int(both.sum()),
    "miss_px": int(miss.sum()),
    "extra_px": int(extra.sum()),
    "coverage": round(float(cover), 4),
    "extra_ratio": round(float(extra.sum() / max(gen_d.sum(), 1)), 4),
}, ensure_ascii=False))

rgb = np.zeros((SZ, SZ, 3), np.uint8)
rgb[both] = (170, 170, 170)
rgb[miss] = (235, 60, 60)
rgb[extra] = (60, 120, 235)
Image.fromarray(rgb).resize((900, 900), Image.LANCZOS).save("diag_cover.png")

# 局部放大（田字格那块）
bx, by, bs = 300, 380, 260
Image.fromarray(rgb[by:by + bs, bx:bx + bs]).resize((bs * 3, bs * 3), Image.NEAREST).save("diag_cover_zoom.png")
print("wrote diag_cover.png / diag_cover_zoom.png")
