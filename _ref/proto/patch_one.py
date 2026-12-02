src = open('trunk4.py', encoding='utf-8').read()

old = '''trunk_bin = ndimage.binary_closing(trunk_alpha > 32, np.ones((3, 3)))
trunk_sk = skeletonize(trunk_bin)
dist_t = ndimage.distance_transform_edt(~trunk_sk)


def on_trunk(path):
    d = [float(dist_t[r, c]) for r, c in path]
    return float(np.median(d)) < 2.5'''

new = '''trunk_bin = ndimage.binary_closing(trunk_alpha > 32, np.ones((3, 3)))
trunk_grow = ndimage.binary_dilation(trunk_bin, np.ones((3, 3)))


def on_trunk(path):
    hit = sum(1 for r, c in path if trunk_grow[r, c])
    return hit / max(len(path), 1) >= 0.60'''

assert old in src, 'on_trunk block not found'
src = src.replace(old, new)

# 统一宽度
src = src.replace('"widthM": round(wpx * M, 1)', '"widthM": 60.0')

# 输出名
src = src.replace('f"tk4_{TAG}.ofmp"', 'f"one_{TAG}.ofmp"')
src = src.replace('f"tk4_{TAG}.png"', 'f"one_{TAG}.png"')

open('one_extract.py', 'w', encoding='utf-8').write(src)
print('one_extract.py written')
