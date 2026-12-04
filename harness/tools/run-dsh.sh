#!/usr/bin/env bash
# run-dsh.sh — macOS/Linux 版 dsh 启动(对照 run-dsh.cmd)
# 用法: tools/run-dsh.sh [包根]   (前台执行,日志由调用方重定向)
set -e
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
[ -n "$1" ] && ROOT="$(cd "$1" && pwd)"

source "$ROOT/tools/load-env.sh" "$ROOT"
: "${MODEL_BASE_URL:?env.properties 缺 MODEL_BASE_URL}"
: "${MODEL_NAME:?env.properties 缺 MODEL_NAME}"
: "${MODEL_API_KEY:?env.properties 缺 MODEL_API_KEY}"

# NTFS/拷贝可能丢权限位:启动自愈(幂等)
chmod -R +x "$ROOT/runtime" "$ROOT"/tools/*.sh 2>/dev/null
chmod 600 "$ROOT/dsh-home/.credentials.yaml" 2>/dev/null

NODE="$ROOT/runtime/node/bin/node"
[ -x "$NODE" ] || NODE="$(command -v node)"
"$NODE" "$ROOT/tools/fix-paths.js" "$ROOT"

export DSH_HOME="$ROOT/dsh-home"
export DEEPSEEK_API_KEY="$MODEL_API_KEY"
export DEEPSEEK_BASE_URL="http://127.0.0.1:${LLM_PROXY_PORT:-8091}/v1"

DSH_BIN="$(ls "$ROOT"/runtime/dsh/deepseek-harness-sdk-runtime-* 2>/dev/null | grep -v '\-rg$\|spawn-helper' | head -1)"
[ -n "$DSH_BIN" ] || { echo "[dsh] runtime binary not found in $ROOT/runtime/dsh" >&2; exit 1; }
chmod +x "$DSH_BIN" "$ROOT"/runtime/dsh/deepseek-harness-sdk-runtime-*-rg 2>/dev/null || true
exec "$DSH_BIN" web --port "${DSH_PORT:-8300}" --no-open
