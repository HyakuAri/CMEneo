p = 'mk1k.py'
s = open(p, encoding='utf-8').read()

s = s.replace(
    'FITS.append({"ka": ka, "kb": kb, "c0": c0, "v": v, "straight": st})',
    'FITS.append({"ka": ka, "kb": kb, "c0": c0, "v": v, "straight": st, "ang": ang})')

old = '''measured = [(ka, kb, path, width_of(path), F["straight"])
            for (ka, kb, path), F in zip(edges, FITS)]'''
new = '''measured = [(ka, kb, path, width_of(path), F["straight"], F["ang"])
            for (ka, kb, path), F in zip(edges, FITS)]

# 直角化：水平边两端 y 取齐、垂直边两端 x 取齐，迭代传播
for _ in range(6):
    acc = {k: [0.0, 0.0, 0] for k in node_xy}
    for ka, kb, path, wpx, st, ang in measured:
        ax, ay = node_xy[ka]
        bx, by = node_xy[kb]
        for k, px, py in ((ka, ax, ay), (kb, bx, by)):
            x, y = px, py
            if st:
                if ang < 4 or ang > 176:
                    y = (ay + by) / 2
                elif abs(ang - 90) < 4:
                    x = (ax + bx) / 2
            a = acc[k]
            a[0] += x
            a[1] += y
            a[2] += 1
    for k, (sx, sy, n) in acc.items():
        if n:
            node_xy[k] = np.array([sx / n, sy / n])'''

assert old in s, 'measured block not found'
s = s.replace(old, new)
s = s.replace('for ka, kb, path, wpx, straight in measured:',
              'for ka, kb, path, wpx, straight, ang in measured:')
open(p, 'w', encoding='utf-8').write(s)
print('patched ok')
