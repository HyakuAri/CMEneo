src = open('extract_final.py', encoding='utf-8').read()

src = src.replace(
    'X0, Y0, SZ = 2600, 3600, 1000',
    'X0, Y0 = int(sys.argv[1]), int(sys.argv[2])\nSZ = 1000\nTAG = sys.argv[3]')

src = src.replace('"out_final.ofmp"', 'f"out_{TAG}.ofmp"')
src = src.replace('"diag_final.png"', 'f"diag_{TAG}.png"')
src = src.replace('"diag_final_zoom.png"', 'f"diag_{TAG}_zoom.png"')
src = src.replace('"cmp_final.png"', 'f"cmp_{TAG}.png"')
src = src.replace('"1000px 提取"', 'f"1000px {TAG}"')
src = src.replace('print(json.dumps(stats, ensure_ascii=False))',
                  'stats["tag"] = TAG\nprint(json.dumps(stats, ensure_ascii=False))')

open('extract_multi.py', 'w', encoding='utf-8').write(src)
print('extract_multi.py written')
