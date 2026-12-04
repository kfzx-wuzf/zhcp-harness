#!/bin/sh
# update.sh — dsh 离线包增量更新(pull 模型)
# 用法:
#   tools/update.sh <源> [--dry] [--no-restart] [--force]
#     <源> = http://文件服务地址  或  本地目录(U盘/共享拷进来的)
#   tools/update.sh --check <源>     只看远端版本不做任何事
#
# 流程: 拉 manifest -> 比版本 -> 算差异 -> 逐文件拉+sha256校验
#       -> 备份 -> 覆盖 -> 写新 manifest -> 重启
# env/ data/ logs/ 不入清单,天然不被动。manifest 行: <sha>\t<路径>
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT" || exit 1

SRC=""; DRY=0; NORESTART=0; FORCE=0; CHECK=0
for a in "$@"; do
  case "$a" in
    --dry) DRY=1 ;; --no-restart) NORESTART=1 ;; --force) FORCE=1 ;;
    --check) CHECK=1 ;;
    -*) echo "[x] 未知选项 $a" >&2; exit 2 ;;
    *) SRC="$a" ;;
  esac
done
[ -z "$SRC" ] && { echo "用法: tools/update.sh <http://源|目录> [--dry] [--no-restart] [--force|--check]" >&2; exit 2; }

fetch() { # $1=相对路径 -> stdout;失败返回非0
  case "$SRC" in
    http://*|https://*)
      if command -v curl >/dev/null 2>&1; then curl -fsSL --connect-timeout 10 "$SRC/$1"
      elif command -v wget >/dev/null 2>&1; then wget -qO- --timeout=10 "$SRC/$1"
      else echo "[x] 需要 curl 或 wget" >&2; return 1; fi ;;
    *) cat "$SRC/$1" ;;
  esac
}

ver() { sed -n 's/^#[[:space:]]*version[[:space:]]*//p' "$1" | head -1; }
sha_of() { awk -F'	' -v p="$1" '$2==p{print $1;exit}' "$2" 2>/dev/null; }

TMP="$ROOT/.update-tmp"; rm -rf "$TMP"; mkdir -p "$TMP"
echo "[*] 拉取远端 manifest ..."
fetch "manifest.txt" > "$TMP/manifest.new" 2>"$TMP/ferr" || {
  echo "[x] 拿不到 manifest.txt ($SRC/manifest.txt)"; cat "$TMP/ferr" >&2; exit 1; }
grep -q '^#.*version' "$TMP/manifest.new" || { echo "[x] 远端 manifest 格式不对"; exit 1; }

RV=$(ver "$TMP/manifest.new"); LV="(无)"
[ -f manifest.txt ] && LV=$(ver manifest.txt)
echo "[*] 本地版本: ${LV:-空}   远端版本: $RV"
[ "$CHECK" = 1 ] && { rm -rf "$TMP"; exit 0; }
if [ "$RV" = "$LV" ] && [ "$FORCE" = 0 ]; then
  echo "[=] 已是最新,无事可做"; rm -rf "$TMP"; exit 0
fi

# ---- 算差异:远端有/变了 -> DOWN;本地有远端没有 -> DEL ----
# 一遍 awk join:本地没有/哈希不同 -> DOWN 输出;反向 -> DEL 输出
DOWN="$TMP/down"; DEL="$TMP/del"
if [ -f manifest.txt ]; then
  awk -F'	' -v del="$DEL" '
    FILENAME==ARGV[1] { if ($1 !~ /^#/) lh[$2]=$1; next }
    $1 ~ /^#/ { next }
    { if (lh[$2] != $1) print; delete lh[$2] }
    END { for (p in lh) print p > del }
  ' manifest.txt "$TMP/manifest.new" > "$DOWN"
else
  grep -v '^#' "$TMP/manifest.new" > "$DOWN"; : > "$DEL"
fi
ND=$(wc -l < "$DOWN"); NR=$(wc -l < "$DEL")
echo "[*] 差异: 更新/新增 $ND 个文件,删除 $NR 个"
[ "$ND" -gt 0 ] && awk -F'	' '{print "    ~ "$2}' "$DOWN" | head -20
[ "$ND" -gt 20 ] && echo "    ... 共 $ND"
[ "$NR" -gt 0 ] && sed 's/^/    - /' "$DEL" | head -20
[ "$NR" -gt 20 ] && echo "    ... 共 $NR"
[ "$ND" = 0 ] && [ "$NR" = 0 ] && { echo "[=] 内容无差异"; rm -rf "$TMP"; exit 0; }
[ "$DRY" = 1 ] && { echo "(dry 不落盘)"; rm -rf "$TMP"; exit 0; }

# ---- 下载+校验到暂存 ----
echo "[*] 下载并校验 $ND 个文件 ..."
i=0
while read -r h p; do
  i=$((i+1)); printf '\r    %d/%d %s' "$i" "$ND" "$p"
  mkdir -p "$TMP/stage/$(dirname "$p")"
  fetch "$p" > "$TMP/stage/$p" 2>"$TMP/ferr" || { echo; echo "[x] 下载失败: $p"; cat "$TMP/ferr" >&2; exit 1; }
  ah=$(sha256sum "$TMP/stage/$p" | cut -d' ' -f1)
  [ "$ah" = "$h" ] || { echo; echo "[x] 校验不符: $p"; exit 1; }
done < "$DOWN"
[ "$ND" -gt 0 ] && echo

# ---- 停服务(有脚本才停) ----
if [ "$NORESTART" = 0 ] && [ -x tools/stop-all.sh ]; then
  echo "[*] 停服务 ..."; sh tools/stop-all.sh || true
fi

# ---- 备份 ----
BK="backup-$(date +%Y%m%d-%H%M%S)"; mkdir -p "$BK"
while read -r h p; do
  [ -f "$p" ] && { mkdir -p "$BK/$(dirname "$p")"; cp -p "$p" "$BK/$p"; }
done < "$DOWN"
while IFS= read -r p; do
  [ -f "$p" ] && { mkdir -p "$BK/$(dirname "$p")"; cp -p "$p" "$BK/$p"; }
done < "$DEL"
echo "[*] 备份 -> $BK"

# ---- 覆盖+删除+写 manifest ----
while read -r h p; do
  mkdir -p "$(dirname "$p")"; mv "$TMP/stage/$p" "$p"; chmod a+r "$p"
done < "$DOWN"
while IFS= read -r p; do rm -f "$p"; done < "$DEL"
mv "$TMP/manifest.new" manifest.txt
rm -rf "$TMP"
echo "[ok] 更新完成 -> $RV"

# ---- 重启 ----
if [ "$NORESTART" = 0 ] && [ -x tools/start-all.sh ]; then
  echo "[*] 重启服务 ..."; sh tools/start-all.sh || echo "[!] start-all 返回非0,看日志"
else
  echo "[i] 未重启(--no-restart 或无启动脚本),请手动重启"
fi
echo "回滚: 参考 $BK/"
