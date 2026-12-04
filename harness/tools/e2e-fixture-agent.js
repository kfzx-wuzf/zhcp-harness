// e2e-fixture-agent.js — 真实模型 e2e:让 MODEL_BASE_URL 上的真模型自主选择
// fixture_* 工具完成任务。工具经 MCP shim(8090)转发到 8085 → 真实 MySQL。
// 用法: node e2e-fixture-agent.js "<任务指令>" [maxRounds]
// 需要 env: MODEL_API_KEY / MODEL_BASE_URL / MODEL_NAME

const MCP_URL = process.env.MCP_URL || 'http://localhost:8090/mcp';
const LLM_URL = (process.env.MODEL_BASE_URL || '').replace(/\/+$/, '') + '/chat/completions';
const MODEL = process.env.MODEL_NAME || 'mimo-v2.6-flash';
const KEY = process.env.MODEL_API_KEY;

if (!KEY || !process.env.MODEL_BASE_URL) {
  console.error('need MODEL_API_KEY + MODEL_BASE_URL env');
  process.exit(1);
}

// ---- MCP ----
let mcpId = 0;
async function mcpCall(method, params) {
  const r = await fetch(MCP_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++mcpId, method, params }),
  });
  const text = await r.text();
  const line = text.split('\n').find((l) => l.startsWith('data:'));
  return line ? JSON.parse(line.slice(5).trim()) : JSON.parse(text);
}
async function shimTool(name, args) {
  const r = await mcpCall('tools/call', { name: 'tool_call', arguments: { name, args } });
  const c = r.result?.content?.[0]?.text ?? r.result ?? r.error ?? r;
  return typeof c === 'string' ? c : JSON.stringify(c);
}

// ---- 工具面(与 shim inputSchema 对齐) ----
const tools = [
  { type: 'function', function: {
    name: 'fixture_lookup',
    description: '查业务权威案例(造数/发报文前先查):kind=dataset多表造数/payload接口报文。命中返回content底座+vars可变点+expected;未命中走常规路径。',
    parameters: { type: 'object', properties: {
      kind: { type: 'string', enum: ['dataset', 'payload'] },
      name: { type: 'string', description: '案例名模糊匹配' },
      env: { type: 'string' }, target: { type: 'string' } } },
  } },
  { type: 'function', function: {
    name: 'fixture_apply',
    description: '权威造数案例入库:patch只填{变量名:值},变量名必须在案例vars内;服务端打补丁后按workEnv路由事务执行。',
    parameters: { type: 'object', properties: {
      name: { type: 'string' }, env: { type: 'string' },
      patch: { type: 'object' }, workEnv: { type: 'string', description: '如 功能A' } },
    required: ['name'] },
  } },
  { type: 'function', function: {
    name: 'fixture_send',
    description: '权威报文案例上送:patch只填{变量名:值},限案例vars内;服务端打补丁走apigen全链。dryRun=true只组报文。',
    parameters: { type: 'object', properties: {
      name: { type: 'string' }, env: { type: 'string' },
      patch: { type: 'object' }, apiName: { type: 'string' },
      apiVersion: { type: 'string' }, datasourceKey: { type: 'string' },
      dryRun: { type: 'boolean' }, workEnv: { type: 'string' } },
    required: ['name'] },
  } },
];

// ---- 主循环 ----
async function main() {
  const task = process.argv[2];
  const maxRounds = parseInt(process.argv[3] || '8', 10);
  const messages = [
    { role: 'system', content:
      '你是测试平台助手。造数或发接口报文时:先 fixture_lookup 查权威案例,' +
      '命中则按其 vars 只填 {变量名:值} 的 patch 交给 fixture_apply/fixture_send 执行;' +
      '未命中再自行探索。环境用 workEnv 参数(如 功能A)。不要自己拼 SQL 或完整报文。' },
    { role: 'user', content: task },
  ];
  for (let round = 1; round <= maxRounds; round++) {
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${KEY}` };
    if (process.env.LLM_HEADER_x_opencode_session) {
      headers['x-opencode-session'] = process.env.LLM_HEADER_x_opencode_session;
    }
    const r = await fetch(LLM_URL, {
      method: 'POST',
      headers,
      body: JSON.stringify({ model: MODEL, messages, tools, tool_choice: 'auto', stream: false }),
    });
    const data = await r.json();
    const msg = data.choices?.[0]?.message;
    if (!msg) { console.log('LLM_ERROR', JSON.stringify(data).slice(0, 500)); return; }
    messages.push(msg);
    const calls = msg.tool_calls || [];
    if (!calls.length) {
      console.log(`\n=== round ${round} FINAL ===\n${msg.content}`);
      return;
    }
    console.log(`--- round ${round}: ${calls.map((c) => c.function.name).join(', ')} ---`);
    for (const c of calls) {
      let args = {};
      try { args = JSON.parse(c.function.arguments || '{}'); } catch {}
      console.log(`>> ${c.function.name}(${JSON.stringify(args)})`);
      const out = await shimTool(c.function.name, args);
      console.log(`<< ${out.slice(0, 400)}`);
      messages.push({ role: 'tool', tool_call_id: c.id, content: out });
    }
  }
  console.log('MAX_ROUNDS reached');
}
main().catch((e) => { console.error('E2E_FAIL', e); process.exit(1); });
