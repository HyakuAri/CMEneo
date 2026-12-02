import json, os

def stat(path, node_counter):
    raw = open(path, 'rb').read()
    m = json.loads(raw)
    n = node_counter(m)
    compact = json.dumps(m, separators=(',', ':'), ensure_ascii=False)
    pretty = json.dumps(m, indent=2, ensure_ascii=False)
    print(os.path.basename(path))
    print('  bytes on disk : %d' % len(raw))
    print('  nodes         : %d' % n)
    print('  bytes/node    : %.1f' % (len(raw) / max(n, 1)))
    print('  compact       : %d  (%.2fx)' % (len(compact.encode()), len(raw) / max(len(compact.encode()), 1)))
    print('  indent2       : %d  (%.2fx of compact)' % (len(pretty.encode()), len(pretty.encode()) / max(len(compact.encode()), 1)))
    if 'references' in m:
        print('  references    : %d' % len(m['references']))
    print()

def cmap(m):
    return sum(len(r.get('points', [])) // 7 for r in m.get('roads', [])) + \
           sum(len(r.get('points', [])) // 7 for r in m.get('regions', [])) + \
           sum(len(r.get('points', [])) // 7 for r in m.get('rails', []))

def ofmp(m):
    return len(m.get('nodes', {}))

stat(r'_已废弃\cities-map.json', cmap)
for f in ['snap_dense.ofmp', 'one_dense.ofmp', 'final_dense.ofmp']:
    p = os.path.join(r'_ref\proto', f)
    if os.path.exists(p):
        stat(p, ofmp)
