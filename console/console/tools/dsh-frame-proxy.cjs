// dsh frame proxy:让 dsh web 能被嵌进工作台 iframe。
//   - 剥 x-frame-options / CSP frame-ancestors
//   - 改写 Host / Origin / Location
//   - 转发 WebSocket upgrade(dsh 流式走 WS)
//   - ★ 代理自持会话:token→cookie 兑换在代理内完成并缓存,
//     上游请求统一注入该 cookie;浏览器不需要也不收 dsh cookie
//     (免疫 SameSite/第三方cookie/localhost-vs-127 所有坑)
//
//   DSH_FRAME_PORT(默认8399) DSH_TARGET(默认http://127.0.0.1:8300)
//   DSH_TOKEN_LOG(dsh日志,捞 token= 用)
// 用法: node tools/dsh-frame-proxy.cjs
const http = require('http')
const net = require('net')
const fs = require('fs')
const { URL } = require('url')

const PORT = +(process.env.DSH_FRAME_PORT || 8399)
const TARGET = new URL(process.env.DSH_TARGET || 'http://127.0.0.1:8300')
const TOKEN_LOG = process.env.DSH_TOKEN_LOG || ''
const THOST = TARGET.hostname
const TPORT = +(TARGET.port || 80)

function latestToken() {
  try {
    const m = fs.readFileSync(TOKEN_LOG, 'utf8').match(/token=([A-Za-z0-9_-]+)/g)
    return m ? m[m.length - 1].slice(6) : null
  } catch { return null }
}

// ---------- 自持会话 ----------
let sessionCookie = null        // "name=value" 形式,注入上游请求

// 用 cookie 打上游 / 验证有效性
function probe(cookie, cb) {
  const t = http.request({
    host: THOST, port: TPORT, path: '/', method: 'GET',
    headers: cookie ? { cookie } : {}
  }, (ure) => { ure.resume(); cb(ure.statusCode === 200) })
  t.on('error', () => cb(false))
  t.end()
}

// token 兑换出新会话 cookie
function exchange(cb) {
  const tok = latestToken()
  if (!tok) return cb(null)
  const ex = http.request({ host: THOST, port: TPORT, path: '/?token=' + tok, method: 'GET' }, (ure) => {
    const sc = ure.headers['set-cookie']
    ure.resume()
    if (sc && sc[0]) {
      sessionCookie = String(sc[0]).split(';')[0]
      return cb(sessionCookie)
    }
    cb(null)
  })
  ex.on('error', () => cb(null))
  ex.end()
}

// 保证有可用会话:现有 cookie 先试,失效则兑换(一次)
function ensureSession(cb) {
  if (!sessionCookie) return exchange(cb)
  probe(sessionCookie, (ok) => (ok ? cb(sessionCookie) : exchange(cb)))
}

function fetchUpstream(req, cookie, cb) {
  const headers = { ...req.headers, host: `${THOST}:${TPORT}` }
  if (cookie) headers.cookie = cookie          // 覆盖浏览器带来的死cookie
  // 同源伪装:dsh 对 POST 有 CSRF 校验,origin/referer 必须指向 :8300
  if (headers.origin) headers.origin = `${TARGET.protocol}//${THOST}:${TPORT}`
  if (headers.referer) headers.referer = String(headers.referer).replace(`${req.headers.host}`, `${THOST}:${TPORT}`)
  const up = http.request({ host: THOST, port: TPORT, method: req.method, path: req.url, headers }, cb)
  up.on('error', () => cb(null))
  return up
}

// compat 兼容脚本:老内核浏览器缺的现代 API 全在这一个文件,
// 由本代理直接伺服,注入 dsh HTML 的 <script src> 指向本站同源路径
const path = require('path')
const COMPAT_FILE = [
  path.join(__dirname, '..', 'frontend', 'console', 'public', 'browser-compat.js'), // 部署包布局 console-tools/
  path.join(__dirname, '..', 'public', 'browser-compat.js')                          // 源码布局 tools/
].find((p) => fs.existsSync(p)) || null

const server = http.createServer((req, res) => {
  // 兼容脚本由代理自己发,不走上游
  if (req.url === '/browser-compat.js' && COMPAT_FILE) {
    const body = fs.readFileSync(COMPAT_FILE)
    res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8', 'content-length': body.length, 'cache-control': 'no-cache' })
    return res.end(body)
  }
  ensureSession((cookie) => {
    if (!cookie) { res.writeHead(401); res.end('dsh: token log empty/dead, restart dsh'); return }
    console.log(`[req] ${req.method} ${req.url}`)
    const up = fetchUpstream(req, cookie, (ure) => {
      if (!ure) { res.writeHead(502); res.end('upstream error'); return }
      if (ure.statusCode === 401) {
        // 会话意外失效:兑换一次并重放原请求,对浏览器完全透明
        ure.resume()
        sessionCookie = null
        return ensureSession((c2) => {
          if (!c2) { res.writeHead(401); res.end('dsh: re-auth failed'); return }
          const up2 = fetchUpstream(req, c2, (ure2) => {
            if (!ure2) { res.writeHead(502); res.end('upstream error'); return }
            pipeReply(res, req, ure2)
          })
          req.pipe(up2)
        })
      }
      pipeReply(res, req, ure)
    })
    req.pipe(up)
  })
})

const POLYFILL = '<script src="/browser-compat.js"></script>'

function pipeReply(res, req, ure) {
  console.log(`[resp] ${req.method} ${req.url} -> ${ure.statusCode}`)
  const h = { ...ure.headers }
  delete h['x-frame-options']
  delete h['set-cookie']                    // dsh 的会话 cookie 不下发,代理自持
  if (h['content-security-policy'])
    h['content-security-policy'] = String(h['content-security-policy'])
      .replace(/frame-ancestors[^;]*(;|$)/gi, '')
  if (h.location) h.location = String(h.location).replace(`${THOST}:${TPORT}`, `${req.headers.host}`)
  const isHtml = /text\/html/i.test(String(h['content-type'] || ''))
  if (!isHtml) { res.writeHead(ure.statusCode, h); ure.pipe(res); return }
  // HTML 注入口:旧内核浏览器(奇安信等)先加载 /browser-compat.js 补现代 API
  const chunks = []
  ure.on('data', (c) => chunks.push(c))
  ure.on('end', () => {
    let buf = Buffer.concat(chunks)
    const enc = String(h['content-encoding'] || '')
    try {
      if (/gzip/i.test(enc)) buf = require('zlib').gunzipSync(buf)
      else if (/deflate/i.test(enc)) buf = require('zlib').inflateSync(buf)
    } catch { res.writeHead(ure.statusCode, h); res.end(buf); return }
    let body = buf.toString('utf8')
    body = body.includes('</head>')
      ? body.replace('</head>', POLYFILL + '</head>')
      : POLYFILL + body
    delete h['content-length']; delete h['content-encoding']
    h['content-length'] = Buffer.byteLength(body)
    res.writeHead(ure.statusCode, h)
    res.end(body)
  })
}

// WebSocket 透传(带会话 cookie)
server.on('upgrade', (req, sock, head) => {
  console.log(`[proxy] ws upgrade ${req.url}`)
  ensureSession((cookie) => {
    const lines = [`${req.method} ${req.url} HTTP/1.1`]
    for (const [k, v] of Object.entries(req.headers)) {
      let val = v
      if (k === 'host') val = `${THOST}:${TPORT}`
      else if (k === 'origin') val = `${TARGET.protocol}//${THOST}:${TPORT}`
      else if (k === 'cookie') val = cookie || v
      lines.push(`${k}: ${val}`)
    }
    if (cookie && !req.headers.cookie) lines.push(`cookie: ${cookie}`)
    lines.push('', '')
    const remote = net.connect(TPORT, THOST, () => {
      remote.write(lines.join('\r\n'))
      if (head && head.length) remote.write(head)
      remote.pipe(sock); sock.pipe(remote)
    })
    remote.on('error', () => sock.destroy())
    sock.on('error', () => remote.destroy())
  })
})

server.listen(PORT, () =>
  console.log(`[dsh-frame-proxy] :${PORT} -> ${TARGET.href} tokenLog=${TOKEN_LOG || 'off'} session=proxy-held`))
