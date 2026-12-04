# dsh-mcp-client _meta 补丁

覆盖:`dsh-home/profiles/{web,headless}/node_modules/@deepseek-ai/dsh-mcp-client/lib/index.js`

callToolUncached 的 tools/call params 注入 `_meta.dshSessionId`(exec.sessionId/session.id/agent.session.id/agent.sessionId/agent.id 链),并含一次性 exec 形态探针(写 logs/exec-probe.json)。升级上游包后需重新合入。
