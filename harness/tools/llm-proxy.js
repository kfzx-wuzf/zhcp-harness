// llm-proxy.js - dsh 与 OpenAI 兼容网关之间的 SSE 归一化代理 + 调试页。
// 兼容行为:流式响应靠 TCP 断开收尾,不发 data: [DONE],dsh 报
// "sse stream ended without done"。代理透传全部请求,仅在 SSE 流
// 结束且未见 [DONE] 时补写终止标记。
//
// 调试页: GET http://127.0.0.1:<PORT>/__debug
//   实时请求日志(方法/路径/状态/耗时/字节/SSE/是否补 DONE/错误)
//   + 上游连通性探测按钮 + 当前配置。
//
// 上游:LLM_UPSTREAM_URL,缺省回落 MODEL_BASE_URL。
// 自定义 header:LLM_HEADER_<NAME>=v -> 透传时加 <NAME>(下划线转横线)。
const http = require('http');
const { URL } = require('url');

const PORT = parseInt(process.env.LLM_PROXY_PORT || '8091', 10);
const UPSTREAM = (process.env.MODEL_BASE_URL || '').replace(/\/+$/, '');
if (!UPSTREAM) {
    console.error('[llm-proxy] LLM_UPSTREAM_URL / MODEL_BASE_URL is required');
    process.exit(1);
}
const upstream = new URL(UPSTREAM);
if (upstream.hostname === '127.0.0.1' && upstream.port === String(PORT)) {
    console.error('[llm-proxy] upstream points at the proxy itself - check LLM_UPSTREAM_URL');
    process.exit(1);
}
const proto = upstream.protocol === 'https:' ? require('https') : http;
const DONE = 'data: [DONE]\n\n';
// 上游静默兜底:网关/LB 中途掉线不发 FIN 时 socket 永久挂起,
// 靠空闲超时补 [DONE] 收尾,否则客户端 turn 永挂。
// 默认 15min:上游排队/长思考期间可能真的一字节不发,宁长勿短——
// 对死连接只是推迟救援,对慢响应却是误杀。LLM_UPSTREAM_IDLE_MS 可调。
const UPSTREAM_IDLE_MS = parseInt(process.env.LLM_UPSTREAM_IDLE_MS || '900000', 10);

// 崩不得:客户端中止后往已销毁响应里写、上游半截断等异常不应杀掉进程
process.on('uncaughtException', (e) => console.error('[llm-proxy] uncaught:', e.message));
process.on('unhandledRejection', (e) => console.error('[llm-proxy] unhandledRejection:', e));
function safeWrite(res, d) { if (!res.writableEnded && !res.destroyed) res.write(d); }
function safeEnd(res) { if (!res.writableEnded && !res.destroyed) res.end(); }

// 自定义 header 注入:LLM_HEADER_<NAME>=value -> header <NAME>(下划线转横线)
const extraHeaders = {};
for (const [k, v] of Object.entries(process.env)) {
    if (k.startsWith('LLM_HEADER_') && v) {
        extraHeaders[k.slice('LLM_HEADER_'.length).replace(/_/g, '-')] = v;
    }
}

// 请求体归一化:老网关/老模型不认识的字段剥掉或改名
//   LLM_STRIP_FIELDS=stream_options,parallel_tool_calls,logprobs,store
//   LLM_RENAME=max_completion_tokens:max_tokens     (逗号分隔 a:b)
const STRIP = (process.env.LLM_STRIP_FIELDS || '').split(',').map(s => s.trim()).filter(Boolean);
const RENAME = {};
(process.env.LLM_RENAME || '').split(',').map(s => s.trim()).filter(Boolean).forEach(p => {
    const i = p.indexOf(':');
    if (i > 0) RENAME[p.slice(0, i)] = p.slice(i + 1);
});
//   LLM_SET_FIELDS=max_tokens:32000,frequency_penalty:0   字段值钳制/强制设置
const SET_FIELDS = {};
(process.env.LLM_SET_FIELDS || '').split(',').map(s => s.trim()).filter(Boolean).forEach(p => {
    const i = p.indexOf(':');
    if (i > 0) SET_FIELDS[p.slice(0, i)] = p.slice(i + 1);
});
// The central model always wins over stale request/profile/LLM_SET_FIELDS values.
if (!process.env.MODEL_NAME) { console.error('[llm-proxy] MODEL_NAME is required'); process.exit(1); }
SET_FIELDS.model = process.env.MODEL_NAME;
if (STRIP.length || Object.keys(RENAME).length || Object.keys(SET_FIELDS).length) {
    console.log('[llm-proxy] body normalize: strip=[' + STRIP.join(',') + '] rename=' + JSON.stringify(RENAME) + ' set=' + JSON.stringify(SET_FIELDS));
}

// ---------- 工具定义瘦身 ----------
// 每次请求都带全量 tools schema,报文大头之一。env 控制:
//   LLM_TOOLS_ONLY=schema_tables,sql_query   白名单(只发这几个,其余删)
//   LLM_TOOLS=none                           完全不发 tools(纯聊天)
//   LLM_TOOL_COMPACT=1                       递归剥 schema 里的
//                                            description/examples/title/default(保留 type/properties/required/enum/items)
//   LLM_TOOL_DESC_MAX=60                     工具级 description 截断到 N 字
const TOOLS_ONLY = (process.env.LLM_TOOLS_ONLY || '').split(',').map(s => s.trim()).filter(Boolean);
const TOOLS_NONE = (process.env.LLM_TOOLS || '') === 'none';
const TOOL_COMPACT = process.env.LLM_TOOL_COMPACT === '1';
const TOOL_DESC_MAX = parseInt(process.env.LLM_TOOL_DESC_MAX || '0', 10);
const SCHEMA_DROP_KEYS = new Set(['description', 'examples', 'title', 'default', '$schema', 'additionalProperties']);
function stripSchemaMeta(node) {
    if (Array.isArray(node)) { node.forEach(stripSchemaMeta); return; }
    if (!node || typeof node !== 'object') return;
    for (const k of Object.keys(node)) {
        if (SCHEMA_DROP_KEYS.has(k)) delete node[k];
        else stripSchemaMeta(node[k]);
    }
}
function compactTools(obj, desc) {
    if (!Array.isArray(obj.tools)) return;
    const beforeBytes = JSON.stringify(obj.tools).length, beforeN = obj.tools.length;
    if (TOOLS_NONE) { delete obj.tools; delete obj.tool_choice; desc.push('tools:none'); return; }
    if (TOOLS_ONLY.length)
        obj.tools = obj.tools.filter(t => TOOLS_ONLY.includes((t.function || t).name));
    obj.tools = obj.tools.map(t => {
        if (t.type === 'function' && t.function) {
            const f = t.function;
            if (TOOL_DESC_MAX && typeof f.description === 'string' && f.description.length > TOOL_DESC_MAX)
                f.description = f.description.slice(0, TOOL_DESC_MAX) + '…';
            if (TOOL_COMPACT && f.parameters) stripSchemaMeta(f.parameters);
        }
        return t;
    });
    const afterBytes = JSON.stringify(obj.tools).length;
    desc.push('tools:' + beforeN + '->' + obj.tools.length + ' ' + beforeBytes + 'B->' + afterBytes + 'B');
}
const TOOL_OPS_ON = TOOLS_NONE || TOOLS_ONLY.length || TOOL_COMPACT || TOOL_DESC_MAX;
if (TOOL_OPS_ON) console.log('[llm-proxy] tool slim: only=[' + TOOLS_ONLY.join(',') + '] none=' + TOOLS_NONE + ' compact=' + TOOL_COMPACT + ' descMax=' + TOOL_DESC_MAX);

// 返回 [newBody, patchDesc[]],非 JSON/无需改返回 null
function normalizeBody(buf, ctype) {
    if (!/application\/json/i.test(ctype || '') || !buf.length) return null;
    let obj; try { obj = JSON.parse(buf.toString('utf8')); } catch (e) { return null; }
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
    const desc = [];
    for (const f of STRIP) if (f in obj) { delete obj[f]; desc.push('-' + f); }
    for (const [a, b] of Object.entries(RENAME)) {
        if (a in obj) { obj[b] = obj[a]; delete obj[a]; desc.push(a + '->' + b); }
    }
    for (const [k, v] of Object.entries(SET_FIELDS)) {
        let nv;
        if (/^-?\d+(\.\d+)?$/.test(v)) nv = parseFloat(v);
        else if (v === 'true') nv = true;
        else if (v === 'false') nv = false;
        else if (v === 'null') nv = null;
        else if (/^[{[]/.test(v)) { try { nv = JSON.parse(v); } catch (e) { nv = v; } }
        else nv = v;
        // max_tokens 语义为"上限钳制":报文值小于设定时不抬升,避免小请求被放大
        if (k === 'max_tokens' && typeof nv === 'number' && typeof obj.max_tokens === 'number' && obj.max_tokens <= nv) continue;
        // 支持点路径嵌套,如 chat_template_kwargs.enable_thinking:false (vLLM 关思考)
        const path = k.split('.');
        let t = obj;
        for (let i = 0; i < path.length - 1; i++) {
            if (t[path[i]] == null) t[path[i]] = {};
            if (typeof t[path[i]] !== 'object') { t = null; break; }
            t = t[path[i]];
        }
        if (!t) continue;
        const leaf = path[path.length - 1];
        if (t[leaf] !== nv) { desc.push(k + '=' + JSON.stringify(t[leaf]) + '=>' + JSON.stringify(nv)); t[leaf] = nv; }
    }
    if (TOOL_OPS_ON) compactTools(obj, desc);
    return desc.length ? [JSON.stringify(obj), desc] : null;
}

// ---------- 调试数据 ----------
const MAX_LOG = 200;
const reqLog = [];
function mask(h) {
    const o = {};
    for (const [k, v] of Object.entries(h || {})) {
        o[k] = /authorization|key|token|secret/i.test(k) ? String(v).slice(0, 8) + '***' : v;
    }
    return o;
}
function pushLog(e) { reqLog.push(e); if (reqLog.length > MAX_LOG) reqLog.shift(); }
// 每条请求结束落一行到 stdout -> start-all 已重定向进 logs\llm-proxy.log
function logLine(e) {
    console.log('[req] ' + new Date(e.t).toISOString() + ' ' + e.method + ' ' + e.path +
        ' -> ' + (e.status || '-') + ' ' + (e.ms ?? '-') + 'ms ' + (e.bytes ?? 0) + 'B' +
        (e.sse ? ' sse' : '') + (e.injected ? ' +DONE-injected' : '') +
        (e.err ? ' ERR:' + e.err : ''));
}

// 上游探测:POST /chat/completions stream:true —— 就是 dsh 实际打的路径,
// 很多私有网关没有 /models,直接测真链路。MODEL_NAME 取 env 里的配置。
const PROBE_MODEL = process.env.MODEL_NAME || 'test';
function probe(cb) {
    const p = upstream.pathname.replace(/\/+$/, '') + '/chat/completions';
    const payload = JSON.stringify({
        model: PROBE_MODEL,
        messages: [{ role: 'user', content: 'hi' }],
        stream: true,
        max_tokens: 5
    });
    body = ''; sawDone = false; sse = false; probeStatus = null;
    const started = Date.now();
    const r = proto.request({
        hostname: upstream.hostname,
        port: upstream.port || (upstream.protocol === 'https:' ? 443 : 80),
        path: p, method: 'POST',
        headers: {
            ...extraHeaders, host: upstream.host, 'user-agent': 'llm-proxy-probe',
            'content-type': 'application/json', 'content-length': Buffer.byteLength(payload),
            'authorization': req_auth()
        },
        timeout: PROBE_TIMEOUT_MS
    }, (ur) => {
        probeStatus = ur.statusCode;
        sse = /text\/event-stream/i.test(ur.headers['content-type'] || '');
        ur.on('data', (c) => {
            if (body.length < 8192) body += c;
            if (sse && !sawDone && (body.includes('[DONE]'))) sawDone = true;
        });
        ur.on('end', () => cb(null, {
            status: ur.statusCode, ms: Date.now() - started, path: p, model: PROBE_MODEL,
            sse, sawDone, body: body.slice(0, 3000)
        }));
    });
    // 超时/出错也把已收到的上游字节带回去 —— 慢网关要有部分输出可看
    r.on('timeout', () => {
        r.destroy();
        cb(null, { err: `upstream timeout ${PROBE_TIMEOUT_MS / 1000}s (partial body below)`, ms: Date.now() - started, status: probeStatus, path: p, model: PROBE_MODEL, sse, sawDone, body: body.slice(0, 3000) });
    });
    r.on('error', (e) => cb(null, { err: String(e && e.message || e), ms: Date.now() - started, status: probeStatus, path: p, model: PROBE_MODEL, body: body.slice(0, 3000) }));
    r.end(payload);
}
let body = '', sawDone = false, sse = false, probeStatus = null;
const PROBE_TIMEOUT_MS = parseInt(process.env.LLM_PROBE_TIMEOUT_MS || '120000', 10);
function req_auth() {
    return 'Bearer ' + (process.env.MODEL_API_KEY || process.env.DEEPSEEK_API_KEY || '');
}

const DBG_PAGE = `<!doctype html><meta charset="utf-8"><title>llm-proxy debug</title>
<style>
body{font:13px/1.5 Consolas,monospace;background:#0d1117;color:#c9d1d9;margin:16px}
h2{color:#58a6ff} table{border-collapse:collapse;width:100%}
td,th{border:1px solid #30363d;padding:3px 8px;text-align:left;white-space:nowrap}
.ok{color:#3fb950}.bad{color:#f85149}.warn{color:#d29922}
button{background:#21262d;color:#c9d1d9;border:1px solid #30363d;padding:4px 12px;cursor:pointer}
pre{background:#161b22;padding:8px;max-height:300px;overflow:auto;white-space:pre-wrap}
#cfg{color:#8b949e}
</style>
<h2>llm-proxy debug console</h2>
<div id="cfg"></div>
<p><button onclick="probe()">probe POST /chat/completions</button>
<button onclick="location.href='/__debug?clear=1'">clear log</button>
<span id="pr"></span></p>
<pre id="pbody" style="display:none"></pre>
<table><thead><tr><th>time</th><th>method</th><th>path</th><th>status</th><th>ms</th><th>bytes</th><th>sse</th><th>+DONE</th><th>patch</th><th>verdict</th><th>error</th><th>replay</th></tr></thead><tbody id="log"></tbody></table>
<script>
/* plain ES5 + XMLHttpRequest - no fetch/async/arrow, works everywhere */
window.onerror=function(m,u,l){var c=document.getElementById('cfg');if(c)c.innerHTML='<span class="bad">JS error: '+m+' @line '+l+'</span>';return false;};
function esc(s){return String(s==null?'':s).replace(/&/g,'&amp;').replace(/</g,'&lt;')}
function ajax(url,cb){
 var x=new XMLHttpRequest();
 x.open('GET',url,true);
 x.onreadystatechange=function(){if(x.readyState!==4)return;if(x.status===200){try{cb(null,JSON.parse(x.responseText))}catch(e){cb('bad json: '+e.message)}}else{cb('http '+x.status)}};
 x.onerror=function(){cb('network error')};
 try{x.send()}catch(e){cb(String(e))}
}
var expanded={};
function tgl(el){var k=el.getAttribute('data-k');var d=el.nextElementSibling;if(d){d.hidden=!d.hidden;expanded[k]=!d.hidden;}}
function rowHtml(e,idx){
 var key=e.t+'|'+e.path;
 var st=e.stats?(' ev='+e.stats.events+' ch='+e.stats.contentChars+(e.stats.finishReasons.length?' fin='+e.stats.finishReasons.join('/'):'')+(e.stats.errorPayloads?' errPayloads='+e.stats.errorPayloads:'')):'';
 var h='<tr style="cursor:pointer" data-k="'+esc(key)+'" onclick="tgl(this)"><td>'+new Date(e.t).toLocaleTimeString()+'</td><td>'+e.method+'</td><td>'+e.path+'</td>'
  +'<td class="'+(e.status<400?'ok':'bad')+'">'+(e.status==null?'-':e.status)+'</td><td>'+(e.ms==null?'-':e.ms)+'</td><td>'+(e.bytes==null?'-':e.bytes)+'</td>'
  +'<td>'+(e.sse?'SSE':'')+'</td><td class="warn">'+(e.injected?'+DONE':'')+'</td><td class="warn">'+((e.patched?e.patched.join(' '):'')+(e.sseFix?' sse-fix x'+e.sseFix:''))+'</td>'
  +'<td class="'+(/ok/.test(e.verdict||'')?'ok':'warn')+'">'+esc(e.verdict||'')+st+'</td><td class="bad">'+esc(e.err||'')+'</td>'
  +'<td>'+(e.reqBody?'<a href="/__debug/replay?i='+idx+'" target="_blank">replay</a>':'')+'</td></tr>'
  +'<tr'+(expanded[key]?'':' hidden')+'><td colspan="12"><pre>'+esc(JSON.stringify({reqInfo:e.reqInfo,stats:e.stats,headers:e.headers,reqBody:e.reqBody,resBody:e.resBody},null,1))+'</pre></td></tr>';
 return h;
}
function load(){
 ajax('/__debug/api',function(err,d){
  var cfg=document.getElementById('cfg'),log=document.getElementById('log');
  if(!cfg||!log)return;
  if(err){cfg.innerHTML='<span class="bad">load error: '+esc(err)+'</span>';return;}
  cfg.innerHTML='upstream: <b>'+esc(d.upstream)+'</b> &nbsp; port: '+d.port+' &nbsp; extra-headers: '+esc((d.extraHeaders||[]).join(', ')||'(none)')+' &nbsp; requests: '+d.count+' <span class="ok">[js ok]</span>';
  var rows=[],list=(d.log||[]).slice().reverse();
  for(var i=0;i<list.length;i++)rows.push(rowHtml(list[i],list.length-1-i));
  log.innerHTML=rows.join('');
 });
}
function probe(){
 var pr=document.getElementById('pr'),pb=document.getElementById('pbody');
 var t0=Date.now();
 pr.textContent=' probing... 0s';
 pb.style.display='none';
 var tick=setInterval(function(){pr.textContent=' probing... '+Math.round((Date.now()-t0)/1000)+'s (upstream first-token may be slow, wait up to 120s)';},1000);
 ajax('/__debug/probe',function(err,r){
  clearInterval(tick);
  if(err){pr.innerHTML='<span class="bad"> probe error: '+esc(err)+'</span>';return;}
  if(r.err){
   pr.innerHTML='<span class="bad"> FAIL '+esc(r.err)+' in '+r.ms+'ms</span>';
   if(r.body){pb.textContent=r.body;pb.style.display='block';}
   return;
  }
  pr.innerHTML='<span class="'+(r.status<400?'ok':'bad')+'"> '+r.status+' in '+r.ms+'ms (POST '+esc(r.path)+', model='+esc(r.model)+(r.sse?', SSE':', non-SSE')+(r.sse?(r.sawDone?', saw [DONE]':', NO [DONE] - proxy will inject'):'')+')</span>';
  pb.textContent=r.body||'';pb.style.display='block';
 });
}
load();setInterval(load,2000);
</script>`;

// ---------- 代理 ----------
const srv = http.createServer((req, res) => {
    const u = req.url || '/';

    // --- 调试端点 ---
    if (u === '/__debug' || u.startsWith('/__debug?')) {
        if (u.includes('clear=1')) reqLog.length = 0;
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(DBG_PAGE);
        return;
    }
    if (u === '/__debug/api') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
            upstream: UPSTREAM, port: PORT,
            extraHeaders: Object.keys(extraHeaders),
            count: reqLog.length, log: reqLog
        }, (k, v) => k === '_raw' ? undefined : v));
        return;
    }
    if (u === '/__debug/probe') {
        probe((err, r) => {
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify(err ? { err: err.message } : r));
        });
        return;
    }
    // 回放:拿抓到的真实 reqBody 重打上游,看上游裸响应(不过滤不归一化)
    // GET /__debug/replay?i=N  N = api 里 log 数组下标(页面行上有链接)
    if (u.startsWith('/__debug/replay')) {
        const qi = parseInt((u.match(/[?&]i=(\d+)/) || [])[1] || '-1', 10);
        const e = reqLog[qi];
        if (!e || !e._raw) {
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ err: 'no captured body at index ' + qi + ' (only JSON POST/PUT bodies are stored)' }));
            return;
        }
        let rp = e.path;
        if (rp === '/v1' || rp.startsWith('/v1/')) rp = rp.slice(3) || '/';
        const t0 = Date.now();
        let body = '', done = false, n = 0, isSse = false;
        const rr = proto.request({
            hostname: upstream.hostname,
            port: upstream.port || (upstream.protocol === 'https:' ? 443 : 80),
            path: upstream.pathname.replace(/\/+$/, '') + rp,
            method: e.method,
            headers: {
                ...extraHeaders, host: upstream.host, 'user-agent': 'llm-proxy-replay',
                'content-type': 'application/json', 'content-length': e._raw.length,
                'authorization': req_auth()
            },
            timeout: PROBE_TIMEOUT_MS
        }, (ur) => {
            isSse = /text\/event-stream/i.test(ur.headers['content-type'] || '');
            ur.on('data', (c) => {
                n += c.length;
                if (body.length < 6000) body += c.toString('utf8').slice(0, 6000 - body.length);
                if (isSse && c.includes('[DONE]')) done = true;
            });
            ur.on('end', () => {
                res.writeHead(200, { 'content-type': 'application/json' });
                res.end(JSON.stringify({
                    status: ur.statusCode, ms: Date.now() - t0, path: rp, bytes: n,
                    sse: isSse, sawDone: done, ctype: ur.headers['content-type'],
                    body, note: 'raw upstream response, NOT normalized'
                }));
            });
        });
        rr.on('timeout', () => { rr.destroy(); res.end(JSON.stringify({ err: 'upstream timeout ' + PROBE_TIMEOUT_MS / 1000 + 's', partialBody: body.slice(0, 2000) })); });
        rr.on('error', (er) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ err: er.message })); });
        rr.end(e._raw);
        return;
    }

    // --- 转发 ---
    const entry = { t: Date.now(), method: req.method, path: u, status: 0, ms: null, bytes: 0, sse: false, injected: false, err: '' };
    pushLog(entry);

    let p = u;
    if (p === '/v1' || p.startsWith('/v1/')) p = p.slice(3) || '/';
    const started = Date.now();
    const fwdHeaders = { ...req.headers, ...extraHeaders, host: upstream.host,
      // SSE 不能被压缩:上游若回 gzip,dsh 拿到的是二进制流解析即挂
      'accept-encoding': 'identity' };

    // 上游响应统一处理:SSE 补 DONE + 日志
    function onUpstream(ur) {
        // 客户端(dsh)断开时掐掉上游,避免悬挂流继续触发写
        res.on('close', () => { try { ur.destroy(); } catch (e) {} });
        entry.status = ur.statusCode;
        const sse = /text\/event-stream/i.test(ur.headers['content-type'] || '');
        entry.sse = sse;
        res.writeHead(ur.statusCode, ur.headers);
        if (!sse) {
            ur.on('data', (c) => {
                entry.bytes += c.length;
                // 错误响应体截断抓 4KB —— "unknown field: xxx" 之类报错原文
                if (ur.statusCode >= 400 && (entry.resBody || '').length < 4096)
                    entry.resBody = (entry.resBody || '') + c.toString('utf8');
            });
            ur.on('end', () => {
                if (ur.statusCode >= 400) entry.verdict = 'http-error';
                else if ((entry.reqBody || entry._raw || '').toString().includes('"stream":true') || (entry.reqBody || entry._raw || '').toString().includes('"stream": true'))
                    entry.verdict = 'non-sse-reply(上游无视stream)';
                else entry.verdict = 'ok';
                entry.ms = Date.now() - started; logLine(entry);
            });
            ur.pipe(res);
            return;
        }
        // SSE 行级归一化:老网关常见格式毛病——
        //   "data:{...}"      data 后无空格(严格解析器要求 "data: ")
        //   "event:xxx"       同上
        //   \r\n 行尾         统一成 \n
        // 规则:行首匹配 data|event|id|retry 冒号后无空白 -> 补一个空格。
        // 行边界处理保证 JSON 值内部的 "data:" 字符串不被误伤。
        // LLM_SSE_NORMALIZE=0 可关。
        const { StringDecoder } = require('string_decoder');
        const dec = new StringDecoder('utf8');
        const fixSpace = process.env.LLM_SSE_NORMALIZE !== '0';
        let sawDone = false, lbuf = '', needBlank = false, bomChecked = false;
        entry.stats = { events: 0, contentChars: 0, finishReasons: [], errorPayloads: 0 };
        function analyze(line) {
            // 只看 data: 负载,统计真实内容量 —— "response with no content" 的定位依据
            const m = line.match(/^data:\s*(\{.*\})\s*$/);
            if (!m) return;
            entry.stats.events++;
            try {
                const j = JSON.parse(m[1]);
                if (j.error) { entry.stats.errorPayloads++; return; }
                for (const ch of (j.choices || [])) {
                    const d = ch.delta || {};
                    entry.stats.contentChars += (String(d.content || '').length) + (String(d.reasoning_content || '').length) + (d.tool_calls ? JSON.stringify(d.tool_calls).length : 0);
                    if (ch.finish_reason && !entry.stats.finishReasons.includes(ch.finish_reason)) entry.stats.finishReasons.push(ch.finish_reason);
                }
            } catch (x) { entry.stats.errorPayloads++; }
        }
        function fixLine(line) {
            const t = line.replace(/\r\n$/, '\n');
            const m = fixSpace && t.match(/^(data|event|id|retry):(\S)/);
            if (m) { entry.sseFix = (entry.sseFix || 0) + 1; return m[1] + ': ' + m[2] + t.slice(m[0].length); }
            return t;
        }
        // data: 行必须跟空行(SSE 事件边界)。老网关常整条流一个空行都不发,
        // 严格解析器会把多条 data 粘成一个 payload -> "malformed SSE payload"。
        // needBlank 延迟判定:上一条是 data: 行且本条非空 -> 先补 \n。
        function emit(line) {
            if (!line.endsWith('\n')) line += '\n';
            if (needBlank && line !== '\n') {
                safeWrite(res, '\n');
                entry.sseFix = (entry.sseFix || 0) + 1;
            }
            needBlank = /^data:/.test(line);
            safeWrite(res, line);
        }
        ur.on('data', (c) => {
            entry.bytes += c.length;
            // SSE 响应体也抓前 4KB —— 排查 "empty response"/字段被拒 时直接看上游原文
            if ((entry.resBody || '').length < 4096)
                entry.resBody = (entry.resBody || '') + c.toString('utf8').slice(0, 4096 - (entry.resBody || '').length);
            lbuf += dec.write(c);
            if (!bomChecked) {  // 老网关偶尔在流首吐 UTF-8 BOM,剥掉
                bomChecked = true;
                if (lbuf.charCodeAt(0) === 0xFEFF) { lbuf = lbuf.slice(1); entry.sseFix = (entry.sseFix || 0) + 1; }
            }
            let idx;
            while ((idx = lbuf.indexOf('\n')) >= 0) {
                const line = fixLine(lbuf.slice(0, idx + 1));
                lbuf = lbuf.slice(idx + 1);
                if (!sawDone && line.includes('[DONE]')) sawDone = true;
                analyze(line);
                emit(line);
            }
        });
        ur.on('end', () => {
            if (entry.ms != null) return;   // 已被空闲超时收尾
            lbuf += dec.end();
            if (!bomChecked && lbuf.charCodeAt(0) === 0xFEFF) { lbuf = lbuf.slice(1); entry.sseFix = (entry.sseFix || 0) + 1; }
            if (lbuf) { const line = fixLine(lbuf); if (!sawDone && line.includes('[DONE]')) sawDone = true; analyze(line); emit(line); }
            if (needBlank) safeWrite(res, '\n');
            if (!sawDone) { safeWrite(res, DONE); entry.injected = true; }
            // 判定:上游到底吐了什么
            const s = entry.stats || { events: 0, contentChars: 0, errorPayloads: 0 };
            entry.verdict = s.errorPayloads ? 'upstream-error-payload'
                : s.events === 0 ? 'empty-stream'
                : s.contentChars === 0 ? 'EMPTY-CONTENT(空响应)' : 'ok';
            entry.ms = Date.now() - started;
            logLine(entry);
            safeEnd(res);
        });
        ur.on('error', (e) => { if (entry.ms != null) return; entry.err = 'upstream-resp: ' + e.message; entry.ms = Date.now() - started; logLine(entry); try { res.end(); } catch (x) {} });
    }
    function sendUpstream(headers) {
        const up = proto.request({
            hostname: upstream.hostname,
            port: upstream.port || (upstream.protocol === 'https:' ? 443 : 80),
            path: upstream.pathname.replace(/\/+$/, '') + p,
            method: req.method,
            headers
        }, onUpstream);
        // socket 空闲超时:覆盖"请求发出后无响应"与"SSE 中途静默"两类挂死
        if (UPSTREAM_IDLE_MS > 0) up.setTimeout(UPSTREAM_IDLE_MS, () => {
            if (entry.ms != null) return;
            entry.err = `upstream idle ${UPSTREAM_IDLE_MS / 1000}s`;
            entry.injected = entry.sse;
            entry.verdict = 'upstream-stall(静默超时,补DONE收尾)';
            entry.ms = Date.now() - started;
            if (entry.sse) safeWrite(res, DONE);
            else { try { res.writeHead(504, { 'content-type': 'text/plain' }); } catch (x) {} safeWrite(res, 'llm-proxy: upstream idle timeout\n'); }
            logLine(entry);
            safeEnd(res);
            try { up.destroy(); } catch (x) {}
        });
        up.on('error', (e) => {
            if (entry.ms != null) return;
            entry.err = e.message; entry.ms = Date.now() - started; entry.status = 502;
            logLine(entry);
            try { res.writeHead(502, { 'content-type': 'text/plain' }); } catch (x) {}
            safeEnd(res);
        });
        return up;
    }

    // JSON 写请求一律收全量:既要归一化,也要把实际发出体存进调试日志
    // (排查"老网关不认哪个字段"全靠它)。体截断存 4KB。LLM_LOG_REQ_BODY=0 可关。
    const needBuffer = /^(POST|PUT|PATCH)$/i.test(req.method) &&
        /application\/json/i.test(req.headers['content-type'] || '') &&
        (STRIP.length || Object.keys(RENAME).length || Object.keys(SET_FIELDS).length || TOOL_OPS_ON || process.env.LLM_LOG_REQ_BODY !== '0');
    if (!needBuffer) {
        entry.headers = mask(fwdHeaders);
        const up = sendUpstream(fwdHeaders);
        req.pipe(up);
        return;
    }
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
        const body = Buffer.concat(chunks);
        const patched = normalizeBody(body, req.headers['content-type']);
        const out = patched ? Buffer.from(patched[0]) : body;
        if (patched) entry.patched = patched[1];
        entry._raw = out;                                        // 全量,供 /__debug/replay 重发
        entry.reqBody = out.slice(0, 8192).toString('utf8');     // 展示截断 8KB
        // 请求体摘要:dsh 到底送了什么 —— 系统提示词多长/带几个工具/顶层字段清单
        try {
            const j = JSON.parse(out.toString('utf8'));
            const msgs = j.messages || [];
            let sysChars = 0, userChars = 0;
            for (const m of msgs) {
                const c = typeof m.content === 'string' ? m.content : JSON.stringify(m.content || '');
                if (m.role === 'system') sysChars += c.length; else userChars += c.length;
            }
            entry.reqInfo = {
                model: j.model, stream: j.stream, msgs: msgs.length,
                sysChars, userChars, tools: (j.tools || []).length,
                bodyBytes: out.length, fields: Object.keys(j)
            };
        } catch (x) {}
        const h = { ...fwdHeaders };
        delete h['transfer-encoding'];
        h['content-length'] = out.length;
        entry.headers = mask(h);
        sendUpstream(h).end(out);
    });
    req.on('error', (e) => { entry.err = 'client-req: ' + e.message; logLine(entry); });
});
srv.listen(PORT, '127.0.0.1', () => console.log('[llm-proxy] :' + PORT + ' -> ' + UPSTREAM + '  debug: http://127.0.0.1:' + PORT + '/__debug'));
