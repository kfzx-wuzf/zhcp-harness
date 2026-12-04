import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5174,
    fs: { allow: ['..'] } // 允许引入 ../<plugin>/src 下的组件
  }
})
