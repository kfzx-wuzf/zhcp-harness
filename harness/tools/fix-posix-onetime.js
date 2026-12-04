// fix-posix-onetime.js — 一次性修补:Windows 打包的 dsh-home 在 posix 上的路径残留
// 幂等,可重复跑;同时自愈旧版脚本改坏的 "fil/snapshot/" 壳。
// 用法(在包根执行): node tools/fix-posix-onetime.js
const fs = require('fs');
const path = require('path');
const root = process.cwd();
let n = 0;
const walk = (d) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) { if (e.name !== '.bin') walk(p); continue; }
    let t;
    if (/\.(js|mjs|cjs)$/.test(e.name)) {
      t = fs.readFileSync(p, 'utf8');
      const s = t
        .replace(/fil\/snapshot\//g, 'file:///snapshot/')          // 自愈旧脚本改坏的
        .replace(/file:\/\/\/[A-Za-z]:\/snapshot\//g, 'file:///snapshot/') // file:///C:/snapshot/
        .replace(/(?<![A-Za-z:])[A-Za-z]:[\\/]+snapshot[\\/]+/g, '/snapshot/'); // 裸 C:\snapshot\
      if (s !== t) { fs.writeFileSync(p, s); n++; }
      continue;
    }
    if (/\.(yml|yaml|json|conf)$/.test(e.name) && e.name !== 'package.json') {
      t = fs.readFileSync(p, 'utf8');
      const s = t.replace(/(file:\/\/)?[A-Za-z]:[\\/]+[^"'\s]*?dsh-home/g,
        (m, f) => (f || '') + root + '/dsh-home');
      if (s !== t) { fs.writeFileSync(p, s); n++; }
    }
  }
};
walk('dsh-home');
console.log('fixed files:', n);
