# zhcp-harness

dsh(Harness) agent 运行时工程 + MCP shim + 前端工作台 + 打包流水线。

## 目录
- `harness/` dsh-home(profiles/local-plugins/presets/skills)、tools、env 模板、启停脚本、上游补丁(patches/)
- `mcp-shim/` MCP 语义 shim(src + tools.d + tools.conf.json)
- `plugins/` dsh 插件开发源码
- `console/` Vue 工作台
- `packaging/` 发行包打包脚本(配合 semtest-pack 流程)
- `docs/` 文档

## 不含
Java 后端(jars)、runtime 二进制(SEA/node)、真实 env.properties、凭据/会话状态——见 .gitignore。
