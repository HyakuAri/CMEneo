"""把两个互斥图层的提取结果拼成一个 .ofmp，并出对照图。"""
import json
import sys

sys.path.insert(0, r"D:\git工作目录\CitiesMapEditor\_ref\pylibs")

import numpy as np
from PIL import Image, ImageDraw

TAG = sys.argv[1]
X0, Y0 = int(sys.argv[2]), int(sys.argv[3])
M, SZ = 15.0, 1000

T = json.load(open(f"layer_trunk_{TAG}.ofmp", encoding="utf-8"))
S = json.load(open(f"layer_secondary_{TAG}.ofmp", encoding="utf-8"))

nodes, features = {}, []
for pref, P in (("t", T), ("s", S)):
    for k, v in P["nodes"].items():
        nodes[pref + k] = v
    for f in P["features"]:
        g = dict(f)
        g["nodes"] = [pref + i for i in f["nodes"]]
        features.append(g)

out = {
    "format": "ofmp", "schemaVersion": 5,
    "id": "00000000-0000-4000-8000-000000000002",
    "name": f"双图层 {TAG}", "coordinateSystem": {"type": "local", "unit": "m"},
    "extent": {"width": int(SZ * M), "height": int(SZ * M)},
    "nodes": nodes, "features": features, "references": [], "relations": [],
    "styles": {}, "extensions": {},
}
json.dump(out, open(f"pair_{TAG}.ofmp", "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))

a = np.asarray(Image.open("D:/git工作目录/CitiesMapEditor/src/道路.png").getchannel("A"))[Y0:Y0 + SZ, X0:X0 + SZ]
rgb = Image.new("RGB", (SZ, SZ), (255, 255, 255))
d = ImageDraw.Draw(rgb)
for f in features:
    pts = [(nodes[i]["x"] / M, nodes[i]["y"] / M) for i in f["nodes"]]
    col = (205, 30, 30) if f["category"] == "trunk" else (60, 60, 60)
    d.line(pts, fill=col, width=3)
    r = 1.5
    for q in (pts[0], pts[-1]):
        d.ellipse([q[0] - r, q[1] - r, q[0] + r, q[1] + r], fill=col)
comp = Image.new("RGB", (SZ * 2 + 8, SZ), (128, 128, 128))
comp.paste(Image.fromarray(a).convert("RGB"), (0, 0))
comp.paste(rgb, (SZ + 8, 0))
comp.resize((1208, 600), Image.LANCZOS).save(f"pair_{TAG}.png")

print(json.dumps({"trunk": len(T["features"]), "secondary": len(S["features"]),
                  "total": len(features), "nodes": len(nodes)}, ensure_ascii=False))
