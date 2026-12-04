<template>
  <div class="page">
    <div class="page-head">
      <h2>测试证据</h2>
      <select class="inp" style="margin-left: auto; width: 130px" v-model="status">
        <option value="">全部状态</option><option>SUCCEEDED</option><option>FAILED</option><option>RUNNING</option>
      </select>
      <button class="btn sm" @click="load">刷新</button>
    </div>

    <div style="flex: 1; min-height: 0; display: flex">
      <div style="width: 360px; flex-shrink: 0; border-right: 1px solid var(--border);
                  background: var(--surface); overflow: auto">
        <div v-if="runs === null" class="empty">加载中…</div>
        <div v-else-if="list.length === 0" class="empty">无记录</div>
        <template v-else>
          <div v-for="r in list" :key="r.run_id"
               :class="'list-row' + (sel && sel.run_id === r.run_id ? ' sel' : '')" @click="sel = r">
            <div style="display: flex; align-items: center; gap: 8px">
              <span :class="'badge ' + stBadge(r.status)">{{ r.status }}</span>
              <span class="mono">{{ r.run_id }}</span>
            </div>
            <div class="dim" style="font-size: 12px; margin-top: 3px">
              {{ r.file_name || r.mode }} · {{ (r.gmt_create || '').slice(0, 16).replace('T', ' ') }}
            </div>
          </div>
        </template>
      </div>

      <div class="page-body" style="display: flex; flex-direction: column; gap: 14px">
        <div v-if="!sel" class="card"><div class="empty">选择记录</div></div>
        <template v-else>
          <div class="card card-pad">
            <div style="display: flex; align-items: center; gap: 10px; margin-bottom: 12px">
              <span :class="'badge ' + stBadge(sel.status)" style="font-size: 12px">{{ sel.status }}</span>
              <b class="mono">{{ sel.run_id }}</b>
            </div>
            <dl class="kv">
              <dt>脚本</dt><dd>{{ sel.file_name || '—' }}</dd>
              <dt>环境</dt><dd>{{ sel.work_env || '默认' }}</dd>
              <dt>目标</dt><dd>{{ sel.goal || '—' }}</dd>
              <dt>时间</dt><dd>{{ (sel.gmt_create || '').replace('T', ' ').slice(0, 19) }}</dd>
            </dl>
          </div>

          <div v-if="result" class="card card-pad">
            <div class="h4">裁决</div>
            <div :style="{
              padding: '10px 12px', borderRadius: 'var(--radius-sm)', fontSize: '13px', fontWeight: 500,
              background: result.status === 'SUCCEEDED' ? 'var(--ok-soft)' : 'var(--bad-soft)',
              color: result.status === 'SUCCEEDED' ? 'var(--ok)' : 'var(--bad)',
              border: `1px solid ${result.status === 'SUCCEEDED' ? '#bbf7d0' : '#fecaca'}`
            }">
              {{ result.verdict || result.status }}
            </div>
            <pre v-if="result.failedBlocks && result.failedBlocks.length > 0" class="code"
                 style="margin-top: 10px; background: var(--bad-soft)">{{ JSON.stringify(result.failedBlocks, null, 2) }}</pre>
          </div>

          <div class="card card-pad">
            <div class="h4">result_json</div>
            <pre class="code">{{ sel.result_json }}</pre>
          </div>
        </template>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue'
import { shimCall } from '../api.js'

const stBadge = (s) => (s === 'SUCCEEDED' ? 'ok' : s === 'FAILED' ? 'bad' : 'warn')
const runs = ref(null)
const sel = ref(null)
const status = ref('')

const load = () =>
  shimCall('sql_query', {
    datasourceKey: 'bizsim-real',
    sql: `SELECT e.run_id,e.status,e.mode,e.goal,s.file_name,e.work_env,e.work_part,
                 e.current_iteration it,e.max_iterations max_it,e.gmt_create,e.result_json
          FROM mtp_execution e LEFT JOIN mtp_script s ON e.script_id=s.script_id
          ORDER BY e.id DESC LIMIT 50`
  }).then((d) => { runs.value = d.rows || [] }).catch(() => { runs.value = [] })

onMounted(load)

const list = computed(() => (runs.value || []).filter((r) => !status.value || r.status === status.value))
const result = computed(() => {
  try { return sel.value?.result_json ? JSON.parse(sel.value.result_json) : null } catch { return null }
})
</script>
