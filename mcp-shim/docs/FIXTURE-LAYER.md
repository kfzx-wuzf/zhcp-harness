# 业务夹具层(Biz Fixture Layer)详细设计

> 状态:方案定稿,待实施
> 位置:mcp-shim(tools.js)+ egltest 新表 + (二期)test-agent-service 端点
> 目标:给模型一个"权威案例"首选取数口——查得到就用、按圈定变量打补丁、工具完成导入/上送;查不到再自由探索。

---

## 0. 演进策略(给评审方)

**本方案是渐进式小优化,不是大重构。** 我们按"小步稳跑、每步挑收益最高的点"推进,具体表现为:

| 原则 | 本方案的体现 |
|---|---|
| 不重构存量链路 | 元数据管线、8080 渲染、8085 传输/审计/断言、heal 循环**一行不动**;fixture 是纯增量层 |
| 复用优先于新建 | 读取走 `meta_db.` 通道、入库走 `sql_batch` 事务、上送走 `/api/nl/api/execute`——新增代码只是"查表+打补丁+转发"的薄壳 |
| 每步独立可验收 | DDL→工具→实测,每步停得住:工具没做完表也能用,后端化没做 shim 版也闭环 |
| 返工成本前置控制 | patch 方言刻意与 binder 同构——二期 REST 化时模型侧习惯不变、shim 逻辑可整段替换,不是推倒重写 |
| 砍功能保主干 | 明确列"不做清单"(§1 边界),先让一条主干跑通,再按实测反馈决定下一个投入点 |

**历史按此策略的已落地增量**(供评审参考本项目的演进节奏):运行时 `table_scope` 工具+UI 芯片、`work_env` 环境字典占位、领域 skills 挂载、heal 链路——每一步都是"发现问题→最小改动→实测验证",没有并行开大工程。

**后续推进方式**:fixture 层跑通后,下一步按实测数据(模型在哪一步仍绕路、哪类案例命中率低)再挑一个最高收益点——候选已排队:`payload/bind`+`sql/insert` 后端化、调用链遥测、案例库扩充、按需要再议 cleanup/save。**不做一次性"完整平台"交付**。

---

## 1. 背景与动机

生产实测结论:模型本身够聪明(会翻旧脚本取报文、会查库取数),**缺的是业务侧"定案"的权威输入**:

- 元数据模板只有占位值,旧脚本是"某次跑过的实例"而非业务正例;
- 多表造数的外键一致性(order_id 要在 biz_order/biz_ledger 等多处同值)全靠模型自己记,出错率高;
- 报文修改现在走 heal 内部 binder,外部工具链拿不到规范补丁能力。

**业界同路结论**:成功率提升主要来自业务上下文/权威数据注入,而非换更强的模型;领域知识应尽量出现在工具调用现场。

### 边界(明确不做)

- 不动 `seas_meta_*` 登记管线——源系统同步流程保持纯净,fixture 是独立资产;
- 不引入新的元数据同步机制;业务方直接用 SQL 维护 `biz_fixture`;
- v1 不做:fixture_save 自动沉淀、fixture_cleanup 数据清理、source 标记、hint/unique 富标注;
- v1 不动 8085/8080/8083 jar——全部逻辑在 shim;后端化(`payload/bind`、`rows→insert`)列入二期。

---

## 2. 总体架构

```
模型
 │ fixture_lookup(kind/name/env/target)        ← 入口:查权威案例
 │   命中 → content + vars + expected
 │   未命中 → 明示"走常规路径"(meta_table_lookup/script_lookup/自由探索)
 │
 ├─ 造数:fixture_apply(name, patch, workEnv)
 │      深拷贝副本 → flat_path 补丁(vars 白名单,一变多处)
 │      → rows→INSERT 序列化 → sql_batch(同事务,走 env 路由)
 │
 └─ 报文:fixture_send(name, patch, workEnv)
        深拷贝副本 → flat_path 补丁(vars 白名单)
        → basePayload + expected断言 → /api/nl/api/execute
```

patch 语法与 `ApiPayloadBinder`(heal 报文补丁)**完全同构**——模型只需学一种补丁方言。

---

## 3. `biz_fixture` 表

建在 **egltest**(元数据库),读取走 `meta_db.` 通道,8085/8080 零改动。

```sql
CREATE TABLE biz_fixture (
  id        BIGINT AUTO_INCREMENT PRIMARY KEY,
  kind      VARCHAR(16)  NOT NULL COMMENT 'dataset=多表造数 / payload=接口报文',
  name      VARCHAR(128) NOT NULL COMMENT '业务案例名',
  env       VARCHAR(32)  NULL COMMENT '适用环境(功能A/B/C…);NULL/空=全环境',
  target    VARCHAR(128) NULL COMMENT 'dataset=主表名 / payload=apiName',
  content   JSON         NOT NULL COMMENT '权威底座(见 4.1/4.2)',
  vars      JSON         NULL COMMENT '可变点映射(见 4.3)',
  expected  JSON         NULL COMMENT '期望结果/断言(nl_api assertions 原生格式)',
  comment   VARCHAR(512) NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uk_kind_name_env (kind, name, env)
) COMMENT='业务权威夹具:造数数据集+接口报文底座';
```

设计要点:

| 点 | 理由 |
|---|---|
| `biz_` 前缀 | 与 `seas_` 登记区视觉隔离——一眼分清"我们的料"与"源系统元数据" |
| `env` 可空 | 通用案例一条就够,不用按环境复制 |
| `kind+name+env` 唯一键 | 同名案例按环境覆盖,lookup 时 env 优先精确命中 |
| `content/vars/expected` 都是 JSON | 结构演进不锁 DDL,字段语义由工具侧约定 |

### 3.1 content:dataset 形状

```json
[
  {"table":"biz_order","rows":[{"order_id":"ORD-1","amount":300,"status":1}]},
  {"table":"biz_ledger","rows":[{"order_id":"ORD-1","ledger_amt":300}]},
  {"table":"biz_idempotency","rows":[{"idem_key":"IK-1","status":"NEW"}]}
]
```

- **数组顺序 = 执行顺序**(外键依赖由案例作者排好序,工具不做拓扑排序);
- `table`/`rows[].key` 必须是合法标识符,序列化时正则校验(防注入,见 6.2)。

### 3.2 content:payload 形状

报文 JSON 本体:

```json
{"orderId":"ORD-1","amount":30000,"idempotencyKey":"IK-1","payMethod":"BALANCE"}
```

### 3.3 vars:可变点映射(一变多处 + 必填说明)

**核心立场:fixture 是"带必填点的模板",不是共享数据。** 多模型/并发脚本共用同一批值=唯一键互撞必崩,
所以 vars 声明 `required` 的变量**每次执行必填新值**——并发安全靠强制实例化,不靠台账/共享。

```json
{
  "orderId":    {"paths":["biz_order.order_id","biz_ledger.order_id","biz_idempotency[0].order_id"],
                 "required":true, "hint":"全局唯一单号,每次执行必须换新值(如 ORD-时间戳)"},
  "idemKey":    {"paths":["biz_order.idempotency_key","biz_idempotency[0].idem_key"],
                 "required":true, "hint":"幂等键,必须与 orderId 同步换新"},
  "amountCent": {"paths":["biz_order.amount_cent","biz_ledger.change_cent"],
                 "required":false,"hint":"金额分,默认30000"}
}
```

- `paths` = flat_path 集,同一变量自动写入所有映射路径(多表一致性由案例定义保证);
- `required:true` → apply/send 时 patch 缺该变量即 `REQUIRED_VAR_MISSING` 整批拒(附 hint 回喂模型);
- `hint` = 给模型的填值指引(填什么格式/为何必须唯一)——实测模型能据此自造 `ORD-20250618103000-8842` 式唯一值;
- 兼容简写 `{var:[paths]}`(required=false);
- **必填位在 content 里建议写占位符**(如 `<必填:唯一单号>`),一眼看出"该填"。

### 3.4 expected:断言透传

直接存 `nl_api` assertions 的原生格式,`fixture_send` 原样透传不做转换:

```json
[{"type":"field","path":"returnCode","op":"equals","value":"000000"}]
```

---

## 4. 工具规格

三个工具,全部注册进 `groups.core`(入口必用,不放惰性组)。`fixture_apply`/`fixture_save` 归写门控(`SHIM_ENABLE_WRITE`),`fixture_send` 归常驻(与 nl_api 同级——真发但不写库)。

### 4.1 fixture_lookup(读,常驻)

```json
{"kind":"dataset|payload(可选)","name":"模糊匹配(可选)","env":"功能C(可选)","target":"表名/apiName(可选)"}
```

- SQL:`meta_db.biz_fixture`,按入参动态拼 WHERE;`env` 命中规则:`env IS NULL OR env='' OR env=<入参>`;
- 命中:返回 `{id,kind,name,env,target,content,vars,expected,comment}`(content 全量返回,模型要照着写 patch);
- 未命中:返回 `{"hit":false,"hint":"无权威案例——走常规路径(meta_table_lookup/script_lookup/自行造数)"}`;
- 多条命中(比如同名多环境):全部列出,让模型按 env 选。

### 4.2 fixture_apply(写,SHIM_ENABLE_WRITE)

```json
{"name":"支付冒烟","patch":{"orderId":"ORD-9","idemKey":"IK-9"},"workEnv":"功能C","env":"功能C(可选,查案例用)"}
```

流程:

```
1. lookup(name, env) → fixture(未命中→报"先去 fixture_lookup 确认案例名")
2. vars 白名单校验:patch 每个 key 必须在 vars 中 → 非法整体拒绝,返回
   [{path,code:"VAR_NOT_ALLOWED",message:"变量x不在可变清单,允许:orderId,idemKey"}]
3. 深拷贝 content → 展开 vars 映射 → flat_path 补丁逐路径写入(见 §5)
4. rows→INSERT 序列化:
   INSERT INTO biz_order (order_id,amount,status) VALUES (:p0,:p1,:p2)
   参数走 named-params(现有 sqlPost 协议)
5. sqlPost('batch',{statements,workEnv}) → 8085 同事务执行
6. 返回 {inserted:[{table,rows:n}…], finalContent:补丁后数据(供核对)}
```

- patch 为空 → **仅当 vars 无 required 变量才放行**(有必填点强制实例化,防共享数据撞键);
- INSERT 撞唯一键 → 回包原文透出,模型换 vars 里的唯一值重试。

### 4.3 fixture_send(常驻)

```json
{"name":"扣费正例","patch":{"orderId":"ORD-9","amount":30000,"idempotencyKey":"IK-9"},"workEnv":"功能C"}
```

流程:lookup → vars 校验 → 补丁副本 →

```
POST /api/nl/api/execute {
  apiName:fixture.target(或入参 apiName 覆盖),
  basePayload:补丁后报文,
  assertions:fixture.expected,
  workEnv
}
```

- 签名/请求头/传输/断言/回包判读全部复用 8085 现成逻辑,shim 只做"取底座+打补丁+转发";
- 返回 = nl_api 原始结果 + `finalPayload`(实际发出的报文,供模型核对)。

---

## 5. patch 补丁规范(flat_path,与 ApiPayloadBinder 同构)

模型输出 `{逻辑变量名: 值}` ——**注意:模型只见逻辑变量,不见物理路径**(物理路径藏在 fixture.vars 里,工具展开)。

工具内部展开的物理路径语法:

| 语法 | 语义 |
|---|---|
| `a.b.c` | 对象逐级寻址 |
| `a.b[0].c` | 数组第 0 个元素 |
| `a.b[].c` | 数组全部元素(模板) |
| dataset 特殊段 | 首段=表名(定位 entries 数组里的项),其后=行内路径 |

校验与语义对齐 binder 三铁律:

1. **结构只能来自底座**——中间路径不存在→`PATH_NOT_REACHABLE`;叶子键缺失允许补值(底座留空位);
2. **整批校验,一条非法全拒**——返回 `[{path,code,message}]`,与 PATCH_REJECTED 同形状;
3. **vars 白名单即 knownPaths**——patch key ∉ vars → `VAR_NOT_ALLOWED`,拒;
4. 类型宽松收编:string `"300"`→NUMBER 若底座同位是 number;数组越界禁新增元素;
5. `null` 补丁值拒绝(清值语义不开放)——与 binder NULL_VALUE 一致。

shim 实现 `applyFlatPatch(obj, pathMap, patch)` 一个纯函数(apply/send 共用),二期可整族迁往 `POST /api/v1/payload/bind`(ApiPayloadBinder REST 化)。

---

## 6. 安全与路由

| 项 | 策略 |
|---|---|
| 查询通道 | `meta_db.biz_fixture` → 8085 元数据源(egltest),无 env 概念 |
| 数据入库 | 复用 `sqlPost('batch')` → workEnv 路由 → 业务库,审计同事务全继承 |
| 报文上送 | 复用 `/api/nl/api/execute` → workEnv 路由 → bizEndpoint |
| 标识符校验 | table/列名必须 `^[A-Za-z_][A-Za-z0-9_]*$`,非白名单字符拒——fixture 作者笔误也不会注进 SQL |
| 写门控 | `fixture_apply` 在 `SHIM_ENABLE_WRITE` 下;`fixture_lookup`/`fixture_send` 常驻 |
| 模型权限 | 只输出 `{变量名:值}` patch;不能写 SQL、不能送原始报文、不能改 vars 外字段 |

---

## 7. 种子数据(首录验证用)

| name | kind | 来源 |
|---|---|---|
| `扣费-余额充足-正例` | payload | NCAS accCharge(测试单号 JDNCOU20260430000001→改 vars 用新单),expected=returnCode=000000 |
| `扣费-余额不足-负例` | payload | 同接口小余额,expected=returnCode=200201/扣款失败 |
| `支付冒烟-多表造数` | dataset | biz_order+biz_ledger+biz_idempotency 联立,orderId 一变多处 |

录完跑通两条链即算 v1 验收:`lookup→apply(patch)`、`lookup→send(patch)`。

---

## 8. 实施顺序(后端一步到位——修订版)

> 修订原因:全部原语已在 8085 同进程就位(ApiPayloadBinder 补丁引擎 /
> buildRowInsertStatements 行序列化 / DbToolClient.batch env 路由 / ApigenService.execute),
> shim 侧再写一遍 patcher 属于重复实现,终态在后端——直接后端落地,shim 只做薄代理。

| 步 | 内容 | 位置 |
|---|---|---|
| 1 | `biz_fixture` DDL + 录种子 | egltest 元数据库(只建新表) |
| 2 | `ApiPayloadBinder` 加 `patchGeneric`(无元数据约束的结构补丁,dataset 用) | test-agent-service |
| 3 | `FixtureService`+`FixtureController`:`/api/v1/fixture/{lookup,apply,send}` | test-agent-service |
| 4 | shim 三工具 → 纯转发 8085 | mcp-shim tools.js(groups.core) |
| 5 | 本机构建 jar + MCP 直连实测两链 | 本机 |
| 6 | skill 补"权威案例优先"引导 | tester preset |
| 7 | 生产部署窗口(重打 jar) | 用户拍板 |

复用件(零新写):
- `DbProgramSqlExecutor.buildRowInsertStatements`(补 schema 可空)——行对象→INSERT;
- `DbToolClient.batch(stmts, ctx)`——workEnv 路由+单事务;
- `ApigenService.execute(body, writer)`——basePayload 优先于落库样例,签名/断言/回包全继承;
- `JdbcTemplate`(主源 egltest)——`biz_fixture` 读取。

## 8.1 本机实测结果(2026-10-26,已完成 1-6)

- `POST /api/v1/fixture/lookup`:命中返回 content+vars+expected;未命中 `hit=false`+fallback 提示 ✅
- `fixture_apply`(patch `{orderId,idemKey,amountCent}` → 3 表 INSERT):`ORD-9100` 一致写入
  biz_order/biz_ledger/biz_idempotency(`biz_order.idempotency_key` 与 `biz_idempotency.idem_key`
  同步),事务路由 workEnv=功能A→bizsim_db,`affectedRows=3` ✅
- vars 白名单:`patch.hackerField` → `PATCH_REJECTED` + `[{path,code:VAR_NOT_ALLOWED,message:允许清单}]` ✅
- `fixture_send`(payload patch→apigen 全链,dryRun):补丁进 basePayload;apigen 契约校验
  继续生效——模型第二轮自动修 `channel` 字典值 + `payAmountCent` 明细汇总一致性 ✅
- `ControlSchemaInitializer` 启动自检自动建 `biz_fixture`(mtp_tables.sql 追加)✅
- shim 三工具注册(`fixture_apply` 走 `SHIM_ENABLE_WRITE` 门控)✅

**实测发现(维护 fixture 时注意)**:
- `payAmountCent` 这类"合计字段"不宜挂进 amountCent 一变多处——语义上=sum(qty*unitPrice),
  独立变量更稳;apigen 自愈环会自动修正不一致,但权威案例本身应写对;
- fixture DDL 注释**不能含分号**(初始化器按 `;` 切句);
- 案例字段必须对照 `seas_meta_api_field` 真契约写——必填缺漏会被 `REQUIRED_MISSING` 拦下,
  这本身就是质量闸门。

---

## 9. 遗留问题(讨论后再定)

1. `fixture_send` 常驻 vs 写门控——当前定常驻(与 nl_api 同级),生产若想收紧改 groups 一行;
2. dataset 唯一键冲突策略——v1 靠 vars 每次换新值;撞键报错透出,不自动重试;
3. fixture 维护界面——v1 纯 SQL;后续若要 UI/对话式沉淀再议 fixture_save;
4. `env` 匹配语义——精确串匹配,环境名以 `work_env` 字典为准。
