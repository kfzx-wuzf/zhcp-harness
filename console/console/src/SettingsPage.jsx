import React, { useState } from 'react'
import { config, setConfig } from './config.js'

export default function SettingsPage() {
  const [v, setV] = useState({ api: config.apiBase, shim: config.shimBase, dsh: config.dshUrl })
  const save = (k) => () => { setConfig(k, v[k]); location.reload() }

  const row = (label, key) => (
    <div className="card card-pad" style={{ marginBottom: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <b style={{ width: 100, fontSize: 13 }}>{label}</b>
        <input className="inp" style={{ flex: 1, maxWidth: 440 }} value={v[key]}
               onChange={(e) => setV({ ...v, [key]: e.target.value })} />
        <button className="btn" onClick={save(key)}>保存</button>
      </div>
    </div>
  )

  return (
    <div className="page">
      <div className="page-head"><h2>参数设置</h2></div>
      <div className="page-body" style={{ maxWidth: 680 }}>
        {row('console-api', 'api')}
        {row('mcp-shim', 'shim')}
        {row('dsh', 'dsh')}
      </div>
    </div>
  )
}
