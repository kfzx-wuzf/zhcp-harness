import React, { useEffect, useRef, useState } from 'react'
import { config, setConfig } from './config.js'
import { shimCall, caseInstruction } from './api.js'

export default function DshPage() {
  const [url, setUrl] = useState(config.dshUrl)
  const [draft, setDraft] = useState('')
  const [drawer, setDrawer] = useState(false)
  const [cases, setCases] = useState(null)
  const [q, setQ] = useState('')
  const [toast, setToast] = useState('')
  const toastTimer = useRef(null)

  useEffect(() => {
    if (drawer && cases === null) {
      shimCall('case_list').then((d) => setCases(d.cases || [])).catch(() => setCases([]))
    }
  }, [drawer])
  useEffect(() => () => clearTimeout(toastTimer.current), [])

  const pick = (c) => {
    navigator.clipboard.writeText(caseInstruction(c))
    setToast(`#${c.seq} 已复制`)
    setDrawer(false)
    clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(''), 4000)
  }

  const filtered = (cases || []).filter((c) =>
    !q || `${c.seq} ${c.name}`.toLowerCase().includes(q.toLowerCase()))

  if (!url) {
    return (
      <div className="page">
        <div className="page-body" style={{ maxWidth: 480 }}>
          <div className="card card-pad">
            <div className="h4">dsh 未连接</div>
            <div style={{ display: 'flex', gap: 8 }}>
              <input className="inp" style={{ flex: 1 }} value={draft}
                     onChange={(e) => setDraft(e.target.value)}
                     placeholder="http://127.0.0.1:8399/?token=…" />
              <button className="btn primary"
                      onClick={() => { setConfig('dsh', draft); setUrl(draft) }}>连接</button>
            </div>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="page" style={{ position: 'relative' }}>
      <div className="page-head" style={{ height: 44 }}>
        <button className="btn sm" onClick={() => setDrawer((v) => !v)}>
          {drawer ? '收起' : '案例库'}
        </button>
        {toast && <span className="toast">{toast}</span>}
      </div>

      <iframe title="dsh" src={url} style={{ flex: 1, border: 'none', width: '100%' }}
              allow="clipboard-read; clipboard-write" />

      {drawer && (
        <div className="drawer" style={{ top: 44 }}>
          <div className="drawer-head">
            <input className="inp" style={{ width: '100%' }} autoFocus
                   placeholder="搜索案例" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div style={{ flex: 1, overflow: 'auto' }}>
            {cases === null ? <div className="empty">加载中…</div>
              : filtered.length === 0 ? <div className="empty">无匹配</div>
              : filtered.map((c) => (
                <div key={c.seq} className="list-row" onClick={() => pick(c)} title={c.name}>
                  <span className="mono dim">#{c.seq}</span>
                  <span style={{ marginLeft: 8, fontSize: 12.5 }}>{c.name}</span>
                </div>
              ))}
          </div>
        </div>
      )}
    </div>
  )
}
