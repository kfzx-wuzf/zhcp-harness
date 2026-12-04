#!/usr/bin/env bash
# 常驻 mcp-shim 启动脚本。用法:
#   1) cp env.properties.example env.properties 填 SEM_*_URL
#   2) bash start-shim.sh
# node 解析序: $NODE -> PATH 里的 node -> 同目录 runtime/node/bin/node
ROOT="$(cd "$(dirname "$0")" && pwd)"
[ -f "$ROOT/env.properties" ] && set -a && . "$ROOT/env.properties" && set +a
NODE="${NODE:-$(command -v node || echo "$ROOT/runtime/node/bin/node")}"
mkdir -p "$ROOT/logs"
nohup "$NODE" "$ROOT/mcp-shim/src/server.js" > "$ROOT/logs/shim.log" 2>&1 &
echo "[start] mcp-shim pid=$! -> http://${MCP_HOST:-0.0.0.0}:${MCP_PORT:-8090}/mcp (log: logs/shim.log)"
