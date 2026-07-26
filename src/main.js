import { createApp } from 'vue'
import './style.css'
import App from './App.vue'
import router from './router' // 1. Import router

// Import CSS Element Plus
import 'element-plus/dist/index.css'
import 'element-plus/theme-chalk/dark/css-vars.css'
import * as ElementPlusIconsVue from '@element-plus/icons-vue'

const app = createApp(App)

// Đăng ký Icon toàn cục Element Plus
for (const [key, component] of Object.entries(ElementPlusIconsVue)) {
  app.component(key, component)
}

app.use(router) // 2. Sử dụng Router

app.mount('#app').$nextTick(() => {
  // ContextBridge listener của bạn
  window.ipcRenderer?.on('main-process-message', (_event, message) => {
    console.log(message)
  })
})