"""从 minidump 里扫模块路径，找出非微软的 DLL。"""
import os
import re
import sys

d = os.path.expandvars(r"%LOCALAPPDATA%\CrashDumps")
files = sorted(
    (os.path.join(d, f) for f in os.listdir(d) if f.endswith(".dmp")),
    key=os.path.getmtime, reverse=True)
if not files:
    print("no dmp")
    sys.exit(0)
p = files[0]
print("dump:", p, round(os.path.getsize(p) / 1e6, 1), "MB")

data = open(p, "rb").read()

# UTF-16LE 路径
u16 = re.findall(rb"(?:[A-Za-z]:\\[\x20-\x7e\\]{2,200}?\.(?:dll|DLL))", data)
u16b = re.findall(rb"(?:[A-Za-z]:\\[\x20-\x7e\\]{2,200}?\.(?:dll|DLL))",
                  data.decode("utf-16-le", "ignore").encode("utf-8"))
names = set()
for m in list(u16) + list(u16b):
    s = m.decode("utf-8", "ignore")
    if len(s) < 260:
        names.add(s)

print("modules found:", len(names))
third = [n for n in names if "\\windows\\" not in n.lower()]
print("--- 非 Windows 目录的模块 (前 25) ---")
for n in sorted(third)[:25]:
    print("  ", n)

print("--- 含可疑关键字的模块 ---")
kw = ("hook", "inject", "sandbox", "codex", "anti", "protect", "monitor", "overlay",
      "obs", "rtss", "afterburner", "nvd3d", "amd", "atiumd", "gameoverlay")
for n in sorted(names):
    if any(k in n.lower() for k in kw):
        print("  ", n)
