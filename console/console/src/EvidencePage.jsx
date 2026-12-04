import React, { useEffect, useState } from 'react'
import { shimCall } from './api.js'

// 测试证据:运行登记 → 裁决详情
const stBadge = (s) => (s === 'SUCCEEDED' ? 'ok' : s === 'FAILED' ? 'bad' : 'warn')

export default function EvidencePage() {
  const [runs, setRuns] = useState(null)
  const [sel, setSel] = useState(null)
  const [status, setStatus] = useState('')

  const load = () =>
    shimCall('sql_query', {
      datasourceKey: 'bizsim-real',
      sql: `SELECT e.run_id,e.status,e.mode,e.goal,s.file_name,e.work_env,e.work_part,
                   e.current_iteration it,e.max_iterations max_it,e.gmt_create,e.result_json
            FROM mtp_execution e LEFT JOIN mtp_script s ON e.script_id=s.script_id
            ORDER BY e.id DESC LIMIT 50`
    }).then((d) => setRuns(d.rows || [])).catch(() => setRuns([]))

  useEffect(() => { load() }, [])
  const list = (runs || []).filter((r) => !status || r.status === status)

  let result = null
  try { result = sel?.result_json ? JSON.parse(sel.result_json) : null } catch { /* 原样 */ }

  return (
    <div className="page">
      <div className="page-head">
        <h2>测试证据</h2>
        <select className="inp" style={{ marginLeft: 'auto', width: 130 }} value={status}
                onChange={(e) => setStatus(e.target.value)}>
          <option value="">全部状态</option><option>SUCCEEDED</option><option>FAILED</option><option>RUNNING</option>
        </select>
        <button className="btn sm" onClick={load}>刷新</button>
      </div>

      <div style={{ flex: 1, minHeight: 0, display: 'flex' }}>
        <div style={{ width: 360, flexShrink: 0, borderRight: '1px solid var(--border)',
                      background: 'var(--surface)', overflow: 'auto' }}>
          {runs === null ? <div className="empty">加载中…</div>
            : list.length === 0 ? <div className="empty">无记录</div>
            : list.map((r) => (
              <div key={r.run_id} className={'list-row' + (sel?.run_id === r.run_id ? ' sel' : '')}
                   onClick={() => setSel(r)}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span className={'badge ' + stBadge(r.status)}>{r.status}</span>
                  <span className="mono">{r.run_id}</span>
                </div>
                <div className="dim" style={{ fontSize: 12, marginTop: 3 }}>
                  {r.file_name || r.mode} · {(r.gmt_create || '').slice(0, 16).replace('T', ' ')}
                </div>
              </div>
            ))}
        </div>

        <div className="page-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {!sel ? <div className="card"><div className="empty">选择记录</div></div> : (
            <>
              <div className="card card-pad">
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 12 }}>
                  <span className={'badge ' + stBadge(sel.status)} style={{ fontSize: 12 }}>{sel.status}</span>
                  <b className="mono">{sel.run_id}</b>
                </div>
                <dl className="kv">
                  <dt>脚本</dt><dd>{sel.file_name || '—'}</dd>
                  <dt>环境</dt><dd>{sel.work_env || '默认'}</dd>
                  <dt>目标</dt><dd>{sel.goal || '—'}</dd>
                  <dt>时间</dt><dd>{(sel.gmt_create || '').replace('T', ' ').slice(0, 19)}</dd>
                </dl>
              </div>

              {result && (
                <div className="card card-pad">
                  <div className="h4">裁决</div>
                  <div style={{
                    padding: '10px 12px', borderRadius: 'var(--radius-sm)', fontSize: 13, fontWeight: 500,
                    background: result.status === 'SUCCEEDED' ? 'var(--ok-soft)' : 'var(--bad-soft)',
                    color: result.status === 'SUCCEEDED' ? 'var(--ok)' : 'var(--bad)',
                    border: `1px solid ${result.status === 'SUCCEEDED' ? '#bbf7d0' : '#fecaca'}`
                  }}>
                    {result.verdict || result.status}
                  </div>
                  {result.failedBlocks?.length > 0 && (
                    <pre className="code" style={{ marginTop: 10, background: 'var(--bad-soft)' }}>
                      {JSON.stringify(result.failedBlocks, null, 2)}
                    </pre>
                  )}
                </div>
              )}

              <div className="card card-pad">
                <div className="h4">result_json</div>
                <pre className="code">{sel.result_json}</pre>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
