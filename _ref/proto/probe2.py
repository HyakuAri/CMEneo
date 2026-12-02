import json
import sys
from collections import Counter

sys.path.insert(0, r"D:\git工作目录\CitiesMapEditor\_ref\pylibs")

TAG = sys.argv[1] if len(sys.argv) > 1 else "dense"
p = json.load(open(f"tk2_{TAG}.ofmp", encoding="utf-8"))
N = p["nodes"]
M = 15.0

deg = Counter()
for f in p["features"]:
    deg[f["nodes"][0]] += 1
    deg[f["nodes"][-1]] += 1

rows = []
for f in p["features"]:
    pts = [(N[i]["x"] / M, N[i]["y"] / M) for i in f["nodes"]]
    L = sum(((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2) ** 0.5 for a, b in zip(pts, pts[1:]))
    rows.append((f["style"]["widthM"], L, len(pts), pts[0], pts[-1], f["nodes"][0], f["nodes"][-1]))

print("== widest 10 ==")
for w, L, n, a, b, ia, ib in sorted(rows, reverse=True)[:10]:
    print(f"  w={w:6.0f}m len={L:5.0f}px pts={n:2d} ({a[0]:.0f},{a[1]:.0f})->({b[0]:.0f},{b[1]:.0f}) deg={deg[ia]}/{deg[ib]}")

print("== short & wide (len<40px, w>150m) ==")
for w, L, n, a, b, ia, ib in rows:
    if L < 40 and w > 150:
        print(f"  w={w:6.0f}m len={L:5.1f}px ({a[0]:.0f},{a[1]:.0f})->({b[0]:.0f},{b[1]:.0f}) deg={deg[ia]}/{deg[ib]}")

print("== dangling (deg 1) ==")
d1 = [k for k, d in deg.items() if d == 1]
for k in sorted(d1, key=lambda q: -N[q]["y"])[:12]:
    print(f"  {k} ({N[k]['x']/M:.0f},{N[k]['y']/M:.0f})")
print("  total dangling:", len(d1))
