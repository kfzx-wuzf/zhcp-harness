# load-env.sh — 从 env.properties 导出环境变量(bash)
# 查找序: $ENV_PROPERTIES → $DSH_ENV_FILE → <包根>/env/env.properties
#         → /Volumes/Data/Document/env.properties(macOS 中央约定)
# 用法: source tools/load-env.sh [包根]
_lab_env_root() {
  if [ -n "$1" ]; then echo "$1"; else
    cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd
  fi
}
LAB_ROOT="$(_lab_env_root "$1")"

ENVF="${ENV_PROPERTIES:-${DSH_ENV_FILE:-$LAB_ROOT/env/env.properties}}"
[ -f "$ENVF" ] || ENVF="/Volumes/Data/Document/env.properties"
if [ ! -f "$ENVF" ]; then
  echo "[env] env.properties not found (checked ENV_PROPERTIES/包内env//Volumes/Data/Document/)" >&2
  return 1 2>/dev/null || exit 1
fi

_n=0
while IFS= read -r _line || [ -n "$_line" ]; do
  _line="${_line%$'\r'}"
  case "$_line" in ''|\#*|\!*) continue ;; esac
  _k="${_line%%[=:]*}"; _v="${_line#*[=:]}"
  _k="${_k#"${_k%%[![:space:]]*}"}"; _k="${_k%"${_k##*[![:space:]]}"}"
  _v="${_v#"${_v%%[![:space:]]*}"}"; _v="${_v%"${_v##*[![:space:]]}"}"
  case "$_v" in \"*\"|\'*\') _v="${_v:1:${#_v}-2}" ;; esac
  case "$_k" in ''|[0-9]*|*[!A-Za-z0-9_]*) continue ;; esac
  export "$_k=$_v"; _n=$((_n+1))
done < "$ENVF"
echo "[env] loaded $_n vars from $ENVF" >&2
export LAB_ROOT ENVF
