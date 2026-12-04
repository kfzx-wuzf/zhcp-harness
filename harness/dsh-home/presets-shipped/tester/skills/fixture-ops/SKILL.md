---
name: fixture-ops
description: 管理权威测试案例（biz_fixture）时使用——登记接口报文/多表数据为可复用案例、按案例铺数到测试环境、按案例发报文上接口、修改已有案例。关键词：造数、案例、报文样例、fixture、登记用例。
---

# 权威案例(fixture)操作

案例存 `biz_fixture` 表，两种 kind：`dataset`=多表造数（铺库用）、`payload`=接口报文（发送用）。`(kind,name,env)` 唯一，重名自动覆盖。

## 铁律：模型只输出 patch，不碰入库/发送

- **改案例/铺数/发报文时，你只输出 `{flat_path: 新值}` 补丁**——工具把补丁打在案例副本上再执行，不要自己生成整份报文去 send，不要手写 INSERT 去导数据
- `vars` 里 `required:true` 的字段（orderId、idempotencyKey、*_no、*_key 等唯一键）**每次执行必须给新值**，否则撞幂等/唯一键，正例会假通过

## 流程

1. **找案例** → `fixture_lookup(name, env?)`，没有就说没有，别编案例
2. **登记新案例** → `fixture_register`：
   - 有报文：`payload{报文对象}` + `apiName`（target/expected 自动补）
   - 只有接口名：只给 `apiName`，自动抽登记样例当底版
   - 库里有真数据：`tables[{table,where:{列:值}}]` + `workEnv` 抓行
   - 直接给数据对象：`content[{table,rows}]`
   - vars 推导 `varsMode`: auto(默认)/model(模型二次裁决)/none
3. **改已有案例** → `fixture_register{name, env, patch}`：底版自动取已有案例 content，patch 只写要改的字段
4. **铺数到测试环境**（dataset）→ `fixture_apply{name, env, patch{变量:新值}, workEnv}`——写业务库前先 SQL 查一下目标环境对不对
5. **发报文**（payload）→ `fixture_send{name, env, patch{变量:新值}}`——必填变量换新值

## 边界

- 登记/铺数/发送都是**写工具**，要先确认 SHIM_ENABLE_WRITE 开着、目标环境说对了（workEnv 白名单）
- patch 打不上的路径会进 derived 报告而不中断——执行后看 derived 里有没有 "patch 路径失败" 提醒你
- fixture_apply 只认 dataset；payload 案例要落库数据时说明用途，别硬套 apply
