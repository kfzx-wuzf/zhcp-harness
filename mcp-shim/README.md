# mcp-shim 常驻服务(独立包)

语义 MCP 工具桥——把语义后端 REST 端点(8080/8081/8083/8085)包装成 MCP `streamable-http` 工具,
供 dsh / console / 任何 MCP 客户端调用。配合 shim-online 版 dsh 包使用:那边 `SEM_MCP_URL` 指到这里。

## 部署

```bash
cp env.properties.example env.properties   # 填 SEM_*_URL
bash start-shim.sh                         # linux
# 或 start-shim.cmd                        # windows
```

要求:node >= 18(PATH 里,或放 `runtime/node/`)。`/healthz` 健康检查,`svc.html` 自带调试页。

## 端口

8090(默认,`MCP_PORT` 可改)。**无鉴权**——注意网络隔离/限源 IP。
