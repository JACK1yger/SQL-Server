<script setup>
import { ref } from 'vue'
import { useRouter } from 'vue-router'      // ← добавили
import { api } from '../../services/api.js'

const router = useRouter()                  // ← добавили
const step = ref(1)                // 1 = старт, 2 = показ QR, 3 = включено
const loading = ref(false)
const err = ref('')
const qr = ref(null)
const otpauthUrl = ref(null)
const code = ref('')

async function checkStatus() {
  err.value = ''
  try {
    const { data } = await api.get('/auth/2fa/status')
    step.value = data?.enabled ? 3 : 1
  } catch (e) {
    if (e.response?.status === 401) {
      err.value = 'Сессия истекла. Перезайдите через Google.'
      step.value = 1
    } else {
      err.value = 'Не удалось проверить статус 2FA'
    }
  }
}

async function enroll() {
  loading.value = true; err.value = ''; qr.value = null; otpauthUrl.value = null
  try {
    const { data } = await api.post('/auth/2fa/enroll')
    qr.value = data?.qr || null
    otpauthUrl.value = data?.otpauthUrl || null
    if (!qr.value && !otpauthUrl.value) throw new Error('Сервер не вернул QR')
    step.value = 2
  } catch (e) {
    if (e.response?.status === 401) {
      err.value = 'Требуется авторизация. Перезайдите через Google.'
    } else {
      err.value = e.message || 'Ошибка генерации секрета'
    }
  } finally {
    loading.value = false
  }
}

async function verify() {
  const token = code.value.replace(/\D/g, '').slice(0, 6)
  if (!/^\d{6}$/.test(token)) {
    err.value = 'Введите 6-значный код'
    return
  }
  loading.value = true; err.value = ''
  try {
    const { data } = await api.post('/auth/2fa/verify-enroll', { token })
    if (data?.enabled) {
      step.value = 3
      code.value = ''
    } else {
      throw new Error('Код не подтверждён')
    }
  } catch (e) {
    if (e.response?.status === 401) {
      err.value = 'Сессия истекла. Перезайдите.'
    } else {
      err.value = 'Неверный код 2FA'
    }
  } finally {
    loading.value = false
  }
}

async function disable2FA() {
  loading.value = true; err.value = ''
  try {
    await api.post('/auth/2fa/disable')
    step.value = 1
    qr.value = null; otpauthUrl.value = null; code.value = ''
  } catch (e) {
    if (e.response?.status === 401) {
    err.value = 'Не авторизован. Перезайдите.'
    } else {
      err.value = 'Не удалось отключить 2FA'
    }
  } finally {
    loading.value = false
  }
}

function copy(text) {
  if (!text) return
  navigator.clipboard?.writeText(text).then(() => {
    alert('Скопировано')
  }).catch(() => {
    err.value = 'Не удалось скопировать'
  })
}

// ← новая функция
function goSite() {
  router.push('/tables')
}
</script>

<template>
  <div class="wrap">
    <div class="card">
      <h1>Двухфакторная аутентификация</h1>
      <p class="muted">Google Authenticator / 1Password / Authy (TOTP).</p>

      <div v-if="err" class="alert">⚠️ {{ err }}</div>

      <template v-if="step === 1">
        <p>2FA для вашего пользователя <b>не включена</b>.</p>
        <button class="btn" @click="enroll" :disabled="loading">
          {{ loading ? 'Генерируем…' : 'Сгенерировать секрет и QR' }}
        </button>
      </template>

      <template v-else-if="step === 2">
        <p>Отсканируйте QR в приложении аутентификации, затем введите 6-значный код.</p>

        <div class="qr" v-if="qr">
          <img :src="qr" alt="QR" />
        </div>

        <div class="row" v-if="otpauthUrl">
          <label>otpauthUrl</label>
          <code class="mono">{{ otpauthUrl }}</code>
          <button class="btn-outline" @click="copy(otpauthUrl)">Скопировать</button>
        </div>

        <div class="row">
          <label>Код из приложения (6 цифр)</label>
          <input
            v-model="code"
            inputmode="numeric"
            pattern="[0-9]{6}"
            maxlength="6"
            placeholder="123456"
            autocomplete="one-time-code"
          />
        </div>

        <div class="actions">
          <button class="btn" @click="verify" :disabled="loading">
            {{ loading ? 'Подтверждаем…' : 'Подтвердить' }}
          </button>
          <button class="btn-ghost" @click="enroll" :disabled="loading">Сгенерировать заново</button>
        </div>
      </template>

      <template v-else>
        <div class="ok">✅ 2FA включена.</div>
        <div class="muted">При следующем входе система попросит 6-значный код.</div>
        <div class="actions">
          <button class="btn" @click="goSite">Перейти на сайт</button> <!-- ← добавили -->
          <button class="btn-danger" @click="disable2FA" :disabled="loading">Отключить 2FA</button>
          <button class="btn-ghost" @click="checkStatus" :disabled="loading">Обновить статус</button>
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.wrap{min-height:100dvh;display:grid;place-items:center;background:#f5f6fa;padding:16px}
.card{width:720px;max-width:calc(100vw - 32px);background:#fff;border:1px solid #ddd;border-radius:12px;
  box-shadow:0 6px 16px rgba(0,0,0,.08);padding:20px;display:grid;gap:14px}
h1{margin:0 0 4px;font-size:22px}
.muted{color:#666;font-size:13px}
.alert{background:#ffecec;border:1px solid #f3b9b9;color:#8a2b2b;padding:8px 10px;border-radius:8px}
.ok{background:#effbea;border:1px solid #bfe2b8;color:#1b5e20;padding:8px 10px;border-radius:8px}

.qr{display:grid;place-items:center;padding:8px}
.qr img{width:220px;height:220px;object-fit:contain;border:1px solid #eee;border-radius:8px}

.row{display:grid;gap:6px}
.mono{display:block;word-break:break-all;background:#fafafa;border:1px solid #eee;border-radius:8px;padding:8px}

.actions{display:flex;gap:10px;flex-wrap:wrap;margin-top:6px}

.btn{padding:10px 12px;border-radius:8px;background:#4f7cfe;color:#fff;border:0;cursor:pointer}
.btn:disabled{opacity:.7;cursor:default}
.btn-outline{padding:8px 10px;border-radius:8px;border:1px solid #ccc;background:#fff;cursor:pointer}
.btn-ghost{padding:8px 10px;border-radius:8px;border:1px solid #ddd;background:#fff;cursor:pointer}
.btn-danger{padding:8px 10px;border-radius:8px;border:1px solid #f5b3b3;background:#ffecec;color:#8a2b2b;cursor:pointer}
</style>
