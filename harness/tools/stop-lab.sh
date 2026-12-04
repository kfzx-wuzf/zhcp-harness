#!/usr/bin/env bash
# stop-lab.sh — 停掉 start-lab.sh 拉起的一套(按端口杀)
for p in 5173 8399 8300 8091 8090 8800; do
  pid=$(lsof -ti tcp:$p 2>/dev/null) && kill $pid 2>/dev/null && echo "[stop] :$p"
done
exit 0
