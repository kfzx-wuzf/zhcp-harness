// mock-ncas.js — 功能A/功能B 演示业务端点 mock
// :8089 认 X-NCAS-AppId=NCAS-A,:8098 认 NCAS-B;回包 returnCode=0000 + env 回声
const http = require('http');
const CONFS = { 8089: 'NCAS-A', 8098: 'NCAS-B' };
for (const [port, appId] of Object.entries(CONFS)) {
  http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const ok = req.headers['x-ncas-appid'] === appId;
      const reply = {
        returnCode: ok ? '0000' : 'E401',
        returnMsg: ok ? 'SUCCESS' : 'credential mismatch',
        env: port === '8089' ? '功能A' : '功能B',
        path: req.url,
        echo: body ? body.slice(0, 500) : null,
      };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(reply));
    });
  }).listen(Number(port), () => console.log(`mock-ncas :${port} appId=${appId}`));
}
