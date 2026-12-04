<template>
  <div class="page">
    <div class="page-head">
      <h2>测试执行</h2>
      <button class="btn sm" style="margin-left: auto" @click="load">刷新</button>
      <span v-if="err" class="badge bad">{{ err }}</span>
    </div>

    <div class="page-body" style="display: flex; flex-direction: column; gap: 14px">
      <div class="card" style="overflow: hidden">
        <div v-if="scripts === null" class="empty">加载中…</div>
        <div v-else-if="scripts.length === 0" class="empty">暂无脚本</div>
        <table v-else class="tbl">
          <thead><tr><th>脚本</th><th>类型</th><th>修改时间</th><th>script_id</th><th style="width: 90px"></th></tr></thead>
          <tbody>
            <tr v-for="s in scripts" :key="s.script_id">
              <td style="font-weight: 500">{{ s.file_name }}</td>
              <td><span class="badge dim">{{ s.script_type }}</span></td>
              <td class="dim">{{ (s.gmt_modified || '').slice(0, 16).replace('T', ' ') }}</td>
              <td class="num">{{ s.script_id }}</td>
              <td>
                <button class="btn primary sm"
                        :disabled="busy === s.script_id || (job && job.status === 'RUNNING')"
                        @click="exec(s)">
                  {{ busy === s.script_id ? '提交中' : '执行' }}
                </button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div v-if="job" class="card card-pad">
        <div style="display: flex; align-items: center; gap: 10px; margin-bottom: 10px">
          <span :class="'badge ' + stBadge(job.status)">{{ job.status }}</span>
          <code class="mono dim">{{ job.runId }}</code>
        </div>
        <pre v-if="job.detail" class="code">{{ jobJson }}</pre>
        <div v-else class="dim2">执行中…</div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { shimCall, agentPost, AGENT } from '../api.js'

const stBadge = (s) => (s === 'SUCCEEDED' ? 'ok' : s === 'FAILED' ? 'bad' : 'warn')
const scripts = ref(null)
const job = ref(null)
const busy = ref(null)
const err = ref(null)
let timer = null
const jobJson = computed(() => {
  const d = job.value && job.value.detail
  return JSON.stringify(d && d.data != null ? d.data : d, null, 2)
})

const load = () =>
  shimCall('sql_query', {
    datasourceKey: 'bizsim-real',
    sql: `SELECT script_id,file_name,script_type,derived_from,gmt_modified
          FROM mtp_script ORDER BY id DESC LIMIT 50`
  }).then((d) => { scripts.value = d.rows || [] }).catch(() => { scripts.value = [] })

onMounted(load)
onUnmounted(() => clearInterval(timer))

const poll = (runId, scriptId) => {
  clearInterval(timer)
  timer = setInterval(async () => {
    try {
      const r = await fetch(`${AGENT}/api/v1/test-agent/script-runs/${encodeURIComponent(runId)}/result?level=L1`)
      const j = await r.json()
      const st = j.data?.status || j.status
      job.value = { runId, scriptId, status: st || 'RUNNING', detail: j }
      if (st === 'SUCCEEDED' || st === 'FAILED') clearInterval(timer)
    } catch { /* 未登记,继续等 */ }
  }, 2000)
  setTimeout(() => clearInterval(timer), 120000)
}

const exec = async (s) => {
  busy.value = s.script_id; err.value = null
  try {
    const j = await agentPost('/api/v1/test-agent/script-runs',
      { scriptRef: `ref://script/${s.script_id}`, mode: 'RUN_EXISTING' })
    if (j.ok === false) throw new Error(j.summary || j.code)
    const runId = j.data?.runId || j.runId || j.data
    job.value = { runId, scriptId: s.script_id, status: 'RUNNING', detail: null }
    poll(runId, s.script_id)
  } catch (e) { err.value = e.message }
  busy.value = null
}
</script>
