src = open('trunk2.py', encoding='utf-8').read()

start = src.index('def chain(edges):')
end = src.index('edges = chain(edges)')

new_fn = '''def chain(edges):
    edges = [list(e) for e in edges]
    while True:
        deg = Counter()
        for a, b, p, w in edges:
            deg[a] += 1
            deg[b] += 1
        cands = []
        for node, d in deg.items():
            if d < 2:
                continue
            inc = []
            for i, (a, b, p, w) in enumerate(edges):
                if a == node:
                    inc.append((i, True, w))
                elif b == node:
                    inc.append((i, False, w))
            for x in range(len(inc)):
                for y in range(x + 1, len(inc)):
                    i1, at1, w1 = inc[x]
                    i2, at2, w2 = inc[y]
                    if i1 == i2 or abs(w1 - w2) > WIDTH_TOL:
                        continue
                    dot = float(np.dot(tangent(edges[i1][2], at1), tangent(edges[i2][2], at2)))
                    if dot <= -0.866:
                        cands.append((dot, i1, at1, i2, at2))
        if not cands:
            return edges
        cands.sort()
        merged = False
        for _, i1, at1, i2, at2 in cands:
            if i1 == i2:
                continue
            a1, b1, p1, w1 = edges[i1]
            a2, b2, p2, w2 = edges[i2]
            q1 = p1[::-1] if at1 else p1[:]
            q2 = p2[:] if at2 else p2[::-1]
            new_path = q1 + q2[1:]
            na = b1 if at1 else a1
            nb = a2 if at2 else b2
            if na == nb and len(new_path) < 12:
                continue
            if not LineString([(c, r) for r, c in new_path]).is_simple:
                continue
            edges[i1] = [na, nb, new_path, edge_width(new_path)]
            edges.pop(i2)
            merged = True
            break
        if not merged:
            return edges


'''

src = src[:start] + new_fn + src[end:]
open('trunk2.py', 'w', encoding='utf-8').write(src)
print('chain() replaced with monotone-gated version')
