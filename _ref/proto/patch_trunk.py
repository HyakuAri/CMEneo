src = open('streets.py', encoding='utf-8').read()
src = src.replace('src/道路.png', 'src/干道.png')
src = src.replace('f"st_{TAG}.ofmp"', 'f"tk_{TAG}.ofmp"')
src = src.replace('f"st_{TAG}.png"', 'f"tk_{TAG}.png"')

src += '''

# ---------- 按粗细分层 ----------
a2 = np.asarray(Image.open("D:/git工作目录/CitiesMapEditor/src/干道.png").getchannel("A"))[Y0:Y0 + SZ, X0:X0 + SZ]
m2 = ndimage.binary_closing(a2 > 32, np.ones((3, 3)))
dt2 = ndimage.distance_transform_edt(m2)


def sample_width(f):
    pts = [(nodes[i]["x"] / M, nodes[i]["y"] / M) for i in f["nodes"]]
    vals = []
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        L = ((x1 - x0) ** 2 + (y1 - y0) ** 2) ** 0.5
        n = max(2, int(L / 2))
        for k in range(n + 1):
            t = k / n
            c, r = int(round(x0 + (x1 - x0) * t)), int(round(y0 + (y1 - y0) * t))
            if 0 <= r < SZ and 0 <= c < SZ and m2[r, c]:
                vals.append(2.0 * dt2[r, c])
    return float(np.median(vals)) if vals else 6.0


for f in features:
    w = sample_width(f)
    f["category"] = "trunk" if w >= 13 else "secondary"
    f["style"]["widthM"] = round(w * M, 1)

from collections import Counter as C2
cat = C2(f["category"] for f in features)
json.dump(project, open(f"tk_{TAG}.ofmp", "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))

rgb = Image.new("RGB", (SZ, SZ), (255, 255, 255))
d4 = ImageDraw.Draw(rgb)
for f in sorted(features, key=lambda q: q["style"]["widthM"]):
    pts = [(nodes[i]["x"] / M, nodes[i]["y"] / M) for i in f["nodes"]]
    w = max(1, int(round(f["style"]["widthM"] / M)))
    col = (200, 30, 30) if f["category"] == "trunk" else (30, 30, 30)
    d4.line(pts, fill=col, width=w)
cmp2 = Image.new("RGB", (SZ * 2 + 8, SZ), (128, 128, 128))
cmp2.paste(Image.fromarray(a2).convert("RGB"), (0, 0))
cmp2.paste(rgb, (SZ + 8, 0))
cmp2.resize((1208, 600), Image.LANCZOS).save(f"tk_{TAG}.png")
print(json.dumps({"cat": dict(cat), "features": len(features)}, ensure_ascii=False))
'''
open('trunk.py', 'w', encoding='utf-8').write(src)
print('trunk.py written')
