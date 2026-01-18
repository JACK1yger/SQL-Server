<template>
  <div class="app">
    <!-- Top bar -->
    <header class="topbar">
      <div class="topbar__inner">
        <div class="brand">
          <span class="brand__dot"></span>
          <span class="brand__title">MS-SQL</span>
        </div>

        <div class="right">
          <nav class="tabs" v-if="isAuth">
            <router-link v-if="user?.admin" to="/admin/users" class="tab" exact-active-class="is-active">Пользователи БД</router-link>
            <router-link to="/tables" class="tab" exact-active-class="is-active">Все таблицы</router-link>
          </nav>

          <!-- пользователь + выход -->
          <div class="actions" v-if="isAuth">
            <span class="user" v-if="user?.login" title="Текущий пользователь">{{ user.login }}</span>
            <button class="btn-ghost" @click="logout" title="Выйти">Выйти</button>
          </div>
        </div>
      </div>
    </header>

    <!-- Page content -->
    <main class="content">
      <router-view />
    </main>
  </div>
</template>

<script setup>
import { storeToRefs } from 'pinia';
import { useAuthStore } from './stores/auth.js';
import { useRouter } from 'vue-router';

const router = useRouter();
const auth = useAuthStore();
const { user, isAuth } = storeToRefs(auth);

function logout() {
  auth.logout()
  localStorage.removeItem('twofa_enabled')
  router.push('/login');
}
</script>

<style scoped>
/* ===== Тема / переменные (совместимо со страницами) ===== */
:host, :root {
  --bg: #f5f6fa;
  --card: #ffffff;
  --text: #222;
  --muted: #666;
  --border: #ddd;
  --brand: #4f7cfe;
  --brand-700: #335ed8;
  --shadow: 0 6px 16px rgba(0,0,0,.08);
}

/* Корневой контейнер */
.app {
  min-height: 100dvh;
  background: var(--bg);
  color: var(--text);
}

/* ===== Верхняя панель ===== */
.topbar {
  position: sticky;
  top: 0;
  z-index: 50;
  background: linear-gradient(180deg, #ffffff, #fafafa);
  border-bottom: 1px solid var(--border);
  box-shadow: 0 2px 8px rgba(0,0,0,.04);
}
.topbar__inner {
  max-width: 1200px;
  margin: 0 auto;
  padding: 12px 16px;
  display: flex;
  align-items: center;
  gap: 16px;
  justify-content: space-between;
}

/* Брендинг */
.brand {
  display: flex;
  align-items: center;
  gap: 10px;
  font-weight: 800;
  letter-spacing: .2px;
}
.brand__dot {
  width: 10px; height: 10px; border-radius: 50%;
  background: var(--brand);
  box-shadow: 0 0 10px rgba(79,124,254,.8);
}
.brand__title { font-size: 18px; }

/* Правая часть шапки */
.right {
  display: flex;
  align-items: center;
  gap: 12px;
}

/* Навигация */
.tabs {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.tab {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border: 1px solid transparent;
  border-radius: 10px;
  color: var(--muted);
  text-decoration: none;
  transition: background .15s ease, color .15s ease, border-color .15s ease, transform .15s ease;
}
.tab:hover { background: #f0f3ff; color: var(--brand-700); }
.tab.is-active,
.tab.router-link-exact-active {
  color: #1f2a59;
  background: #eef3ff;
  border-color: #d9e4ff;
  font-weight: 700;
}

/* Пользователь и кнопка выхода */
.actions { display: flex; align-items: center; gap: 10px; }
.user {
  padding: 6px 10px;
  border: 1px solid var(--border);
  background: #fff;
  border-radius: 999px;
  font-size: 13px;
  color: #333;
}
.btn-ghost {
  border: 1px solid var(--border);
  background: #fff;
  color: var(--text);
  padding: 8px 12px;
  border-radius: 10px;
  cursor: pointer;
  transition: background .15s ease;
}
.btn-ghost:hover { background: #f0f0f0; }

/* Основной контент */
.content {
  max-width: 1200px;
  margin: 0 auto;
  padding: 16px;
}

/* Адаптив */
@media (max-width: 720px) {
  .topbar__inner { padding: 10px 12px; gap: 12px; }
  .brand__title { font-size: 16px; }
  .tab { padding: 7px 10px; }
  .actions { gap: 8px; }
  .user { display: none; } /* при узком экране можно скрыть бейдж пользователя */
}
</style>
