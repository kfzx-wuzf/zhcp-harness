#!/usr/bin/env python3
"""pack-zip.py — 打 dsh-agent-shim-online-windows-x64.zip(文件项-only,不写目录条目)。
用法: wsl -d Ubuntu-22.04 -e python3 <本脚本> <staging目录> <输出zip>
示例: ... pack-zip.py /mnt/c/Users/xiaow/AppData/Local/Temp/winpkg /mnt/c/Users/xiaow/AppData/Local/Temp/out.zip
输出路径也接受 Windows 写法。"""
import sys, os, zipfile

def norm(p):
    if len(p) > 1 and p[1] == ':':
        p = '/mnt/' + p[0].lower() + p[2:].replace('\\', '/')
    return p

src, out = norm(sys.argv[1]), norm(sys.argv[2])
if os.path.exists(out):
    os.remove(out)
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED, compresslevel=6) as z:
    for root, dirs, files in os.walk(src):
        for f in files:
            fp = os.path.join(root, f)
            z.write(fp, os.path.relpath(fp, src).replace(os.sep, '/'))
print('done', out, os.path.getsize(out))
