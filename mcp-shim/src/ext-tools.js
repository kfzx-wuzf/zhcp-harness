import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * 外挂工具加载器 + tools.conf.json 运行开关。
 *
 * 配置查找顺序（找到第一个即生效）:
 *   SHIM_TOOLS_CONF → <包根>/tools.conf.json → mcp-shim/tools.conf.json
 * conf 格式见包根 tools.conf.json.example:
 *   { only:[白名单]|null, disable:[黑名单], services:{dbprog:url…}, tools:[描述器…] }
 * 另扫 mcp-shim/tools.d/*.json 作为"一工具一文件"的同等描述器(SHIM_TOOLS_DIR 可换目录)。
 *
 * 描述器:
 * { name, write:false, workCtx:false, description, service:"meta|dbprog|runtime|agent",
 *   method:"GET|POST…", path:"/x/{param}", inputSchema:{…}, timeoutMs:"long"|ms,
 *   headers:{ "X-Key":"${ENV_VAR}" } }
 * - {param} 由入参填充进 path；剩余入参 GET→query、其他→JSON body；
 * - headers 可选:每次请求上送的静态头,值支持 ${ENV}/${BASE.x} 替换(密钥放 env.properties);
 * - workCtx:true 自动注入 workEnv/datasourceKey 参数定义并转发校验后的 workCtxBody;
 * - service 也可写成绝对 url:"${SEM_X}/path"(${VAR}→env, ${BASE.x}→内置地址)。
 * 坏文件/坏条目记 error 跳过,不炸启动。
 */

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const SHIM_DIR = path.join(SRC_DIR, '..');
const PKG_ROOT = path.join(SHIM_DIR, '..');

const NAME_RE = /^[a-zA-Z][a-zA-Z0-9_]{1,63}$/;

const envSubst = (s, BASE) =>
  String(s).replace(/\$\{([A-Za-z0-9_.]+)\}/g, (m, k) => {
    if (k.startsWith('BASE.')) {
      const b = BASE[k.slice(5)];
      if (b == null) throw new Error(`unknown BASE alias ${k}`);
      return b;
    }
    const v = process.env[k];
    if (v == null) throw new Error(`env var ${k} not set`);
    return v;
  });

function compile(desc, ctx, src) {
  const { name } = desc;
  if (!NAME_RE.test(name || '')) throw new Error(`${src}: bad/missing name`);
  const isWrite = desc.write === true || desc.group === 'write';

  // url 解析: service+path 或 绝对 url
  let base;
  if (desc.url) base = envSubst(desc.url, ctx.BASE);
  else if (desc.service && desc.path) {
    base = ctx.BASE[desc.service];
    if (!base) throw new Error(`${src}: unknown service ${desc.service}`);
    base += desc.path;
  } else throw new Error(`${src}: need service+path or url`);

  const schema = desc.inputSchema && typeof desc.inputSchema === 'object'
    ? JSON.parse(JSON.stringify(desc.inputSchema)) : { type: 'object' };
  if (desc.workCtx) schema.properties = { ...(schema.properties ?? {}), ...ctx.workCtxSchema() };

  const method = (desc.method ?? 'GET').toUpperCase();
  const pathParams = [...String(desc.path ?? '').matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
  const headers = desc.headers && typeof desc.headers === 'object'
    ? Object.fromEntries(Object.entries(desc.headers).map(([k, v]) => [k, envSubst(String(v), ctx.BASE)]))
    : undefined;

  const handler = (a) => {
    let url = base;
    for (const p of pathParams) {
      if (a[p] === undefined) throw new Error(`missing path param ${p}`);
      url = url.replace(`{${p}}`, encodeURIComponent(String(a[p])));
    }
    const rest = { ...a };
    for (const p of pathParams) delete rest[p];
    const extra = desc.workCtx ? ctx.workCtxBody(a) : {};
    if (method === 'GET') {
      const q = ctx.qs({ ...rest, ...extra });
      return ctx.callJson(q ? `${url}?${q}` : url, { headers,
        timeoutMs: desc.timeoutMs === 'long' ? ctx.LONG_TIMEOUT_MS : desc.timeoutMs });
    }
    return ctx.callJson(url, {
      method, headers,
      timeoutMs: desc.timeoutMs === 'long' ? ctx.LONG_TIMEOUT_MS : desc.timeoutMs,
      body: { ...rest, ...extra },
    });
  };
  return { name, description: desc.description ?? '', inputSchema: schema, handler, _write: isWrite, _src: src };
}

function loadConf() {
  const cands = [process.env.SHIM_TOOLS_CONF,
    path.join(PKG_ROOT, 'tools.conf.json'), path.join(SHIM_DIR, 'tools.conf.json')].filter(Boolean);
  for (const f of cands) {
    try { return { conf: JSON.parse(fs.readFileSync(f, 'utf8')), file: f }; } catch (e) {
      if (e.code !== 'ENOENT') return { conf: null, file: f, error: `${path.basename(f)}: ${e.message}` };
    }
  }
  return { conf: null, file: null };
}

/**
 * 返回 {defs, notes, writeNames}:
 *  - defs = 外挂工具(已和 builtinNames 去重、已过 only/disable)
 *  - writeNames = 外挂写工具名集合(并入 WRITE 门控判断)
 *  - services 覆盖副作用已作用到 ctx.BASE(内建工具也生效)
 *  - onlyFilter/disable 集合回给调用方过滤内建工具
 */
export function loadExtTools(ctx, builtinNames) {
  const notes = [];
  const { conf, file, error } = loadConf();
  if (error) notes.push(`conf parse failed, ignored: ${error}`);
  if (conf?.services && typeof conf.services === 'object') {
    for (const [k, v] of Object.entries(conf.services)) {
      if (k.startsWith('_')) continue;
      if (ctx.BASE[k] === undefined) { notes.push(`services.${k}: unknown service, ignored`); continue; }
      ctx.BASE[k] = String(v).replace(/\/$/, '');
      notes.push(`services: ${k} → ${ctx.BASE[k]}`);
    }
  }

  // 收集描述器: conf.tools + tools.d/*.json
  const descs = [];
  if (Array.isArray(conf?.tools)) descs.push(...conf.tools.map((d) => [d, path.basename(file ?? 'tools.conf.json')]));
  const dir = process.env.SHIM_TOOLS_DIR || path.join(SHIM_DIR, 'tools.d');
  try {
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json')).sort()) {
      try { descs.push([JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')), `tools.d/${f}`]); }
      catch (e) { notes.push(`tools.d/${f}: ${e.message}`); }
    }
  } catch { /* 目录不存在=没装扩展,正常 */ }

  const only = Array.isArray(conf?.only) ? new Set(conf.only) : null;
  const disable = new Set(conf?.disable ?? []);
  const seen = new Set();
  const defs = [], writeNames = new Set();
  for (const [d, src] of descs) {
    try {
      const t = compile(d, ctx, src);
      if (builtinNames.has(t.name) || seen.has(t.name)) { notes.push(`${src}: name ${t.name} collides, skipped`); continue; }
      if (only && !only.has(t.name)) { notes.push(`${src}: ${t.name} not in only-list, skipped`); continue; }
      if (disable.has(t.name)) { notes.push(`${src}: ${t.name} disabled, skipped`); continue; }
      seen.add(t.name);
      defs.push(t);
      if (t._write) writeNames.add(t.name);
    } catch (e) { notes.push(String(e?.message ?? e)); }
  }
  return { defs, notes, writeNames, only, disable, confFile: file };
}
