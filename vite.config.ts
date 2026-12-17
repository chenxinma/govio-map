import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { wsPlugin } from './server/index.js'
import { readFileSync } from 'fs'

const pkg = JSON.parse(readFileSync('./package.json', 'utf-8'))

export default defineConfig({
  plugins: [react(), tailwindcss(), wsPlugin()],
  server: {
    port: 5173,
    proxy: {
      // X36 注（评审 I2）：API 基址纪律归位后 src/ 已无本代理的消费者——前端一律
      // apiBaseFrom（页面端口 +1）直连 5174，与生产 serve.ts 双端口形态一致。
      // 保留仅作历史兜底；它的存在会继续让新写的相对路径 /api 调用在 dev「恰好可用」，
      // 是否移除归 X37 评估（护栏扫描 tests/integration/api-base-discipline.test.ts 已在 CI 兜底）。
      '/api': {
        target: 'http://localhost:5174',
        changeOrigin: true,
      },
    },
  },
  build: {
    chunkSizeWarningLimit: 700,
  },
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
})
