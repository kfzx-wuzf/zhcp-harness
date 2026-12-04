<template>
  <div class="page" style="position: relative">
    <template v-if="!url">
      <div class="page-body" style="max-width: 480px">
        <div class="card card-pad">
          <div class="h4">dsh 未连接</div>
          <div style="display: flex; gap: 8px">
            <input class="inp" style="flex: 1" v-model="draft"
                   placeholder="http://127.0.0.1:8399/?token=…" />
            <button class="btn primary" @click="connect">连接</button>
          </div>
        </div>
      </div>
    </template>

    <template v-else>
      <div class="page-head" style="height: 44px">
        <button class="btn sm" @click="drawer = !drawer">{{ drawer ? '收起' : '案例库' }}</button>
        <span v-if="toast" class="toast">{{ toast }}</span>
      </div>

      <iframe title="dsh" :src="url" style="flex: 1; border: none; width: 100%"
              allow="clipboard-read; clipboard-write" />

      <div v-if="drawer" class="drawer" style="top: 44px">
        <div class="drawer-head">
          <input class="inp" style="width: 100%" autofocus
                 placeholder="搜索案例" v-model="q" />
        </div>
        <div style="flex: 1; overflow: auto">
          <div v-if="cases === null" class="empty">加载中…</div>
          <div v-else-if="filtered.length === 0" class="empty">无匹配</div>
          <template v-else>
            <div v-for="c in filtered" :key="c.seq" class="list-row"
                 @click="pick(c)" :title="c.name">
              <span class="mono dim">#{{ c.seq }}</span>
              <span style="margin-left: 8px; font-size: 12.5px">{{ c.name }}</span>
            </div>
          </template>
        </div>
      </div>
    </template>
  </div>
</template>

<script setup>
import { computed, ref, watch, onUnmounted } from 'vue'
import { config, setConfig } from '../config.js'
import { shimCall, caseInstruction } from '../api.js'

const url = ref(config.dshUrl)
const draft = ref('')
const drawer = ref(false)
const cases = ref(null)
const q = ref('')
const toast = ref('')
let toastTimer = null

watch(drawer, (v) => {
  if (v && cases.value === null) {
    shimCall('case_list').then((d) => { cases.value = d.cases || [] }).catch(() => { cases.value = [] })
  }
})
onUnmounted(() => clearTimeout(toastTimer))

const filtered = computed(() =>
  (cases.value || []).filter((c) =>
    !q.value || `${c.seq} ${c.name}`.toLowerCase().includes(q.value.toLowerCase())))

const connect = () => { setConfig('dsh', draft.value); url.value = draft.value }

const pick = (c) => {
  navigator.clipboard.writeText(caseInstruction(c))
  toast.value = `#${c.seq} 已复制`
  drawer.value = false
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => { toast.value = '' }, 4000)
}
</script>
