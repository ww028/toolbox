import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath, URL } from 'node:url'

export default defineConfig(({ mode }) => {
  const env = { ...process.env, ...loadEnv(mode, process.cwd(), '') }
  // 纯前端版：相对路径 + 独立产物目录，避免和服务器版产物互相覆盖
  const local = (env.VITE_MODE ?? '').trim().toLowerCase() === 'local'

  return {
    base: local ? './' : '/',
    plugins: [react()],
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
      },
    },
    build: {
      outDir: local ? 'dist-local' : 'dist',
    },
    server: {
      port: 5173,
      // 后端入口保留：本地开发时 /api 转发到 Go 服务，前端代码里不出现绝对地址
      proxy: {
        '/api': {
          target: 'http://127.0.0.1:18080',
          changeOrigin: true,
        },
      },
    },
  }
})
