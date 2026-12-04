import React, { useEffect, useState } from 'react'
import { shimCall, agentPost } from './api.js'

// 测试数据:权威夹具库 + 账户现状
export default function DataPage() {
  const [fixtures, setFixtures] = useState(null)
  const [kind, setKind] = useState('')
  const [accounts, setAccounts] = useState(null)
  const [sel, setSel] = useState(null)

  useEffect(() => {
    agentPost('/api/v1/fixture/lookup', kind ? { kind } : {})
      .then((j) => setFixtures(j.fixtures || [])).catch(() => setFixtures([]))
  }, [kind])
  useEffect(() => {
    shimCall('sql_query', {
      datasourceKey: 'bizsim-real',
      sql: 'SELECT account_id,user_name,balance_cent,frozen_cent,status FROM biz_account ORDER BY account_id LIMIT 10'
    }).then((d) => setAccounts(d.rows || [])).catch(() => setAccounts([]))
  }, [])

  return (
    <div className="page">
      <div className="page-head">
        <h2>测试数据</h2>
        <select className="inp" style={{ marginLeft: 'auto', width: 140 }} value={kind}
                onChange={(e) => setKind(e.target.value)}>
          <option value="">全部类型</option>
          <option value="payload">payload</option>
          <option value="dataset">dataset</option>
        </select>
      </div>

      <div style={{ flex: 1, minHeight: 0, display: 'flex' }}>
        <div className="page-body" style={{ flex: 1, borderRight: '1px solid var(--border)' }}>
          <div className="card" style={{ overflow: 'hidden' }}>
            <div className="card-pad" style={{ paddingBottom: 6 }}>
              <span className="h4">权威夹具库</span>
            </div>
            {fixtures === null ? <div className="empty">加载中…</div> : fixtures.length === 0 ? (
              <div className="empty">暂无夹具</div>
            ) : (
              <table className="tbl">
                <thead><tr><th>名称</th><th>类型</th><th>环境</th><th>目标</th></tr></thead>
                <tbody>
                  {fixtures.map((f) => (
                    <tr key={f.id} className={sel?.id === f.id ? 'sel' : ''}
                        onClick={() => setSel(f)} style={{ cursor: 'pointer' }}>
                      <td style={{ fontWeight: 500 }}>{f.name}</td>
                      <td><span className={'badge ' + (f.kind === 'payload' ? 'acc' : 'dim')}>{f.kind}</span></td>
                      <td>{f.env || '全部'}</td>
                      <td className="num">{f.target || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {sel && (
            <div className="card card-pad" style={{ marginTop: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                <b>{sel.name}</b>
                <div style={{ display: 'flex', gap: 6, marginLeft: 'auto' }}>
                  <button className="btn sm" disabled title="待接入">铺数</button>
                  <button className="btn sm" disabled title="待接入">发送</button>
                </div>
              </div>
              <pre className="code">{JSON.stringify({ content: sel.content, vars: sel.vars, expected: sel.expected }, null, 2)}</pre>
            </div>
          )}
        </div>

        <div style={{ width: 380, flexShrink: 0, overflow: 'auto', padding: 16 }}>
          <div className="card" style={{ overflow: 'hidden' }}>
            <div className="card-pad" style={{ paddingBottom: 6, display: 'flex', alignItems: 'center' }}>
              <span className="h4" style={{ margin: 0 }}>账户</span>
              <button className="btn sm" style={{ marginLeft: 'auto' }} disabled title="待接入">重置</button>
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
        </div>
      </div>
    </div>
  )
}
