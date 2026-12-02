"""测 干道.png 的线宽分布：看能不能自然分层。"""
import sys

sys.path.insert(0, r"D:\git工作目录\CitiesMapEditor\_ref\pylibs")

import numpy as np
from PIL import Image
from scipy import ndimage
from skimage.morphology import skeletonize

Image.MAX_IMAGE_PIXELS = None
a = np.asarray(Image.open("D:/git工作目录/CitiesMapEditor/src/干道.png").getchannel("A"))

regions = [(2600, 3600), (10100, 4500), (6000, 1500), (3000, 5000)]
allw = []
for x0, y0 in regions:
    sub = a[y0:y0 + 1000, x0:x0 + 1000]
    m = sub > 32
    m = ndimage.binary_closing(m, np.ones((3, 3)))
    dt = ndimage.distance_transform_edt(m)
    sk = skeletonize(m)
    w = 2.0 * dt[sk]
    w = w[(w > 0.5) & (w < 40)]
    allw.append(w)
    print(f"region {x0},{y0}: mask {m.mean():.3f} skel {int(sk.sum())} "
          f"w p10/50/90 = {np.percentile(w,10):.1f}/{np.percentile(w,50):.1f}/{np.percentile(w,90):.1f}")

w = np.concatenate(allw)
print("total px", len(w))
hist, edges = np.histogram(w, bins=np.arange(0, 36, 2))
for i in range(len(hist)):
    print(f"  {edges[i]:4.0f}-{edges[i+1]:4.0f}px  {hist[i]:7d}  {'#' * int(60 * hist[i] / hist.max())}")
