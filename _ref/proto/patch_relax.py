import re

p = 'trunk2.py'
s = open(p, encoding='utf-8').read()

old = "edges = [e for e in edges if len(e[2]) >= 5 and not (len(e[2]) < 10 and (is_end[e[2][0]] or is_end[e[2][-1]]))]"
new = "edges = [e for e in edges if len(e[2]) >= 2]"
assert old in s, 'filter line not found'
s = s.replace(old, new)

open(p, 'w', encoding='utf-8').write(s)
print('filter relaxed: >=2, no end-cap kill')
