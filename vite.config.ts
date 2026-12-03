import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'node:path'

// The server serves `public/` at /signalk-activecaptain-structured/, so a
// production build must carry that base. In dev, `vite` serves from / and
// proxies the plugin API to a Signal K server on :3000.
export default defineConfig(({ command }) => ({
  root: 'web',
  base: command === 'build' ? '/signalk-activecaptain-structured/' : '/',
  plugins: [react()],
  build: {
    outDir: '../public',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        index: resolve(__dirname, 'web/index.html'),
        panel: resolve(__dirname, 'web/panel.html')
      }
    }
  },
  server: {
    proxy: {
      '/plugins': 'http://localhost:3000',
      '/signalk': 'http://localhost:3000'
    }
  }
}))
