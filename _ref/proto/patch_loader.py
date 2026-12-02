src = open('layer_extract.py', encoding='utf-8').read()

old_start = 'INFILE = sys.argv[4] if len(sys.argv) > 4 else "干道.png"'
i = src.index(old_start)
j = src.index('mask = alpha > 32')
new = '''INFILE = sys.argv[4] if len(sys.argv) > 4 else "干道.png"
_p = (f"D:/git工作目录/CitiesMapEditor/_ref/proto/{INFILE}" if INFILE.startswith("mask_")
      else f"D:/git工作目录/CitiesMapEditor/src/{INFILE}")
_im = Image.open(_p)
_arr = np.asarray(_im.getchannel("A") if "A" in _im.getbands() else _im.convert("L"))
alpha = _arr[:SZ, :SZ] if INFILE.startswith("mask_") else _arr[Y0:Y0 + SZ, X0:X0 + SZ]

'''
src = src[:i] + new + src[j:]
open('layer_extract.py', 'w', encoding='utf-8').write(src)
print('loader fixed')
