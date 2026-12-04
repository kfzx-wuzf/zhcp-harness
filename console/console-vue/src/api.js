// 共享数据通道: shim tool_call + dsh RPC + agent REST(都经 vite 同源代理)
export const SHIM = '/mcp'
export const AGENT = '/agent'
export const DSH = '/dshapi'

export async function shimCall(name, args = {}) {
  const r = await fetch(SHIM, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({
      jsonrpc: '2.0', id: Date.now(), method: 'tools/call',
      params: { name: 'tool_call', arguments: { name, args } }
    })
  })
  const line = (await r.text()).split('\n').find((l) => l.startsWith('data:'))
  if (!line) throw new Error('shim: no data frame')
  const inner = JSON.parse(line.slice(5)).result?.content?.[0]?.text
  try { return JSON.parse(inner) } catch { return inner }
}

export async function dshRpc(method, args = {}) {
  const r = await fetch(`${DSH}/${method}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'client-request', rpcId: 'wb-' + Date.now(), method, payload: { args } })
  })
  const j = await r.json()
  if (!j.result?.ok) throw new Error(j.result?.error?.message || 'rpc failed')
  return j.result.value
}

export async function agentPost(path, body = {}) {
  const r = await fetch(`${AGENT}${path}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  })
  return r.json()
}

export const caseInstruction = (c) =>
  `执行案例 #${c.seq} ${c.name}\n\n步骤:${c.steps || ''}\n预期:${c.expected || ''}`
