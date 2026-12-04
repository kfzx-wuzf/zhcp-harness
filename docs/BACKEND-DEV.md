# 后端开发交接单

四个语义后端服务的分工、端口、被调用面。环境已远程部署,Java 开发本地起源码 + IDE 即可,
需要联调时把 `SEM_*_URL` 指到远程实例(或指自己本地起的实例做替换调试)。

## 分工与端口

| 服务 | 端口 | env 键 | 归属 | 职责 |
|---|---|---|---|---|
| semantic-metadata-service | :8080 | `SEM_META_URL` | **A** | 元数据/语义层:表语义名、语义类型、枚举映射 |
| database-program-simulator | :8081 | `SEM_DBPROG_URL` | **A** | SQL 审计层:schema 发现、sql_query/execute/batch 直连库 |
| semantic-runtime-app | :8083 | `SEM_RUNTIME_URL` | **B** | 语义模型运行时:semantic_query/mutate 编译执行 |
| test-agent-service | :8085 | `SEM_AGENT_URL` | **B** | 编排层:sqlgen_*/nl_sql/script_*/self-heal |

> 生产上 DBPROG 可指 8085 的 delegate 路由;开发直连 8081 即可。

## 消费方(谁在打你的服务)

```
dsh ──MCP──> mcp-shim(:8090) ──HTTP──> 你的服务(:808x)
浏览器工作台 ─────────────────────────> 你的服务(:808x)  (SEM_*_URL 经 vite 代理)
```

- **mcp-shim** 把服务包装成模型工具(`mcp__semantic__*`),是模型的唯一入口;
  shim 从环境变量 `SEM_*_URL` 读你的地址(`stack/mcp-shim/src/tools.js:20-23`)
- **Vue 工作台** 直接经 `SEM_*_URL` 调你的 REST 接口

## 各人调试面(被调用的端点/工具)

**A(meta + dbprog)**:`semantic_table`、`schema_*`、`sql_query`/`sql_execute`/`sql_batch` 等
读类工具——工具清单见 `stack/docs/TOOLS.md` 的 8080/8081 两节。

**B(runtime + agent)**:`semantic_query`/`semantic_mutate`、`script_lookup`、`sqlgen_generate`、
`nl_sql`、`script_run`、`script_heal`——见 TOOLS.md 的 8083/8085 两节。
`script_heal` 需要 `testagent.heal.enabled=true`。

## 联调配置

```properties
# env.properties —— 指向远程部署,或指向自己本地起的实例
SEM_META_URL=http://<服务机>:8080
SEM_DBPROG_URL=http://<服务机>:8081
SEM_RUNTIME_URL=http://<服务机>:8083
SEM_AGENT_URL=http://<服务机>:8085
```

- 你只改自己那两行指到本地调试实例,其余保持远程 —— 和别人互不干扰
- 写操作注意:**shim 的写工具受 `SHIM_ENABLE_WRITE` 门控**;生产侧对真实库保持只读,
  写路径走模拟/桩(项目既定红线)

## 参考文档

- `stack/docs/TOOLS.md` — 全部 MCP 工具→服务映射与参数
- `stack/docs/CONFIG.md` — 环境变量全表(MODEL_*/LLM_*/SEM_* 语义与默认值)
- `stack/mcp-shim/README.md` — shim 侧 tools.conf.json 白名单/自定义 HTTP 工具写法
