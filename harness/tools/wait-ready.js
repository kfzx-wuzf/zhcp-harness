// wait-ready.js — 等后端就绪再退出。local 模式等 localhost 端口;remote 模式按 SEM_*_URL 解析 host:port。
// 用法: node tools\wait-ready.js [--remote]
const net = require('net');

const remote = process.argv.includes('--remote');
const DEF = { meta: 8080, dbprog: 8081, bizapi: 8082, runtime: 8083, agent: 8085 };

let targets;
if (remote) {
    targets = [
        ['meta',    process.env.SEM_META_URL],
        ['dbprog',  process.env.SEM_DBPROG_URL],
        ['runtime', process.env.SEM_RUNTIME_URL],
        ['agent',   process.env.SEM_AGENT_URL],
    ].map(([name, url]) => {
        const u = new URL(url || `http://localhost:${DEF[name]}`);
        return { name: `${name}(${u.hostname})`, host: u.hostname, port: +u.port || 80, soft: true };
    });
} else {
    targets = [{ name: 'dbprog', host: '127.0.0.1', port: 8081, soft: false }];
}
{
    // shim-online 变体:shim 常驻远端,探测目标从 SEM_MCP_URL 解析(仍硬依赖)
    let shimHost = '127.0.0.1', shimPort = 8090;
    try {
        const u = new URL(process.env.SEM_MCP_URL || 'http://localhost:8090/mcp');
        shimHost = u.hostname; shimPort = +u.port || 8090;
    } catch {}
    targets.push({ name: `mcp-shim(${shimHost})`, host: shimHost, port: shimPort, soft: false });
}

const deadline = Date.now() + (remote ? 30000 : 90000);
const state = new Map(targets.map(t => [t, false]));

function probe(t) {
    return new Promise(res => {
        const s = net.connect(t.port, t.host);
        const fin = ok => { state.set(t, ok); res(); };
        s.on('connect', () => { s.end(); fin(true); });
        s.on('error', () => fin(false));
        s.setTimeout(4000, () => { s.destroy(); fin(false); });
    });
}

(async function loop() {
    while (Date.now() < deadline) {
        const down = targets.filter(t => !state.get(t));
        await Promise.all(down.map(probe));
        if ([...state.values()].every(Boolean)) {
            targets.forEach(t => console.log(`[ready] ${t.name} ${t.host}:${t.port}`));
            console.log('[ready] 全部就绪');
            process.exit(0);
        }
        await new Promise(r => setTimeout(r, 3000));
    }
    let hardFail = false;
    for (const t of targets) {
        const ok = state.get(t);
        console.log(`[${ok ? 'ready' : 'timeout'}] ${t.name} ${t.host}:${t.port}${!ok && t.soft ? ' (远程服务,仅警告)' : ''}`);
        if (!ok && !t.soft) hardFail = true;
    }
    process.exit(hardFail ? 1 : 0);
})();
