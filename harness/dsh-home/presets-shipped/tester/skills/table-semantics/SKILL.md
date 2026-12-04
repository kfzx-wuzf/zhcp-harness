---
name: table-semantics
description: 查表字段语义/表注释/表里有什么字段时使用——"某表字段语义是什么""某表是干什么的""某字段什么意思"。也适用于用户只给中文业务名找物理表名的场景。
---

# 表字段语义查询

## 标准流程

1. **用户只给中文/口语名** → 先 `meta_table_lookup`（不带参数看全目录；带 tableName 精确过滤）——从目录的 tableTitle/tableComment 选出目标物理表，同一行已带 `datasource_key`/`schema_name`
2. **查语义** → `semantic_table(tableName=物理表名)`，登记键自动解析：
   - 返回"登记了 N 个键"+候选 → 按 meta_table_lookup 目录挑一个，显式传 `datasourceKey`+`schemaName` 重试
   - 返回"未在元数据登记" → 该表没录入元数据，告诉用户要先登记（别瞎猜结构，别去 schema_columns 蒙）
3. **补充真实结构**（用户要看物理列类型/可空时）→ `schema_columns(schema, table)`——这是业务库真实结构，需要环境通道，报错 UNKNOWN_WORK_ENV 说明环境没配置

## 边界

- "开放哪些表/哪些表能用/表白名单" → `table_scope`，不是本流程也不是 `schema_tables`
- "库里实际有哪些表" → `schema_tables`（业务库，非元数据）
- 接口语义（不是表）→ `meta_api_lookup` + `semantic_api`
- 白名单外表会被"不在演示范围"拒 → 提示用户用 `⊞` 芯片或 `table_scope` 加表，前提是表已登记
