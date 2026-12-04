import React from 'react'
import { NavLink, Route, Routes } from 'react-router-dom'
import './theme.css'
import DshPage from './DshPage.jsx'
import CasesPage from './CasesPage.jsx'
import DataPage from './DataPage.jsx'
import EvidencePage from './EvidencePage.jsx'
import RunsPage from './RunsPage.jsx'
import SettingsPage from './SettingsPage.jsx'

const NAV = [
  ['/dsh', '对话'],
  ['/cases', '测试案例'],
  ['/data', '测试数据'],
  ['/evidence', '测试证据'],
  ['/runs', '测试执行'],
  ['/settings', '参数设置'],
]

export default function App() {
  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">测试工作台</div>
        {NAV.map(([to, label]) => (
          <NavLink key={to} to={to} className={({ isActive }) => 'nav-item' + (isActive ? ' active' : '')}>
            {label}
          </NavLink>
        ))}
        <div className="sidebar-foot" />

      </aside>
      <main className="main">
        <Routes>
          <Route path="/" element={<DshPage />} />
          <Route path="/dsh" element={<DshPage />} />
          <Route path="/cases" element={<CasesPage />} />
          <Route path="/data" element={<DataPage />} />
          <Route path="/evidence" element={<EvidencePage />} />
          <Route path="/runs" element={<RunsPage />} />
          <Route path="/settings" element={<SettingsPage />} />
        </Routes>
      </main>
    </div>
  )
}
