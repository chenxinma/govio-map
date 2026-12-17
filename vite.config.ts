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
    // X37：已删除 `/api` 代理——X36 后 src/ 零相对路径 API 调用（全部 apiBaseFrom/wsBaseFrom
    // 直连 5174，与生产 serve.ts 双端口形态一致），代理已无消费者；继续保留会让未来
    // 新写的相对路径调用在 dev「恰好可用」而到生产被 SPA fallback 吞掉。
    // 护栏：tests/integration/api-base-discipline.test.ts（CI 静态扫描）。
  },
  build: {
    chunkSizeWarningLimit: 700,
  },
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
})
