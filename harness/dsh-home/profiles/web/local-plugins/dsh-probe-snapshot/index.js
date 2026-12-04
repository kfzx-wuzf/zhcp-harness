// 把出厂 presets 从快照拷到真实目录(VFS readdir 返回字符串,靠 statSync 逐个判目录)
import { readdirSync, readFileSync, writeFileSync, statSync, mkdirSync, existsSync } from "node:fs";
import { join } from "node:path";
const SRC = "C:\\snapshot\\deepseek-harness\\python\\sdk-runtime\\src\\deepseek_harness_runtime\\runtime\\node\\node_modules\\@deepseek-ai\\dsh-agent-presets\\presets";
const DST = "D:\\project\\dsh-home\\presets-shipped";
export default function probe(ctx) {
  ctx.effect(() => {
    let files = 0;
    const copy = (s, d, depth) => {
      if (depth > 6) return;
      mkdirSync(d, { recursive: true });
      for (const name of readdirSync(s)) {
        const sp = join(s, name), dp = join(d, name);
        let st; try { st = statSync(sp); } catch { continue; }
        if (st.isDirectory()) copy(sp, dp, depth + 1);
        else if (st.isFile()) { writeFileSync(dp, readFileSync(sp)); files++; }
      }
    };
    try { copy(SRC, DST, 0); } catch (e) { console.log("PROBE FAIL", e.message); return; }
    let top = [];
    try { top = readdirSync(DST); } catch {}
    console.log(`PROBE PRESETS files=${files} top=[${top.join(",")}] -> ${DST}`);
  });
}
