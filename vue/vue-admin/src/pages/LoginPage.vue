<script setup>
import { ref, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { api } from '../../services/api.js'
import { useAuthStore } from '../stores/auth.js'

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()

const username = ref('')
const password = ref('')
const showPass = ref(false)

const loading = ref(false)
const error = ref('')

// шаги: 'login' → 'verify' (2FA) → 'relink' (перепривязка)
const step = ref('login')

// 2FA (шаг 2)
const tempToken = ref(null)
const totp = ref('')
const backup = ref('')

// Перепривязка
const reenrollToken = ref(null)
const qr = ref(null)
const otpauthUrl = ref(null)
const newTotp = ref('')

onMounted(() => {
  try { username.value = localStorage.getItem('lastLogin') || '' } catch {}
})

function isJwt(data) {
  return !!(data?.token || data?.jwt)
}

async function saveAuthAndRedirect(data) {
  const token = data?.token || data?.jwt
  if (!token) throw new Error('Токен не получен')

  auth.setAuth({ token, user: data.user || null })
  if (username.value) localStorage.setItem('lastLogin', username.value.trim())

  // статус 2FA именно для этого пользователя — без двойного /api
  try {
    const { data: st } = await api.get('/auth/2fa/status', {
      headers: { Authorization: `Bearer ${token}` }
    })
    if (!st?.enabled) {
      await router.replace('/2fa/setup')
      return
    }
  } catch {
    // не блокируем вход
  }

  const from = typeof route.query.from === 'string' ? route.query.from : '/tables'
  await router.replace(from || '/tables')
}

async function submit() {
  loading.value = true
  error.value = ''
  step.value = 'login'
  tempToken.value = null

  try {
    // БЫЛО: /api/auth/login → СТАЛО: /auth/login
    const { data } = await api.post('/auth/login', {
      username: username.value.trim(),
      password: password.value
    })

    if (isJwt(data)) return saveAuthAndRedirect(data)

    if (data?.twoFactorRequired && data?.tempToken) {
      tempToken.value = data.tempToken
      step.value = 'verify'
      return
    }

    throw new Error('Неожиданный ответ сервера при входе')
  } catch (e) {
    error.value = e?.response?.data?.error || e.message || 'Ошибка входа'
  } finally {
    loading.value = false
  }
}

async function submit2FA() {
  loading.value = true
  error.value = ''

  try {
    if (!tempToken.value) throw new Error('Не найден tempToken')

    const code = (totp.value || '').replace(/\D/g, '').slice(0, 6)
    const payload = code
      ? { token: code, tempToken: tempToken.value }
      : { backupCode: (backup.value || '').trim(), tempToken: tempToken.value }

    if (!payload.token && !payload.backupCode) throw new Error('Введите код')

    // БЫЛО: /api/auth/2fa/verify → СТАЛО: /auth/2fa/verify
    const { data } = await api.post('/auth/2fa/verify', payload)
    if (isJwt(data)) {
      totp.value = ''
      backup.value = ''
      tempToken.value = null
      step.value = 'login'
      return saveAuthAndRedirect(data)
    }

    throw new Error('Код не подтверждён')
  } catch (e) {
    error.value = e?.response?.data?.error || e.message || 'Ошибка подтверждения 2FA'
  } finally {
    loading.value = false
  }
}

// === Перепривязка 2FA ===
async function startReEnroll() {
  if (!tempToken.value) {
    error.value = 'Нет временного токена. Повторите вход.'
    return
  }
  loading.value = true
  error.value = ''
  qr.value = null
  otpauthUrl.value = null
  reenrollToken.value = null
  newTotp.value = ''

  try {
    // БЫЛО: /api/auth/2fa/re-enroll/start → СТАЛО: /auth/2fa/re-enroll/start
    const { data } = await api.post('/auth/2fa/re-enroll/start', { tempToken: tempToken.value })
    if (!data?.reenrollToken || (!data?.qr && !data?.otpauthUrl)) {
      throw new Error('Сервер не вернул данные для перепривязки')
    }
    reenrollToken.value = data.reenrollToken
    qr.value = data.qr || null
    otpauthUrl.value = data.otpauthUrl || null
    step.value = 'relink'
  } catch (e) {
    error.value = e?.response?.data?.error || e.message || 'Не удалось начать перепривязку'
  } finally {
    loading.value = false
  }
}

async function confirmReEnroll() {
  loading.value = true
  error.value = ''

  try {
    if (!reenrollToken.value) throw new Error('Отсутствует reenrollToken')

    const token6 = (newTotp.value || '').replace(/\D/g, '').slice(0, 6)
    if (!/^\d{6}$/.test(token6)) throw new Error('Введите 6-значный код')

    // БЫЛО: /api/auth/2fa/re-enroll/confirm → СТАЛО: /auth/2fa/re-enroll/confirm
    const { data } = await api.post('/auth/2fa/re-enroll/confirm', {
      reenrollToken: reenrollToken.value,
      token: token6
    })

    if (!isJwt(data)) throw new Error('Код не подтверждён')

    qr.value = null
    otpauthUrl.value = null
    reenrollToken.value = null
    newTotp.value = ''
    tempToken.value = null
    step.value = 'login'

    return saveAuthAndRedirect(data)
  } catch (e) {
    error.value = e?.response?.data?.error || e.message || 'Ошибка подтверждения перепривязки'
  } finally {
    loading.value = false
  }
}

function backToVerify() {
  step.value = 'verify'
  error.value = ''
  newTotp.value = ''
  qr.value = null
  otpauthUrl.value = null
  reenrollToken.value = null
}
</script>

<template>
  <div class="login">
    <form class="card" @submit.prevent="step==='verify' ? submit2FA() : (step==='relink' ? confirmReEnroll() : submit())">
      <h1>Вход (SQL)</h1>
      <div v-if="error" class="alert">⚠️ {{ error }}</div>

      <!-- Кнопка Google оставляем с /api (это НЕ axios, а прямой переход через прокси) -->
      <a class="btn-google" href="/api/auth/oidc/google" aria-label="Войти через Google">
        <svg viewBox="0 0 48 48" class="gicon" aria-hidden="true" focusable="false">
          <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.9 32.3 29.4 35 24 35c-7.2 0-13-5.8-13-13s5.8-13 13-13c3.3 0 6.4 1.2 8.7 3.3l5.7-5.7C34.6 3.1 29.6 1 24 1 11.8 1 2 10.8 2 23s9.8 22 22 22c11 0 21-8 21-22 0-1.7-.2-3.4-.4-4.5z"/>
          <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.8 16 19 13 24 13c3.3 0 6.4 1.2 8.7 3.3l5.7-5.7C34.6 3.1 29.6 1 24 1 16 1 8.9 5.2 6.3 14.7z"/>
          <path fill="#4CAF50" d="M24 45c5.4 0 10.4-1.9 14.1-5.1l-6.5-5.3C29.4 35 26.9 36 24 36c-5.3 0-9.8-3.6-11.4-8.5l-6.5 5C8.9 42.8 16 45 24 45z"/>
          <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-1 3-3.6 5-7.7 5-4.7 0-8.7-3.2-10.1-7.5l-6.6 5C12.2 35.4 17.6 39 24 39c11 0 21-8 21-22 0-1.7-.2-3.4-.4-4.5z"/>
        </svg>
        <span>Войти через Google</span>
      </a>

      <!-- ШАГ 1 -->
      <template v-if="step==='login'">
        <label>
          Логин SQL
          <input v-model="username" placeholder="sa / Teacher / Student" required autocomplete="username" />
        </label>

        <label>
          Пароль
          <div class="pwd">
            <input :type="showPass ? 'text' : 'password'" v-model="password" placeholder="••••••••" required autocomplete="current-password" />
            <button type="button" class="pwd__toggle" @click="showPass = !showPass">{{ showPass ? 'Скрыть' : 'Показать' }}</button>
          </div>
        </label>

        <button class="btn" :disabled="loading">{{ loading ? 'Входим…' : 'Войти' }}</button>
      </template>

      <!-- ШАГ 2 -->
      <template v-else-if="step==='verify'">
        <p class="muted">Введите 6-значный TOTP или резервный код.</p>
        <label>
          6-значный код (TOTP)
          <input v-model="totp" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" placeholder="123456" autocomplete="one-time-code" />
        </label>
        <div class="center muted">— или —</div>
        <label>
          Резервный код
          <input v-model="backup" placeholder="Q7N3B8K9TX" autocomplete="off" />
        </label>
        <div class="actions">
          <button class="btn" :disabled="loading">{{ loading ? 'Подтверждаем…' : 'Подтвердить' }}</button>
          <button type="button" class="btn-outline" :disabled="loading" @click="startReEnroll">У меня нет кода — перепривязать</button>
        </div>
      </template>

      <!-- ШАГ 3 -->
      <template v-else>
        <p class="muted">Сканируйте QR в приложении и введите новый код.</p>
        <div class="qr" v-if="qr"><img :src="qr" alt="QR" /></div>
        <div class="row" v-if="otpauthUrl"><label>otpauth URL</label><code class="mono">{{ otpauthUrl }}</code></div>
        <label>
          Новый 6-значный код
          <input v-model="newTotp" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" placeholder="123456" autocomplete="one-time-code" />
        </label>
        <div class="actions">
          <button class="btn" :disabled="loading">{{ loading ? 'Подтверждаем…' : 'Подтвердить перепривязку' }}</button>
          <button type="button" class="btn-ghost" :disabled="loading" @click="backToVerify">Назад</button>
        </div>
      </template>
    </form>
  </div>
</template>

<style scoped>
.login{min-height:100dvh;display:grid;place-items:center;background:#f5f6fa;}
.card{width:420px;max-width:calc(100vw - 32px);background:#fff;border:1px solid #ddd;border-radius:12px;
  box-shadow:0 6px 16px rgba(0,0,0,.08);padding:20px;display:grid;gap:12px;}
h1{margin:0 0 6px;font-size:20px}
label{display:grid;gap:6px;font-size:14px;color:#333}
input{padding:10px;border:1px solid #ddd;border-radius:8px;width:100%}
.btn{padding:10px 12px;border-radius:8px;background:#4f7cfe;color:#fff;border:0;cursor:pointer}
.btn:disabled{opacity:.7;cursor:default}
.btn-outline{padding:10px 12px;border-radius:8px;border:1px solid #ccc;background:#fff;cursor:pointer}
.btn-ghost{padding:10px 12px;border-radius:8px;border:1px solid #ddd;background:#fff;cursor:pointer}
.alert{background:#ffecec;border:1px solid #f3b9b9;color:#8a2b2b;padding:8px 10px;border-radius:8px}
.muted{color:#666;font-size:13px}
.center{text-align:center}
.pwd{display:flex;gap:8px;align-items:center}
.pwd__toggle{white-space:nowrap;border:1px solid #ddd;background:#fff;border-radius:8px;padding:8px 10px;cursor:pointer}
.pwd__toggle:hover{background:#f0f0f0}
.qr{display:grid;place-items:center;padding:8px}
.qr img{width:220px;height:220px;object-fit:contain;border:1px solid #eee;border-radius:8px}
.row{display:grid;gap:6px}
.mono{display:block;word-break:break-all;background:#fafafa;border:1px solid #eee;border-radius:8px;padding:8px}
.actions{display:flex;gap:10px;flex-wrap:wrap}
.btn-google{
  display:flex; align-items:center; justify-content:center; gap:10px;
  width:260px;              /* была 100% */
  padding:10px 12px;
  border-radius:8px;
  border:1px solid #dadce0;
  background:#fff;
  color:#1a73e8;
  font-weight:600;
  text-decoration:none;
  cursor:pointer;
  transition:background .15s ease, border-color .15s ease, box-shadow .15s ease, transform .02s ease;
  margin: 0 auto;           /* центрируем */
}
.btn-google:hover{ background:#f8faff; border-color:#c6d1f8; box-shadow:0 2px 8px rgba(26,115,232,.12); }
.btn-google:active{ transform:translateY(1px); }
.btn-google:focus{ outline:none; box-shadow:0 0 0 3px rgba(26,115,232,.25); }
.gicon{ width:20px; height:20px; display:block; }
</style>
