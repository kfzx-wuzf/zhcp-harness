import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue2'

export default defineConfig({
  plugins: [vue()],
  server: {
    host: true,                        // 远程访问(局域网/服务器部署)不绑死 127.0.0.1
    port: 5173,
    proxy: {
      '/api': { target: process.env.CONSOLE_API || 'http://localhost:8890', changeOrigin: true },
      '/mcp': { target: process.env.SHIM_URL || 'http://127.0.0.1:8090', changeOrigin: true },
      '/agent': {                                                             // test-agent(fixture/apigen等REST)
        target: process.env.AGENT_URL || process.env.SEM_AGENT_URL || 'http://127.0.0.1:8085',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/agent/, '')
      },
      '/dshapi': {                                                            // dsh RPC(经 frame-proxy 带会话)
        target: process.env.DSH_PROXY_URL || 'http://127.0.0.1:8399',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/dshapi/, '/api')
      }
    }
  }
})
