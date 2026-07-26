import { defineConfig } from 'vite'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import electron from 'vite-plugin-electron/simple'
import vue from '@vitejs/plugin-vue'

// Import thêm 2 plugin để auto-import Element Plus
import AutoImport from 'unplugin-auto-import/vite'
import Components from 'unplugin-vue-components/vite'
import { ElementPlusResolver } from 'unplugin-vue-components/resolvers'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [
    vue(),
    // Tự động import API của Element Plus (như ElMessage, ElNotification...)
    AutoImport({
      resolvers: [ElementPlusResolver()],
      dts: false,
    }),
    // Tự động import Component của Element Plus (như <el-button>, <el-table>...)
    Components({
      resolvers: [ElementPlusResolver()],
      dts: false,
    }),
    electron({
      main: {
        // Shortcut of `build.lib.entry`.
        entry: 'electron/main.js',
      },
      preload: {
        // Shortcut of `build.rollupOptions.input`.
        // Preload scripts may contain Web assets, so use the `build.rollupOptions.input` instead `build.lib.entry`.
        input: path.join(__dirname, 'electron/preload.js'),
      },
      // Polyfill the Electron and Node.js API for Renderer process.
      // If you want use Node.js in Renderer process, the `nodeIntegration` needs to be enabled in the Main process.
      // See 👉 https://github.com/electron-vite/vite-plugin-electron-renderer
      renderer: process.env.NODE_ENV === 'test'
        // https://github.com/electron-vite/vite-plugin-electron-renderer/issues/78#issuecomment-2053600808
        ? undefined
        : {},
    }),
  ],
  // @cursor/sdk is Node/Bun-only (bun:sqlite) — never bundle into Vue client
  optimizeDeps: {
    exclude: ['@cursor/sdk'],
  },
  build: {
    rollupOptions: {
      external: ['@cursor/sdk', 'bun:sqlite', 'node:sqlite'],
    },
  },
  server: {
    proxy: {
      '/api': {
        // 127.0.0.1 tránh dual-stack localhost (IPv6) → AggregateError ECONNREFUSED
        target: 'http://127.0.0.1:8787',
        changeOrigin: true,
        // Cursor /ai/complete có thể > 60s
        timeout: 180000,
        proxyTimeout: 180000,
      },
    },
  },
})
