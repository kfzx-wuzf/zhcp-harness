#!/usr/bin/env node
// serve-files.js — 把本机目录开成可浏览/下载的静态文件服务。
// 用途:dsh web 只提供文本预览,二进制产物(xlsx/zip/png 等)无法从 UI 取走;
//       本服务把 workspace 直接开成 HTTP,浏览器点链接即下载。
// 用法: node tools/serve-files.js [root-dir]
//   FILES_PORT  监听端口(默认 8099)
//   FILES_BIND  绑定地址(默认 0.0.0.0;仅本机用 127.0.0.1)
//   FILES_ROOT  根目录(同位置参数,默认 <包根>/workspace)
// 无鉴权——只在受信网段跑;不需要时 stop 即可。
import http from "node:http";
import { createReadStream, statSync, readdirSync, existsSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve, join, extname, basename, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const PKG_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ROOT = resolve(process.argv[2] ?? process.env.FILES_ROOT ?? join(PKG_ROOT, "workspace"));
const PORT = Number(process.env.FILES_PORT ?? 8099);
const BIND = process.env.FILES_BIND ?? "0.0.0.0";

const MIME = {
  ".txt": "text/plain", ".csv": "text/csv", ".json": "application/json",
  ".html": "text/html", ".md": "text/markdown", ".log": "text/plain",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".pdf": "application/pdf", ".png": "image/png", ".jpg": "image/jpeg",
  ".zip": "application/zip", ".gz": "application/gzip",
};

const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const fmtSize = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1) + " MB" : n >= 1024 ? (n / 1024).toFixed(1) + " KB" : n + " B");

function safePath(rel) {
  const abs = resolve(ROOT, "." + rel);
  return abs === ROOT || abs.startsWith(ROOT + "/") || abs.startsWith(ROOT + "\\") ? abs : null;
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  const rel = decodeURIComponent(url.pathname);

  if (rel.startsWith("/dl/")) {
    const abs = safePath(rel.slice(3));
    if (!abs || !existsSync(abs)) { res.writeHead(404); return res.end("not found"); }
    const st = statSync(abs);
    if (st.isDirectory()) { res.writeHead(400); return res.end("is a directory"); }
    res.writeHead(200, {
      "Content-Type": MIME[extname(abs).toLowerCase()] ?? "application/octet-stream",
      "Content-Length": st.size,
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(basename(abs))}`,
    });
    return createReadStream(abs).pipe(res);
  }

  const dir = safePath(rel);
  if (!dir || !existsSync(dir)) { res.writeHead(404); return res.end("not found"); }
  const st = statSync(dir);
  if (!st.isDirectory()) {
    res.writeHead(302, { Location: "/dl" + rel });
    return res.end();
  }

  const entries = readdirSync(dir, { withFileTypes: true })
    .map((e) => {
      let size = -1;
      try { size = statSync(join(dir, e.name)).size; } catch {}
      return { name: e.name, dir: e.isDirectory(), size };
    })
    .sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name));

  const rows = entries.map((e) => {
    const href = esc(join(rel, e.name).replace(/\\/g, "/"));
    return e.dir
      ? `<tr><td>📁 <a href="${href}/">${esc(e.name)}/</a></td><td></td></tr>`
      : `<tr><td>📄 <a href="/dl${href}">${esc(e.name)}</a></td><td>${fmtSize(e.size)}</td></tr>`;
  }).join("\n");

  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(`<!doctype html><meta charset="utf-8"><title>files ${esc(rel)}</title>
<style>body{font:14px/1.7 system-ui;max-width:840px;margin:24px auto;padding:0 16px}
table{border-collapse:collapse;width:100%}td{border-top:1px solid #eee;padding:5px 8px}
a{color:#0366d6;text-decoration:none}a:hover{text-decoration:underline}
.up{color:#888}.root{color:#888;font-size:12px}</style>
<h3>${esc(rel === "/" ? ROOT : rel)}</h3>
<table>${rel !== "/" ? `<tr><td class="up"><a href="${esc(dirname(rel) === "\\" ? "/" : dirname(rel).replace(/\\/g, "/"))}/">..</a></td><td></td></tr>` : ""}
${rows}</table>
<p class="root">serve-files · root=${esc(ROOT)} · 无鉴权,仅限受信网段</p>`);
});

server.listen(PORT, BIND, () => {
  try {
    const logsDir = join(PKG_ROOT, "logs");
    if (!existsSync(logsDir)) mkdirSync(logsDir, { recursive: true });
    writeFileSync(join(logsDir, "serve-files.pid"), String(process.pid));
  } catch {}
  console.log(`[serve-files] root=${ROOT}`);
  console.log(`[serve-files] http://${BIND === "0.0.0.0" ? "<本机IP>" : BIND}:${PORT}/  (Ctrl+C 停止)`);
});
