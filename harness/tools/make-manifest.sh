#!/bin/sh
# make-manifest.sh — 构建侧:在包根目录生成 manifest.txt
# 用法: tools/make-manifest.sh [版本号]   (默认 时间戳版本)
# 清单行: <sha256>\t<./相对路径>;env/ data/ logs/ backup-* 不入清单。
set -eu
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
VER="${1:-$(date +%Y%m%d.%H%M)}"
{
  echo "# version $VER"
  echo "# built $(date -u '+%Y-%m-%dT%H:%M:%SZ')"
  find . -type f \
    ! -path './env/*' ! -path './data/*' ! -path './logs/*' \
    ! -path './backup-*' ! -name 'manifest.txt*' ! -path './.update-tmp/*' \
    ! -path './tools/toolkit/*.properties' \
    -print0 | LC_ALL=C sort -z | xargs -0 sha256sum \
    | sed 's/^\([0-9a-f]\{64\}\)  */\1	/'
} > manifest.txt.new
mv manifest.txt.new manifest.txt
echo "[ok] manifest.txt  version=$VER  $(grep -cv '^#' manifest.txt) 个文件"
