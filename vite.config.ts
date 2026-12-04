import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { cpSync } from 'node:fs'
import { resolve } from 'node:path'

// The server serves `public/` at /signalk-activecaptain-structured/, so a
// production build must carry that base. In dev, `vite` serves from / and
// proxies the plugin API to a Signal K server on :3000.
//
// `signalk.appIcon` is `assets/icon.png`, committed at the package root so the
// App Store and plugin CI find it. The admin Webapps page loads it from the
// served root, `public/`, so the build copies `assets/` there too.
const copyAssets = {
  name: 'copy-package-assets',
  closeBundle() {
    cpSync(resolve(__dirname, 'assets'), resolve(__dirname, 'public/assets'), {
      recursive: true
    })
  }
}

export default defineConfig(({ command }) => ({
  root: 'web',
  base: command === 'build' ? '/signalk-activecaptain-structured/' : '/',
  plugins: [react(), copyAssets],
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
