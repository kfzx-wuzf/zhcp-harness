// 运行时配置注入,优先级:
//   api/shim: ?查询参数 > localStorage > /workbench.json > 默认
//   dsh:      /workbench.json > ?dsh/?dshtok > localStorage   (token 每轮新鲜,新值优先)
// workbench.json 由 start-lab.cmd 启动时写入(public 目录,vite 直接 serve)。

export const config = {
  apiBase: 'http://localhost:8890',
  shimBase: 'http://localhost:8090',
  dshUrl: '',
}

const ls = (k) => localStorage.getItem('wb.' + k)

export async function initConfig() {
  const q = new URLSearchParams(location.search)
  try {
    const r = await fetch('/workbench.json', { cache: 'no-store' })
    if (r.ok) Object.assign(config, await r.json())
  } catch { /* 无 workbench.json 时用后续来源 */ }

  // api / shim:localStorage 覆盖 > query 覆盖
  for (const [k, prop] of [['api', 'apiBase'], ['shim', 'shimBase']]) {
    const v = ls(k); if (v) config[prop] = v
    const qv = q.get(k); if (qv) { config[prop] = qv; localStorage.setItem('wb.' + k, qv) }
  }
  // dsh:?dsh=完整URL 或 ?dshtok=xxx(&dshhost=) 糖
  const qd = q.get('dsh'), tok = q.get('dshtok')
  if (qd) config.dshUrl = qd
  else if (tok) config.dshUrl = (q.get('dshhost') || 'http://127.0.0.1:8399') + '/?token=' + tok
  if ((qd || tok) && !ls('dsh')) localStorage.setItem('wb.dsh', config.dshUrl)
  if (!config.dshUrl && ls('dsh')) config.dshUrl = ls('dsh')
  // 兜底:同源主机 :8399(frame-proxy 自持会话,无需 token)
  if (!config.dshUrl) config.dshUrl = `http://${location.hostname}:8399/`
}

export function setConfig(key, value) {
  const prop = key === 'api' ? 'apiBase' : key === 'shim' ? 'shimBase' : 'dshUrl'
  config[prop] = value
  if (value) localStorage.setItem('wb.' + key, value)
  else localStorage.removeItem('wb.' + key)
}
