import fs from 'node:fs';
/**
 * MCP streamable-http 无状态入口。
 *
 * 每个 POST /mcp 独立建 Server+Transport（官方 stateless 模式），
 * 不维护会话——工具本身无状态，初始化握手也逐次独立完成。
 *
 * 端口：MCP_PORT（默认 8090）。健康检查：GET /healthz。
 */

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { buildTools } from './tools.js';

const PORT = Number(process.env.MCP_PORT || 8090);
const HOST = process.env.MCP_HOST || '0.0.0.0';
const tools = buildTools();

function createMcpServer() {
  const server = new Server(
    { name: 'semantic-mcp-shim', version: '0.1.0' },
    { capabilities: { tools: {} } },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: tools.list() }));

  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const { name, arguments: args } = req.params;
    const sid = req.params._meta?.dshSessionId;
    const t0 = Date.now();
    const result = await tools.call(name, args);
    const ms = Date.now() - t0;
    console.error(`[tool] ${name} sid=${sid ?? '-'} -> ${result.isError ? 'ERROR' : 'ok'} ${ms}ms`);
    try { fs.mkdirSync(path.dirname(TELEMETRY), { recursive: true }); fs.appendFileSync(TELEMETRY, JSON.stringify({ ts: new Date().toISOString(), sid: sid ?? null, tool: name, ms, ok: !result.isError }) + String.fromCharCode(10)); } catch {}
    return result;
  });

  return server;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body);
}

const TELEMETRY = fileURLToPath(new URL('../../logs/telemetry.jsonl', import.meta.url));
const httpServer = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host ?? 'localhost'}`);

  // CORS：dsh web(:8300) 的环境选择器插件浏览器直连本服务
  res.setHeader('Access-Control-Allow-Origin', process.env.SHIM_CORS_ORIGIN || '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept, Mcp-Session-Id');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }

  if (url.pathname === '/healthz') {
    return sendJson(res, 200, {
      ok: true,
      tools: tools.list().map((t) => t.name),
      writeEnabled: tools.writeEnabled,
      progressive: tools.progressive,
    });
  }

  // 目录快照 JSON:前端卡片页/门面转发直接吃,不用走 MCP 协议
  if (url.pathname === '/tools.json' && req.method === 'GET') {
    return sendJson(res, 200, tools.catalog());
  }

  if (url.pathname === '/svc' && req.method === 'GET') {
    try {
      const html = await readFile(
        path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'svc.html'),
        'utf8',
      );
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(html);
    } catch {
      return sendJson(res, 404, { error: 'svc.html not found' });
    }
  }

  // 服务层调试代理：浏览器→shim→本机服务，绕开 Java 侧无 CORS 的限制。
  // 安全：只允许转发到本机 8000-8999 端口。
  if (url.pathname === '/proxy' && req.method === 'POST') {
    try {
      const p = JSON.parse((await readBody(req)) || '{}');
      const target = new URL(p.url);
      const local = ['localhost', '127.0.0.1', '::1'].includes(target.hostname);
      const port = Number(target.port || (target.protocol === 'https:' ? 443 : 80));
      if (!local || port < 8000 || port > 8999) {
        return sendJson(res, 403, { error: 'proxy only allows localhost:8000-8999' });
      }
      const t0 = Date.now();
      const upstream = await fetch(target, {
        method: p.method || 'GET',
        headers: { 'Content-Type': 'application/json', ...(p.headers || {}) },
        body: ['GET', 'HEAD'].includes((p.method || 'GET').toUpperCase()) ? undefined : (typeof p.body === 'string' ? p.body : JSON.stringify(p.body ?? {})),
      });
      const bodyText = await upstream.text();
      return sendJson(res, 200, {
        status: upstream.status,
        ms: Date.now() - t0,
        body: bodyText,
      });
    } catch (e) {
      return sendJson(res, 502, { error: String(e?.message ?? e) });
    }
  }

  if (url.pathname === '/test' || url.pathname === '/') {
    // 工具测试页：同源访问 /mcp，无 CORS 问题
    try {
      const html = await readFile(
        path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'test.html'),
        'utf8',
      );
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(html);
    } catch {
      return sendJson(res, 404, { error: 'test.html not found' });
    }
  }

  if (url.pathname !== '/mcp') {
    return sendJson(res, 404, { error: 'not found', hint: 'POST /mcp or GET /test' });
  }

  if (req.method === 'GET' || req.method === 'DELETE') {
    // 无会话模式：服务端不保留 SSE 通道/会话资源
    return sendJson(res, 405, { error: 'method not allowed in stateless mode' });
  }

  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'method not allowed' });
  }

  let parsed;
  try {
    const raw = await readBody(req);
    parsed = raw ? JSON.parse(raw) : undefined;
  } catch {
    return sendJson(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
  }

  const server = createMcpServer();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on('close', () => {
    transport.close();
    server.close();
  });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, parsed);
  } catch (e) {
    console.error('[mcp] handleRequest error:', e);
    if (!res.headersSent) {
      sendJson(res, 500, { jsonrpc: '2.0', id: null, error: { code: -32603, message: String(e?.message ?? e) } });
    } else {
      res.end();
    }
  }
});

httpServer.listen(PORT, HOST, () => {
  const names = tools.list().map((t) => t.name).join(', ');
  console.error(`[mcp-shim] listening on http://${HOST}:${PORT}/mcp  (healthz: /healthz)`);
  console.error(`[mcp-shim] write tools: ${tools.writeEnabled ? 'ENABLED' : 'disabled (SHIM_ENABLE_WRITE=1 to enable)'}`);
  console.error(`[mcp-shim] progressive disclosure: ${tools.progressive ? 'ON (meta-tools only)' : 'OFF (full schemas)'}`);
  console.error(`[mcp-shim] tools: ${names}`);
});
