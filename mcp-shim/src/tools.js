import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadExtTools } from './ext-tools.js';

/**
 * 工具定义与后端 HTTP 调用。
 *
 * 约定（与 REST接口文档.md 对齐）：
 *  - 成败看 body 的 success / code / returnCode，不看 HTTP 状态码；
 *    success=false 时把 code+message 以 isError 回给模型，便于自愈重试。
 *  - 统一骨架 {success,code,data} 的接口，成功时只把 data 段回给模型；
 *    强类型 DTO（8081 SQL 三件套：success/rows/affectedRows/error）原样回。
 *  - 只暴露非 SSE 端点；只有 SSE 的入口（8080 /api/semantic/data/nl/sse/*）暂不接。
 *
 * 写工具由 SHIM_ENABLE_WRITE=1 打开（默认关），见文件末尾 buildTools()。
 */

const BASE = {
  meta: (process.env.SEM_META_URL || 'http://localhost:8080').replace(/\/$/, ''),
  dbprog: (process.env.SEM_DBPROG_URL || 'http://localhost:8081').replace(/\/$/, ''),
  runtime: (process.env.SEM_RUNTIME_URL || 'http://localhost:8083').replace(/\/$/, ''),
  agent: (process.env.SEM_AGENT_URL || 'http://localhost:8085').replace(/\/$/, ''),
};

const DEFAULT_TIMEOUT_MS = Number(process.env.SHIM_TIMEOUT_MS || 120000);
const LONG_TIMEOUT_MS = Number(process.env.SHIM_LONG_TIMEOUT_MS || 300000);

// 目录分组:/tools.json 与 dump-mcp-tools.py 共用这份映射(卡片页按它分区)
const TOOL_CATS = {
  work_env: '环境', table_scope: '环境',
  schema_tables: '结构', schema_columns: '结构', schema_foreign_keys: '结构',
  meta_table_lookup: '结构', meta_table_search: '结构',
  semantic_table: '语义', semantic_api: '语义', semantic_query: '语义',
  semantic_compile_query: '语义', semantic_compile_mutate: '语义', semantic_mutate: '语义',
  semantic_task: '语义', sqlgen_generate: '语义', biz_rule_lookup: '语义',
  biz_rule_save: '语义', apigen_context: '语义',
  meta_api_lookup: '接口', nl_api: '接口',
  sql_query: 'SQL', sql_execute: 'SQL', sql_batch: 'SQL', nl_sql: 'SQL',
  script_lookup: '脚本', script_run_result: '脚本', script_read: '脚本',
  script_heal: '脚本', script_run: '脚本', script_write: '脚本',
  fixture_lookup: '用例', fixture_send: '用例', fixture_register: '用例',
  fixture_apply: '用例', case_get: '用例', case_list: '用例',
};

// 演示范围表（SHIM_TABLE_SCOPE 逗号分隔，空=不限）：表类工具只允许名单内，防模型在真实库几百张表里迷路
// 运行期可被 table_scope 工具改写并落盘（.table-scope.json，重启沿用；文件 > 环境变量）
let TABLE_SCOPE = (process.env.SHIM_TABLE_SCOPE || '')
  .split(',').map((s) => s.trim()).filter(Boolean);
let scopeSet = new Set(TABLE_SCOPE.map((t) => t.toLowerCase()));
const inScope = (name) => scopeSet.size === 0 || scopeSet.has(String(name).toLowerCase());
const scopeText = () => (scopeSet.size ? `，本环境只开放演示表: ${TABLE_SCOPE.join(', ')}` : '');
const invalidArgs = (msg) =>
  Promise.resolve({ status: 200, text: '', json: { success: false, code: 'INVALID_ARGS', message: msg } });
const scopeReject = (name) => invalidArgs(`表 ${name} 不在演示范围${scopeText()}`);
// 反查底层 SQL 失败时不能把错误吞成"0 行"（会误报成"未登记"）——透传真实错误
function rowsOrThrow(res, what) {
  const j = res?.json;
  if (j && j.success === false) {
    const e = j.error;
    throw new Error(`${what} 反查失败: ${(e && (e.message || e.code)) || e || JSON.stringify(j)}`);
  }
  return j?.rows ?? [];
}
// 表登记键反查（模型不知道键时由 shim 代查）：用户给的词先精确等值
// （物理表名/中文名 tbTitle/表注释 三列），0 命中自动 %词% 模糊兜底——
// 唯一候选表自动接管；多个候选表全列出让模型照抄 table_name 重传；
// 模糊命中但全在演示范围外 → onlyOutOfScope（按 scopeReject 报）。
// 部署侧数据源白名单(SHIM_DS_KEYS):非空时元数据候选按它收窄——
// 团队级权限收敛的最低成本形态,同名 schema 跨源冲突天然消失
const inDsKeys = (r) => !DS_KEYS.length || DS_KEYS.includes(r.datasource_key);
async function resolveTable(name) {
  const q = (cond, t) => sqlPost('query', {
    sql: 'SELECT DISTINCT f.datasource_key, f.schema_name, f.table_name '
      + 'FROM meta_db.seas_meta_field f '
      + 'LEFT JOIN meta_db.seas_tb_info t ON t.tbName = f.table_name COLLATE utf8mb4_unicode_ci '
      + `WHERE ${cond}`,
    params: { t },
  });
  const rows = rowsOrThrow(
    await q('f.table_name = :t OR t.tbTitle = :t OR f.table_comment = :t', name), '表登记键')
    .filter(inDsKeys);
  if (rows.length) return { keys: rows, candidates: [] };
  const fz = rowsOrThrow(await q(
    'f.table_name LIKE :t OR t.tbTitle LIKE :t OR f.table_comment LIKE :t',
    `%${name}%`), '表登记键').filter(inDsKeys);
  const usable = scopeSet.size ? fz.filter((r) => inScope(r.table_name)) : fz;
  const names = [...new Set(usable.map((r) => r.table_name))];
  if (names.length === 1) return { keys: usable, candidates: [] };
  return { keys: [], candidates: usable, onlyOutOfScope: !names.length && fz.length > 0 };
}
// 表名→(datasourceKey,schema,table) 三元组解析:模型只需给"表",
// schema/ds 是可收窄提示不是必填知识。唯一命中→返回三元组;
// 多候选/无权限/未登记→返回 {error: <可直接回给模型的结果>}。
async function resolveTableTriple({ name, schema, ds }) {
  const fmt = (k) => `${k.datasource_key}/${k.schema_name}/${k.table_name}`;
  const pick = (rows) => rows.filter((k) =>
    (!ds || k.datasource_key === ds) && (!schema || k.schema_name === schema));
  const r = await resolveTable(name);
  const keys = pick(r.keys);
  if (keys.length === 1) {
    return { ds: ds || keys[0].datasource_key, schema: schema || keys[0].schema_name, table: keys[0].table_name };
  }
  if (keys.length > 1) {
    return { error: invalidArgs(`"${name}" 命中 ${new Set(keys.map((k) => k.table_name)).size} 张表/` +
      `${keys.length} 个登记键: ` + keys.map(fmt).join(', ') +
      '——按候选指定 datasourceKey/schema/table 重试') };
  }
  if (r.keys.length) {
    return { error: invalidArgs(`"${name}" 在指定 datasourceKey/schema 下无登记，实际登记键: ` +
      r.keys.map(fmt).join(', ') + '——照抄候选键重试') };
  }
  if (r.onlyOutOfScope) return { error: scopeReject(name) };
  if (pick(r.candidates).length) {
    return { error: invalidArgs(`"${name}" 未精确登记${scopeText()}，模糊命中候选: ` +
      pick(r.candidates).map(fmt).join(', ') + '——照抄候选 table_name 重试') };
  }
  return { error: invalidArgs(`表 ${name} 未在元数据登记${scopeText()}——先 meta_table_lookup/meta_table_search 看目录`) };
}
// 按接口名反查注册信息（键/分组/版本/路径）；模型不知道登记键时由 shim 代查。
// fuzzy=true 时按 %词% 同时匹配 api_name/api_path/api_comment（中文描述也能中）。
async function resolveApi(apiName, fuzzy = false) {
  const sql = 'SELECT datasource_key, api_group, api_name, api_version, http_method, api_path, api_comment '
    + 'FROM meta_db.seas_meta_api WHERE '
    + (fuzzy ? '(api_name LIKE :t OR api_path LIKE :t OR api_comment LIKE :t) ' : 'api_name = :t ')
    + 'ORDER BY datasource_key, api_group, api_version';
  const res = await sqlPost('query', { sql, params: { t: fuzzy ? `%${apiName}%` : apiName } });
  return rowsOrThrow(res, '接口登记');
}
// 接口三元组自动补全：唯一登记→注入（apiName 以登记值为准，模糊接管时会改写）；
// 多登记→列候选报错；零登记→%词% 模糊兜底（唯一自动接管/多个列候选/零→引导 meta_api_lookup）
async function resolveApiOrError(a) {
  if (a.datasourceKey && a.apiVersion !== undefined) return a;
  if (!a.apiName) return { error: 'apiName 必填：先 meta_api_lookup() 拿接口目录选接口' };
  const fill = (r) => ({ ...a, apiName: r.api_name,
    datasourceKey: a.datasourceKey || r.datasource_key,
    apiGroup: a.apiGroup ?? r.api_group, apiVersion: a.apiVersion || r.api_version });
  const keyList = (rows) =>
    rows.map((r) => `${r.datasource_key}/${r.api_group || '(空)'}/${r.api_version}`).join(', ');
  const match = (r) => (!a.datasourceKey || r.datasource_key === a.datasourceKey)
    && (!a.apiGroup || (r.api_group || '') === a.apiGroup)
    && (a.apiVersion === undefined || r.api_version === a.apiVersion);
  const rows = (await resolveApi(a.apiName)).filter(match);
  if (rows.length === 1) return fill(rows[0]);
  if (rows.length > 1) {
    return { error: `接口 ${a.apiName} 登记了 ${rows.length} 套: ${keyList(rows)}` +
      '——按 meta_api_lookup 结果指定 datasourceKey/apiGroup/apiVersion' };
  }
  const fz = (await resolveApi(a.apiName, true)).filter(match);
  const names = [...new Set(fz.map((r) => r.api_name))];
  if (names.length === 1) {
    const sub = fz.filter((r) => r.api_name === names[0]);
    if (sub.length === 1) return fill(sub[0]);
    return { error: `接口 ${a.apiName} 模糊命中 ${names[0]} 的 ${sub.length} 套登记: ${keyList(sub)}` +
      `——apiName 填 ${names[0]}，再按候选指定 datasourceKey/apiGroup/apiVersion` };
  }
  if (names.length > 1) {
    return { error: `接口 ${a.apiName} 未精确登记，模糊命中候选: ${names.join(', ')}` +
      '——照抄候选 apiName 重试，或 meta_api_lookup(fuzzy=true) 看键' };
  }
  return { error: `接口 ${a.apiName} 未在元数据登记——先 meta_api_lookup() 看接口目录` };
}
const rowTable = (r) => (typeof r === 'string' ? r : (r.table_name ?? r.TABLE_NAME ?? r.tableName ?? r.name));
const scopeFilterRows = (res) => {
  if (!scopeSet.size || !res?.json) return res;
  const j = res.json;
  if (Array.isArray(j.rows)) return { ...res, json: { ...j, rows: j.rows.filter((r) => inScope(rowTable(r))) } };
  if (Array.isArray(j.data)) return { ...res, json: { ...j, data: j.data.filter((r) => inScope(rowTable(r))) } };
  return res;
};

// ---------------------------------------------------------------- http 基础

async function callJson(url, { method = 'GET', body, timeoutMs, headers } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs ?? DEFAULT_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method,
      signal: ctrl.signal,
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* 纯文本响应（render 类） */ }
    return { status: res.status, text, json };
  } finally {
    clearTimeout(timer);
  }
}

const qs = (o) =>
  Object.entries(o)
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');

// 复刻 LocalScriptExecutor REQUEST 块装配规则（putPath 纯点路径，不展开 a[0]）：
// rows {values:{field,value,state}} → payload JSON；state=ABSENT 跳过，NULL→null。
function putPath(root, path, value) {
  const segs = String(path).split('.');
  let cur = root;
  for (let i = 0; i < segs.length - 1; i++) {
    if (typeof cur[segs[i]] !== 'object' || cur[segs[i]] === null) cur[segs[i]] = {};
    cur = cur[segs[i]];
  }
  cur[segs[segs.length - 1]] = value;
}

function payloadFromScriptRows(rows) {
  const body = {};
  for (const r of rows || []) {
    const v = r.values || {};
    if (v.field == null || v.state === 'ABSENT') continue;
    putPath(body, v.field, v.state === 'NULL' ? null : v.value);
  }
  return body;
}

// ------------------------------------------------------------ 响应归一化

function ok(payload) {
  const text = typeof payload === 'string' ? payload : JSON.stringify(payload, null, 2);
  return { content: [{ type: 'text', text }] };
}

function fail(summary, detail) {
  const text = detail !== undefined
    ? `${summary}\n\n${typeof detail === 'string' ? detail : JSON.stringify(detail, null, 2)}`
    : summary;
  return { content: [{ type: 'text', text }], isError: true };
}

/** 把后端 {status,text,json} 归一成 MCP tool result。 */
function unwrap({ status, text, json }) {
  if (status >= 400) {
    return fail(`HTTP ${status}`, json ?? text.slice(0, 4000));
  }
  if (json === null) {
    // text/plain 成功响应
    return status < 300 ? ok(text) : fail(`HTTP ${status}`, text.slice(0, 4000));
  }
  // 两套信封：8080/8081/8083 用 {success, message}；8085 test-agent 用 {ok, summary}
  if (json.success === false || json.ok === false) {
    const code = json.code ?? json.error?.code ?? json.errorCode ?? 'ERROR';
    const message = json.message ?? json.error?.message ?? json.errorMessage ?? json.summary ?? '';
    return fail(`${code}: ${message}`, json);
  }
  // 统一骨架成功时剥壳，data 缺省则整体回（强类型 DTO / 裸数组 / 裸对象）
  return ok(json.data !== undefined ? json.data : json);
}

function badArgs(msg) {
  return { content: [{ type: 'text', text: `INVALID_ARGS: ${msg}` }], isError: true };
}

const str = (d) => ({ type: 'string', description: d });
const num = (d) => ({ type: 'number', description: d });
const bool = (d) => ({ type: 'boolean', description: d });
const obj = (d, extra) => ({ type: 'object', description: d, ...extra });
const arr = (items, d) => ({ type: 'array', items, description: d });

// ---- 环境路由标签治理（三档，部署侧配置）----
// SHIM_WORK_ENVS   白名单(逗号分隔)，defaulted 档下作为 workEnv 的枚举暴露给模型
// SHIM_WORK_ENV_DEFAULT  缺省环境（用户不说时注入；缺省取白名单第一个）
// SHIM_WORK_ENV_MODE     free(全放开) | defaulted(枚举+默认，推荐) | locked(剥掉模型值恒用默认)
// SHIM_WORK_VER/SHIM_WORK_PART  这两个用户口语基本不提，不配就不透传
const WORK_ENVS = (process.env.SHIM_WORK_ENVS || '').split(',').map((s) => s.trim()).filter(Boolean);
const WORK_ENV_DEFAULT = process.env.SHIM_WORK_ENV_DEFAULT || WORK_ENVS[0] || null;
const WORK_ENV_MODE = process.env.SHIM_WORK_ENV_MODE || 'defaulted';
const WORK_VER = process.env.SHIM_WORK_VER || null;
const WORK_PART = process.env.SHIM_WORK_PART || null;
// SHIM_DS_KEYS     配置库白名单(逗号分隔)，defaulted 档下作为 datasourceKey 的枚举暴露；
//                  datasourceKey = 配置库名(同 meta_table_lookup 的 datasource_key)，非真实库名
// SHIM_DS_KEY      固定配置库:locked 档注入并隐藏参数；其他档作模型未指定时的缺省值
const DS_KEYS = (process.env.SHIM_DS_KEYS || '').split(',').map((s) => s.trim()).filter(Boolean);
const DS_KEY_LOCKED = process.env.SHIM_DS_KEY || null;
// work_env 切换持久化：环境是"轮流用"的（本月 A 下月 B），切换一次落盘，
// 重启沿用上次的环境，不必改 SHIM_WORK_ENV_DEFAULT。SHIM_STATE_FILE 可换路径。
const STATE_FILE = process.env.SHIM_STATE_FILE
  || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.work-env.json');
let sessionWorkEnv = null; // work_env 工具的会话级切换（单用户演示足够）
try {
  const st = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  if (st && st.env && (!WORK_ENVS.length || WORK_ENVS.includes(st.env))) sessionWorkEnv = st.env;
} catch { /* 无状态文件/损坏 → 走默认 */ }

// 表范围持久化：table_scope 改名单→落盘，重启沿用（与 .work-env.json 同款机制）
const SCOPE_FILE = process.env.SHIM_TABLE_SCOPE_FILE
  || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.table-scope.json');
const setScope = (list) => {
  TABLE_SCOPE = list;
  scopeSet = new Set(list.map((t) => String(t).toLowerCase()));
};
try {
  const sc = JSON.parse(fs.readFileSync(SCOPE_FILE, 'utf8'));
  if (sc && Array.isArray(sc.tables)) setScope(sc.tables.map((s) => String(s).trim()).filter(Boolean));
} catch { /* 无文件/损坏 → 走环境变量 */ }

const workCtxSchema = () => {
  if (WORK_ENV_MODE === 'locked') return {}; // 完全不暴露
  if (WORK_ENV_MODE === 'free') {
    return {
      workVer: str('环境路由标签：版本（可选）'),
      workEnv: str('测试环境路由标签（可选，缺省走部署默认）'),
      workPart: str('环境路由标签：分区（可选）'),
      datasourceKey: str('目标配置库/数据源标识（可选——meta_table_lookup 结果里的 datasource_key 直接抄；缺省按 SQL 库名前缀自动解析或走环境默认库）'),
    };
  }
  // defaulted：暴露 workEnv+datasourceKey，白名单有值时收窄为枚举（模型选不出幻觉值）
  return {
    workEnv: WORK_ENVS.length
      ? { type: 'string', enum: WORK_ENVS,
          description: `目标测试环境（可选，仅可取 ${WORK_ENVS.join('/')}；缺省走 ${WORK_ENV_DEFAULT || '部署默认'}）` }
      : str('目标测试环境（可选，缺省走部署默认）'),
    datasourceKey: DS_KEYS.length
      ? { type: 'string', enum: DS_KEYS,
          description: `目标配置库/数据源标识（可选，仅可取 ${DS_KEYS.join('/')}；缺省自动解析或走环境默认库）` }
      : str('目标配置库/数据源标识（可选——meta_table_lookup 结果里的 datasource_key 直接抄；缺省自动解析或走环境默认库）'),
  };
};
const workCtxBody = (a) => {
  if (WORK_ENV_MODE === 'locked') {
    return { workVer: WORK_VER, workEnv: WORK_ENV_DEFAULT, workPart: WORK_PART, datasourceKey: DS_KEY_LOCKED };
  }
  if (WORK_ENV_MODE !== 'free' && a.workEnv && WORK_ENVS.length && !WORK_ENVS.includes(a.workEnv)) {
    throw new Error(`测试环境 ${a.workEnv} 不在白名单，可选: ${WORK_ENVS.join(', ')}`);
  }
  if (WORK_ENV_MODE !== 'free' && a.datasourceKey && DS_KEYS.length && !DS_KEYS.includes(a.datasourceKey)) {
    throw new Error(`配置库 ${a.datasourceKey} 不在白名单，可选: ${DS_KEYS.join(', ')}`);
  }
  const modelEnv = a.workEnv;
  return {
    workVer: WORK_VER ?? a.workVer,
    workEnv: (WORK_ENV_MODE === 'free' ? a.workEnv : modelEnv) ?? sessionWorkEnv ?? WORK_ENV_DEFAULT,
    workPart: WORK_PART ?? a.workPart,
    datasourceKey: a.datasourceKey ?? DS_KEY_LOCKED,
  };
};

// MCP 侧上下文闸：8081/8085 层只限行数(1000/50)，但行宽不限——
// 宽 JSON 列/长文本行照样撑爆模型上下文，且每条结果都留在会话历史里累积。
// 这里按【行数 + 响应字节 + 单元格宽度】三重收敛：
const ROW_LIMIT = parseInt(process.env.SHIM_ROW_LIMIT || '50', 10);
const RESULT_MAX_CHARS = parseInt(process.env.SHIM_RESULT_MAX_CHARS || '12000', 10);
const CELL_MAX_CHARS = parseInt(process.env.SHIM_CELL_MAX_CHARS || '200', 10);

/** 单元格瘦身：超长字符串截断 + 大对象压平摘要 */
const slimCell = (v) => {
  if (typeof v === 'string' && v.length > CELL_MAX_CHARS) {
    return v.slice(0, CELL_MAX_CHARS) + `…(+${v.length - CELL_MAX_CHARS}字符被截)`;
  }
  return v;
};
const slimRow = (row) => {
  const o = {};
  for (const k of Object.keys(row)) o[k] = slimCell(row[k]);
  return o;
};

/** POST /api/v1/sql/{op}：回包按行数→单元格→字节预算逐级收敛，附收窄引导 */
const sqlPost = async (op, body) => {
  if (process.env.SHIM_DEBUG_SQL) console.error('[sqlPost]', JSON.stringify(body));
  const r = await callJson(`${BASE.dbprog}/api/v1/sql/${op}`, { method: 'POST', body });
  const errMsg = r.json && (r.json.error && (r.json.error.message || r.json.error));
  if (typeof errMsg === 'string' && /doesn't exist|Unknown table|does not exist/i.test(errMsg)) {
    r.json = { ...r.json,
      hint: '表在默认库不存在——先 meta_table_lookup 看目录的 schema_name/datasource_key，' +
        '再用「库名.表名」限定（如 businessserv.NASE_CH_NTHCHSUB）；别猜库名' };
    r.text = JSON.stringify(r.json);
    return r;
  }
  const rows = r.json && r.json.rows;
  if (!Array.isArray(rows)) return r;

  const total = rows.length;
  let kept = rows.slice(0, ROW_LIMIT).map(slimRow);
  const flags = {};
  if (total > kept.length) { flags.truncated = true; flags.totalRowsBeforeCap = total; }
  if (r.json.truncated) { flags.truncated = true; flags.totalReturned = r.json.totalReturned ?? total; }

  // 字节预算：序列化超 MAX 就对半砍行，直到放得下（保底 1 行也要报）
  while (kept.length > 1 && JSON.stringify({ ...r.json, rows: kept }).length > RESULT_MAX_CHARS) {
    kept = kept.slice(0, Math.max(1, Math.floor(kept.length / 2)));
    flags.truncated = true;
  }
  if (flags.truncated) {
    flags.hint = `已收敛到 ${kept.length} 行(原 ${flags.totalReturned ?? total} 行内取 ${ROW_LIMIT} 内)` +
      `——统计类问题请用 COUNT/GROUP BY；看明细请 WHERE 收窄或 LIMIT 分页，别拉全量`;
  }
  r.json = { ...r.json, rows: kept, ...flags };
  r.text = JSON.stringify(r.json);
  return r;
};

// ---------------------------------------------------------------- 工具表

/** 只读/不触库工具：始终注册 */
const READ_TOOLS = [
  {
    name: 'work_env',
    description:
      '查看/切换当前测试环境路由标签（workEnv）。不带参数=查看当前测试环境与可选列表；' +
      '带 env=切换——之后所有执行类调用（sql/script/nl_api）默认走该测试环境，直到再切换或重启。' +
      '用户说"在某测试环境跑/切换测试环境"时用本工具；单次调用想临时指定就用各工具自带 workEnv 参数。',
    inputSchema: obj('参数', {
      properties: {
        env: WORK_ENVS.length
          ? { type: 'string', enum: WORK_ENVS, description: `切换到该测试环境（仅可取 ${WORK_ENVS.join('/')}）` }
          : str('切换到该测试环境'),
      },
    }),
    handler: (a) => {
      if (a.env) {
        if (WORK_ENV_MODE === 'locked') {
          return {
            status: 200, text: '',
            json: { success: false, code: 'ENV_LOCKED',
                    message: `locked 模式测试环境固定为 ${WORK_ENV_DEFAULT}，不可切换；要换改部署配置 SHIM_WORK_ENV_DEFAULT` },
          };
        }
        if (WORK_ENVS.length && !WORK_ENVS.includes(a.env)) {
          return {
            status: 200, text: '',
            json: { success: false, code: 'INVALID_ARGS',
                    message: `测试环境 ${a.env} 不在白名单，可选: ${WORK_ENVS.join(', ') || '(未配置 SHIM_WORK_ENVS)'}` },
          };
        }
        sessionWorkEnv = a.env;
        try {
          fs.writeFileSync(STATE_FILE, JSON.stringify({ env: a.env, at: new Date().toISOString() }));
        } catch { /* 落盘失败不阻断切换，重启即回默认 */ }
      }
      const locked = WORK_ENV_MODE === 'locked';
      return {
        status: 200, text: '',
        json: {
          success: true,
          current: locked ? WORK_ENV_DEFAULT : (sessionWorkEnv ?? WORK_ENV_DEFAULT),
          default: WORK_ENV_DEFAULT,
          sessionOverride: locked ? null : sessionWorkEnv,
          persisted: !locked && !!sessionWorkEnv,
          note: locked ? 'locked 模式测试环境固定为部署默认，切换不生效' : undefined,
          allowed: WORK_ENVS,
          allowedDatasources: DS_KEYS,
          mode: WORK_ENV_MODE,
        },
      };
    },
  },
  {
    name: 'table_scope',
    description:
      '查看/修改本环境【开放/白名单/可见】的演示表名单。不带参数=查看当前名单；' +
      '带 tables=逗号分隔物理表名 改写名单并落盘持久化（重启沿用）；tables 传空串=不限（全部表可见，慎用）。' +
      '用户问"开放哪些表/哪些表能用/表范围/表白名单/演示表有哪些"一律用本工具——' +
      '别用 schema_tables（那是业务库真实表清单，两码事）。只改可见范围，不动后端数据。',
    inputSchema: obj('参数', {
      properties: {
        tables: str('逗号分隔物理表名，如 "NASE_CH_NTHCHSUB,biz_order"；空串=清除限制；缺省=仅查看'),
      },
    }),
    handler: (a) => {
      if (a.tables !== undefined && a.tables !== null) {
        setScope(String(a.tables).split(',').map((s) => s.trim()).filter(Boolean));
        try {
          fs.writeFileSync(SCOPE_FILE, JSON.stringify({ tables: TABLE_SCOPE, at: new Date().toISOString() }));
        } catch { /* 落盘失败不阻断，重启即回环境变量 */ }
      }
      return {
        status: 200, text: '',
        json: {
          success: true,
          tables: TABLE_SCOPE,
          restricted: scopeSet.size > 0,
          persistedFile: SCOPE_FILE,
          note: scopeSet.size
            ? `当前开放 ${TABLE_SCOPE.length} 张表，名单外表一律按"不在演示范围"拒绝`
            : '不限（所有表可见）',
        },
      };
    },
  },
  {
    name: 'schema_tables',
    description:
      '列出【业务库】里真实存在的表（需要测试环境通道，非元数据）。' +
      '问"开放哪些表/白名单/演示范围/哪些表能用"请改用 table_scope——本工具列的是库里实际的表。' +
      '后端 8081 GET /api/v1/schema/tables。',
    inputSchema: obj('参数', {
      properties: {
        schema: str('库名，缺省为后端默认（bizsim_db）'),
        ...workCtxSchema(),
      },
    }),
    handler: async (a) => scopeFilterRows(await callJson(`${BASE.dbprog}/api/v1/schema/tables?${qs({ schema: a.schema, ...workCtxBody(a) })}`)),
  },
  {
    name: 'schema_columns',
    description:
      '列某张表的列元信息（列名/类型/可空/键=PRI/注释）——查表字段、主键、字段类型用它。' +
      'table 直接填用户说的词：物理表名/中文名/注释词都行，schema/datasourceKey 都不用提前知道——' +
      '服务端按元数据自动解析成 (数据源,库,表) 三元组；多候选会列出让你照抄重传。' +
      '后端 8081 GET /api/v1/schema/columns。',
    inputSchema: obj('参数', {
      properties: {
        table: str('表名（必填）：物理名/中文名/注释词均可，拿不准先 meta_table_search'),
        schema: str('库名提示（可空——同名表多源时收窄用；缺省自动解析）'),
        ...workCtxSchema(),
      },
      required: ['table'],
    }),
    handler: async (a) => {
      if (!a.table) return invalidArgs('table 必填：先 meta_table_search 拿候选表名');
      const t = await resolveTableTriple({ name: a.table, schema: a.schema, ds: a.datasourceKey });
      if (t.error) {
        // 元数据没登记但模型显式给了 schema+table → 按原样直查(未登记物理表兜底)
        if (a.schema) {
          return callJson(`${BASE.dbprog}/api/v1/schema/columns?${qs({ schema: a.schema, table: a.table, ...workCtxBody(a) })}`);
        }
        return t.error;
      }
      return callJson(`${BASE.dbprog}/api/v1/schema/columns?${qs({
        schema: t.schema, table: t.table, ...workCtxBody({ ...a, datasourceKey: t.ds }) })}`);
    },
  },
  {
    name: 'schema_foreign_keys',
    description:
      '列某表（或整库）的外键关系。给 table 时同 schema_columns 支持名称自动解析；' +
      '不给 table 列整库外键时 schema 必填。后端 8081 GET /api/v1/schema/foreign-keys。',
    inputSchema: obj('参数', {
      properties: {
        table: str('表名（可空）：物理名/中文名/注释词均可，自动解析三元组'),
        schema: str('库名（table 缺省时必填；有 table 时作为收窄提示可空）'),
        ...workCtxSchema(),
      },
    }),
    handler: async (a) => {
      if (a.table) {
        const t = await resolveTableTriple({ name: a.table, schema: a.schema, ds: a.datasourceKey });
        if (t.error) {
          if (a.schema) {
            return callJson(`${BASE.dbprog}/api/v1/schema/foreign-keys?${qs({ schema: a.schema, table: a.table, ...workCtxBody(a) })}`);
          }
          return t.error;
        }
        return callJson(`${BASE.dbprog}/api/v1/schema/foreign-keys?${qs({
          schema: t.schema, table: t.table, ...workCtxBody({ ...a, datasourceKey: t.ds }) })}`);
      }
      if (!a.schema) return invalidArgs('不给 table 列整库外键时 schema 必填');
      return callJson(`${BASE.dbprog}/api/v1/schema/foreign-keys?${qs({ schema: a.schema, ...workCtxBody(a) })}`);
    },
  },
  {
    name: 'semantic_table',
    description:
      '取一张表的语义元数据（字段语义名/语义类型/枚举映射/注释），问"某表有哪些字段"用它。' +
      'tableName 直接填用户说的词：物理名/中文名/注释词均可——服务端先按三列精确匹配，' +
      '不中自动 %词% 模糊兜底（唯一候选自动接管，多候选报错列出，照抄 table_name 重传）。' +
      'datasourceKey/schemaName 可留空自动解析。后端 8080 GET /api/semantic/table。',
    inputSchema: obj('参数', {
      properties: {
        schemaName: str('库名（可空——缺省自动解析）'),
        tableName: str('表名（必填）：物理名/中文名/注释词都行，拿不准先 meta_table_lookup(fuzzy=true)'),
        datasourceKey: str('数据源标识（可空——缺省自动解析；多登记键时按 meta_table_lookup 结果指定）'),
        format: { ...str('渲染格式：json|yaml|compact|text，缺省 json'), enum: ['json', 'yaml', 'compact', 'text'] },
      },
      required: ['tableName'],
    }),
    handler: async (a) => {
      if (!a.tableName) return invalidArgs('tableName 必填：先 meta_table_lookup 拿目录选表');
      let ds = a.datasourceKey; let schema = a.schemaName; let tname = a.tableName;
      if (!ds || !schema) {
        const fmt = (k) => `${k.datasource_key}/${k.schema_name}/${k.table_name}`;
        const pick = (rows) => rows.filter((k) =>
          (!ds || k.datasource_key === ds) && (!schema || k.schema_name === schema));
        const r = await resolveTable(a.tableName);
        const keys = pick(r.keys);
        if (keys.length === 1) {
          ds = ds || keys[0].datasource_key; schema = schema || keys[0].schema_name;
          tname = keys[0].table_name;
        } else if (keys.length > 1) {
          return invalidArgs(`"${a.tableName}" 命中 ${new Set(keys.map((k) => k.table_name)).size} 张表/` +
            `${keys.length} 个登记键: ` + keys.map(fmt).join(', ') +
            '——按候选指定 datasourceKey/schemaName/tableName 重试');
        } else if (r.keys.length) {
          return invalidArgs(`"${a.tableName}" 在指定 datasourceKey/schemaName 下无登记，实际登记键: ` +
            r.keys.map(fmt).join(', ') + '——照抄候选键重试');
        } else if (r.onlyOutOfScope) {
          return scopeReject(a.tableName);
        } else if (pick(r.candidates).length) {
          return invalidArgs(`"${a.tableName}" 未精确登记${scopeText()}，模糊命中候选: ` +
            pick(r.candidates).map(fmt).join(', ') + '——照抄候选 table_name 重试');
        } else {
          return invalidArgs(`表 ${a.tableName} 未在元数据登记${scopeText()}——先 meta_table_lookup 看目录`);
        }
      }
      if (!inScope(tname)) return scopeReject(tname);
      return callJson(
        `${BASE.meta}/api/semantic/table?${qs({
          datasourceKey: ds,
          schemaName: schema,
          tableName: tname,
          format: a.format ?? 'json',
        })}`,
      );
    },
  },
  {
    name: 'meta_api_lookup',
    description:
      '接口目录：列出登记的接口及其【中文名(api_comment)+注册键+路径】。' +
      '用户用中文/口语说某个接口时先调本工具——对照 api_comment 由你选出目标接口，' +
      '同一行已带 datasource_key/api_group/api_version，直接抄去调 semantic_api/nl_api（键不用猜）。' +
      '不传 apiName 返回全部目录。走 SQL 审计通道（同 sql_query）。',
    inputSchema: obj('参数', {
      properties: {
        apiName: str('接口名过滤（可空），如 ACSCorpSettleAccCharge.accCharge；用户口语/中文请留空看全目录'),
        fuzzy: { ...str('模糊匹配：true 时按 %apiName% 同时匹配 api_name/api_path/api_comment（中文描述）'), enum: ['true', 'false'] },
      },
    }),
    handler: (a) => {
      const fuzzy = String(a.fuzzy) === 'true';
      const sql = 'SELECT datasource_key, api_group, api_name, api_version, http_method, api_path, api_comment '
        + 'FROM meta_db.seas_meta_api '
        + (a.apiName
          ? (fuzzy
            ? 'WHERE (api_name LIKE :t OR api_path LIKE :t OR api_comment LIKE :t) '
            : 'WHERE api_name = :t ')
          : '')
        + 'ORDER BY datasource_key, api_group, api_name';
      const t = fuzzy ? `%${a.apiName}%` : a.apiName;
      return sqlPost('query', { sql, params: a.apiName ? { t } : {} });
    },
  },
  {
    name: 'semantic_api',
    description:
      '取一个接口的语义元数据（请求/响应字段的语义名/类型/约束，断言字段路径也在这查）。' +
      '调业务接口前先看这个。apiName 是登记的接口名——用户说中文/口语时先 meta_api_lookup() 对照中文名选接口。' +
      'datasourceKey/apiGroup/apiVersion 可留空：服务端按 apiName 反查注册信息（多套登记才需指定）。' +
      '后端 8080 GET /api/semantic/api/render。',
    inputSchema: obj('参数', {
      properties: {
        apiName: str('接口名（必填），如 ACSCorpSettleAccCharge.accCharge'),
        datasourceKey: str('数据源标识（可空——缺省自动解析；多登记时按 meta_api_lookup 指定）'),
        apiGroup: str('接口分组（可空——缺省自动解析）'),
        apiVersion: str('版本（可空——缺省自动解析）'),
        messageType: { ...str('消息侧：REQUEST|RESPONSE，缺省 RESPONSE'), enum: ['REQUEST', 'RESPONSE'] },
        format: { ...str('渲染格式：json|text|yaml，缺省 json'), enum: ['json', 'text', 'yaml'] },
      },
      required: ['apiName'],
    }),
    handler: async (a) => {
      const r = await resolveApiOrError(a);
      if (r.error) return invalidArgs(r.error);
      return callJson(
        `${BASE.meta}/api/semantic/api/render?${qs({
          datasourceKey: r.datasourceKey,
          apiGroup: r.apiGroup,
          apiName: r.apiName,
          apiVersion: r.apiVersion,
          messageType: r.messageType,
          format: r.format ?? 'json',
        })}`,
      );
    },
  },
  {
    name: 'biz_rule_lookup',
    description:
      '查业务规则知识（8080 seas_business_field_link）：错误码→根因字段/接口字段+修复建议，' +
      '字段→字段业务关联等。nl_api/script_run 报 returnCode/错误码时先按错误码 key（如 ORDER_NOT_FOUND）' +
      '或数字码（如 3001）查本工具，拿到"改哪张表哪个字段/改哪个报文格"再动手——有的放矢。' +
      'keyword 对 source_identifier/target_identifier/description 三列模糊匹配，接口名/表名也能查。' +
      '后端 8080 GET /api/semantic/relation/business/list。',
    inputSchema: obj('参数', {
      properties: {
        datasourceKey: str('数据源标识（可空——不给则全库搜规则，知道键再收窄）'),
        keyword: str('关键词（必填）：错误码key如 ORDER_NOT_FOUND、数字码如 4102、接口名、表名'),
        status: { ...str('规则状态'), enum: ['CANDIDATE', 'CONFIRMED', 'REJECTED'] },
        sourceType: str('来源类型过滤（可空），如 MANUAL'),
      },
      required: ['keyword'],
    }),
    handler: (a) => {
      if (!a.datasourceKey) {
        // 无键：SQL 通道全库搜（同 meta_*_lookup 通道），keyword 模糊三列
        const sql = 'SELECT datasource_key, source_identifier AS sourceIdentifier, target_identifier AS targetIdentifier, '
          + 'link_type AS linkType, expression, description, tags, status, confidence, source_type AS sourceType '
          + 'FROM meta_db.seas_business_field_link '
          + 'WHERE (source_identifier LIKE :k OR target_identifier LIKE :k OR description LIKE :k) '
          + (a.status ? 'AND status = :s ' : "AND status = 'CONFIRMED' ")
          + 'ORDER BY datasource_key, source_identifier LIMIT 50';
        return sqlPost('query', { sql, params: { k: `%${a.keyword}%`, s: a.status } });
      }
      return callJson(
        `${BASE.meta}/api/semantic/relation/business/list?${qs({
          datasourceKey: a.datasourceKey,
          keyword: a.keyword,
          status: a.status,
          sourceType: a.sourceType,
        })}`,
      );
    },
  },
  {
    name: 'sql_query',
    description:
      '执行只读 SELECT（审计层强制：非 SELECT/多语句/系统表一律拒绝）。' +
      '命名参数用 :name 占位 + params 对象。' +
      '⚠️ 上下文预算：返回有行数+字节双重截断（truncated 标记+hint）——' +
      '统计类问题直接用 COUNT/GROUP BY 别拉明细；明细先 COUNT(*) 估规模再 WHERE/LIMIT 分页；' +
      '列宽按需 SELECT 具体列，避免 SELECT * 拖入长文本/JSON 列。' +
      '后端 SQL 通道（SEM_DBPROG_URL：默认 8081，生产指 8085 delegate 路由）。',
    inputSchema: obj('参数', {
      properties: {
        sql: str('单条 SELECT，命名参数形如 :id'),
        params: obj('命名参数值，如 {"id": 1001}'),
        ...workCtxSchema(),
      },
      required: ['sql'],
    }),
    handler: (a) =>
      sqlPost('query', { sql: a.sql, params: a.params ?? {}, ...workCtxBody(a) }),
  },
  {
    name: 'meta_table_lookup',
    description:
      '表目录：列出登记表里的表及其【中文名+用途+登记键+field_count 字段数】——' +
      '问"某表有几个字段"看 field_count 即可。用户用中文/口语说某张表或拿不准表名时先调本工具：' +
      '传 tableName 精确过滤，加 fuzzy=true 按 %词% 同时匹配 物理表名/中文名(tbTitle)/表注释；' +
      '对照 tableTitle/tableComment 选出目标表，同行已带 datasource_key/schema_name 直接抄去调 semantic_table。' +
      '不传 tableName 返回范围内全部目录（演示环境通常只有几张表）。走 SQL 审计通道（同 sql_query）。',
    inputSchema: obj('参数', {
      properties: {
        tableName: str('表名过滤（可空）：精确名直接传；中文/口语词请加 fuzzy=true；完全不传看全目录'),
        fuzzy: { ...str('模糊匹配：true 时按 %词% 同时匹配 物理表名/中文名/表注释'), enum: ['true', 'false'] },
      },
    }),
    handler: (a) => {
      const fuzzy = String(a.fuzzy) === 'true';
      const scopeSql = scopeSet.size
        ? ` AND f.table_name IN (${TABLE_SCOPE.map((t) => `'${t.replace(/'/g, "''")}'`).join(',')})` : '';
      const where = a.tableName
        ? `WHERE ${fuzzy
            ? '(f.table_name LIKE :t OR t.tbTitle LIKE :t OR f.table_comment LIKE :t)'
            : 'f.table_name = :t'}${scopeSql} `
        : (scopeSql ? `WHERE 1=1${scopeSql} ` : '');
      const sql = 'SELECT f.datasource_key, f.schema_name, f.table_name, '
        + 't.tbTitle AS tableTitle, MAX(f.table_comment) AS tableComment, COUNT(*) AS field_count '
        + 'FROM meta_db.seas_meta_field f '
        + 'LEFT JOIN meta_db.seas_tb_info t ON t.tbName = f.table_name COLLATE utf8mb4_unicode_ci '
        + where
        + 'GROUP BY f.datasource_key, f.schema_name, f.table_name, t.tbTitle '
        + 'ORDER BY f.datasource_key, f.schema_name, f.table_name';
      const t = fuzzy ? `%${a.tableName}%` : a.tableName;
      return sqlPost('query', { sql, params: a.tableName ? { t } : {} });
    },
  },
  {
    name: 'script_lookup',
    description:
      '按文件名片段找测试脚本，返回可用 scriptRef（活句柄直用，失效按 file_uri 重解析）。' +
      '后端 8085 GET /api/v1/test-agent/scripts/lookup。',
    inputSchema: obj('参数', {
      properties: { name: str('文件名片段（必填），如 支付链路冒烟') },
      required: ['name'],
    }),
    handler: (a) =>
      callJson(`${BASE.agent}/api/v1/test-agent/scripts/lookup?${qs({ name: a.name })}`),
  },
  {
    name: 'script_run_result',
    description:
      '拉一次脚本运行的分级结果（L0/L1/L2 证据，含 failures: blockId/coord/expected/actual）。' +
      '后端 8085 GET /api/v1/test-agent/script-runs/{runId}/result。',
    inputSchema: obj('参数', {
      properties: {
        runId: str('运行 id（必填）'),
        level: { ...str('证据级别'), enum: ['L0', 'L1', 'L2'] },
        ...workCtxSchema(),
      },
      required: ['runId'],
    }),
    handler: (a) =>
      callJson(
        `${BASE.agent}/api/v1/test-agent/script-runs/${encodeURIComponent(a.runId)}/result?${qs({
          level: a.level ?? 'L1',
          workVer: a.workVer, workEnv: a.workEnv, workPart: a.workPart,
          datasourceKey: a.datasourceKey,
        })}`,
      ),
  },
  {
    name: 'script_read',
    description:
      '按块读脚本内容：取某个块的语义行（rows 已投影为 {field,type,required,op,value}）。' +
      '取报文就传 REQUEST 块的 blockId——行里 field=JSON路径/value=字面量，即真实报文格；' +
      '要直接喂给 nl_api 不必自己拼 JSON，给 nl_api 传 scriptRef+blockId 即可自动重建底座。' +
      'blockId 从 script_lookup/parse 结果或 heal 证据里拿。后端 8085 POST /api/v1/test-agent/scripts/read。',
    inputSchema: obj('参数', {
      properties: {
        scriptRef: str('脚本句柄（必填），如 ref://script/<id>'),
        blockId: str('块ID（必填）；取接口报文传 REQUEST 块的 id'),
        rows: str('行窗口，如 "5-30"；缺省整块'),
        fields: arr(str('字段名'), '只看这些字段名'),
        offset: num('分页偏移'),
        limit: num('分页大小'),
      },
      required: ['scriptRef', 'blockId'],
    }),
    handler: (a) =>
      callJson(`${BASE.agent}/api/v1/test-agent/scripts/read`, {
        method: 'POST',
        body: {
          scriptRef: a.scriptRef,
          blockId: a.blockId,
          rows: a.rows,
          fields: a.fields,
          offset: a.offset,
          limit: a.limit,
        },
      }),
  },
  {
    name: 'apigen_context',
    description:
      '取接口的生成上下文：接口定义 + 请求字段约束 + 基础报文模板 basePayload——' +
      '"取哪个接口的报文"用这个。注意模板是元数据占位，可信度不如脚本取经' +
      '（真实报文用 script_read 取 REQUEST 块，或直接给 nl_api 传 scriptRef+blockId）。' +
      '可传 basePayload 让服务端在其上归一。datasourceKey/apiGroup/apiVersion 可留空：服务端按 apiName 自动解析。' +
      '后端 8085 POST /api/semantic/apigen/context。',
    inputSchema: obj('参数', {
      properties: {
        apiName: str('接口名（必填），如 ACSCorpSettleAccCharge.accCharge'),
        datasourceKey: str('数据源标识（可空——缺省自动解析）'),
        apiGroup: str('接口分组（可空——缺省自动解析）'),
        apiVersion: str('版本（可空——缺省自动解析）'),
        basePayload: obj('基础报文（可选）'),
      },
      required: ['apiName'],
    }),
    handler: async (a) => {
      const r = await resolveApiOrError(a);
      if (r.error) return invalidArgs(r.error);
      return callJson(`${BASE.agent}/api/semantic/apigen/context`, {
        method: 'POST',
        timeoutMs: LONG_TIMEOUT_MS,
        body: {
          datasourceKey: r.datasourceKey,
          apiGroup: r.apiGroup,
          apiName: r.apiName,
          apiVersion: r.apiVersion,
          basePayload: r.basePayload,
        },
      });
    },
  },
  {
    name: 'sqlgen_generate',
    description:
      '自然语言→SQL，只生成不执行（内部调模型，耗时较长）。' +
      '返回 {table, action, sql, params, reason, sqlSource:"llm"}。后端 8085 POST /api/semantic/sqlgen/generate。',
    inputSchema: obj('参数', {
      properties: {
        instruction: str('自然语言指令（必填），如"查 status=1 的订单"'),
        schemaName: str('库名，缺省 test_data_meta'),
        tableName: str('表名；留空由模型选表'),
        datasourceKey: str('数据源标识'),
        fixedAction: { ...str('固定动作'), enum: ['insert', 'batch-insert', 'query', 'update', 'delete'] },
        errorContext: obj('上轮失败反馈，用于重试纠偏'),
      },
      required: ['instruction'],
    }),
    handler: (a) =>
      callJson(`${BASE.agent}/api/semantic/sqlgen/generate`, {
        method: 'POST',
        timeoutMs: LONG_TIMEOUT_MS,
        body: {
          schemaName: a.schemaName,
          tableName: a.tableName,
          datasourceKey: a.datasourceKey,
          instruction: a.instruction,
          fixedAction: a.fixedAction,
          errorContext: a.errorContext,
        },
      }),
  },
  {
    name: 'nl_api',
    description:
      '自然语言→生成并端到端调用业务接口（8085 apigen 编排：模型选接口+生成报文，' +
      '经 ApiTransport 上送+断言，失败自动补丁重试）。接口语义先查 semantic_api；' +
      '业务回包带 returnCode/错误码时（说明报文已真实上送），先 biz_rule_lookup(keyword=错误码) ' +
      '查根因规则（哪张表哪个字段/哪个报文格导致），按规则 description 修数据或报文后再调，不要盲重试。' +
      '错误码区分：PATCH_LOOP_EXHAUSTED/REQUIRED_MISSING/INVALID_ARGS 是生成层错误（改底座），' +
      '数字码 1001/2001/3001 等才是业务回包码（查 biz_rule_lookup）。' +
      '报文底座按可信度排序：脚本取（scriptRef+blockId 传本工具自动重建）> basePayload 直传 > 服务端模板——' +
      '有跑通过的脚本块优先用 scriptRef 取经，比元数据模板靠谱。' +
      '重要：必填的数组/嵌套字段（如 items[]）只能由 basePayload/scriptRef 底座提供，' +
      '补丁语言写不出数组路径——报 PATCH_LOOP_EXHAUSTED 或 REQUIRED_MISSING 时，' +
      '说明底座缺必填字段，补齐 basePayload 或换 scriptRef 再调，不要原样重试。' +
      '请求头由接口登记的 headers 模板决定（键名登记死，只从报文字段取值绑定），' +
      '调用方/本工具不支持自定义或追加任意请求头——收到加头诉求时说明做不到，不要绕道尝试。' +
      '传输协议由服务端 ApiTransport 决定（HTTP 默认，生产 RPC 由后端 @Primary 接管），' +
      '本工具与脚本 HTTP 块同一通道语义——shim 不直连业务系统。' +
      'dryRun=true 只生成不调用。后端 8085 POST /api/nl/api/execute。',
    inputSchema: obj('参数', {
      properties: {
        instruction: str('自然语言指令（必填），如"给 ORD-1 支付 300 元，幂等键 IDEM-1"'),
        apiName: str('接口名；留空由模型选接口'),
        apiGroup: str('接口分组，可空'),
        apiVersion: str('版本，缺省 v1'),
        datasourceKey: str('数据源标识（可空——apiName 给了就自动解析登记键；都不给走服务端默认）'),
        scriptRef: str('脚本句柄（可选）；配上 blockId 从脚本 REQUEST 块取经报文做底座'),
        blockId: str('脚本内 REQUEST 块ID（scriptRef 给了就必填；漏传会报 INPUT_INVALID 并列出可选块键，据之重试）'),
        basePayload: obj('基础报文（可选）；显式传入优先于 scriptRef 取经'),
        assertions: arr(obj('断言 {op,field,expected,message}'),
          '请求级断言数组（可选，覆盖接口登记断言），如 [{"op":"EQ","field":"returnCode","expected":"2001"}]；expected 按字符串比对'),
        dryRun: { ...str('true=只生成报文不上送'), enum: ['true', 'false'] },
        ...workCtxSchema(),
      },
      required: ['instruction'],
    }),
    handler: async (a) => {
      let basePayload = a.basePayload;
      if (basePayload === undefined && a.scriptRef) {
        const read = await callJson(`${BASE.agent}/api/v1/test-agent/scripts/read`, {
          method: 'POST',
          body: { scriptRef: a.scriptRef, blockId: a.blockId },
        });
        const d = read.json && read.json.data;
        if (!read.json || read.json.success === false || !d) {
          return {
            status: read.status, text: read.text,
            json: { success: false, code: (read.json && read.json.code) || 'SCRIPT_READ_FAIL',
                    message: 'scriptRef 取经失败: ' + ((read.json && read.json.message) || read.text || read.status) },
          };
        }
        // blockId 缺省时在返回块上校验 kind——非 REQUEST 块直接拒（模型该传准块）
        const kind = String(d.kind || '').toUpperCase();
        if (a.blockId && !kind.includes('REQUEST')) {
          return {
            status: 200, text: '',
            json: { success: false, code: 'INVALID_ARGS',
                    message: `blockId=${a.blockId} 不是 REQUEST 块(kind=${d.kind})，取报文需 REQUEST 块` },
          };
        }
        basePayload = payloadFromScriptRows(d.rows);
      }
      let key = { datasourceKey: a.datasourceKey, apiGroup: a.apiGroup, apiVersion: a.apiVersion };
      if (a.apiName && (!a.datasourceKey || !a.apiVersion)) {
        const r = await resolveApiOrError({ ...key, apiName: a.apiName });
        if (r.error) return invalidArgs(r.error);
        key = { datasourceKey: r.datasourceKey, apiGroup: r.apiGroup, apiVersion: r.apiVersion };
      }
      return callJson(`${BASE.agent}/api/nl/api/execute`, {
        method: 'POST',
        timeoutMs: LONG_TIMEOUT_MS,
        body: {
          // workCtxBody 先铺（其 datasourceKey 是路由标签），已解析的登记键后写——
          // apiName 自动解析出的 datasourceKey 必须优先于模型裸传值，不得被覆盖丢失
          ...workCtxBody(a),
          datasourceKey: key.datasourceKey,
          apiGroup: key.apiGroup,
          apiName: a.apiName,
          apiVersion: key.apiVersion,
          instruction: a.instruction,
          basePayload,
          assertions: a.assertions,
          dryRun: a.dryRun === 'true' || a.dryRun === true,
        },
      });
    },
  },
  {
    name: 'semantic_compile_query',
    description:
      '把语义查询模型编译成 SQL+params，不触库。用来在执行前核对生成物。' +
      '后端 8083 POST /api/runtime/data/v2/compile/query。',
    inputSchema: obj('参数', {
      properties: {
        model: str('语义模型名=表名（必填）'),
        select: arr(str('语义字段名'), '要查的语义字段'),
        where: obj('条件树 {type:"GROUP"|"PREDICATE", operator, conditions|field,operator,value}'),
        orderBy: arr(obj('{field, ascending}'), '排序'),
        limit: num('行数上限'),
        resultShape: { ...str('ENTITY|PROJECTION|AGGREGATE'), enum: ['ENTITY', 'PROJECTION', 'AGGREGATE'] },
      },
      required: ['model'],
    }),
    handler: (a) =>
      callJson(`${BASE.runtime}/api/runtime/data/v2/compile/query`, { method: 'POST', body: a }),
  },
  {
    name: 'semantic_compile_mutate',
    description:
      '把语义变更（INSERT/UPDATE/DELETE）编译成语句列表，不触库。' +
      '后端 8083 POST /api/runtime/data/v2/compile/mutate。',
    inputSchema: obj('参数', {
      properties: {
        action: { ...str('INSERT|UPDATE|DELETE'), enum: ['INSERT', 'UPDATE', 'DELETE'] },
        model: str('语义模型名=表名（必填）'),
        rows: arr(obj('语义字段→值'), 'INSERT 用行集'),
        instanceIds: arr(str('实例 id'), 'UPDATE/DELETE 用'),
        updates: arr(obj('{instanceId, set}'), '按实例的更新集'),
      },
      required: ['action', 'model'],
    }),
    handler: (a) =>
      callJson(`${BASE.runtime}/api/runtime/data/v2/compile/mutate`, { method: 'POST', body: a }),
  },
  {
    name: 'semantic_query',
    description:
      '按语义模型执行查询（SELECT 路径，真实读库）。' +
      '注意：where 条件树经 HTTP 反序列化有已知缺陷，复杂过滤建议改用 sql_query。' +
      '后端 8083 POST /api/runtime/data/v2/query。',
    inputSchema: obj('参数', {
      properties: {
        model: str('语义模型名=表名（必填）'),
        select: arr(str('语义字段名'), '要查的语义字段'),
        where: obj('条件树'),
        orderBy: arr(obj('{field, ascending}'), '排序'),
        limit: num('行数上限'),
        resultShape: { ...str('ENTITY|PROJECTION|AGGREGATE'), enum: ['ENTITY', 'PROJECTION', 'AGGREGATE'] },
      },
      required: ['model'],
    }),
    handler: (a) =>
      callJson(`${BASE.runtime}/api/runtime/data/v2/query`, { method: 'POST', body: a }),
  },
  {
    name: 'fixture_lookup',
    description:
      '查业务权威案例（造数/发报文前先查这里）：biz_fixture 表，kind=dataset 多表造数 / payload 接口报文底座。' +
      '命中返回 content 底座+vars 可变点（patch 只许填这些变量名）+expected 期望断言；' +
      '未命中(hit=false)明说走常规路径（meta_table_lookup/script_lookup/自行造数）。' +
      '后端 8085 POST /api/v1/fixture/lookup。',
    inputSchema: obj('参数', {
      properties: {
        kind: { ...str('dataset=多表造数 / payload=接口报文'), enum: ['dataset', 'payload'] },
        name: str('案例名模糊匹配，如 支付冒烟'),
        env: str('案例适用环境（workEnv 值），缺省全量'),
        target: str('dataset=主表名 / payload=apiName'),
      },
    }),
    handler: (a) =>
      callJson(`${BASE.agent}/api/v1/fixture/lookup`, {
        method: 'POST',
        body: { kind: a.kind, name: a.name, env: a.env, target: a.target },
      }),
  },
  {
    name: 'fixture_send',
    description:
      '用权威报文案例上送接口测试：先 fixture_lookup 拿案例名和 vars，这里只填 patch {变量名:值}，' +
      '服务端对底座副本打 flat_path 补丁后走 apigen 全链（签名/断言/回包判读）。' +
      'patch 变量必须在案例 vars 内，禁改固定业务字段；vars 里 required=true 的变量每次执行必填新值。' +
      '后端 8085 POST /api/v1/fixture/send。',
    inputSchema: obj('参数', {
      properties: {
        name: str('权威案例名（必填，来自 fixture_lookup）'),
        env: str('案例环境选择（可选）'),
        patch: obj('补丁 {变量名:值}，变量名限案例 vars 内'),
        apiName: str('接口名（可选，缺省用案例 target）'),
        apiVersion: str('接口版本（可选，缺省 v1；按 fixture_lookup/semantic_api 返回填）'),
        apiGroup: str('接口组（可选）'),
        datasourceKey: str('数据源键（可选，按案例所在语义库填，如 F-NCAS）'),
        assertions: arr(obj('断言 {op,field,expected,message}'), '断言覆盖（可选，缺省用案例 expected）'),
        dryRun: bool('true=只组报文不上送'),
        instruction: str('补充自然语言指令（可选）'),
        ...workCtxSchema(),
      },
      required: ['name'],
    }),
    handler: (a) =>
      callJson(`${BASE.agent}/api/v1/fixture/send`, {
        method: 'POST',
        timeoutMs: LONG_TIMEOUT_MS,
        body: {
          name: a.name, env: a.env, patch: a.patch ?? {}, apiName: a.apiName,
          apiVersion: a.apiVersion, apiGroup: a.apiGroup, datasourceKey: a.datasourceKey,
          assertions: a.assertions,
          dryRun: a.dryRun, instruction: a.instruction, ...workCtxBody(a),
        },
      }),
  },
];

/** 会写库/触发端到端执行的工具：SHIM_ENABLE_WRITE=1 才注册 */
const WRITE_TOOLS = [
  {
    name: 'biz_rule_save',
    description:
      '沉淀业务规则到 seas_business_field_link（写工具）。' +
      '约定：错误根因规则 sourceIdentifier=ERRCODE:<group>.<api>.<codeKey>，' +
      'targetIdentifier=FIELD:<schema>.<table>.<column> 或 APIFIELD:<group>.<api>.request，' +
      'linkType=ERROR_CAUSE，description 里写清"错误码数字+语义+修复动作"。幂等（identifiers+linkType 去重）。' +
      '后端 8080 POST /api/semantic/knowledge/ingest。',
    inputSchema: obj('参数', {
      properties: {
        links: arr(obj('单条规则 {datasourceKey, sourceIdentifier, targetIdentifier, linkType, expression, description, tags, status, sourceType, confidence}'),
          '规则列表（必填）'),
      },
      required: ['links'],
    }),
    handler: (a) =>
      callJson(`${BASE.meta}/api/semantic/knowledge/ingest`, {
        method: 'POST',
        body: { links: a.links },
      }),
  },
  {
    name: 'sql_execute',
    description:
      '执行单条 INSERT/UPDATE/DELETE（审计强制 WHERE；禁 DDL/DCL/SELECT，单连接事务）。' +
      '命名参数 :name + params。后端 SQL 通道（同上路由）。',
    inputSchema: obj('参数', {
      properties: {
        sql: str('单条 DML，命名参数形如 :id'),
        params: obj('命名参数值'),
        ...workCtxSchema(),
      },
      required: ['sql'],
    }),
    handler: (a) =>
      sqlPost('execute', { sql: a.sql, params: a.params ?? {}, ...workCtxBody(a) }),
  },
  {
    name: 'sql_batch',
    description:
      '批量执行 DML：全部语句先编译+审计，任一条不过整体拒绝；全过后同事务顺序执行，出错整体回滚。' +
      '后端 SQL 通道（同上路由）。',
    inputSchema: obj('参数', {
      properties: {
        statements: arr(
          obj('{sql, params}', { properties: { sql: str(''), params: obj('') }, required: ['sql'] }),
          '语句列表 [{sql, params}]（必填）',
        ),
        ...workCtxSchema(),
      },
      required: ['statements'],
    }),
    handler: (a) =>
      sqlPost('batch', { statements: a.statements, ...workCtxBody(a) }),
  },
  {
    name: 'fixture_apply',
    description:
      '用权威造数案例入库测试数据：先 fixture_lookup(kind=dataset) 拿案例名和 vars，这里只填 patch {变量名:值}，' +
      '服务端对副本打补丁（一个变量可同时写多表同名字段）→ rows→INSERT 序列化 → 按 workEnv 路由同事务执行。' +
      'patch 变量必须在案例 vars 内；vars 里 required=true 的变量每次执行必填新值（保证并发不撞键），' +
      '唯一键冲突换 patch 里的唯一值重试。后端 8085 POST /api/v1/fixture/apply。',
    inputSchema: obj('参数', {
      properties: {
        name: str('权威案例名（必填，来自 fixture_lookup）'),
        env: str('案例环境选择（可选）'),
        patch: obj('补丁 {变量名:值}，变量名限案例 vars 内'),
        schema: str('库名覆盖（可选，缺省用路由连接默认库）'),
        ...workCtxSchema(),
      },
      required: ['name'],
    }),
    handler: (a) =>
      callJson(`${BASE.agent}/api/v1/fixture/apply`, {
        method: 'POST',
        timeoutMs: LONG_TIMEOUT_MS,
        body: {
          name: a.name, env: a.env, patch: a.patch ?? {}, schema: a.schema,
          ...workCtxBody(a),
        },
      }),
  },
  {
    name: 'semantic_mutate',
    description:
      '按语义模型执行变更。已知限制：UPDATE/DELETE 依赖 workspace 中的实例，' +
      '无状态单发必然报 Instance not found；要闭环 UPDATE/DELETE 请用 semantic_task。' +
      '后端 8083 POST /api/runtime/data/v2/mutate。',
    inputSchema: obj('参数', {
      properties: {
        action: { ...str('INSERT|UPDATE|DELETE'), enum: ['INSERT', 'UPDATE', 'DELETE'] },
        model: str('语义模型名=表名（必填）'),
        rows: arr(obj('语义字段→值'), 'INSERT 用行集'),
        instanceIds: arr(str('实例 id'), 'UPDATE/DELETE 用'),
        updates: arr(obj('{instanceId, set}'), '按实例的更新集'),
      },
      required: ['action', 'model'],
    }),
    handler: (a) =>
      callJson(`${BASE.runtime}/api/runtime/data/v2/mutate`, { method: 'POST', body: a }),
  },
  {
    name: 'nl_sql',
    description:
      '自然语言→生成并端到端执行（8085 端编排：模型生成 SQL，经 8081 审计执行，自带失败重试）。' +
      'dryRun=true 只生成不执行。后端 8085 POST /api/nl/sql/{action}。',
    inputSchema: obj('参数', {
      properties: {
        action: { ...str('动作；execute=模型自判'), enum: ['execute', 'insert', 'batch-insert', 'query', 'update', 'delete'] },
        instruction: str('自然语言指令（必填）'),
        schemaName: str('库名，缺省 test_data_meta'),
        tableName: str('表名；留空由模型选表'),
        dryRun: bool('true=只生成不执行'),
        ...workCtxSchema(),
      },
      required: ['action', 'instruction'],
    }),
    handler: (a) =>
      callJson(`${BASE.agent}/api/nl/sql/${encodeURIComponent(a.action)}`, {
        method: 'POST',
        timeoutMs: LONG_TIMEOUT_MS,
        body: {
          schemaName: a.schemaName, tableName: a.tableName, instruction: a.instruction,
          dryRun: a.dryRun, ...workCtxBody(a),
        },
      }),
  },
  {
    name: 'script_run',
    description:
      '提交测试脚本异步执行：DB_SETUP 写库 → REQUEST 调业务接口 → 断言比对。' +
      '回 {runId}，用 script_run_result 拉终态证据。后端 8085 POST /api/v1/test-agent/script-runs。',
    inputSchema: obj('参数', {
      properties: {
        scriptRef: str('脚本句柄 ref://script/{id}；与 name 二选一'),
        name: str('文件名片段，如 支付链路冒烟（先 script_lookup 更稳）'),
        mode: { ...str('运行模式'), enum: ['RUN_EXISTING', 'CREATE_VARIANT'] },
        goal: str('自然语言目标，进执行上下文'),
        dryRun: bool('true=只编译不执行'),
        ...workCtxSchema(),
      },
    }),
    handler: (a) =>
      callJson(`${BASE.agent}/api/v1/test-agent/script-runs`, {
        method: 'POST',
        timeoutMs: LONG_TIMEOUT_MS,
        body: {
          scriptRef: a.scriptRef, name: a.name, mode: a.mode, goal: a.goal, dryRun: a.dryRun,
          ...workCtxBody(a),
        },
      }),
  },
  {
    name: 'script_write',
    description:
      '把单元格级修复提案落到脚本派生副本（原脚本文件不改，生成新脚本句柄+落盘 data\\derived-scripts\\）。' +
      '每条 change 指定 target(块类型:DB_SETUP/REQUEST/RESPONSE_ASSERTION/DB_ASSERTION) + ' +
      'blockId(script_read 返回的块 id，如 req1) + coord(值格坐标如 C3，必须是块行里已存在的值格) + ' +
      'op(SET=改值/UNSET=清值/SET_NULL=置空) + value + reason。' +
      '典型用法：script_run 失败后，对失败块 script_read 拿 coord，提最小修复，' +
      'write 回 {derivedRef, diffSummary}，再 script_run(derivedRef) 重跑验证。' +
      '后端 8085 POST /api/v1/test-agent/scripts/write。',
    inputSchema: obj('参数', {
      properties: {
        scriptRef: str('脚本句柄 ref://script/{id}（要修复的当前脚本）'),
        proposal: obj('修复提案 {"changes":[{"target":"REQUEST","blockId":"req1","coord":"C3","op":"SET","value":"ORD-1","reason":"..."}]}'),
        changes: arr(obj('单条单元格变更 {target,blockId,coord,op,value,reason}'),
          '与 proposal.changes 等价（平铺传参二选一）'),
        mode: { ...str('写模式，默认 CREATE_VARIANT 派生副本'), enum: ['CREATE_VARIANT', 'RUN_EXISTING'] },
        ...workCtxSchema(),
      },
      required: ['scriptRef'],
    }),
    handler: (a) =>
      callJson(`${BASE.agent}/api/v1/test-agent/scripts/write`, {
        method: 'POST',
        timeoutMs: LONG_TIMEOUT_MS,
        body: {
          scriptRef: a.scriptRef,
          proposal: a.proposal ?? (a.changes ? { changes: a.changes } : null),
          mode: a.mode,
          ...workCtxBody(a),
        },
      }),
  },
  {
    name: 'script_heal',
    description:
      '脚本自愈闭环（需 8085 配置 testagent.heal.enabled=true）：跑脚本 → 断言失败取 L1 证据 → ' +
      '模型提出最小变更（只改有语义的值格：前置数据=改数、请求字段=改报文）→ 派生副本重跑，' +
      '直到通过或收敛。返回 {outcome, healed, finalScriptRef, rounds[]}。' +
      '失败证据带接口错误码时，建议先 biz_rule_lookup(keyword=错误码) 拿根因规则再发起自愈，goal 里带上修复方向。' +
      '后端 8085 POST /api/v1/test-agent/script-runs/heal。',
    inputSchema: obj('参数', {
      properties: {
        scriptRef: str('脚本句柄 ref://script/{id}；与 name 二选一'),
        name: str('文件名片段，如 支付链路冒烟'),
        goal: str('自然语言目标，进提案上下文'),
        mode: { ...str('写模式，默认 CREATE_VARIANT 派生副本'), enum: ['CREATE_VARIANT', 'RUN_EXISTING'] },
        maxRounds: num('自愈轮数上限，默认 3，硬顶 10'),
        runTimeoutMs: num('单轮运行终态等待毫秒，默认 60000'),
        ...workCtxSchema(),
      },
    }),
    handler: (a) =>
      callJson(`${BASE.agent}/api/v1/test-agent/script-runs/heal`, {
        method: 'POST',
        timeoutMs: LONG_TIMEOUT_MS,
        body: {
          scriptRef: a.scriptRef,
          name: a.name,
          goal: a.goal,
          mode: a.mode,
          maxRounds: a.maxRounds,
          runTimeoutMs: a.runTimeoutMs,
          ...workCtxBody(a),
        },
      }),
  },
  {
    name: 'semantic_task',
    description:
      '同步执行一段自然语言任务（运行时自己的 agent loop 驱动，能让 UPDATE/DELETE 真正闭环）。' +
      '后端 8083 POST /api/v1/semantic/tasks。',
    inputSchema: obj('参数', {
      properties: {
        text: str('任务描述（必填）'),
        requestId: str('请求标识，缺省自动生成'),
        modelHints: arr(str('模型名'), '语义模型提示'),
      },
      required: ['text'],
    }),
    handler: (a) =>
      callJson(`${BASE.runtime}/api/v1/semantic/tasks`, {
        method: 'POST',
        timeoutMs: LONG_TIMEOUT_MS,
        body: {
          text: a.text,
          requestId: a.requestId ?? `dsh-${Date.now()}`,
          modelHints: a.modelHints,
        },
      }),
  },
];

// ---------------------------------------------------------------- 装配

/**
 * 渐进式披露模式(SHIM_PROGRESSIVE=1,默认开):
 * tools/list 只回 3 个元工具(数百字节),真实工具 schema 不再全量塞进
 * 每次模型请求——模型先调 index 看目录,按需 schema,再 tool_call 执行。
 * 老网关/小模型场景省 5-10KB/请求。SHIM_PROGRESSIVE=0 回退全量模式。
 */
const PROGRESSIVE = !/^(0|false|off)$/i.test(process.env.SHIM_PROGRESSIVE ?? '1');

function buildMetaTools(defs) {
  const catalog = defs.map((t) => t.name).join('/');
  return [
    {
      name: 'tools_index',
      description:
        '语义数据平台的工具目录。凡请求涉及 数据库/SQL/表结构/业务接口/执行脚本/冒烟测试/自愈修复，' +
        '必须先调用本工具获取工具清单，再用 tool_call 执行；' +
        '不要去翻工作区文件、不要改用命令行。' +
        `当前可用: ${catalog}。需要参数细节再调 tool_schema。`,
      inputSchema: obj('无参数', {}),
    },
    {
      name: 'tool_schema',
      description: '取单个语义工具的完整 inputSchema(参数名/类型/说明)。',
      inputSchema: obj('参数', {
        properties: { name: str('工具名,如 schema_tables') },
        required: ['name'],
      }),
    },
    {
      name: 'tool_call',
      description:
        '执行语义平台工具（查库表/跑 SQL/调业务接口/执行脚本/自愈修复都在这里）。' +
        '先用 tools_index 选工具、tool_schema 看参数,再调这里。args 为参数对象。',
      inputSchema: obj('参数', {
        properties: {
          name: str('工具名(必填),如 schema_tables'),
          args: obj('该工具的参数对象,按其 inputSchema 填'),
        },
        required: ['name'],
      }),
    },
  ];
}

export function buildTools() {
  const writeEnabled = /^(1|true|yes|on)$/i.test(process.env.SHIM_ENABLE_WRITE || '');

  // ---- 外挂工具(tools.conf.json tools[] + tools.d/*.json) + only/disable ----
  const builtinNames = new Set([...READ_TOOLS, ...WRITE_TOOLS].map((t) => t.name));
  const ext = loadExtTools(
    { callJson, sqlPost, qs, workCtxSchema, workCtxBody, BASE, LONG_TIMEOUT_MS }, builtinNames);
  for (const n of ext.notes) console.error(`[tools.conf] ${n}`);
  if (ext.defs.length) console.error(`[ext-tools] loaded ${ext.defs.length}: ${ext.defs.map((t) => t.name).join(', ')}`);

  const inScopeList = (t) => (!ext.only || ext.only.has(t.name)) && !ext.disable.has(t.name);
  const readDefs = [...READ_TOOLS, ...ext.defs.filter((t) => !t._write)].filter(inScopeList);
  const writeDefs = [...WRITE_TOOLS, ...ext.defs.filter((t) => t._write)].filter(inScopeList);
  const writeNames = new Set(writeDefs.map((t) => t.name));
  const defs = writeEnabled ? [...readDefs, ...writeDefs] : readDefs;
  const meta = buildMetaTools(defs);

  const unknownTool = (n) => writeNames.has(n)
    ? badArgs(`tool ${n} is a write tool, disabled (set SHIM_ENABLE_WRITE=1 to enable)`)
    : badArgs(`unknown tool: ${n}; available: ${defs.map((t) => t.name).join(', ')}`);

  async function runReal(name, args) {
    const tool = defs.find((t) => t.name === name);
    if (!tool) return unknownTool(name);
    try {
      const res = await tool.handler(args);
      return unwrap(res);
    } catch (e) {
      if (e?.name === 'AbortError') return fail(`backend timeout after ${DEFAULT_TIMEOUT_MS}ms: ${name}`);
      return fail(`shim error calling ${name}: ${e?.message ?? e}`);
    }
  }

  return {
    writeEnabled,
    progressive: PROGRESSIVE,
    defs,
    // 目录快照:GET /tools.json 用(defs 启动即定,每次请求现取保证最新 table_scope 语义不变)
    catalog() {
      return {
        title: 'ZHCP 语义数据平台 MCP 工具目录',
        generatedAt: new Date().toISOString(),
        shimMode: 'progressive' + (writeEnabled ? ' + write-enabled' : ''),
        writeEnabled,
        metaTools: meta.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
        tools: defs.map((t) => ({
          name: t.name,
          category: TOOL_CATS[t.name] ?? '其他',
          write: writeNames.has(t.name),
          description: t.description ?? '',
          params: Object.keys(t.inputSchema?.properties ?? {}),
          required: t.inputSchema?.required ?? [],
          schema: { name: t.name, description: t.description, inputSchema: t.inputSchema },
        })),
      };
    },
    list() {
      if (PROGRESSIVE) return meta;
      return defs.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
    },
    async call(name, args = {}) {
      if (PROGRESSIVE) {
        if (name === 'tools_index') {
          return ok({
            hint: '用 tool_call 执行下表中的工具；' +
              (writeEnabled ? '执行脚本/自愈可用 script_heal。' : '') +
              (WORK_ENVS.length
                ? `切换/查看测试环境(${WORK_ENVS.join('/')}等部署环境名)用 work_env——别去查操作系统环境变量；`
                : '切换/查看测试环境用 work_env——别去查操作系统环境变量；') +
              '用户报出的表名/接口名（中英文都行）直接传给 semantic_table/semantic_api/nl_api——' +
              '会自动按 名/中文名/注释 先精确再模糊解析登记键，多候选会列出让你照抄重传；' +
              '拿不准想翻目录再用 meta_table_lookup/meta_api_lookup（传词+fuzzy=true 模糊搜，行内含登记键直接抄）' +
              '问"开放哪些表/哪些表能用/表范围/白名单"用 table_scope（不是 schema_tables）' +
              (scopeSet.size ? `；本环境演示表范围: ${TABLE_SCOPE.join(', ')}` : ''),
            tools: defs.map((t) => ({
              name: t.name,
              description: t.description,
              required: t.inputSchema?.required ?? [],
              params: Object.keys(t.inputSchema?.properties ?? {}),
            })),
          });
        }
        if (name === 'tool_schema') {
          const t = defs.find((x) => x.name === args.name);
          if (!t) return unknownTool(args.name);
          return ok({ name: t.name, description: t.description, inputSchema: t.inputSchema });
        }
        if (name === 'tool_call') {
          if (!args.name) return badArgs('missing "name"');
          return runReal(args.name, args.args ?? {});
        }
        if (defs.some((t) => t.name === name) || writeNames.has(name)) return runReal(name, args);
        return unknownTool(name);
      }
      const tool = defs.find((t) => t.name === name);
      if (!tool) return badArgs(`unknown tool: ${name}`);
      if (!writeEnabled && writeNames.has(name)) {
        return badArgs(`tool ${name} disabled (set SHIM_ENABLE_WRITE=1 to enable)`);
      }
      return runReal(name, args);
    },
  };
}
