#!/usr/bin/env bash
# pack-arm64.sh — arm64 tar.gz 标准打包(WSL 内执行)。
# 用法: wsl -d Ubuntu-22.04 -- bash /mnt/c/Users/xiaow/AppData/Roaming/devin/skills/semtest-pack/scripts/pack-arm64.sh <staging根> <输出tar.gz>
# staging 根 = WSL 侧已同步好的树(如 /root/pkgfix)。本脚本:
#   1) 补 unix 执行位(Windows staging 丢的)
#   2) 重算 manifest(包内改动后必跑)
#   3) tar --owner=0 --group=0 --numeric-owner 打包
set -e
SRC="$1"; OUT="$2"
[ -d "$SRC" ] || { echo "missing staging: $SRC"; exit 1; }
cd "$SRC"
find runtime tools -type f \( -name "*.sh" -o -path "*/bin/*" -o -name "deepseek-harness-sdk-runtime-*" \) -exec chmod +x {} + 2>/dev/null || true
chmod +x tools/*.sh 2>/dev/null || true
PKG=$(basename "$OUT" .tar.gz)
bash tools/make-manifest.sh "$(date +%Y%m%d).1" "$PKG"
tar --owner=0 --group=0 --numeric-owner -czf "$OUT" .
echo "done $OUT $(stat -c%s "$OUT") bytes"
