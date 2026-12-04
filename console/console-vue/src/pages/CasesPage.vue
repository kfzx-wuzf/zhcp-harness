<template>
  <div class="page">
    <div class="page-head">
      <h2>测试案例</h2>
      <span v-if="env && env.current" class="badge acc">{{ env.current }}</span>
      <span v-if="msg" class="toast">{{ msg }}</span>
    </div>

    <div style="flex: 1; min-height: 0; display: flex">
      <div style="width: 320px; flex-shrink: 0; border-right: 1px solid var(--border);
                  background: var(--surface); display: flex; flex-direction: column">
        <div style="padding: 10px">
          <input class="inp" style="width: 100%" placeholder="搜索" v-model="q" />
        </div>
        <div style="flex: 1; overflow: auto">
          <div v-for="c in filtered" :key="c.seq"
               :class="'list-row' + (sel && sel.seq === c.seq ? ' sel' : '')" @click="sel = c">
            <span class="mono dim">#{{ c.seq }}</span>
            <span style="margin-left: 8px; font-size: 12.5px; line-height: 1.4">{{ c.name }}</span>
          </div>
          <div v-if="cases && filtered.length === 0" class="empty">无匹配</div>
          <div v-if="err" class="empty">{{ err }}</div>
        </div>
      </div>

      <div class="page-body" style="display: flex; flex-direction: column; gap: 14px">
        <div v-if="sel" class="card card-pad">
          <div style="display: flex; align-items: center; gap: 10px; margin-bottom: 12px">
            <span class="badge acc">#{{ sel.seq }}</span>
            <b style="font-size: 14px">{{ sel.name }}</b>
          </div>
          <dl class="kv" style="margin-bottom: 14px">
            <dt>步骤</dt><dd style="white-space: pre-wrap">{{ sel.steps || '—' }}</dd>
            <dt>预期</dt><dd style="white-space: pre-wrap">{{ sel.expected || '—' }}</dd>
          </dl>
          <div style="display: flex; gap: 8px">
            <button class="btn primary" @click="copyInstruction">复制执行指令</button>
            <button class="btn" @click="newSession">新建会话</button>
            <button class="btn" disabled title="待接入">重置数据</button>
          </div>
        </div>
        <div v-else class="card"><div class="empty">选择案例</div></div>

        <div class="card" style="overflow: hidden">
          <div class="card-pad" style="padding-bottom: 6px"><span class="h4">账户数据</span></div>
          <div v-if="accounts === null" class="empty">加载中…</div>
          <table v-else class="tbl">
            <thead><tr><th>account_id</th><th>user</th><th>balance</th><th>frozen</th><th>status</th></tr></thead>
            <tbody>
              <tr v-for="a in accounts" :key="a.account_id">
                <td class="num">{{ a.account_id }}</td><td>{{ a.user_name }}</td>
                <td class="num">{{ fmt(a.balance_cent) }}</td>
                <td class="num">{{ fmt(a.frozen_cent) }}</td>
                <td><span :class="'badge ' + (a.status === 'NORMAL' ? 'ok' : 'bad')">{{ a.status }}</span></td>
              </tr>
            </tbody>
          </table>
        </div>

        <div class="card" style="overflow: hidden">
          <div class="card-pad" style="padding-bottom: 6px"><span class="h4">最近运行</span></div>
          <div v-if="runs === null" class="empty">加载中…</div>
          <div v-else-if="runs.length === 0" class="empty">暂无记录</div>
          <table v-else class="tbl">
            <tbody>
              <tr v-for="r in runs" :key="r.run_id">
                <td><span :class="'badge ' + stBadge(r.status)">{{ r.status }}</span></td>
                <td class="num">{{ r.run_id }}</td>
                <td class="dim">{{ (r.gmt_create || '').slice(0, 16).replace('T', ' ') }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue'
import { shimCall, dshRpc, caseInstruction } from '../api.js'

const stBadge = (s) => (s === 'SUCCEEDED' ? 'ok' : s === 'FAILED' ? 'bad' : 'warn')
const fmt = (n) => (n == null ? '' : n.toLocaleString())
const env = ref(null)
const cases = ref(null)
const q = ref('')
const sel = ref(null)
const accounts = ref(null)
const runs = ref(null)
const msg = ref('')
const err = ref(null)

onMounted(() => {
  shimCall('work_env').then((d) => { env.value = d }).catch(() => {})
  shimCall('case_list').then((d) => { cases.value = d.cases || d.items || [] }).catch((e) => { err.value = '' + e })
  shimCall('sql_query', {
    datasourceKey: 'bizsim-real',
    sql: 'SELECT account_id,user_name,balance_cent,frozen_cent,status FROM biz_account ORDER BY account_id LIMIT 10'
  }).then((d) => { accounts.value = d.rows || [] }).catch(() => { accounts.value = [] })
  shimCall('sql_query', {
    datasourceKey: 'bizsim-real',
    sql: 'SELECT run_id,status,gmt_create FROM mtp_execution ORDER BY id DESC LIMIT 5'
  }).then((d) => { runs.value = d.rows || [] }).catch(() => { runs.value = [] })
})

const filtered = computed(() => (cases.value || []).filter((c) => {
  const s = `${c.seq} ${c.name} ${c.level || ''} ${c.method || ''}`
  return !q.value || s.toLowerCase().includes(q.value.toLowerCase())
}))

const flash = (t) => { msg.value = t; setTimeout(() => { msg.value = '' }, 4000) }
const copyInstruction = () => {
  if (!sel.value) return
  navigator.clipboard.writeText(caseInstruction(sel.value))
  flash(`#${sel.value.seq} 已复制`)
}
const newSession = async () => {
  try {
    await dshRpc('session/create', { request: { workspaceId: 'ws-default' } })
    flash('已建会话')
  } catch (e) { flash('失败: ' + e.message) }
}
</script>
