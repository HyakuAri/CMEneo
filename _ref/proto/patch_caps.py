p = 'merge_layers.py'
s = open(p, encoding='utf-8').read()

old = '    d.line(pts, fill=(205, 30, 30) if f["category"] == "trunk" else (60, 60, 60), width=w)'
new = '''    col = (205, 30, 30) if f["category"] == "trunk" else (60, 60, 60)
    d.line(pts, fill=col, width=w)
    r = w / 2.0
    for q in (pts[0], pts[-1]):
        d.ellipse([q[0] - r, q[1] - r, q[0] + r, q[1] + r], fill=col)'''

assert old in s, 'line draw not found'
s = s.replace(old, new)
open(p, 'w', encoding='utf-8').write(s)
print('round caps added to preview')
