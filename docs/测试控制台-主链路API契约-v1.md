# 测试控制台 — 主链路 API 契约 v1

定位：中央控制台 = 管理平面（案例库/回归执行/报告聚合）。本地 dsh = 创作调试，不变。
主链路：**案例发布 → 案例库 → 派发回归 → worker 执行 → 报告/趋势**。

```
本机: dsh + mcp-shim ──case_publish──┐
                                    ▼
浏览器 ──> console-api(新服务,编排+BFF) ──> worker 池(dsh headless + 本地 shim/proxy)
              │                              │
              └──── 报告/trace <─────────────┘
                          ↓
              群组后端: meta:8080 dbprog:8081 runtime:8083 agent:8085 case:8800 MySQL
```

---

## 1. 数据模型

### Case（案例库，中央唯一源；Excel 退役为导入格式）
```json
{
  "id": "CASE-0042",
  "name": "钱包扣划-无冻结记录-反例",
  "source": "excel_import | local_publish | manual",
  "bizDomain": "unit-wallet",
  "severity": "P1",                  // 涉账等级
  "scenario": "反例",                 // 场景法标签
  "envs": ["F-NCAS"],                // 允许执行的逻辑环境
  "writeCap": false,                 // 是否写场景(决定只能派给写权限worker)
  "instruction": "调用 accDeduct 扣划 WL_008,无冻结记录,预期失败",
  "steps": [],                       // 可选结构化步骤(逐步增强)
  "assertions": {                    // 机读断言
    "api": [{"path":"$.code","expect":"FAIL"}],
    "db":  [{"sql":"SELECT balance FROM wallet WHERE acct='WL_008'","expect":"unchanged"}]
  },
  "dataDomain": {"acctPrefix":"WL_A"},  // 数据域,防撞库
  "version": 3,
  "createdBy":"xiaow", "updatedAt":"..."
}
```

### Run（一次执行）
```json
{
  "id": "RUN-20261110-0007",
  "caseIds": ["CASE-0041","CASE-0042"],
  "trigger": "manual | schedule | api",
  "env": "F-NCAS",
  "status": "queued|running|passed|failed|error|canceled",
  "workerId": "worker-2",
  "stats": {"total":2,"passed":1,"failed":1},
  "startedAt":"...", "finishedAt":"...",
  "reportUrl":"/api/runs/RUN-20261110-0007/report"
}
```

### RunEvent（执行轨迹，trace 页数据源）
```json
{
  "seq": 14, "runId":"RUN-...",
  "type": "tool_call|tool_result|assert|model_msg|verdict",
  "tool": "nl_api",
  "argsDigest": {"api":"...accDeduct","patch":"{...}"},
  "resultDigest": "HTTP 200 code=OK",
  "status": "ok|fail",
  "ts": "...", "durationMs": 1240
}
```

### Report（落库物，worker 产出）
```json
{
  "runId":"RUN-...",
  "verdict":"FAILED",
  "cases":[{"caseId":"CASE-0042","verdict":"PASS",
    "evidence":{"apiResp":{...},"dbBefore":{...},"dbAfter":{...},"assertResults":[...]}}],
  "llm":{"model":"deepseek-v4-pro","tokens":18400,"costMs":92000},
  "rawTranscriptRef":"s3://...或文件路径"
}
```

---

## 2. 对外 API（console-api，浏览器 + 本机 shim 共用）

### 案例
| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/cases` | **发布**：本地 dsh 调通后由 `case_publish` 工具上送；带 `version` 冲突检测（同 id 覆盖需 `force=true` 或自动升版） |
| GET | `/api/cases?domain=&env=&severity=&q=` | 案例库列表（筛选/搜索） |
| GET | `/api/cases/{id}` | 详情（含 assertions，本地调试回拉也用它） |
| PUT | `/api/cases/{id}` | 编辑（控制台案例编辑页） |
| POST | `/api/cases/import` | Excel 批量导入（现有 42 例迁移入口），multipart 或 `{fileUrl}` |
| GET | `/api/cases/{id}/runs` | 该案例历史执行 |

### 执行
| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/runs` | `{caseIds|suiteId, env, trigger}` → `{runId}`；服务端校验 env×writeCap 匹配 worker 能力 |
| GET | `/api/runs?status=&env=&case=&user=&from=&to=` | 执行历史 |
| GET | `/api/runs/{id}` | 状态+统计 |
| GET | `/api/runs/{id}/events` | **SSE** 实时轨迹（`event: runEvent`），重连按 `Last-Event-ID=seq` 续传 |
| POST | `/api/runs/{id}/cancel` | 取消（排队中直接取消；运行中给 worker 发停止） |
| GET | `/api/runs/{id}/report` | 报告 JSON；`?format=md` 出渲染版 |

### 调度（v1 最小）
| POST | `/api/schedules` | `{name, caseSet:{ids|tag}, env, cron:"0 2 * * *"}` 夜间回归 |
| GET/PUT/DELETE | `/api/schedules[/{id}]` | 管理 |

### 执行器视图（运维页用）
| GET | `/api/workers` | 池状态：在线/忙碌/能力标签 |

---

## 3. Worker 契约（服务器内部，前端不关心）

| 方法 | 路径 | 说明 |
|---|---|---|
| POST | `/api/internal/workers/register` | `{workerId, envs:["F-NCAS"], writeCap:false}` → 心跳 token |
| POST | `/api/internal/workers/{id}/heartbeat` | 30s；返回 `nextTask`（长轮询模式） |
| POST | `/api/internal/runs/{runId}/events` | worker 批量推 RunEvent（解析 dsh 会话 JSONL 转录） |
| PUT | `/api/internal/runs/{runId}/result` | 终态 + Report 落库 |

worker 本体：node 守护进程，领任务 → 按 case.instruction+assertions 拼 dsh headless 输入 → spawn → tail 会话转录文件 → 推 events → 交 result。**dsh/shim/proxy 每 worker 一套 localhost 配对**。

---

## 4. 现有件怎么接（不新造）

| 现有件 | 接法 |
|---|---|
| `mcp-shim` 新增 `case_publish` 工具 | tools.d 描述器：`service:"console"`, `path:"/api/cases"`, `method:POST`，把当前会话验证过的案例定义 POST 上去 |
| `case_list`/`case_get` | 服务地址从本地 8800 改指 console-api（`tools.conf.json` 的 `services` 一处改），Excel 只作 import 源 |
| workEnv/数据域 | run 创建时服务端按 env+提交人分配 `dataDomain`，worker 执行全程注入（沿用 `workCtx` 机制） |
| 报告上传（本地手动跑的也想归档） | **v2**：shim 加 `report_upload`，或 start-all 挂 tail 进程 POST `/api/cases/{id}/runs` |

---

## 5. 待拍板项

1. **认证**：内网团队场景建议 v1 走网关 + `X-User` 头；worker↔console 用注册 token。
2. **SSE 缓冲**：runEvent 全量落表，`/events` 同时服务实时和历史回放（seq 续传即可）。
3. **案例与 worker 的 prompt 拼装**：case.instruction 是自然语言指令（模型编排工具），assertions 是否直接进 prompt 由 worker 模板定——先沿用现有 demo 提示词结构。
4. **dsh 转录格式**：worker 依赖会话 JSONL 转录文件稳定性（e2e 已验证可解析），dsh 升级时列为回归检查项。

---

*v1 不含：元数据登记台/环境台 API（第二阶段，另起契约）；多租户/权限体系；调试模式（控制台 spawn 独占 dsh web 实例）。*
