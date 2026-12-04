---
name: api-testing
description: 调业务接口/接口测试/报文上送时使用——"调用某接口""测一下某接口""给某单支付/创建/取消"。含干跑校验、断言、业务错误码排查。
---

# 业务接口调用测试

## 标准流程

1. **找接口** → `meta_api_lookup` 拿接口目录（apiName/分组/版本/键）
2. **看契约** → `semantic_api(apiName)` 渲染报文模板+断言规则（可选但推荐）
3. **先干跑** → `nl_api(instruction, apiName, dryRun=true)`——只生成报文不上送，核对生成物
4. **真发** → `nl_api(instruction, apiName)`——端到端：生成→上送→断言
5. **有跑通过的脚本优先取经** → `nl_api(scriptRef+blockId)` 用脚本 REQUEST 块做底座，比元数据模板可靠

## 报错分层（按这个顺序排，别盲重试）

| 报错形态 | 层 | 处理 |
|---|---|---|
| `UNKNOWN_WORK_ENV` / 连接失败 | 路由 | 环境端点没配——换已配置环境或报告部署 |
| `PATCH_LOOP_EXHAUSTED` / `REQUIRED_MISSING` | 生成层 | 底座缺必填字段（数组/嵌套补丁写不出）→ 补 `basePayload` 或换 `scriptRef` |
| 数字码 1001/2001/3001 等 | **业务回包** | 先 `biz_rule_lookup(keyword=错误码)` 查根因（哪张表哪个字段），按规则修数据/报文再调 |
| `HEADER_FIELD_MISSING` | 传输层 | 头模板要绑的报文字段没值——补字段 |

## 边界

- 模型不能自定义请求头（头由登记模板绑定）——用户要求加头时说明做不到
- 接口必须已登记，meta_api_lookup 空 → 接口没录入，先登记流程
- 断言失败会自动补丁重试；想验特定返回用 `assertions` 参数
