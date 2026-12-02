p = 'mk1k.py'
s = open(p, encoding='utf-8').read()
old = '    straight = (maxdev < 2.2) and (L >= 8) and len(P) >= 8'
new = '    straight = (L >= 3)  # 强制直线：拓扑来自骨架，形状拉直'
assert old in s
s = s.replace(old, new)
open(p, 'w', encoding='utf-8').write(s)
print('force straight')
