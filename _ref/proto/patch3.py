p = 'mk1k.py'
s = open(p, encoding='utf-8').read()

# 1) 放宽直线判定
s = s.replace('    straight = (maxdev < 1.2) and (L >= 15) and len(P) >= 10',
              '    straight = (maxdev < 2.2) and (L >= 8) and len(P) >= 8')

# 2) 删掉"直角化迭代"块
b = s.index('# 直角化')
end_marker = 'node_xy[k] = np.array([sx / n, sy / n])'
e = s.index(end_marker, b) + len(end_marker)
s = s[:b] + s[e:]

# 3) 节点坐标 = 入射直线的最小二乘交点
old = '''# 节点坐标改成"入射拟合线的投影平均"，不再用骨架簇质心
incident = {}
for F in FITS:
    if F["straight"]:
        incident.setdefault(F["ka"], []).append(F)
        incident.setdefault(F["kb"], []).append(F)
for k, pts in clusters.items():
    base = np.array([sum(p[1] for p in pts) / len(pts), sum(p[0] for p in pts) / len(pts)])
    node_xy[k] = base'''
new = '''# 节点坐标 = 入射直线的最小二乘交点（≥2 条直线时）
incident = {}
for F in FITS:
    if F["straight"]:
        incident.setdefault(F["ka"], []).append(F)
        incident.setdefault(F["kb"], []).append(F)
for k, pts in clusters.items():
    base = np.array([sum(p[1] for p in pts) / len(pts), sum(p[0] for p in pts) / len(pts)])
    lines = incident.get(k, [])
    if len(lines) >= 2:
        A = np.array([[-F["v"][1], F["v"][0]] for F in lines])
        b2 = np.array([np.dot(np.array([-F["v"][1], F["v"][0]]), F["c0"]) for F in lines])
        sol, *_ = np.linalg.lstsq(A, b2, rcond=None)
        if np.all(np.isfinite(sol)) and np.hypot(sol[0] - base[0], sol[1] - base[1]) < 25:
            node_xy[k] = sol
        else:
            node_xy[k] = base
    else:
        node_xy[k] = base'''
assert old in s, 'incident block not found'
s = s.replace(old, new)
open(p, 'w', encoding='utf-8').write(s)
print('patched v3')
