<template>
  <div class="app">
    <aside class="sidebar">
      <div class="brand">测试工作台</div>
      <RouterLink v-for="[to, label] in NAV" :key="to" :to="to" class="nav-item">
        {{ label }}
      </RouterLink>
      <div class="sidebar-foot" />
    </aside>
    <main class="main">
      <RouterView />
    </main>
  </div>
</template>

<script setup>
import './theme.css'

const NAV = [
  ['/dsh', '对话'],
  ['/cases', '测试案例'],
  ['/data', '测试数据'],
  ['/evidence', '测试证据'],
  ['/runs', '测试执行'],
  ['/settings', '参数设置'],
]
</script>
