<script setup>
import { ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { api } from '../../services/api.js'

const route = useRoute()
const router = useRouter()
const tempToken = route.query.tempToken || ''
const email = route.query.email || ''
const login = ref('')
const password = ref('')
const err = ref(''); const loading = ref(false)

async function submit() {
  loading.value = true; err.value = ''
  try {
    const { data } = await api.post('/api/auth/oidc/link-sql', { tempToken, login: login.value.trim(), password: password.value })
    if (data?.ok) {
      // после успешной привязки попросим пользователя ещё раз нажать "Войти через Google"
      window.location.href = '/api/auth/oidc/google'
    } else {
      err.value = 'Не удалось привязать'
    }
  } catch (e) { err.value = e?.response?.data?.error || e.message }
  finally { loading.value = false }
}
</script>

<template>
  <div class="card">
    <h2>Привязка аккаунта</h2>
    <p class="muted">Google: <b>{{ email }}</b></p>
    <div v-if="err" class="alert">⚠️ {{ err }}</div>
    <label>SQL логин <input v-model="login" /></label>
    <label>SQL пароль <input v-model="password" type="password" /></label>
    <button class="btn" @click="submit" :disabled="loading">Привязать</button>
  </div>
</template>
