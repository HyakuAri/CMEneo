p = 'merge_layers.py'
s = open(p, encoding='utf-8').read()

s = s.replace('''for f in A["features"]:
    g = dict(f)
    g["nodes"] = ["a" + i for i in f["nodes"]]
    g["category"] = "trunk"
    features.append(g)''', '''for f in A["features"]:
    g = dict(f)
    g["nodes"] = ["a" + i for i in f["nodes"]]
    g["category"] = "trunk"
    g["style"] = {"widthM": 60.0}
    features.append(g)''')

s = s.replace('''    g["category"] = "secondary"
    features.append(g)''', '''    g["category"] = "secondary"
    g["style"] = {"widthM": 60.0}
    features.append(g)''')

s = s.replace('''    w = max(1, int(round(f["style"].get("widthM", 60) / M)))
    col = (205, 30, 30) if f["category"] == "trunk" else (60, 60, 60)''',
'''    w = 4
    col = (205, 30, 30) if f["category"] == "trunk" else (60, 60, 60)''')

open(p, 'w', encoding='utf-8').write(s)
print('uniform width 60m / 4px stroke')
