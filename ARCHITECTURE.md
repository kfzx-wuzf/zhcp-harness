# ZHCP Agent 架构文档

> 适用范围:`harness/`(dsh 运行时工程)+ `mcp-shim/` + `plugins/` + `console/` + `packaging/`。
> 不含 Java 后端(SEM_* 服务)与 runtime 二进制——它们是外部依赖,以发行包附件形式存在。

## 1. 系统总览

```
                        ┌─────────────── 发行包(zip/tar)───────────────┐
 浏览器                  │                                              │
   │                    │   runtime/      dsh SEA 二进制 + node        │
   │ token URL          │   dsh-home/     profiles + 插件 + presets    │
   ▼                    │   tools/        fix-paths/llm-proxy/serve-   │
 :8300 dsh web ─────────┤                 files/start|stop/manifest    │
   │                    │   env/          env.properties(唯一旋钮)     │
   │                    │   case-svc/     案例服务(:8800)+ data/ 种子   │
   │                    └──────────────────────────────────────────────┘
   │
   ├── LLM 链路 → :8091 llm-proxy ──→ MODEL_BASE_URL(远端大模型)
   │
   ├── MCP 链路 → SEM_MCP_URL → :8090 mcp-shim ──→ SEM_*_URL(远端后端 8080-8085)
   │
   └── 文件链路 → :8300 /files + /files/dl(dsh-local-svc,同主站鉴权)
                    (:8099 serve-files 已退役,默认不再启动)
```

dsh 本体是上游 `deepseek-harness-sdk-runtime-*` 单文件可执行(SEA),本仓库管的是
**围绕它的运行工程**:profile/插件/patch 机制/启动链/打包管线,以及 MCP 语义层的 shim。

## 2. 组件清单

| 组件 | 位置 | 职责 |
|---|---|---|
| dsh web | `runtime/dsh/… web --port 8300` | agent 会话服务,token URL 鉴权 |
| cordis.patch.yml | `dsh-home/profiles/{web,headless}/` | 启动期配置补丁:LLM 端点、MCP 连接、插件装配(inserts) |
| local-plugins | `dsh-home/profiles/*/local-plugins/` | workenv 环境胶囊 / local-svc 本地API / compat-inject 换标与模型白名单 / shells+documentpreview |
| dsh-mcp-client(fork) | `profiles/*/node_modules/@deepseek-ai/` | MCP 桥,`callToolUncached` 注入 `_meta.dshSessionId` |
| fix-paths.js | `tools/` | 每次启动重写 patch.yml 的 baseURL(`LLM_PROXY_PORT` 跟随)+ 修 SEA 内嵌路径(按 PE/ELF/Mach-O 魔数探测,`magic-v2`) |
| llm-proxy.js | `tools/` | `:8091` SSE 代理,注入 `MODEL_API_KEY`、`LLM_HEADER_X_OPENCODE_SESSION`、`LLM_SET_FIELDS` |
| serve-files.js | `tools/` | **已退役(2026-12-04)**:功能并入 :8300 `/files`+`/files/dl`;默认 `FILES_SERVER=0` 不起,需要时 env 设 `FILES_SERVER=1` 复活 |
| case-svc | `case-svc/` | `:8800` 案例服务(xlsx→JSON),只绑 `127.0.0.1`——shim 的 `tools.d/case_*` 工具的服务端,服务间调用不并入门面 |
| start/stop | 包根 `.cmd`/`.sh` | start-all(全量)/start-quick(仅 dsh);stop 以端口 PID + cmdline 包根匹配为准 |
| mcp-shim | `mcp-shim/` | 独立 MCP server:`POST /mcp`(streamable HTTP,官方 stateless 模式)、`GET /healthz` |
| tools.d/ | `mcp-shim/tools.d/` | JSON 声明式工具定义,`tools.conf.json` 控制启停 |

## 3. 请求链路

### 3.1 LLM 链路

```
dsh(llm-deepseek 插件)
  → baseURL 'http://127.0.0.1:8091/v1'   ← patch.yml 静态串,fix-paths 每次启动按 LLM_PROXY_PORT 重写
  → llm-proxy :8091                       ← 注入 MODEL_API_KEY + 会话头
  → MODEL_BASE_URL(远端 OpenAI 兼容端点)
```

设计要点:patch.yml 的 baseURL **永远是写死的单 token 静态串**,端口动态化是 fix-paths
的职责。`!!js` 表达式在 YAML 纯量里会炸(见打包 skill 禁令)。

### 3.2 MCP 工具链路

```
dsh agent 发起 tools/call
  → dsh-mcp-client bridge          ← 注入 _meta.dshSessionId(取 exec.agent 链,运行时才有)
  → SEM_MCP_URL → :8090 mcp-shim   ← 读 _meta,记 logs/telemetry.jsonl
  → tools.js 调度 → tools.d/*.json → SEM_{META,DBPROG,RUNTIME,AGENT}_URL(远端后端)
```

- `_meta` 是 MCP 协议合法扩展字段,旧 shim/其他 server 收到直接忽略,零兼容风险
- transport 每 dsh 进程一条共享连接,会话级 ID 只能走 params,不能走 header
- mcp-shim 是**外部常驻基础设施**,shim-online 包不带它,start/stop 均不触碰 :8090

### 3.3 环境胶囊链路(2026-12-02 修复后的正确形态)

```
浏览器 dsh-workenv 胶囊
  → POST /api/call(同源)          ← 绝不直连 127.0.0.1:8090(观者本机 ≠ 部署机)
  → dsh-local-svc 服务端转发        ← SHIM_MCP_URL > SEM_MCP_URL 优先序
  → mcp-shim work_env 工具          ← SHIM_WORK_ENVS 决定可选环境列表
```

## 4. env.properties —— 唯一旋钮

现场只允许改这一个文件。端口冲突 = 改 `LLM_PROXY_PORT`/`DSH_PORT` 一处 + 重启。

| 键 | 用途 |
|---|---|
| `MODEL_BASE_URL` / `MODEL_NAME` / `MODEL_API_KEY` | 上游模型端点/模型/key |
| `LLM_PROXY_PORT`(默认 8091) | llm-proxy 监听 + fix-paths 重写目标 |
| `DSH_PORT`(默认 8300) | dsh web 端口 |
| `SEM_MCP_URL` | 指向常驻 mcp-shim;**远程部署必须是部署机/服务地址,不是 localhost** |
| `SEM_{META,DBPROG,RUNTIME,AGENT}_URL` | 远端后端(jar 缺席时 remote 模式用) |
| `SHIM_WORK_ENVS`(shim 侧) | 环境白名单,如 `功能A,功能B,…` |

## 5. 端口总表

| 端口 | 服务 | 归属 |
|---|---|---|
| 8300 | dsh web | 包内,start 起 stop 杀 |
| 8091 | llm-proxy | 包内 |
| 8800 | case-svc | 包内,loopback-only |
| 8090 | mcp-shim | **外部常驻,包不碰** |
| 8080-8085 | SEM 远端后端 | 远程 |

## 6. 遥测

- **工具调用流**(实时):每次 tools/call → `logs/telemetry.jsonl` 一行
  `{ts, sid, tool, ms, ok}`;落盘前 `mkdirSync recursive`(新部署无 logs/ 也能写)
- **会话轨迹**(文件):`dsh-home/sessions/<ws>/<session-uuid>/session.v3.jsonl.zstd`
  多帧拼接 zstd → JSONL 事件流(token 五元组、tool/call+result、llm/retry 等 21 类事件)
- 两条线在 `sid` 上汇合,可互相对账

## 7. 发行形态

| 包 | 平台 | 差异 |
|---|---|---|
| shim-online windows-x64 | zip | web+headless 双 profile,case-svc,data,全 node 生态 |
| shim-online linux-arm64 | tar.gz | 同上,tar 内权限位/属主在 WSL 修正 |
| mcp-shim-standalone | zip+tar | 独立 shim(MCP_PORT/MCP_HOST),供常驻部署 |
| coding-kit / offline / semtest | 各变体 | 核心同构,差异在选装装备(toolkit/headless/case-svc) |

打包铁律与验包门禁(`§4a` windows 两轮起停 + llm 链路;`§4b` arm64 QEMU 冒烟)
由 semtest-pack skill 固定。每个包内烙 `manifest.txt`:
`version / harness_ver / fixpaths_ver / runtime_md5` + 全量 sha256。

## 8. 安全边界

- `env.properties` 真值、`logs/`、`sessions/`、`storages/`、`.credentials.yaml`、
  `.table-scope.json`、`.work-env.json` **永不进包不进仓**(gitignore + 打包排除)
- token URL 一次性;`/api/*` 401 鉴权墙;WS 握手校验 Host/Origin
- 密钥统一在中央库 `D:\project\env\env.properties`,脚本用 `-Get` 取值
