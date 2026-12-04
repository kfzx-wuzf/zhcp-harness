# tools.d — 外挂工具目录

启动时扫描本目录 `*.json`，把"纯转发"型工具声明式注册进 shim，**不改 tools.js**。
格式与 `tools.conf.json` 的 `tools[]` 条目完全一致（那边也能内联塞）。

## 描述器字段

```json
{
  "name": "my_tool",                    // 必填,和内建重名会被跳过并告警
  "write": false,                       // true=受 SHIM_ENABLE_WRITE=1 门控
  "workCtx": false,                     // true=自动注入 workEnv/datasourceKey 参数+转发校验后的 workCtxBody
  "description": "给模型看的用法说明",
  "service": "agent",                   // meta|dbprog|runtime|agent → 内置四地址
  "method": "POST",
  "path": "/api/v1/xxx/{id}",           // {param} 由入参填充进 path
  "timeoutMs": "long",                  // 或毫秒数
  "inputSchema": {"type":"object","properties":{…},"required":[…]}
}
```

- `service` 也可换成绝对 `"url": "${SEM_X_URL}/path"`（`${VAR}`→env，`${BASE.x}`→内置地址）
- `{param}` 之外的入参：GET → query 串；其他 method → JSON body 全量透传
- `workCtx:true` 会额外合并校验后的 workVer/workEnv/workPart/datasourceKey 进 body

## 开关与覆盖(tools.conf.json)

查找顺序：`SHIM_TOOLS_CONF` → `<包根>/tools.conf.json` → `mcp-shim/tools.conf.json`，格式见包根 `tools.conf.json.example`：

- `only`: 白名单（内建+外挂一起收敛）
- `disable`: 黑名单
- `services`: `{dbprog:"http://…:8081"}` 覆盖后端地址（等价 SEM_*_URL)
- `tools`: 内联描述器（同本目录格式）

## 行为约定

- 坏文件（JSON 语法错/缺字段/重名/不在 only 里）→ 启动日志 `[tools.conf] … skipped`，**不炸启动**
- 需要后处理逻辑（scopeFilter/拼 SQL/多步编排）的工具仍写 tools.js 内建；这里只装纯转发
