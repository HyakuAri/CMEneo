import json
import sys

sys.path.insert(0, r"D:\git工作目录\CitiesMapEditor\_ref\pylibs")

from shapely.geometry import LineString
from shapely.strtree import STRtree

TAG = sys.argv[1] if len(sys.argv) > 1 else "dense"
p = json.load(open(f"one_{TAG}.ofmp", encoding="utf-8"))
N = p["nodes"]

lines, feats = [], []
for f in p["features"]:
    pts = [(N[i]["x"], N[i]["y"]) for i in f["nodes"]]
    lines.append(LineString(pts))
    feats.append(f)

tree = STRtree(lines)
bad = []
for i, ls in enumerate(lines):
    for j in tree.query(ls):
        j = int(j)
        if j <= i:
            continue
        shared = set(feats[i]["nodes"]) & set(feats[j]["nodes"])
        if shared:
            continue
        if ls.intersects(lines[j]) and not ls.touches(lines[j]):
            pt = ls.intersection(lines[j])
            if pt.geom_type == "Point":
                bad.append((i, j, pt.x, pt.y))

print(json.dumps({
    "features": len(feats),
    "cross_without_shared_node": len(bad),
    "sample": [[round(x), round(y)] for _, _, x, y in bad[:5]],
}, ensure_ascii=False))
