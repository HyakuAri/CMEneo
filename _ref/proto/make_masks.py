"""生成两张互斥的掩膜：干道 / 次级（= 道路减干道）"""
import sys

import numpy as np
from PIL import Image
from scipy import ndimage

X0, Y0 = int(sys.argv[1]), int(sys.argv[2])
SZ = 1000
Image.MAX_IMAGE_PIXELS = None

road = np.asarray(Image.open("D:/git工作目录/CitiesMapEditor/src/道路.png").getchannel("A"))[Y0:Y0 + SZ, X0:X0 + SZ] > 32
trunk = np.asarray(Image.open("D:/git工作目录/CitiesMapEditor/src/干道.png").getchannel("A"))[Y0:Y0 + SZ, X0:X0 + SZ] > 32

trunk_b = ndimage.binary_closing(trunk, np.ones((3, 3)))
trunk_grow = ndimage.binary_dilation(trunk_b, np.ones((5, 5)))
sec = road & ~trunk_grow
sec = ndimage.binary_closing(sec, np.ones((3, 3)))

Image.fromarray((trunk_b * 255).astype(np.uint8)).save("mask_trunk.png")
Image.fromarray((sec * 255).astype(np.uint8)).save("mask_sec.png")
print("trunk px", int(trunk_b.sum()), "secondary px", int(sec.sum()), "overlap", int((trunk_b & sec).sum()))
