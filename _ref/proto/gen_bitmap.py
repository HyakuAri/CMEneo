"""生成一张模拟"手绘/扫描城市位图"的测试图，用于验证 位图 -> OFMP 矢量 的可行性。

颜色约定（模拟真实手绘图）：
  背景      白 255
  道路      深灰 0   （不同宽度代表不同等级）
  街区/建筑 浅灰 228
再叠加轻微噪声与手抖，避免"过于干净"导致验证失真。
"""
import numpy as np
from PIL import Image, ImageDraw

W, H = 1200, 800
rng = np.random.default_rng(7)

img = Image.new("L", (W, H), 255)
d = ImageDraw.Draw(img)


def jitter_line(pts, width, wobble=1.2):
    """把折线加密并加手抖，画成有点毛边的线。"""
    out = []
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        n = max(2, int(np.hypot(x1 - x0, y1 - y0) / 6))
        for i in range(n):
            t = i / n
            x = x0 + (x1 - x0) * t + rng.normal(0, wobble)
            y = y0 + (y1 - y0) * t + rng.normal(0, wobble)
            out.append((x, y))
    out.append(pts[-1])
    d.line(out, fill=0, width=width, joint="curve")


# 主干道（粗），模拟城市路网
trunk = [
    [(60, 420), (1140, 400)],
    [(600, 60), (620, 740)],
    [(60, 120), (420, 420), (600, 400)],
    [(1140, 120), (900, 300), (620, 400)],
]
for pts in trunk:
    jitter_line(pts, 9)

# 支路（细）
streets = [
    [(150, 420), (150, 620), (480, 640)],
    [(300, 60), (300, 300), (420, 420)],
    [(760, 400), (780, 200), (900, 100)],
    [(780, 420), (780, 700), (620, 720)],
    [(900, 400), (1100, 480), (1120, 700)],
    [(150, 620), (200, 760)],
]
for pts in streets:
    jitter_line(pts, 3, wobble=0.8)

# 街区/建筑色块（浅灰），几个矩形 + 一个 L 形
blocks = [
    (180, 470, 440, 600),
    (660, 180, 740, 360),
    (820, 460, 1060, 560),
    (200, 160, 270, 300),
]
for b in blocks:
    d.rectangle(b, fill=228)

# L 形街区
d.polygon([(660, 470), (760, 470), (760, 520), (700, 520), (700, 600), (660, 600)], fill=228)

arr = np.asarray(img).astype(np.int16)
noise = rng.normal(0, 6, arr.shape)
arr = np.clip(arr + noise, 0, 255).astype(np.uint8)
# 轻微"纸张"不均
yy, xx = np.mgrid[0:H, 0:W]
arr = np.clip(arr.astype(np.float32) - 6 * (xx / W) - 3 * (yy / H), 0, 255).astype(np.uint8)

Image.fromarray(arr).save("in_bitmap.png")
print("wrote in_bitmap.png", arr.shape, "unique-ish:", len(np.unique(arr)))
