src = open('trunk2.py', encoding='utf-8').read()

# 输入文件改成可传参
old_in = '''alpha = np.asarray(
    Image.open("D:/git工作目录/CitiesMapEditor/src/干道.png").getchannel("A")
)[Y0:Y0 + SZ, X0:X0 + SZ]'''
new_in = '''INFILE = sys.argv[4] if len(sys.argv) > 4 else "干道.png"
alpha = np.asarray(
    Image.open(f"D:/git工作目录/CitiesMapEditor/_ref/proto/{INFILE}").getchannel("A")
)[:SZ, :SZ] if INFILE.startswith("mask_") else np.asarray(
    Image.open(f"D:/git工作目录/CitiesMapEditor/src/{INFILE}").getchannel("A")
)[Y0:Y0 + SZ, X0:X0 + SZ]'''
assert old_in in src
src = src.replace(old_in, new_in)

# 宽度统一、分类由调用方决定
src = src.replace('    cat = "trunk" if wpx >= TRUNK_PX else "secondary"',
                  '    cat = CATEGORY')
src = src.replace('TRUNK_PX = 13.0', 'TRUNK_PX = 13.0\nCATEGORY = (sys.argv[5] if len(sys.argv) > 5 else "trunk")')
src = src.replace('"widthM": round(wpx * M, 1)', '"widthM": 60.0')

# 输出名带分类后缀
src = src.replace('f"tk2_{TAG}.ofmp"', 'f"layer_{CATEGORY}_{TAG}.ofmp"')
src = src.replace('f"tk2_{TAG}.png"', 'f"layer_{CATEGORY}_{TAG}.png"')

open('layer_extract.py', 'w', encoding='utf-8').write(src)
print('layer_extract.py written')
