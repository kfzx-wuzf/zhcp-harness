#!/usr/bin/env python3
"""to-crlf.py — 把文件统一转成 CRLF(cmd/bat 必须,msys 编辑会剥成 LF)。
用法: wsl -d Ubuntu-22.04 -e python3 <本脚本> <文件路径>
路径接受 Windows(C:\\...)或 WSL(/mnt/c/...)两种写法。"""
import sys, os

def norm(p):
    if len(p) > 1 and p[1] == ':':          # C:\x -> /mnt/c/x
        p = '/mnt/' + p[0].lower() + p[2:].replace('\\', '/')
    return p

for arg in sys.argv[1:]:
    p = norm(arg)
    if not os.path.isfile(p):
        print('missing:', arg); sys.exit(1)
    d = open(p, 'rb').read().replace(b'\r\n', b'\n').replace(b'\n', b'\r\n')
    open(p, 'wb').write(d)
    print('CRLF ok:', arg, len(d), 'bytes')
