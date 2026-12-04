import React, { useState } from 'react'
import { createRoot } from 'react-dom/client'

// 插件清单:每加一个插件在这里登记(组件 = 插件 src/Panel.jsx)
import CaseWorkbenchPanel from '../../case-workbench/src/Panel.jsx'

const PLUGINS = [
  {
    id: 'case-workbench',
    slot: 'sidebar.right.pane.tab',
    component: CaseWorkbenchPanel,
    // 对应 client.jsx 里 inject(sessionId) 返回的 props
    props: { sessionId: 'dev-session', api: 'http://localhost:8890' }
  }
]

function Harness() {
  const [cur, setCur] = useState(0)
  const p = PLUGINS[cur]
  const Comp = p.component
  return (
    <div style={{ display: 'flex', height: '100vh', fontFamily: 'system-ui' }}>
      <aside style={{ width: 220, borderRight: '1px solid #eee', padding: 16 }}>
        <h3>插件沙箱</h3>
        {PLUGINS.map((pl, i) => (
          <div key={pl.id} style={{ margin: '8px 0' }}>
            <a href="#" onClick={(e) => { e.preventDefault(); setCur(i) }}
               style={{ color: i === cur ? '#1677ff' : '#333' }}>
              {pl.id}
            </a>
            <div style={{ fontSize: 11, color: '#999' }}>slot: {pl.slot}</div>
          </div>
        ))}
      </aside>
      <main style={{ flex: 1, overflow: 'auto', border: '2px dashed #ddd', margin: 8 }}>
        <Comp {...p.props} />
      </main>
    </div>
  )
}

createRoot(document.getElementById('root')).render(<Harness />)
