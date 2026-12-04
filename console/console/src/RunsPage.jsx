import React, { useEffect, useRef, useState } from 'react'
import { shimCall, agentPost, AGENT } from './api.js'

// 测试执行:脚本列表 → 点执行 → 轮询结果
const stBadge = (s) => (s === 'SUCCEEDED' ? 'ok' : s === 'FAILED' ? 'bad' : 'warn')

export default function RunsPage() {
  const [scripts, setScripts] = useState(null)
  const [job, setJob] = useState(null)
  const [busy, setBusy] = useState(null)
  const [err, setErr] = useState(null)
  const timer = useRef(null)

  const load = () =>
    shimCall('sql_query', {
      datasourceKey: 'bizsim-real',
      sql: `SELECT script_id,file_name,script_type,derived_from,gmt_modified
            FROM mtp_script ORDER BY id DESC LIMIT 50`
    }).then((d) => setScripts(d.rows || [])).catch(() => setScripts([]))
  useEffect(() => { load() }, [])
  useEffect(() => () => clearInterval(timer.current), [])

  const poll = (runId, scriptId) => {
    clearInterval(timer.current)
    timer.current = setInterval(async () => {
      try {
        const r = await fetch(`${AGENT}/api/v1/test-agent/script-runs/${encodeURIComponent(runId)}/result?level=L1`)
        const j = await r.json()
        const st = j.data?.status || j.status
        setJob({ runId, scriptId, status: st || 'RUNNING', detail: j })
        if (st === 'SUCCEEDED' || st === 'FAILED') clearInterval(timer.current)
      } catch { /* 未登记,继续等 */ }
    }, 2000)
    setTimeout(() => clearInterval(timer.current), 120000)
  }

  const exec = async (s) => {
    setBusy(s.script_id); setErr(null)
    try {
      const j = await agentPost('/api/v1/test-agent/script-runs',
        { scriptRef: `ref://script/${s.script_id}`, mode: 'RUN_EXISTING' })
      if (j.ok === false) throw new Error(j.summary || j.code)
      const runId = j.data?.runId || j.runId || j.data
      setJob({ runId, scriptId: s.script_id, status: 'RUNNING', detail: null })
      poll(runId, s.script_id)
    } catch (e) { setErr(e.message) }
    setBusy(null)
  }

  return (
    <div className="page">
      <div className="page-head">
        <h2>测试执行</h2>
        <button className="btn sm" style={{ marginLeft: 'auto' }} onClick={load}>刷新</button>
        {err && <span className="badge bad">{err}</span>}
      </div>

      <div className="page-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div className="card" style={{ overflow: 'hidden' }}>
          {scripts === null ? <div className="empty">加载中…</div> : scripts.length === 0 ? (
            <div className="empty">暂无脚本</div>
          ) : (
            <table className="tbl">
              <thead><tr><th>脚本</th><th>类型</th><th>修改时间</th><th>script_id</th><th style={{ width: 90 }}></th></tr></thead>
              <tbody>
                {scripts.map((s) => (
                  <tr key={s.script_id}>
                    <td style={{ fontWeight: 500 }}>{s.file_name}</td>
                    <td><span className="badge dim">{s.script_type}</span></td>
                    <td className="dim">{(s.gmt_modified || '').slice(0, 16).replace('T', ' ')}</td>
                    <td className="num">{s.script_id}</td>
                    <td>
                      <button className="btn primary sm"
                              disabled={busy === s.script_id || job?.status === 'RUNNING'}
                              onClick={() => exec(s)}>
                        {busy === s.script_id ? '提交中' : '执行'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {job && (
          <div className="card card-pad">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
              <span className={'badge ' + stBadge(job.status)}>{job.status}</span>
              <code className="mono dim">{job.runId}</code>
            </div>
            {job.detail ? (
              <pre className="code">{JSON.stringify(job.detail.data ?? job.detail, null, 2)}</pre>
            ) : (
              <div className="dim2">执行中…</div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
