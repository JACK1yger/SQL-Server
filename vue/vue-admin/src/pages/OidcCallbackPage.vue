<!-- src/pages/OidcCallbackPage.vue -->
<script setup>
import { onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAuthStore } from '../stores/auth.js'

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()

onMounted(() => {
  try {
    const tokenParam = route.query.token
    const userParam  = route.query.user

    const token = Array.isArray(tokenParam) ? tokenParam[0] : tokenParam
    const userStr = Array.isArray(userParam) ? userParam[0] : userParam

    // Vue Router уже ДЕКОДИРУЕТ query → НЕ вызываем decodeURIComponent тут
    const user = userStr ? JSON.parse(userStr) : null

    if (typeof token === 'string' && token.length > 0) {
      auth.setAuth({ token, user })
      window.dispatchEvent(new Event('auth-updated'))
      router.replace('/tables')
    } else {
      router.replace('/login')
    }
  } catch (e) {
    // если парсинг не удался — на /login
    router.replace('/login')
  }
})
</script>

<template>
  <div class="wrap">
    <div class="card">
      <div class="spinner" aria-hidden="true"></div>
      <div>Входим…</div>
    </div>
  </div>
</template>

<style scoped>
.wrap{min-height:100dvh;display:grid;place-items:center;background:#f5f6fa}
.card{width:320px;max-width:calc(100vw - 32px);padding:18px;border:1px solid #ddd;border-radius:12px;background:#fff;box-shadow:0 6px 16px rgba(0,0,0,.08);display:flex;gap:10px;align-items:center;justify-content:center}
.spinner{width:18px;height:18px;border-radius:50%;border:2px solid #ddd;border-top-color:#4f7cfe;animation:spin .9s linear infinite}
@keyframes spin{to{transform:rotate(360deg)}}
</style>
