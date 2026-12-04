// dsh-workspace-create host 半面:
//   GET  /__dirs?p=<path>   列目录(默认 FILES_ROOT → <cwd>/workspace → cwd)
//                          p 指向已存在目录 → {mode:"list"};不存在 → 按"父目录+前缀"过滤返回 {mode:"suggest"}(输入补全)
//   POST /__mkdir           {parent,name} 新建文件夹(名称校验,禁分隔符)
// 鉴权与 /__dl 同闸(connection.requestRejection,401/403)。
import { readdirSync, statSync, mkdirSync } from "node:fs";
import { resolve, dirname, join, basename } from "node:path";

function apply(ctx) {
  const connection = ctx.connection;
  const rejected = (req, res) => {
    const r = connection?.requestRejection?.(req);
    if (r === undefined && connection?.requestRejection) return false;
    res.writeHead(r ?? 403);
    res.end(r === 401 ? "unauthorized" : "forbidden");
    return true;
  };
  const json = (res, code, obj) => {
    res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-cache" });
    res.end(JSON.stringify(obj));
  };
  const readDirs = (abs, prefix) => readdirSync(abs, { withFileTypes: true })
    .filter(e => e.isDirectory() && !e.name.startsWith(".")
      && (prefix == null || e.name.toLowerCase().startsWith(prefix)))
    .map(e => ({ name: e.name, path: join(abs, e.name) }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const list = (res, abs) => {
    let st;
    try { st = statSync(abs); } catch { }
    if (st?.isDirectory()) {
      try { return json(res, 200, { mode: "list", path: abs, parent: dirname(abs), dirs: readDirs(abs) }); }
      catch (e) { return json(res, 500, { error: String(e?.message ?? e), path: abs }); }
    }
    // p 未指向已存在目录:按 Sonarr allowFoldersWithoutTrailingSlashes 语义,
    // 以 basename(p) 为前缀在 dirname(p) 里过滤 → 输入补全
    const parentDir = dirname(abs), prefix = basename(abs).toLowerCase();
    try { if (!statSync(parentDir).isDirectory()) throw 0; }
    catch { return json(res, 404, { error: "not a directory", path: abs }); }
    try { return json(res, 200, { mode: "suggest", path: parentDir, dirs: readDirs(parentDir, prefix) }); }
    catch (e) { return json(res, 500, { error: String(e?.message ?? e), path: parentDir }); }
  };

  ctx.effect(() => ctx.webServer.register({
    kind: "exact",
    path: "/__dirs",
    handler: (req, res) => {
      if (rejected(req, res)) return;
      if (req.method !== "GET") { res.writeHead(405); res.end(); return; }
      const raw = new URL(String(req.url), "http://localhost").searchParams.get("p");
      list(res, resolve(raw || process.env.FILES_ROOT || resolve(process.cwd(), "workspace")));
    }
  }), "workspace-create: /__dirs route");

  ctx.effect(() => ctx.webServer.register({
    kind: "exact",
    path: "/__mkdir",
    handler: (req, res) => {
      if (rejected(req, res)) return;
      if (req.method !== "POST") { res.writeHead(405); res.end(); return; }
      let body = "";
      req.on("data", c => { body += c; if (body.length > 4096) req.destroy(); });
      req.on("end", () => {
        let parent, name;
        try { ({ parent, name } = JSON.parse(body || "{}")); } catch { }
        name = String(name ?? "").trim();
        if (!parent || !name) return json(res, 400, { error: "missing parent/name" });
        if (/[\/:*?"<>|]/.test(name) || name === "." || name === "..")
          return json(res, 400, { error: "invalid name" });
        const abs = resolve(parent);
        try {
          if (!statSync(abs).isDirectory()) throw 0;
        } catch { return json(res, 404, { error: "parent not a directory", path: abs }); }
        const target = join(abs, name);
        try { mkdirSync(target); } catch (e) { return json(res, 400, { error: String(e?.message ?? e), path: target }); }
        json(res, 200, { ok: true, path: target });
      });
    }
  }), "workspace-create: /__mkdir route");
}

apply.inject = ["webServer", "connection"];
export default apply;
