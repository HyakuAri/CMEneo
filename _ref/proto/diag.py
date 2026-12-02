"""诊断：骨架质量 / 边长度分布 / 孤儿簇来源"""
import numpy as np
from PIL import Image
from scipy import ndimage

X0, Y0, SZ = 2600, 3600, 1000
Image.MAX_IMAGE_PIXELS = None
a = np.asarray(Image.open("D:/git工作目录/CitiesMapEditor/src/道路.png").getchannel("A"))[Y0:Y0 + SZ, X0:X0 + SZ]
road = a > 32
road = ndimage.binary_closing(road, np.ones((3, 3)))
road = ndimage.binary_opening(road, np.ones((2, 2)))


def zhang_suen(mask):
    cur = mask.copy()
    while True:
        prev = cur.copy()
        for step in (0, 1):
            P = np.pad(cur, 1)
            p2 = P[:-2, 1:-1].astype(np.int16); p3 = P[:-2, 2:].astype(np.int16)
            p4 = P[1:-1, 2:].astype(np.int16); p5 = P[2:, 2:].astype(np.int16)
            p6 = P[2:, 1:-1].astype(np.int16); p7 = P[2:, :-2].astype(np.int16)
            p8 = P[1:-1, :-2].astype(np.int16); p9 = P[:-2, :-2].astype(np.int16)
            B = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9
            seq = [p2, p3, p4, p5, p6, p7, p8, p9, p2]
            A = np.zeros(cur.shape, np.int16)
            for i in range(8):
                A += ((seq[i] == 0) & (seq[i + 1] == 1)).astype(np.int16)
            if step == 0:
                cond = cur & (B >= 2) & (B <= 6) & (A == 1) & ~((p2 & p4 & p6) > 0) & ~((p4 & p6 & p8) > 0)
            else:
                cond = cur & (B >= 2) & (B <= 6) & (A == 1) & ~((p2 & p4 & p8) > 0) & ~((p2 & p6 & p8) > 0)
            cur = cur & ~cond
        if np.array_equal(cur, prev):
            return cur


skel = zhang_suen(road)
H, W = skel.shape
ring = [(-1, 0), (-1, 1), (0, 1), (1, 1), (1, 0), (1, -1), (0, -1), (-1, -1)]
Pd = np.pad(skel, 1)
M = np.stack([Pd[1 + dr:1 + dr + H, 1 + dc:1 + dc + W] for dr, dc in ring]).astype(np.int8)
cn = 0.5 * np.abs(np.diff(np.concatenate([M, M[:1]]), axis=0)).sum(axis=0)
cn = np.where(skel, cn, 0)
cnt = M.sum(axis=0).astype(np.int16)

print("road px", int(road.sum()), "skel px", int(skel.sum()))
vals, freq = np.unique(cn[skel], return_counts=True)
print("cn hist", dict(zip(vals.astype(int).tolist(), freq.tolist())))
vals, freq = np.unique(cnt[skel], return_counts=True)
print("neighbor-count hist", dict(zip(vals.astype(int).tolist(), freq.tolist())))

is_end = skel & (cn <= 1) & (cnt == 1)
is_junc = skel & (cn >= 3)
print("ends", int(is_end.sum()), "junctions", int(is_junc.sum()))

lab, n = ndimage.label(skel, structure=np.ones((3, 3)))
sizes = np.bincount(lab.ravel())[1:]
print("skel components", n, "size p50/p90/max", int(np.percentile(sizes, 50)), int(np.percentile(sizes, 90)), int(sizes.max()))

Image.fromarray(((~skel) * 255).astype(np.uint8)).save("skel_1k.png")
Image.fromarray((road * 255).astype(np.uint8)).save("mask_1k.png")
