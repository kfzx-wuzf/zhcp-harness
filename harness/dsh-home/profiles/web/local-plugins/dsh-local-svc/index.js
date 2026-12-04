// dsh-local-svc 服务端半边:把本地轻服务收进 dsh web 门面(不再单独开 8098/8099)。
//   GET  /api/skills        技能目录(扫 SKILLS_DIR,默认 DSH_HOME/skills)
//   GET  /api/skill?n=      单技能完整 SKILL.md
//   GET  /api/tools         工具目录(转发 SHIM/tools.json;shim 挂降级 TOOLS_JSON 文件)
//   GET  /api/tool?n=       单工具 schema(同上源)
//   POST /api/call          {name,args} → 转发 shim tools/call → {ok,result}
//   GET  /files?p=<rel>     workspace 目录浏览(FILES_ROOT → cwd/workspace → cwd)
//   GET  /files/dl?p=<rel>  强制下载
// 鉴权:全部过 connection.requestRejection(与主站同闸);/api/* 加 CORS 头方便 Vue 跨源调用。
import { createReadStream, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { resolve, join, extname, basename, dirname, sep } from "node:path";
import { pathToFileURL } from "node:url";

const MIME = {
  ".txt": "text/plain", ".csv": "text/csv", ".json": "application/json",
  ".html": "text/html", ".md": "text/markdown", ".log": "text/plain",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".pdf": "application/pdf", ".png": "image/png", ".jpg": "image/jpeg",
  ".zip": "application/zip", ".gz": "application/gzip",
};
// 上游 shim 地址:SHIM_MCP_URL > SEM_MCP_URL(远程模式既定变量)> 本地默认。
// 指到远程 shim 时,/api/tools|tool|call 与 /tools.json 转发全部穿透到远程。
const SHIM = (process.env.SHIM_MCP_URL || process.env.SEM_MCP_URL || "http://127.0.0.1:8090/mcp").replace(/\/$/, "");
const TOOLS_JSON_URL = SHIM.replace(/\/mcp$/, "/tools.json");
const TOOLS_JSON_FILE = process.env.TOOLS_JSON || null;
const SKILLS_DIR = process.env.SKILLS_DIR
  || (process.env.DSH_HOME ? resolve(process.env.DSH_HOME, "skills") : resolve(process.cwd(), "dsh-home/skills"));

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const fmtSize = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1) + " MB" : n >= 1024 ? (n / 1024).toFixed(1) + " KB" : n + " B");
const json = (res, code, obj) => {
  res.writeHead(code, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": process.env.SVC_CORS_ORIGIN || "*",
    "Access-Control-Allow-Headers": "Content-Type, Accept",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  });
  res.end(JSON.stringify(obj));
};

function resolveRoot() {
  for (const base of [process.env.FILES_ROOT, resolve(process.cwd(), "workspace"), process.cwd()]) {
    if (base && existsSync(base)) return base;
  }
  return process.cwd();
}
const under = (root, rel) => {
  const abs = resolve(root, "." + rel);
  return abs === root || abs.startsWith(root + sep) ? abs : null;
};

// ---------- skills ----------
function listSkills() {
  const out = [];
  for (const d of readdirSync(SKILLS_DIR, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    const f = join(SKILLS_DIR, d.name, "SKILL.md");
    if (!existsSync(f)) continue;
    const meta = (readFileSync(f, "utf8").match(/^---\r?\n([\s\S]*?)\r?\n---/) || [])[1] || "";
    out.push({
      name: (meta.match(/^name:\s*(.+)$/m) || [])[1]?.trim() || d.name,
      description: (meta.match(/^description:\s*(.+)$/m) || [])[1]?.trim() || "",
      dir: d.name,
    });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
function skillDoc(name) {
  const f = join(SKILLS_DIR, name, "SKILL.md");
  if (!existsSync(f)) return null;
  const md = readFileSync(f, "utf8");
  const meta = (md.match(/^---\r?\n([\s\S]*?)\r?\n---/) || [])[1] || "";
  return { name, description: (meta.match(/^description:\s*(.+)$/m) || [])[1]?.trim() || "", markdown: md };
}

// ---------- tools ----------
const loadToolsFile = () => {
  try { return TOOLS_JSON_FILE && existsSync(TOOLS_JSON_FILE) ? JSON.parse(readFileSync(TOOLS_JSON_FILE, "utf8")) : null; }
  catch { return null; }
};
async function toolsCatalog() {
  try {
    const r = await fetch(TOOLS_JSON_URL, { signal: AbortSignal.timeout(8000) });
    if (r.ok) return { source: "shim", data: await r.json() };
    throw new Error(`shim ${r.status}`);
  } catch (e) {
    const j = loadToolsFile();
    if (j) return { source: "file", data: j };
    throw e;
  }
}
async function mcpCall(name, args) {
  const r = await fetch(SHIM, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "tool_call", arguments: { name, args } } }),
    signal: AbortSignal.timeout(Number(process.env.SVC_CALL_TIMEOUT_MS || 120000)),
  });
  const raw = await r.text();
  const m = raw.match(/data: (.*)/);
  return JSON.parse(m ? m[1] : raw);
}

// ---------- files ----------
function browse(res, root, rel) {
  const dir = under(root, rel);
  if (!dir || !existsSync(dir)) { res.writeHead(404); return res.end("not found"); }
  const st = statSync(dir);
  if (!st.isDirectory()) { res.writeHead(302, { Location: "/files/dl?p=" + encodeURIComponent(rel) }); return res.end(); }
  const entries = readdirSync(dir, { withFileTypes: true })
    .map((e) => { let size = -1; try { size = statSync(join(dir, e.name)).size; } catch {} return { name: e.name, dir: e.isDirectory(), size }; })
    .sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name));
  const rows = entries.map((e) => {
    const href = esc(join(rel, e.name).replace(/\\/g, "/"));
    return e.dir
      ? `<tr><td>📁 <a href="/files?p=${encodeURIComponent(href + "/")}">${esc(e.name)}/</a></td><td></td></tr>`
      : `<tr><td>📄 <a href="/files/dl?p=${encodeURIComponent(href)}">${esc(e.name)}</a></td><td>${fmtSize(e.size)}</td></tr>`;
  }).join("\n");
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
  res.end(`<!doctype html><meta charset="utf-8"><title>files ${esc(rel)}</title>
<style>body{font:14px/1.7 system-ui;max-width:840px;margin:24px auto;padding:0 16px}
table{border-collapse:collapse;width:100%}td{border-top:1px solid #eee;padding:5px 8px}
a{color:#0366d6;text-decoration:none}a:hover{text-decoration:underline}
.up{color:#888}.root{color:#888;font-size:12px}</style>
<h3>${esc(rel === "/" ? root : rel)}</h3>
<table>${rel !== "/" ? `<tr><td class="up"><a href="/files?p=${encodeURIComponent((dirname(rel) === "\\" ? "/" : dirname(rel).replace(/\\/g, "/")) + "/")}">..</a></td><td></td></tr>` : ""}
${rows}</table>
<p class="root">dsh-local-svc · root=${esc(root)} · 主站鉴权同源</p>`);
}
function download(res, root, rel) {
  const abs = under(root, rel);
  let st;
  try { st = abs && statSync(abs); } catch {}
  if (!st?.isFile()) { res.writeHead(404); return res.end("not found"); }
  res.writeHead(200, {
    "Content-Type": MIME[extname(abs).toLowerCase()] ?? "application/octet-stream",
    "Content-Length": st.size,
    "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(basename(abs))}`,
  });
  createReadStream(abs).pipe(res);
}

function apply(ctx) {
  const connection = ctx.connection ?? Reflect.get(ctx, "connection");
  const rejected = (req, res) => {
    const r = connection?.requestRejection?.(req);
    if (r === undefined && connection?.requestRejection) return false;
    res.writeHead(r ?? 403);
    res.end(r === 401 ? "unauthorized" : "forbidden");
    return true;
  };
  const reg = (path, handler) => ctx.effect(() => ctx.webServer.register({ kind: "exact", path, handler }), `local-svc: ${path}`);
  const readBody = (req) => new Promise((ok) => { let s = ""; req.on("data", (c) => (s += c)); req.on("end", () => ok(s)); });
  const corsPre = (req, res) => {
    if (req.method !== "OPTIONS") return false;
    res.writeHead(204, {
      "Access-Control-Allow-Origin": process.env.SVC_CORS_ORIGIN || "*",
      "Access-Control-Allow-Headers": "Content-Type, Accept",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    });
    res.end(); return true;
  };

  reg("/api/skills", (req, res) => {
    if (corsPre(req, res) || rejected(req, res)) return;
    if (!existsSync(SKILLS_DIR)) return json(res, 200, { skills: [], warning: `SKILLS_DIR not found: ${SKILLS_DIR}` });
    json(res, 200, { skills: listSkills() });
  });
  reg("/api/skill", (req, res) => {
    if (corsPre(req, res) || rejected(req, res)) return;
    const n = new URL(String(req.url), "http://x").searchParams.get("n") || "";
    const d = /^[\w.-]+$/.test(n) ? skillDoc(n) : null;
    d ? json(res, 200, d) : json(res, 404, { error: `skill not found: ${n}` });
  });
  reg("/api/tools", async (req, res) => {
    if (corsPre(req, res) || rejected(req, res)) return;
    try {
      const { source, data } = await toolsCatalog();
      json(res, 200, { source, ...(data.tools ? { tools: data.tools, metaTools: data.metaTools } : data) });
    } catch (e) { json(res, 502, { error: String(e?.message ?? e) }); }
  });
  reg("/api/tool", async (req, res) => {
    if (corsPre(req, res) || rejected(req, res)) return;
    const n = new URL(String(req.url), "http://x").searchParams.get("n") || "";
    try {
      const { source, data } = await toolsCatalog();
      const t = (data.tools || []).find((x) => x.name === n);
      t ? json(res, 200, { source, ...t }) : json(res, 404, { error: `tool not found: ${n}` });
    } catch (e) { json(res, 502, { error: String(e?.message ?? e) }); }
  });
  reg("/api/call", async (req, res) => {
    if (corsPre(req, res) || rejected(req, res)) return;
    if (req.method !== "POST") { json(res, 405, { error: "POST only" }); return; }
    const b = JSON.parse((await readBody(req)) || "{}");
    if (!b.name) return json(res, 400, { error: 'missing "name"' });
    try {
      const r = await mcpCall(b.name, b.args ?? {});
      if (r.error) return json(res, 200, { ok: false, error: r.error });
      const text = r.result?.content?.map((c) => c.text ?? "").join("\n") ?? "";
      let data; try { data = JSON.parse(text); } catch { data = text; }
      json(res, 200, { ok: true, name: b.name, result: data });
    } catch (e) { json(res, 502, { ok: false, error: String(e?.message ?? e) }); }
  });

  reg("/files", (req, res) => {
    if (rejected(req, res)) return;
    const p = new URL(String(req.url), "http://x").searchParams.get("p") || "/";
    browse(res, resolveRoot(), p);
  });
  reg("/files/dl", (req, res) => {
    if (rejected(req, res)) return;
    const p = new URL(String(req.url), "http://x").searchParams.get("p") || "";
    download(res, resolveRoot(), p);
  });

  // 内网扩展路由目录:<workspace>/svc-routes/*.mjs(SVC_ROUTES_DIR 可指别处)。
  // 每个文件 default 导出 {path, methods?, handler(req,res,svc)} 或其数组;
  // handler 自动过 corsPre+rejected(与内置路由同闸),svc={json,esc,resolveRoot,url}。
  // 发行版升级只覆盖本文件,workspace 全程保留——内网新接口丢此目录即挂进 8300。
  const svc = { json, esc, resolveRoot, url: (req) => new URL(String(req.url), "http://x") };
  const routesDir = process.env.SVC_ROUTES_DIR || join(resolveRoot(), "svc-routes");
  if (existsSync(routesDir)) {
    (async () => {
      for (const f of readdirSync(routesDir).filter((x) => x.endsWith(".mjs")).sort()) {
        try {
          const mod = (await import(pathToFileURL(join(routesDir, f)).href)).default;
          for (const r of Array.isArray(mod) ? mod : [mod]) {
            if (!r?.path || typeof r.handler !== "function") continue;
            const methods = r.methods ? new Set(r.methods) : null;
            reg(r.path, (req, res) => {
              if (corsPre(req, res) || rejected(req, res)) return;
              if (methods && !methods.has(req.method)) { res.writeHead(405); return res.end(); }
              return r.handler(req, res, svc);
            });
          }
        } catch (e) { console.error(`local-svc: route file ${f} failed:`, e?.message ?? e); }
      }
    })();
  }
}

apply.inject = ["webServer", "connection"];
export default apply;
