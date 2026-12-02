src = open('trunk2.py', encoding='utf-8').read()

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

old2 = '''        xy = np.array([(c, r) for r, c in ch], float)
        simp = rdp(xy, 2.0)'''
new2 = '''        xy = np.array([(c, r) for r, c in ch], float)
        simp = safe_simplify(xy, 2.0)'''
assert old2 in src
src = src.replace(old2, new2)

open('trunk2.py', 'w', encoding='utf-8').write(src)
print('safe_simplify installed')
