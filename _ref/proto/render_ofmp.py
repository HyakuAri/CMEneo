import json
import sys

sys.path.insert(0, r"D:\git工作目录\CitiesMapEditor\_ref\pylibs")

import numpy as np
from PIL import Image, ImageDraw

name = sys.argv[1]
X0, Y0 = int(sys.argv[2]), int(sys.argv[3])
M, SZ = 15.0, 1000

p = json.load(open(name, encoding="utf-8"))
N = p["nodes"]

a = np.asarray(Image.open("D:/git工作目录/CitiesMapEditor/src/道路.png").getchannel("A"))[Y0:Y0 + SZ, X0:X0 + SZ]
rgb = Image.new("RGB", (SZ, SZ), (255, 255, 255))
d = ImageDraw.Draw(rgb)
for f in p["features"]:
    pts = [(N[i]["x"] / M, N[i]["y"] / M) for i in f["nodes"]]
    col = (205, 30, 30) if f["category"] == "trunk" else (60, 60, 60)
    d.line(pts, fill=col, width=3)
    for q in (pts[0], pts[-1]):
        d.ellipse([q[0] - 1.5, q[1] - 1.5, q[0] + 1.5, q[1] + 1.5], fill=col)

comp = Image.new("RGB", (SZ * 2 + 8, SZ), (128, 128, 128))
comp.paste(Image.fromarray(a).convert("RGB"), (0, 0))
comp.paste(rgb, (SZ + 8, 0))
out = name.replace(".ofmp", ".png")
comp.resize((1208, 600), Image.LANCZOS).save(out)
print("wrote", out)
