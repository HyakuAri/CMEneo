p = 'mk1k.py'
s = open(p, encoding='utf-8').read()
s = s.replace('"category": classify(wpx),', '"category": "street",')
s = s.replace('"style": {"widthM": round(wpx * M_PER_PX, 1)},', '"style": {"widthM": 60.0},')
open(p, 'w', encoding='utf-8').write(s)
print('patched:', s.count('"widthM": 60.0'), 'features use fixed width')
