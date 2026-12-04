import Vue from 'vue'
import VueRouter from 'vue-router'
import ElementUI from 'element-ui'
import 'element-ui/lib/theme-chalk/index.css'
import App from './App.vue'
import { initConfig } from './config.js'
import DshPage from './pages/DshPage.vue'
import CasesPage from './pages/CasesPage.vue'
import DataPage from './pages/DataPage.vue'
import EvidencePage from './pages/EvidencePage.vue'
import RunsPage from './pages/RunsPage.vue'
import SettingsPage from './pages/SettingsPage.vue'

Vue.use(VueRouter)
Vue.use(ElementUI)

const router = new VueRouter({
  mode: 'history',
  linkActiveClass: 'active',
  routes: [
    { path: '/', component: DshPage },
    { path: '/dsh', component: DshPage },
    { path: '/cases', component: CasesPage },
    { path: '/data', component: DataPage },
    { path: '/evidence', component: EvidencePage },
    { path: '/runs', component: RunsPage },
    { path: '/settings', component: SettingsPage },
  ],
})

initConfig().then(() => {
  new Vue({ router, render: (h) => h(App) }).$mount('#root')
})
