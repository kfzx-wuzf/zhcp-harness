<template>
  <div class="page">
    <div class="page-head"><h2>参数设置</h2></div>
    <div class="page-body" style="max-width: 680px">
      <div v-for="[label, key] in ROWS" :key="key" class="card card-pad" style="margin-bottom: 12px">
        <div style="display: flex; align-items: center; gap: 12px">
          <b style="width: 100px; font-size: 13px">{{ label }}</b>
          <input class="inp" style="flex: 1; max-width: 440px" v-model="v[key]" />
          <button class="btn" @click="save(key)">保存</button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup>
import { reactive } from 'vue'
import { config, setConfig } from '../config.js'

const ROWS = [['console-api', 'api'], ['mcp-shim', 'shim'], ['dsh', 'dsh']]
const v = reactive({ api: config.apiBase, shim: config.shimBase, dsh: config.dshUrl })
const save = (k) => { setConfig(k, v[k]); location.reload() }
</script>
