# dsh-agent-shim-online(Windows 离线包,shim-online 变体)

semantic ZHCPAgent 离线包:node + dsh + case-svc + dsh-home。
**不带 mcp-shim——由常驻 shim 服务提供语义工具,`SEM_MCP_URL` 指向它。**
**不含 Vue 工作台、不含 jar/JDK——前后端分离,后端一律远程**(env.properties 配 SEM_*_URL)。

## 启动

```cmd
copy env\env.properties.example env\env.properties   :: 填 MODEL_* 和 SEM_MCP_URL(必填)
start-all.cmd                                       :: case-svc+llm-proxy+serve-files+dsh 全套拉起
```

控制台会打印 dsh token URL:`http://127.0.0.1:8300/?token=...`,浏览器打开(Ctrl+F5 强刷)。

## 停

```cmd
stop-all.cmd
```

## env.properties 说明

| 键 | 说明 |
|---|---|
| `MODEL_BASE_URL` | 模型网关 /v1 地址 |
| `MODEL_NAME` | 网关上实际存在的模型名 |
| `MODEL_API_KEY` | 模型 key |
| `SEM_MCP_URL` | **必填**。常驻 mcp-shim 的 /mcp 端点,不通会被就绪检查拦启动 |
| `SEM_META_URL` `SEM_DBPROG_URL` `SEM_RUNTIME_URL` `SEM_AGENT_URL` | 后端服务地址(健康检查用,连不上只告警) |
| `LLM_SET_FIELDS` | `chat_template_kwargs.enable_thinking:false` 等点路径注入 |
| `LLM_PROBE_TIMEOUT_MS` | 上游超时 ms(默认 300000) |
| `LLM_HEADER_X_OPENCODE_SESSION` | opencode 网关专用路由头,其他网关删掉这行 |
| `LLM_HEADER_*` | 任意自定义头透传(下划线转横线) |
| `SHIM_ENABLE_WRITE` | 置 1 放开 shim 写工具;生产只读勿开 |
| `FILES_SERVER` | 置 0 关闭 workspace 文件下载页 |
| `FILES_PORT`/`FILES_ROOT` | 下载页端口(默认 8099)/根目录(默认 `<包>\workspace`) |

## 端口

8300 dsh | 8091 llm-proxy | 8800 case-svc | 8099 serve-files | ~~8090 mcp-shim~~(远端)

## 结构

- `case-svc\` 案例 Excel 服务(:8800)
- `dsh-home\profiles\web\cordis.patch.yml` 配置补丁层(模型/环境选择器/表白名单/MCP 桥/沙箱绕行/presets 自愈)
- `dsh-home\profiles\web\local-plugins\` 本地插件(dsh-workenv 环境选择、dsh-tablescope 表白名单、dsh-file-download 二进制下载、dsh-compat-inject 兼容+ZHCP 品牌)
- `tools\` llm-proxy、serve-files(workspace 文件下载页 :8099)、fix-paths(启动自愈:snapshot 前缀/presets 路径/缺包 noop)
- `tools\toolkit\` cli-tool-kit:sftp(SSH)/sql(JDBC)/doc(Office文档)命令行,需 java;模型默认可见 cli-sftp/cli-doc 技能;测开机启用 sql: `copy /y tools\toolkit\skills\cli-sql dsh-home\presets-shipped\tester\skills\cli-sql\` (建目录后拷 SKILL.md)
- `tools\update.ps1` 增量更新:`tools\update.ps1 http://更新服务器:8080/dsh-agent`(-Check 看版本,-Dry 预演);manifest.txt 记录版本+sha256
