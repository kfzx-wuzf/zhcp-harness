<template>
  <div class="page">
    <div class="page-head">
      <h2>测试数据</h2>
      <select class="inp" style="margin-left: auto; width: 140px" v-model="kind">
        <option value="">全部类型</option>
        <option value="payload">payload</option>
        <option value="dataset">dataset</option>
      </select>
    </div>

    <div style="flex: 1; min-height: 0; display: flex">
      <div class="page-body" style="flex: 1; border-right: 1px solid var(--border)">
        <div class="card" style="overflow: hidden">
          <div class="card-pad" style="padding-bottom: 6px"><span class="h4">权威夹具库</span></div>
          <div v-if="fixtures === null" class="empty">加载中…</div>
          <div v-else-if="fixtures.length === 0" class="empty">暂无夹具</div>
          <table v-else class="tbl">
            <thead><tr><th>名称</th><th>类型</th><th>环境</th><th>目标</th></tr></thead>
            <tbody>
              <tr v-for="f in fixtures" :key="f.id" :class="{ sel: sel && sel.id === f.id }"
                  @click="sel = f" style="cursor: pointer">
                <td style="font-weight: 500">{{ f.name }}</td>
                <td><span :class="'badge ' + (f.kind === 'payload' ? 'acc' : 'dim')">{{ f.kind }}</span></td>
                <td>{{ f.env || '全部' }}</td>
                <td class="num">{{ f.target || '—' }}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div v-if="sel" class="card card-pad" style="margin-top: 14px">
          <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 10px">
            <b>{{ sel.name }}</b>
            <div style="display: flex; gap: 6px; margin-left: auto">
              <button class="btn sm" disabled title="待接入">铺数</button>
              <button class="btn sm" disabled title="待接入">发送</button>
            </div>
          </div>
          <pre class="code">{{ selJson }}</pre>
        </div>
      </div>

      <div style="width: 380px; flex-shrink: 0; overflow: auto; padding: 16px">
        <div class="card" style="overflow: hidden">
          <div class="card-pad" style="padding-bottom: 6px; display: flex; align-items: center">
            <span class="h4" style="margin: 0">账户</span>
            <button class="btn sm" style="margin-left: auto" disabled title="待接入">重置</button>
          </div>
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
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, ref, watch } from 'vue'
import { shimCall, agentPost } from '../api.js'

const fmt = (n) => (n == null ? '' : n.toLocaleString())
const fixtures = ref(null)
const kind = ref('')
const accounts = ref(null)
const sel = ref(null)

watch(kind, () => {
  agentPost('/api/v1/fixture/lookup', kind.value ? { kind: kind.value } : {})
    .then((j) => { fixtures.value = j.fixtures || [] }).catch(() => { fixtures.value = [] })
}, { immediate: true })

onMounted(() => {
  shimCall('sql_query', {
    datasourceKey: 'bizsim-real',
    sql: 'SELECT account_id,user_name,balance_cent,frozen_cent,status FROM biz_account ORDER BY account_id LIMIT 10'
  }).then((d) => { accounts.value = d.rows || [] }).catch(() => { accounts.value = [] })
})

const selJson = computed(() =>
  sel.value ? JSON.stringify({ content: sel.value.content, vars: sel.value.vars, expected: sel.value.expected }, null, 2) : '')
</script>
