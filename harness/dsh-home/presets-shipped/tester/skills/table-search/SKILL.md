---
name: table-search
description: 在几千几万张表的大库里按中文/业务词找表时使用——"有什么表跟订单相关""找处理扣费/放款/幂等的表""哪张表记录XX"。检索式搜表拿候选，再定字段，替代逐表翻目录。
---

# 大库搜表

## 标准流程

1. **业务词搜表** → `meta_table_search(query=业务词)`
   - 中文、英文、混合都行；多词用空格分开（"订单 金额"）
   - 返回 top-K `[{tableName, appName, score, tbTitle, matchedTokens}]`——按相关度排的候选，不是全量清单
   - 可选 `topK`(缺省 20)、`appName`(域过滤)、`minHits`(多词降噪门槛)
2. **0 命中** → 换词重搜：同义词（订单↔order↔买卖单）、拆词（"订单金额"→"订单"+"金额")、扩大 topK。**不要瞎猜表名去 schema_columns 蒙**
3. **拿到候选定字段** → `schema_columns(table=候选表名)`——表名/中文名直接传，schema/datasourceKey 不用知道，服务端自动解析三元组
   - 返回多个登记键候选 → 按候选里的 `appName`/业务域挑一个重传 `schema` 或 `datasourceKey`；挑不出就问用户"这两个系统里都有这张表，查哪个"
4. **要看语义（字段语义名/枚举）再补** → `semantic_table`

## 索引没建的情况

- 搜出来报"索引为空/先 rebuild" → 提醒用户先跑一次 `POST /api/v1/table-index/rebuild`（管理端点，或让运维跑）；有 table_index_rebuild 扩展工具时可直接调

## 边界

- 小库/已知表名：直接 `schema_columns` 不用先搜
- "开放哪些表/白名单" → `table_scope`；"库里实际有哪些物理表" → `schema_tables`
- 兜底：`meta_table_lookup(fuzzy=true)` 老式 LIKE 目录（搜表工具索引没建时用）
