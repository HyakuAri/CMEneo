"""两个互斥图层提取后，把空间上重合（<45m）的节点合并成一个，恢复路口。

几何各自来自各自图层（干道层连续、次级层独立），只在路口处共享节点。
"""
import json
import sys

sys.path.insert(0, r"D:\git工作目录\CitiesMapEditor\_ref\pylibs")

import numpy as np
from scipy.spatial import cKDTree

TAG = sys.argv[1] if len(sys.argv) > 1 else "dense"
M = 15.0
SNAP_M = 45.0

T = json.load(open(f"layer_trunk_{TAG}.ofmp", encoding="utf-8"))
S = json.load(open(f"layer_secondary_{TAG}.ofmp", encoding="utf-8"))

keys, pts = [], []
for pref, P in (("t", T), ("s", S)):
    for k, v in P["nodes"].items():
        keys.append((pref, k))
        pts.append((v["x"], v["y"]))
pts = np.array(pts)
tree = cKDTree(pts)
pairs = list(tree.query_pairs(r=SNAP_M))

parent = list(range(len(keys)))


def find(x):
    while parent[x] != x:
        parent[x] = parent[parent[x]]
        x = parent[x]
    return x


for a, b in pairs:
    ra, rb = find(a), find(b)
    if ra != rb:
        parent[rb] = ra

groups = {}
for i in range(len(keys)):
    groups.setdefault(find(i), []).append(i)

nodes, feat_map = {}, {}


def node_of(idx):
    r = find(idx)
    if r not in feat_map:
        nid = "m%d" % (len(feat_map) + 1)
        xs = np.mean([pts[j][0] for j in groups[r]])
        ys = np.mean([pts[j][1] for j in groups[r]])
        nodes[nid] = {"x": round(float(xs), 1), "y": round(float(ys), 1)}
        feat_map[r] = nid
    return feat_map[r]


index = {(pref, k): i for i, (pref, k) in enumerate(keys)}
features = []
for pref, P, cat in (("t", T, "trunk"), ("s", S, "secondary")):
    for f in P["features"]:
        ids = [node_of(index[(pref, i)]) for i in f["nodes"]]
        g = dict(f)
        g["nodes"] = ids
        g["category"] = cat
        g["style"] = {"widthM": 60.0}
        features.append(g)

out = {
    "format": "ofmp", "schemaVersion": 5,
    "id": "00000000-0000-4000-8000-000000000003",
    "name": f"合并 {TAG}", "coordinateSystem": {"type": "local", "unit": "m"},
    "extent": {"width": 15000, "height": 15000},
    "nodes": nodes, "features": features, "references": [], "relations": [],
    "styles": {}, "extensions": {},
}
json.dump(out, open(f"snap_{TAG}.ofmp", "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))

deg = {}
for f in features:
    for n in (f["nodes"][0], f["nodes"][-1]):
        deg[n] = deg.get(n, 0) + 1
from collections import Counter
print(json.dumps({
    "features": len(features),
    "nodes_raw": len(keys),
    "nodes_merged": len(nodes),
    "snapped_pairs": len(pairs),
    "degree": dict(sorted(Counter(deg.values()).items())),
}, ensure_ascii=False))
