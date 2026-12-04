// fix-paths.js — 把 bundle 里写死的 D:\project 路径改成实际解压位置
// 用法: node tools\fix-paths.js [bundle根目录]
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2).filter(a => a !== '--check-only');
const checkOnly = process.argv.includes('--check-only');
const root = path.resolve(args[0] || path.join(__dirname, '..'));

// 非 ASCII 安装路径护栏:cmd/dsh 链路对中文路径存在双编码窗口,
// 会在根目录生成乱码目录。检测到即拒绝并提示换纯英文路径。
if (/[^\x20-\x7E]/.test(root)) {
    console.error('[fix-paths] 安装路径含非 ASCII 字符: ' + root);
    console.error('[fix-paths] 请把包解压到纯英文路径(如 D:\\dsh-agent\\)再重跑 install');
    process.exit(2);
}
if (checkOnly) process.exit(0);
let touched = [];

// 0) 读 env.properties,取 MODEL_NAME 等会写进 patch.yml 的值
//    位置优先 DSH_ENV_FILE(与启动脚本同一约定),回退包内 env\env.properties。
//    顺手清洗编码:BOM / UTF-16(记事本"Unicode"保存)会毁掉 for /f 的键名,
//    导致 MODEL_BASE_URL 为空,dsh 静默回落到 api.deepseek.com
const envCandidates = [process.env.DSH_ENV_FILE, path.join(root, 'env', 'env.properties'),
    process.platform === 'win32' ? 'D:\\project\\env\\env.properties' : null];
const envFile = envCandidates.find(p => p && fs.existsSync(p)) || envCandidates[1];
function envVal(key) {
    try {
        const t = fs.readFileSync(envFile, 'utf8');
        const m = t.match(new RegExp('^\\s*' + key + '\\s*=\\s*(.+)\\s*$', 'm'));
        return m ? m[1].trim().replace(/^["']|["']$/g, '') : '';
    } catch (e) { return ''; }
}
// -1) SEA 快照前缀自适应: Windows CI 出的 SEA 挂 /C:/snapshot,linux 原生构建挂 /snapshot
//     dsh-home 里几千个桩文件(entry-N.js/index.js/package.json)写死了 file:/// 前缀,
//     按 runtime/dsh 二进制内嵌的前缀统一改写,幂等
try {
    const dshDir = path.join(root, 'runtime', 'dsh');
    const bin = fs.readdirSync(dshDir).map(f => path.join(dshDir, f))
        .find(f => /deepseek-harness-sdk-runtime-/.test(f) && !/-rg(\.exe)?$/.test(f));
    if (bin) {
        const buf = fs.readFileSync(bin);
        // 判定按可执行格式,不扫路径串——串探测不可靠:
        // 'C:/snapshot/deepseek-harness' 在本版 Windows 二进制里 0 命中,
        // 且 '/snapshot/...' 是其子串会误命中。Node SEA 挂载根是定死的:
        // Windows PE → C:/snapshot;ELF/Mach-O → /snapshot
        const isPE = buf.length > 1 && buf[0] === 0x4d && buf[1] === 0x5a; // 'MZ'
        const isELF = buf.length > 3 && buf[0] === 0x7f && buf[1] === 0x45 && buf[2] === 0x4c && buf[3] === 0x46;
        const isMachO = buf.length > 3 && ((buf.readUInt32BE(0) & 0xfffffffe) === 0xfeedface || buf.readUInt32BE(0) === 0xcafebabe);
        const snapPrefix = (isELF || isMachO) && !isPE ? 'file:///snapshot' : 'file:///C:/snapshot';
        const fromPrefix = snapPrefix === 'file:///C:/snapshot' ? 'file:///snapshot' : 'file:///C:/snapshot';
        let fixed = 0;
        (function sweep(dir) {
            for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
                const p = path.join(dir, e.name);
                if (e.isDirectory()) sweep(p);
                else if (/\.(js|mjs|cjs|json)$/.test(e.name)) {
                    const t = fs.readFileSync(p, 'utf8');
                    if (t.includes(fromPrefix)) { fs.writeFileSync(p, t.split(fromPrefix).join(snapPrefix)); fixed++; }
                }
            }
        })(path.join(root, 'dsh-home', 'profiles'));
        if (fixed) touched.push(`snapshot 桩→${snapPrefix}(${fixed} 文件)`);

        // -1.5) SEA 缺包断链: linux-x64 构建的 SEA 缺 @deepseek-ai/dsh-session-title-llm,
        //       而 first-prompt-llm 的 SEA lib 顶层 import 它,boot 时整条加载链挂掉。
        //       cordis.patch.yml 里 entry session-title-llm 本来就 disabled,
        //       把它的 loader 桩改成 no-op,跳过 import 即可(功能不受影响)。
        // {缺失包: 依赖它的 loader 桩包}
        const missing = { 'dsh-session-title-llm': 'dsh-session-title-first-prompt-llm' };
        for (const [pkg, stubPkg] of Object.entries(missing)) {
            if (buf.includes(Buffer.from(pkg + '/lib'))) continue;
            const stub = path.join(root, 'dsh-home', 'profiles', 'node_modules',
                '@deepseek-ai', stubPkg, 'entry-0.js');
            if (fs.existsSync(stub) && fs.readFileSync(stub, 'utf8').includes('/snapshot/')) {
                fs.writeFileSync(stub,
                    '// disabled entry: SEA lacks ' + pkg + ' - bypass its import chain\nexport default {}\n');
                touched.push(stub.split(path.sep).slice(-2).join('/') + ' noop(SEA 缺 ' + pkg + ')');
            }
        }
    }
} catch (e) { /* runtime 缺失时跳过 */ }

try {
    const buf = fs.readFileSync(envFile);
    let txt = null;
    if (buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF) txt = buf.slice(3).toString('utf8');
    else if (buf[0] === 0xFF && buf[1] === 0xFE) txt = buf.slice(2).toString('utf16le');
    else if (buf[0] === 0xFE && buf[1] === 0xFF) {
        const le = Buffer.allocUnsafe(buf.length - 2);
        for (let i = 2, j = 0; i + 1 < buf.length; i += 2, j += 2) { le[j] = buf[i + 1]; le[j + 1] = buf[i]; }
        txt = le.toString('utf16le');
    }
    if (txt !== null) { fs.writeFileSync(envFile, txt); touched.push('env.properties(去 BOM/转码)'); }
} catch (e) { /* env.properties 缺失时跳过 */ }
const modelName = envVal('MODEL_NAME');

// 1) cordis.patch.yml: presets-shipped 绝对路径 + 默认模型名 + llm-proxy 端口重写
//    web/headless 两个 profile 都要跟 LLM_PROXY_PORT 走(默认 8091),否则改端口后 headless 仍打旧端口
for (const profile of ['web', 'headless']) {
const patch = path.join(root, 'dsh-home', 'profiles', profile, 'cordis.patch.yml');
if (fs.existsSync(patch)) {
    let t = fs.readFileSync(patch, 'utf8');
    const before = t;
    const presetsPath = process.platform === 'win32'
        ? root.replace(/\\/g, '\\\\') + '\\\\dsh-home\\\\presets-shipped'
        : root + '/dsh-home/presets-shipped';
    t = t.replace(/(?:[A-Za-z]:)?[\\/][^'"\r\n]*?dsh-home[\\/]+presets-shipped/g, presetsPath);
    // MODEL_NAME -> agent-default-model 块的 model: 行
    if (modelName) {
        t = t.replace(/(- id: agent-default-model[\s\S]*?\n\s*model:\s*)\S+/,
            '$1' + modelName);
    }
    // llm-deepseek provider: baseURL 指到本地代理(最高优先级,压过 $DEEPSEEK_BASE_URL
    // 和默认 api.deepseek.com),apiKeyEnv 改读 MODEL_API_KEY 跳过 credentials 旧记录
    const proxyPort = process.env.LLM_PROXY_PORT || '8091';
    const provRe = /- id: llm-deepseek[\s\S]*?(?=\n- |\s*$)/;
    if (provRe.test(t)) {
        t = t.replace(provRe, (blk) => {
            blk = blk.replace(/baseURL:\s*\S+/, "baseURL: 'http://127.0.0.1:" + proxyPort + "/v1'");
            if (/apiKeyEnv:/.test(blk)) blk = blk.replace(/apiKeyEnv:\s*\S+/, 'apiKeyEnv: MODEL_API_KEY');
            else blk = blk.trimEnd() + "\n    apiKeyEnv: MODEL_API_KEY\n";
            return blk;
        });
    } else {
        // retryPolicy:老网关慢,退避 10s 起步 30s 封顶,重试 3 次(dsh 默认 0.5s 起步 x5 太短)
        t = t.trimEnd() + "\n\n# llm-proxy 兼容层:dsh 固定打本地 :PORT,代理由 MODEL_BASE_URL 指真实网关\n- id: llm-deepseek\n  config:\n    baseURL: 'http://127.0.0.1:" + proxyPort + "/v1'\n    apiKeyEnv: MODEL_API_KEY\n    retryPolicy:\n      mode: normal\n      maxRetries: 3\n      backoff:\n        initialDelayMs: 10000\n        maxDelayMs: 30000\n";
    }
    if (t !== before) { fs.writeFileSync(patch, t); touched.push(profile + '/cordis.patch.yml'); }
}
}

// 2) workspace.json: 重置注册表(源机工作区路径在目标机无意义)
//    注意:必须是 dsh-storage-json 的单元格式(unit 头 + global + tables),
//    否则启动报 "unit 'workspace': missing or foreign unit header"
//    另:workspaceIds 为空时 UI 工作区选择器无可选项,故播种一个默认
//    工作区指向包内 workspace\ 目录。非破坏式:已有合法注册表且所有
//    工作区路径都在当前 root 下时保留原样(避免每次启动丢会话列表)。
const wsDir = path.join(root, 'dsh-home', 'storages');
fs.mkdirSync(wsDir, { recursive: true });
const wsFile = path.join(wsDir, 'workspace.json');
let keepWs = false;
try {
    const cur = JSON.parse(fs.readFileSync(wsFile, 'utf8'));
    if (cur.unit && cur.unit.name === 'workspace' && cur.unit.version === 2) {
        const tables = (cur.tables && cur.tables.workspaces) || {};
        const ids = (cur.global && cur.global.workspaceIds) || [];
        const rootLc = root.toLowerCase();
        keepWs = ids.length > 0 && ids.every(id =>
            tables[id] && String(tables[id].path).toLowerCase().startsWith(rootLc));
    }
} catch (e) { /* missing/corrupt -> rewrite below */ }
if (keepWs) {
    touched.push('workspace.json(保留已有)');
} else {
    const defaultWsDir = path.join(root, 'workspace');
    fs.mkdirSync(defaultWsDir, { recursive: true });
    const wsId = 'ws-default';
    const now = new Date().toISOString();
    fs.writeFileSync(wsFile, JSON.stringify({
        unit: { name: 'workspace', version: 2 },
        global: { initialized: true, workspaceIds: [wsId], archivedSessionIds: [] },
        tables: {
            workspaces: {
                [wsId]: {
                    path: defaultWsDir,
                    title: 'default',
                    sessionIds: [],
                    createdAt: now,
                    updatedAt: now
                }
            }
        }
    }, null, 2));
    touched.push('workspace.json(重置+默认工作区)');
}

// 3) 兜底: 扫其他 json/yml 里残留的 D:\project / D:/project
function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) {
            if (e.name !== 'node_modules' && e.name !== 'local-plugins') walk(p);
        } else if (/\.(yml|yaml|json)$/.test(e.name) && e.name !== 'package.json') {
            const t = fs.readFileSync(p, 'utf8');
            if (/D:[\\/]+project/i.test(t)) {
                fs.writeFileSync(p, t.replace(/D:[\\/]+project/gi, root.replace(/\\/g, '/')));
                touched.push(path.relative(root, p));
            }
        }
    }
}
walk(path.join(root, 'dsh-home'));

console.log('[fix-paths] root =', root);
console.log('[fix-paths] touched:', touched.join(', ') || '(无)');
