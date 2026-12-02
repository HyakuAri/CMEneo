src = open('trunk3.py', encoding='utf-8').read()

old = '''trunk_mask = ndimage.binary_dilation(trunk_alpha > 32, np.ones((5, 5)))


def on_trunk(path):
    hit = sum(1 for r, c in path if trunk_mask[r, c])
    return hit / max(len(path), 1) >= 0.55'''

new = '''trunk_bin = ndimage.binary_closing(trunk_alpha > 32, np.ones((3, 3)))
trunk_sk = skeletonize(trunk_bin)
dist_t = ndimage.distance_transform_edt(~trunk_sk)


def on_trunk(path):
    d = [float(dist_t[r, c]) for r, c in path]
    return float(np.median(d)) < 2.5'''

assert old in src
src = src.replace(old, new)
open('trunk4.py', 'w', encoding='utf-8').write(src.replace('tk3_', 'tk4_'))
print('trunk4.py written')
