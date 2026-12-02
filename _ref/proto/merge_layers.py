"""合并两层：干道.png 的提取结果 + 道路.png 提取结果减去与干道重合的部分。

输出一个 .ofmp：trunk 来自干道层，secondary 来自完整道路层但剔除干路。
"""
import json
import sys

sys.path.insert(0, r"D:\git工作目录\CitiesMapEditor\_ref\pylibs")

import numpy as np
from PIL import Image, ImageDraw
from shapely.geometry import LineString
from shapely.strtree import STRtree

TAG = sys.argv[1]
M = 15.0
SZ = 1000
# 干道图层在这块的偏移（与 trunk2 同参数时由调用方保证一致）
X0 = int(sys.argv[2])
Y0 = int(sys.argv[3])

A = json.load(open(f"tk2_{TAG}.ofmp", encoding="utf-8"))   # 干道层
B = json.load(open(f"tk4_{TAG}.ofmp", encoding="utf-8"))   # 完整层

apos = {k: (v["x"], v["y"]) for k, v in A["nodes"].items()}
alines = [LineString([apos[i] for i in f["nodes"]]) for f in A["features"]]
atree = STRtree(alines)

bpos = {k: (v["x"], v["y"]) for k, v in B["nodes"].items()}

kept, dropped = [], 0
for f in B["features"]:
    pts = [bpos[i] for i in f["nodes"]]
    ls = LineString(pts)
    L = ls.length
    n = max(8, min(60, int(L / 40)))
    samples = [ls.interpolate(L * k / n) for k in range(n + 1)]
    ds = []
    for s in samples:
        idx = atree.nearest(s)
        ds.append(alines[int(idx)].distance(s))
    if ds and float(np.median(ds)) < 12.0:   # 12m ≈ 0.8px 以内贴合干道
        dropped += 1
        continue
    kept.append(f)

print(json.dumps({"A_features": len(A["features"]), "B_features": len(B["features"]),
                  "dropped_as_trunk": dropped, "kept_secondary": len(kept)}, ensure_ascii=False))

# 合并（节点加前缀）
nodes, features = {}, []
for k, v in A["nodes"].items():
    nodes["a" + k] = v
for f in A["features"]:
    g = dict(f)
    g["nodes"] = ["a" + i for i in f["nodes"]]
    g["category"] = "trunk"
    g["style"] = {"widthM": 60.0}
    features.append(g)

used_b = set()
for f in kept:
    g = dict(f)
    g["nodes"] = ["b" + i for i in f["nodes"]]
    g["category"] = "secondary"
    g["style"] = {"widthM": 60.0}
    features.append(g)
    for i in f["nodes"]:
        used_b.add(i)
for i in used_b:
    nodes["b" + i] = B["nodes"][i]

out = {
    "format": "ofmp", "schemaVersion": 5,
    "id": "00000000-0000-4000-8000-000000000001",
    "name": f"双图层 {TAG}", "coordinateSystem": {"type": "local", "unit": "m"},
    "extent": {"width": int(SZ * M), "height": int(SZ * M)},
    "nodes": nodes, "features": features, "references": [], "relations": [],
    "styles": {}, "extensions": {},
}
json.dump(out, open(f"final_{TAG}.ofmp", "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))

# 对照图：红=干道层，黑=次级
a = np.asarray(Image.open("D:/git工作目录/CitiesMapEditor/src/道路.png").getchannel("A"))[
    Y0:Y0 + SZ, X0:X0 + SZ]
rgb = Image.new("RGB", (SZ, SZ), (255, 255, 255))
d = ImageDraw.Draw(rgb)
for f in sorted(features, key=lambda q: -q["style"].get("widthM", 60)):
    pts = [(nodes[i]["x"] / M, nodes[i]["y"] / M) for i in f["nodes"]]
    w = max(1, int(round(f["style"].get("widthM", 60) / M)))
    d.line(pts, fill=(205, 30, 30) if f["category"] == "trunk" else (60, 60, 60), width=w)
comp = Image.new("RGB", (SZ * 2 + 8, SZ), (128, 128, 128))
comp.paste(Image.fromarray(a).convert("RGB"), (0, 0))
comp.paste(rgb, (SZ + 8, 0))
comp.resize((1208, 600), Image.LANCZOS).save(f"final_{TAG}.png")
print("wrote", f"final_{TAG}.ofmp / .png")
