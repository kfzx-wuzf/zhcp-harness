// wait-url.js — 轮询 dsh 日志,抓到带 token 的 URL 就开浏览器
// 用法: node tools\wait-url.js logs\dsh.log
const fs = require('fs');
const { exec } = require('child_process');

const log = process.argv[2];
const deadline = Date.now() + 120000;
const re = /https?:\/\/127\.0\.0\.1:8300\/\?token=\S+/;

(function poll() {
    let m = null;
    try { m = fs.readFileSync(log, 'utf8').match(re); } catch {}
    if (m) {
        const url = m[0].replace(/[ '"\]]+$/, '');
        console.log('\n>>> 打开: ' + url + '\n');
        exec('start "" "' + url + '"');
        process.exit(0);
    }
    if (Date.now() > deadline) { console.log('[wait-url] 超时,手动看 logs\\dsh.log 找 token URL'); process.exit(1); }
    setTimeout(poll, 1000);
})();
