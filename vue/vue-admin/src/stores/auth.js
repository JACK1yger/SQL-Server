// vue/vue-admin/src/stores/auth.js
import { defineStore } from 'pinia';

export const useAuthStore = defineStore('auth', {
  state: () => ({
    token: localStorage.getItem('token') || null,
    user: (() => {
      try { return JSON.parse(localStorage.getItem('user') || 'null'); }
      catch { return null; }
    })(),
  }),
  getters: {
    isAuth: (s) => !!s.token,
    isAdmin: (s) => !!s.user?.admin,
  },
  actions: {
    setAuth({ token, user }) {
      this.token = token || null;
      this.user  = user  || null;
      if (token) localStorage.setItem('token', token); else localStorage.removeItem('token');
      if (user)  localStorage.setItem('user', JSON.stringify(user)); else localStorage.removeItem('user');
      window.dispatchEvent(new Event('auth-updated')); // на всякий случай
    },
    logout() {
      this.setAuth({ token: null, user: null });
    },
    syncFromStorage() {
      this.token = localStorage.getItem('token') || null;
      try { this.user = JSON.parse(localStorage.getItem('user') || 'null'); }
      catch { this.user = null; }
    }
  }
});
