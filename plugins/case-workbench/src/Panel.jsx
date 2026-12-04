import React, { useEffect, useState } from 'react'

// 案例工作台(骨架):浏览中央案例库 + 发布当前会话草稿
// props 由 client.jsx 的 inject(sessionId) 提供:dev-harness 里用假 props 预览
export default function Panel({ sessionId, api = 'http://localhost:8890' }) {
  const [cases, setCases] = useState(null)
  const [err, setErr] = useState(null)

  useEffect(() => {
    fetch(`${api}/api/cases`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((d) => setCases(Array.isArray(d) ? d : d.items || []))
      .catch((e) => setErr(String(e)))
  }, [api])

  return (
    <div style={{ padding: 16, fontFamily: 'system-ui', fontSize: 13 }}>
      <h3 style={{ marginTop: 0 }}>案例工作台</h3>
      <div style={{ fontSize: 11, color: '#999', marginBottom: 12 }}>
        session: {sessionId} · api: {api}
      </div>

      {err && <div style={{ color: '#cf1322', marginBottom: 8 }}>连不上 console-api:{err}</div>}
      {!err && !cases && <div>加载中…</div>}
      {cases && (
        <ul style={{ paddingLeft: 18 }}>
          {cases.length === 0 && <li style={{ color: '#999' }}>案例库为空</li>}
          {cases.map((c) => (
            <li key={c.id}>{c.id} — {c.name}</li>
          ))}
        </ul>
      )}

      <hr style={{ margin: '16px 0', border: 'none', borderTop: '1px solid #eee' }} />
      <button
        onClick={() => alert('TODO: POST /api/cases 发布当前会话案例草稿')}
        style={{ padding: '6px 14px', cursor: 'pointer' }}
      >
        发布本会话案例
      </button>
    </div>
  )
}
