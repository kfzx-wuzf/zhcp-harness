import React, { useEffect, useState } from 'react'
import { shimCall, dshRpc, caseInstruction } from './api.js'

// 测试案例:选(列表) → 看(详情) → 闸(执行)
export default function CasesPage() {
  const [env, setEnv] = useState(null)
  const [cases, setCases] = useState(null)
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(null)
  const [accounts, setAccounts] = useState(null)
  const [runs, setRuns] = useState(null)
  const [msg, setMsg] = useState('')
  const [err, setErr] = useState(null)

  useEffect(() => {
    shimCall('work_env').then(setEnv).catch(() => {})
    shimCall('case_list').then((d) => setCases(d.cases || d.items || [])).catch((e) => setErr('' + e))
    shimCall('sql_query', {
      datasourceKey: 'bizsim-real',
      sql: 'SELECT account_id,user_name,balance_cent,frozen_cent,status FROM biz_account ORDER BY account_id LIMIT 10'
    }).then((d) => setAccounts(d.rows || [])).catch(() => setAccounts([]))
    shimCall('sql_query', {
      datasourceKey: 'bizsim-real',
      sql: 'SELECT run_id,status,gmt_create FROM mtp_execution ORDER BY id DESC LIMIT 5'
    }).then((d) => setRuns(d.rows || [])).catch(() => setRuns([]))
  }, [])

  const filtered = (cases || []).filter((c) => {
    const s = `${c.seq} ${c.name} ${c.level || ''} ${c.method || ''}`
    return !q || s.toLowerCase().includes(q.toLowerCase())
  })

  const flash = (t) => { setMsg(t); setTimeout(() => setMsg(''), 4000) }
  const copyInstruction = () => {
    if (!sel) return
    navigator.clipboard.writeText(caseInstruction(sel))
    flash(`#${sel.seq} 已复制`)
  }
  const newSession = async () => {
    try {
      const v = await dshRpc('session/create', { request: { workspaceId: 'ws-default' } })
      flash(`已建会话`)
    } catch (e) { flash('失败: ' + e.message) }
  }

  return (
    <div className="page">
      <div className="page-head">
        <h2>测试案例</h2>
        {env?.current && <span className="badge acc">{env.current}</span>}
        {msg && <span className="toast">{msg}</span>}
      </div>

      <div style={{ flex: 1, minHeight: 0, display: 'flex' }}>
        <div style={{ width: 320, flexShrink: 0, borderRight: '1px solid var(--border)',
                      background: 'var(--surface)', display: 'flex', flexDirection: 'column' }}>
          <div style={{ padding: 10 }}>
            <input className="inp" style={{ width: '100%' }} placeholder="搜索"
                   value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div style={{ flex: 1, overflow: 'auto' }}>
            {filtered.map((c) => (
              <div key={c.seq} className={'list-row' + (sel?.seq === c.seq ? ' sel' : '')}
                   onClick={() => setSel(c)}>
                <span className="mono dim">#{c.seq}</span>
                <span style={{ marginLeft: 8, fontSize: 12.5, lineHeight: 1.4 }}>{c.name}</span>
              </div>
            ))}
            {cases && filtered.length === 0 && <div className="empty">无匹配</div>}
            {err && <div className="empty">{err}</div>}
          </div>
        </div>

        <div className="page-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {sel ? (
            <div className="card card-pad">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
                <span className="badge acc">#{sel.seq}</span>
                <b style={{ fontSize: 14 }}>{sel.name}</b>
              </div>
              <dl className="kv" style={{ marginBottom: 14 }}>
                <dt>步骤</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{sel.steps || '—'}</dd>
                <dt>预期</dt><dd style={{ whiteSpace: 'pre-wrap' }}>{sel.expected || '—'}</dd>
              </dl>
              <div style={{ display: 'flex', gap: 8 }}>
                <button className="btn primary" onClick={copyInstruction}>复制执行指令</button>
                <button className="btn" onClick={newSession}>新建会话</button>
                <button className="btn" disabled title="待接入">重置数据</button>
              </div>
            </div>
          ) : (
            <div className="card"><div className="empty">选择案例</div></div>
          )}

          <div className="card" style={{ overflow: 'hidden' }}>
            <div className="card-pad" style={{ paddingBottom: 6 }}>
              <span className="h4">账户数据</span>
            </div>
            {accounts === null ? <div className="empty">加载中…</div> : (
              <table className="tbl">
                <thead><tr><th>account_id</th><th>user</th><th>balance</th><th>frozen</th><th>status</th></tr></thead>
                <tbody>
                  {accounts.map((a) => (
                    <tr key={a.account_id}>
                      <td className="num">{a.account_id}</td><td>{a.user_name}</td>
                      <td className="num">{a.balance_cent?.toLocaleString()}</td>
                      <td className="num">{a.frozen_cent?.toLocaleString()}</td>
                      <td><span className={'badge ' + (a.status === 'NORMAL' ? 'ok' : 'bad')}>{a.status}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <div className="card" style={{ overflow: 'hidden' }}>
            <div className="card-pad" style={{ paddingBottom: 6 }}>
              <span className="h4">最近运行</span>
            </div>
            {runs === null ? <div className="empty">加载中…</div> : runs.length === 0 ? (
              <div className="empty">暂无记录</div>
            ) : (
              <table className="tbl">
                <tbody>
                  {runs.map((r) => (
                    <tr key={r.run_id}>
                      <td><span className={'badge ' + (r.status === 'SUCCEEDED' ? 'ok' : r.status === 'FAILED' ? 'bad' : 'warn')}>{r.status}</span></td>
                      <td className="num">{r.run_id}</td>
                      <td className="dim">{(r.gmt_create || '').slice(0, 16).replace('T', ' ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
