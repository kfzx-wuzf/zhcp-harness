---
name: script-self-heal
description: 跑测试脚本/查脚本结果/脚本自愈时使用——"跑一下支付冒烟脚本""看看刚才运行结果""修一下这个脚本"。含 runId 跟踪和失败分级证据。
---

# 测试脚本执行与自愈

## 标准流程

1. **找脚本** → `script_lookup(name=文件名片段)` 拿 `scriptRef`（活句柄直用；失效按 file_uri 重解析）
2. **跑** → `script_run(scriptRef)` 返回 `{runId}`（写工具，SHIM_ENABLE_WRITE=1 才有）
3. **看结果** → `script_run_result(runId)` 拉分级证据：L0/L1/L2 + failures（blockId/coord/expected/actual）
4. **自愈** → `script_heal`：失败证据→最小变更（前置数据改数/请求字段改报文）→派生副本重跑至通过
   - **失败证据带接口错误码时**：先 `biz_rule_lookup(keyword=错误码)` 拿根因规则，goal 里带上修复方向再发起自愈——别瞎补丁
   - 需服务端 `testagent.heal.enabled=true`

## 读脚本（排查/取经）

- `script_read(scriptRef, blockId)` 按块读语义行；取报文传 REQUEST 块——行里 field=JSON路径/value=字面量
- REQUEST 块可直接喂 `nl_api(scriptRef+blockId)` 当报文底座

## 报错对照

| 报错 | 处理 |
|---|---|
| `INPUT_INVALID`+块列表 | blockId 漏传/传错——按返回列表里的块键重试 |
| `blockId=X 不是 REQUEST 块` | 取报文必须 REQUEST 块，换正确块 |
| 句柄失效 | 按 file_uri 重解析拿新 scriptRef |
