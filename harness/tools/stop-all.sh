#!/usr/bin/env bash
# stop-all.sh — 全停:start-all + start-lab 拉起的全部进程(按端口杀)
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# LLM_PROXY_PORT 可能写在 env.properties 里,先补读(不覆盖已 export 的)
if [ -z "${LLM_PROXY_PORT:-}" ] && [ -f "$ROOT/env/env.properties" ]; then
  LLM_PROXY_PORT=$(sed -n 's/^LLM_PROXY_PORT=//p' "$ROOT/env/env.properties" | tail -1 | tr -d '\r')
fi
for p in 5173 8399 8300 ${LLM_PROXY_PORT:-8091} 8090 8800 8080 8081 8082 8083 8085; do
  pid=$(lsof -ti tcp:$p 2>/dev/null) && kill $pid 2>/dev/null && echo "[stop] :$p"
done
exit 0
