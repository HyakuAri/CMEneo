"""按链分类：先按"直穿 + 宽度无关"合并成街，再给整条链一个 category。

只改分类，不改几何。合并条件用夹角（>150°），不用宽度——干道/次级由 mask 决定。
"""
import json
import sys

sys.path.insert(0, r"D:\git工作目录\CitiesMapEditor\_ref\pylibs")

import numpy as np

TAG = sys.argv[1] if len(sys.argv) > 1 else "dense"
p = json.load(open(f"one_{TAG}.ofmp", encoding="utf-8"))
N = p["nodes"]

# 建邻接：node -> [(feature_index, end)]
by_node = {}
for i, f in enumerate(p["features"]):
    by_node.setdefault(f["nodes"][0], []).append((i, 0))
    by_node.setdefault(f["nodes"][-1], []).append((i, 1))


def tangent(f, at_start, span=4):
    ids = f["nodes"]
    if at_start:
        a, b = N[ids[0]], N[ids[min(span, len(ids) - 1)]]
    else:
        a, b = N[ids[-1]], N[ids[max(0, len(ids) - 1 - span)]]
    v = np.array([b["x"] - a["x"], b["y"] - a["y"]], float)
    n = np.linalg.norm(v)
    return v / n if n else np.array([1.0, 0.0])


# 并查集：把"直穿"的两条边并成一族
parent = list(range(len(p["features"])))


def find(x):
    while parent[x] != x:
        parent[x] = parent[parent[x]]
        x = parent[x]
    return x


def union(a, b):
    ra, rb = find(a), find(b)
    if ra != rb:
        parent[rb] = ra


for node, inc in by_node.items():
    if len(inc) != 2:
        continue
    (i1, at1), (i2, at2) = inc
    if i1 == i2:
        continue
    dot = float(np.dot(tangent(p["features"][i1], at1), tangent(p["features"][i2], at2)))
    if dot <= -0.87:          # 夹角 >150°
        union(i1, i2)

# 每族统计 trunk 票数
votes = {}
for i, f in enumerate(p["features"]):
    r = find(i)
    votes.setdefault(r, [0, 0])
    votes[r][1] += 1
    if f["category"] == "trunk":
        votes[r][0] += 1

changed = 0
for i, f in enumerate(p["features"]):
    r = find(i)
    t, n = votes[r]
    cat = "trunk" if t * 2 >= n else "secondary"   # 族内多数
    if cat != f["category"]:
        changed += 1
        f["category"] = cat

json.dump(p, open(f"chain_{TAG}.ofmp", "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
from collections import Counter
print(json.dumps({
    "features": len(p["features"]),
    "chains": len(set(find(i) for i in range(len(p["features"])))),
    "relabeled": changed,
    "cat": dict(Counter(f["category"] for f in p["features"])),
}, ensure_ascii=False))
