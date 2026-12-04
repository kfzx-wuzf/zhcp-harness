import Panel from './Panel.jsx'

// 槽位契约(对照 dsh-workenv/client.js):
//   ctx.slots.inject(<slot>, () => ctx.slots.register({name,id,order,inject}, Component))
// inject(sessionId) 的返回值就是组件 props。
function apply(ctx) {
  ctx.slots.inject('sidebar.right.pane.tab', () =>
    ctx.slots.register(
      {
        name: 'sidebar.right.pane.tab',
        id: 'case-workbench',
        order: 10,
        inject: (sessionId) => ({ sessionId, api: 'http://localhost:8890' })
      },
      Panel
    )
  )
}

module.exports = { apply, inject: ['slots'] }
