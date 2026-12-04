#!/usr/bin/env bash
# start-all.sh — Linux 后端栈 + dsh(start-all.cmd 的 bash 对应物)
# 用法: tools/start-all.sh [remote] [nowrite]
#   (无参)  = local 全模式: 5 jars + llm-proxy + shim + dsh
#   remote  = 不起 jar,后端经 SEM_*_URL 连远程
#   nowrite = 关写工具(默认开,演示需要 script_heal/sql_execute)
set -u
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MODE=local; WRITE=1
for a in "$@"; do
  case "$a" in remote) MODE=remote ;; nowrite) WRITE= ;; esac
done

# jars/ 不在包里时自动 remote(离线包后端走 SEM_*_URL,不带本地 jar)
if [ "$MODE" = local ] && ! ls "$ROOT"/jars/*.jar >/dev/null 2>&1; then
  MODE=remote
  echo "[auto] 无本地 jars - 自动 remote 模式(后端经 SEM_*_URL)"
fi

source "$ROOT/tools/load-env.sh" "$ROOT" || exit 1
: "${MODEL_BASE_URL:?env.properties 缺 MODEL_BASE_URL}"
: "${MODEL_NAME:?缺 MODEL_NAME}"
: "${MODEL_API_KEY:?缺 MODEL_API_KEY}"

# NTFS/拷贝可能丢权限位:启动自愈(幂等)
chmod -R +x "$ROOT/runtime" "$ROOT"/tools/*.sh 2>/dev/null
chmod 600 "$ROOT/dsh-home/.credentials.yaml" 2>/dev/null

NODE="$ROOT/runtime/node/bin/node"
[ -x "$NODE" ] || NODE="$(command -v node)"
[ -n "$NODE" ] || { echo "[x] node not found"; exit 1; }
JAVA="$ROOT/runtime/jdk/bin/java"
[ -x "$JAVA" ] || JAVA="$(command -v java)"


mkdir -p "$ROOT/logs"
export DSH_HOME="$ROOT/dsh-home"
export DEEPSEEK_API_KEY="$MODEL_API_KEY"
export LLM_UPSTREAM_URL="$MODEL_BASE_URL"
export LLM_PROXY_PORT="${LLM_PROXY_PORT:-8091}"
# dsh 走本地 SSE 规整代理,不直连网关(网关不带 data:[DONE] 收尾会断流)
export DEEPSEEK_BASE_URL="http://127.0.0.1:${LLM_PROXY_PORT}/v1"
[ -n "$WRITE" ] && export SHIM_ENABLE_WRITE=1
export TESTAGENT_HEAL_ENABLED=true

# 端口预检:llm-proxy/dsh 端口被占时立即报错退出,避免静默起不来
port_busy() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null && { exec 3>&- 3<&-; return 0; } || return 1; }
PORT_FAIL=
if port_busy "$LLM_PROXY_PORT"; then echo "[x] 端口 $LLM_PROXY_PORT 被占用(llm-proxy 起不来): $(lsof -ti tcp:$LLM_PROXY_PORT 2>/dev/null | head -3)"; PORT_FAIL=1; fi
DSH_PORT="${DSH_PORT:-8300}"
if port_busy "$DSH_PORT"; then echo "[x] 端口 $DSH_PORT 被占用(dsh web 起不来)"; PORT_FAIL=1; fi
[ -n "$PORT_FAIL" ] && { echo "    换端口: env.properties 设 LLM_PROXY_PORT= / DSH_PORT=,或先 stop-all.sh"; exit 1; }

# fix-paths:非 ASCII 路径守卫 + 配置路径重写(幂等)
"$NODE" "$ROOT/tools/fix-paths.js" "$ROOT" >/dev/null 2>&1
rc=$?
if [ $rc -eq 2 ]; then
  echo "[x] 安装路径含非 ASCII 字符: $ROOT"
  echo "    解压到纯 ASCII 路径(如 /opt/semtest)再试"
  exit 2
elif [ $rc -ne 0 ]; then
  echo "[x] fix-paths failed"; exit 1
fi

echo "[env] MODEL_BASE_URL=$MODEL_BASE_URL"
echo "[env] MODEL_NAME=$MODEL_NAME"

# ---- 1. Spring Boot jars(local 模式) ----
if [ "$MODE" = local ]; then
  [ -x "$JAVA" ] || { echo "[x] java not found(runtime/jdk/bin/java 或系统 java)"; exit 1; }
  for j in "semantic-metadata-service:8080" "database-program-simulator:8081" \
           "business-api-simulator:8082" "semantic-runtime-app:8083" \
           "test-agent-service:8085"; do
    name="${j%%:*}"; port="${j##*:}"
    nohup "$JAVA" -jar "$ROOT/jars/${name}-0.1.0-SNAPSHOT.jar" \
      > "$ROOT/logs/${name#semantic-}.log" 2>&1 &
    echo "[start] $name -> :$port (pid $!)"
  done
else
  echo "[start] remote mode - jars skipped, backends via SEM_*_URL"
fi

# ---- 2. llm-proxy + mcp-shim ----
nohup "$NODE" "$ROOT/tools/llm-proxy.js" > "$ROOT/logs/llm-proxy.log" 2>&1 &
echo "[start] llm-proxy -> :$LLM_PROXY_PORT -> $LLM_UPSTREAM_URL"
if [ -f "$ROOT/mcp-shim/src/server.js" ]; then
  nohup "$NODE" "$ROOT/mcp-shim/src/server.js" > "$ROOT/logs/shim.log" 2>&1 &
  echo "[start] mcp-shim -> :8090"
else
  echo "[skip] mcp-shim 未随包携带(shim-online 变体),由 SEM_MCP_URL(${SEM_MCP_URL:-未设置}) 指向常驻服务"
fi

# ---- 3. 等端口就绪 ----
READY_ARG=; [ "$MODE" = remote ] && READY_ARG=--remote
"$NODE" "$ROOT/tools/wait-ready.js" $READY_ARG || exit 1

# ---- 4. dsh web ----
nohup "$ROOT/tools/run-dsh.sh" "$ROOT" > "$ROOT/logs/run-dsh.out" 2>&1 &
echo "[start] dsh web -> :8300 - waiting for token URL..."
"$NODE" "$ROOT/tools/wait-url.js" "$ROOT/logs/run-dsh.out"
echo ""
echo "[done] all started. stop-all.sh 全停"
