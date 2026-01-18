// src/main.js
import './style.css' 
import { createApp } from 'vue';
import { createPinia } from 'pinia';
import { createRouter, createWebHistory } from 'vue-router';
import App from './App.vue';

import TablesPage from './pages/TablesPage.vue';
import LoginPage from './pages/LoginPage.vue';
import AdminUsersPage from './pages/AdminUsersPage.vue';
import TwoFASetupPage from './pages/TwoFASetupPage.vue';

import OidcLinkPage from './pages/OidcLinkPage.vue';
import OidcCallbackPage from './pages/OidcCallbackPage.vue'; // ← ДОБАВЬ ЭТО

import { useAuthStore } from './stores/auth.js';

function isJwtValid(token) {
  try {
    const [, payload] = (token || '').split('.');
    const { exp } = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')));
    return typeof exp === 'number' && exp * 1000 > Date.now();
  } catch { return false; }
}


// ⬇️ Жёсткая зачистка «битой» авторизации ПЕРЕД созданием приложения/роутера
(() => {
  const t = localStorage.getItem('token');
  if (!t || !isJwtValid(t)) {
    localStorage.removeItem('token');
    localStorage.removeItem('user');
  }
})();

const routes = [
  { path: '/', redirect: () => (isJwtValid(localStorage.getItem('token')) ? '/tables' : '/login') },
  { path: '/login', component: LoginPage },

  // OIDC — эти страницы не защищены
  { path: '/oidc/link-sql', component: OidcLinkPage },
  { path: '/oidc/callback', component: OidcCallbackPage }, // ← БЕЗ лишней запятой

  { path: '/2fa/setup', component: TwoFASetupPage, meta: { auth: true } },
  { path: '/tables', component: TablesPage, meta: { auth: true } },
  { path: '/admin/users', component: AdminUsersPage, meta: { auth: true, admin: true } },
  { path: '/:pathMatch(.*)*', redirect: '/' },
];

const router = createRouter({ history: createWebHistory(), routes });

// гард
router.beforeEach((to) => {
  const token = localStorage.getItem('token');
  const authed = !!token && isJwtValid(token);

   // OIDC маршруты и /login не трогаем спец-логикой
  if (to.path.startsWith('/oidc/')) return true;

  if (to.meta?.auth && !authed) {
    const fromParam = encodeURIComponent(to.fullPath);
    return `/login?from=${fromParam}`;
  }
  if (to.meta?.admin) {
    const u = JSON.parse(localStorage.getItem('user') || 'null');
    if (!authed || !u?.admin) return '/tables';
  }
  if (to.path === '/login' && authed) {
    const from = typeof to.query.from === 'string' ? to.query.from : '/tables';
    return from || '/tables';
  }
  return true;
});

const app = createApp(App);
const pinia = createPinia();
app.use(pinia);

const auth = useAuthStore();
window.addEventListener('storage', () => auth.syncFromStorage?.());
window.addEventListener('auth-updated', () => auth.syncFromStorage?.());

app.use(router).mount('#app');
