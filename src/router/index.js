import { createRouter, createWebHashHistory } from 'vue-router'
import HomeView from '../views/HomeView.vue'

const routes = [
  {
    path: '/',
    name: 'home',
    component: HomeView
  }
]

const router = createRouter({
  // Dùng createWebHashHistory để tương thích hoàn hảo với môi trường file:// của Electron
  history: createWebHashHistory(),
  routes
})

export default router
