src = open('trunk2.py', encoding='utf-8').read()

# 1) 确保 safe_simplify 已安装
if 'def safe_simplify' not in src:
    old = '''for a, b, path, wpx in edges:
    xy = np.array([(c, r) for r, c in path], float)
    simp = rdp(smooth(xy, 5), 2.0)'''
    new = '''def safe_simplify(xy, eps=2.0):
    sm = smooth(xy, 5)
    simp = rdp(sm, eps)
    for e in (1.2, 0.6, 0.2):
        if LineString([tuple(q) for q in simp]).is_simple:
            return simp
        simp = rdp(sm, e)
    return simp


for a, b, path, wpx in edges:
    xy = np.array([(c, r) for r, c in path], float)
    simp = safe_simplify(xy, 2.0)'''
    assert old in src
    src = src.replace(old, new)
    src = src.replace('''        xy = np.array([(c, r) for r, c in ch], float)
        simp = rdp(xy, 2.0)''', '''        xy = np.array([(c, r) for r, c in ch], float)
        simp = safe_simplify(xy, 2.0)''')

# 2) 输入改成完整道路图层
src = src.replace('Image.open("D:/git工作目录/CitiesMapEditor/src/干道.png").getchannel("A")\n)[Y0:Y0 + SZ, X0:X0 + SZ]',
                  'Image.open("D:/git工作目录/CitiesMapEditor/src/道路.png").getchannel("A")\n)[Y0:Y0 + SZ, X0:X0 + SZ]')

# 3) 载入干路真值掩膜（放在 mask 定义之后）
anchor = 'skel = skeletonize(mask)\nH, W = skel.shape'
add = '''skel = skeletonize(mask)
H, W = skel.shape

trunk_alpha = np.asarray(
    Image.open("D:/git工作目录/CitiesMapEditor/src/干道.png").getchannel("A")
)[Y0:Y0 + SZ, X0:X0 + SZ]
trunk_mask = ndimage.binary_dilation(trunk_alpha > 32, np.ones((5, 5)))


def on_trunk(path):
    hit = sum(1 for r, c in path if trunk_mask[r, c])
    return hit / max(len(path), 1) >= 0.55
'''
assert anchor in src
src = src.replace(anchor, add)

# 4) add_feature 用真值而不是宽度
old_af = '''def add_feature(ids, wpx):
    cat = "trunk" if wpx >= TRUNK_PX else "secondary"'''
new_af = '''def add_feature(ids, wpx, trunk):
    cat = "trunk" if trunk else "secondary"'''
assert old_af in src
src = src.replace(old_af, new_af)

src = src.replace('        add_feature(ids, wpx)', '        add_feature(ids, wpx, on_trunk(path))')
src = src.replace('            add_feature(ids, edge_width(ch))', '            add_feature(ids, edge_width(ch), on_trunk(ch))')

src = src.replace('f"tk2_{TAG}.ofmp"', 'f"tk3_{TAG}.ofmp"')
src = src.replace('f"tk2_{TAG}.png"', 'f"tk3_{TAG}.png"')

open('trunk3.py', 'w', encoding='utf-8').write(src)
print('trunk3.py written')
