// dsh-file-download 服务端半面:在 dsh webserver 上挂 /__dl/?p=<path> 下载路由。
// 背景:workspaceFiles.read 只有文本分页,binary 文件 UI 无任何取走途径。
// 鉴权复用 connection.requestRejection(与 /api、open-in-app 同闸,401/403)。
// 解析规则:p 为绝对路径直接用;相对路径按 FILES_ROOT → <cwd>/workspace → cwd
// 顺序找第一个存在的;仅放行常规文件。
import { createReadStream, existsSync, statSync } from "node:fs";
import { resolve, extname, basename } from "node:path";

const MIME = {
  ".txt": "text/plain", ".csv": "text/csv", ".json": "application/json",
  ".pdf": "application/pdf", ".png": "image/png", ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".zip": "application/zip", ".gz": "application/gzip", ".tar": "application/x-tar",
};

const ABS = /^(?:[A-Za-z]:[\\/]|\\\\|\/)/;

function resolveFile(p) {
  if (ABS.test(p)) return p;
  for (const base of [process.env.FILES_ROOT, resolve(process.cwd(), "workspace"), process.cwd()]) {
    if (!base) continue;
    const cand = resolve(base, p);
    if (existsSync(cand)) return cand;
  }
  return resolve(process.cwd(), p);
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
  ctx.effect(() => ctx.webServer.register({
    kind: "exact",
    path: "/__dl",
    handler: (req, res) => {
      if (rejected(req, res)) return;
      if (req.method !== "GET" && req.method !== "HEAD") {
        res.writeHead(405); res.end(); return;
      }
      const p = new URL(String(req.url), "http://localhost").searchParams.get("p");
      if (!p) { res.writeHead(400); res.end("missing p"); return; }
      const abs = resolveFile(p);
      let st;
      try { st = statSync(abs); } catch { }
      if (!st?.isFile()) { res.writeHead(404); res.end("not found"); return; }
      res.writeHead(200, {
        "Content-Type": MIME[extname(abs).toLowerCase()] ?? "application/octet-stream",
        "Content-Length": st.size,
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(basename(abs))}`,
        "Cache-Control": "no-cache",
      });
      if (req.method === "HEAD") return res.end();
      createReadStream(abs).pipe(res);
    }
  }), "file-download: /__dl route");
}

apply.inject = ["webServer", "connection"];
export default apply;
