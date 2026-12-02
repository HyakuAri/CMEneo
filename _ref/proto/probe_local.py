"""查局部：某窗口内的节点/边，解释为什么断、为什么有黑线。"""
import json
import sys
from collections import Counter

sys.path.insert(0, r"D:\git工作目录\CitiesMapEditor\_ref\pylibs")

TAG = sys.argv[1] if len(sys.argv) > 1 else "dense"
x0, y0, x1, y1 = (float(v) for v in sys.argv[2:6])

p = json.load(open(f"tk2_{TAG}.ofmp", encoding="utf-8"))
N = p["nodes"]
M = 15.0

deg = Counter()
for f in p["features"]:
    deg[f["nodes"][0]] += 1
    deg[f["nodes"][-1]] += 1

print("== nodes in window (px) ==")
for k, v in N.items():
    px, py = v["x"] / M, v["y"] / M
    if x0 <= px <= x1 and y0 <= py <= y1:
        print(f"  {k} ({px:.1f},{py:.1f}) deg={deg.get(k,0)} w={v['x']:.0f}m")

print("== features touching window ==")
for f in p["features"]:
    pts = [(N[i]["x"] / M, N[i]["y"] / M) for i in f["nodes"]]
    if any(x0 <= q[0] <= x1 and y0 <= q[1] <= y1 for q in pts):
        print(f"  {f['id'][:6]} {f['category']:9s} w={f['style']['widthM']:.0f}m "
              f"pts={len(pts)} ends=({pts[0][0]:.0f},{pts[0][1]:.0f})->({pts[-1][0]:.0f},{pts[-1][1]:.0f})")
