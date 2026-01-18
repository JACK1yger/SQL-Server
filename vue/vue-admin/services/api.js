// src/services/api.js
import axios from 'axios';

// Всегда идём через Vite proxy → /api
export const api = axios.create({
  baseURL: '/api',
  headers: { 'Content-Type': 'application/json' },
  timeout: 10000,
});

// === JWT из localStorage (для обычных запросов после полной аутентификации) ===
api.interceptors.request.use(cfg => {
  const token = localStorage.getItem('token');
  if (token) cfg.headers.Authorization = `Bearer ${token}`;
  return cfg;
});

// === Глобальная обработка ошибок/401 ===
api.interceptors.response.use(
  r => r,
  err => {
    const status = err?.response?.status;
    const msg = err?.response?.data?.error || err.message || 'Request error';

    // авто-логаут и редирект на /login при 401 (кроме шага 2FA)
    if (status === 401 && location.pathname !== '/login') {
      try {
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        window.dispatchEvent(new Event('auth-updated'));
      } catch {}
      const from = encodeURIComponent(location.pathname + location.search);
      location.href = `/login?from=${from}`;
    }
    return Promise.reject(new Error(msg));
  }
);

// ====== ВСПОМОГАТЕЛЬНОЕ ======
function keepAuth(data) {
  const token = data?.token || data?.jwt;
  if (!token) return false;
  localStorage.setItem('token', token);
  if (data?.user) localStorage.setItem('user', JSON.stringify(data.user));
  return true;
}

// ====== АВТОРИЗАЦИЯ / 2FA ======

// Шаг 1: логин по логину/паролю
export async function login(username, password) {
  const { data } = await api.post('/auth/login', { username, password });

  // ВАРИАНТ 1: 2FA не требуется — сервер сразу вернул JWT
  if (data?.token || data?.jwt) {
    keepAuth(data);
    return { ok: true, twoFactorRequired: false };
  }

  // ВАРИАНТ 2: требуется 2FA — сервер вернул tempToken
  if (data?.twoFactorRequired && data?.tempToken) {
    // tempToken не сохраняем в LS
    return { ok: true, twoFactorRequired: true, tempToken: data.tempToken };
  }

  // Подстраховка
  throw new Error('Unexpected login response');
}

// Шаг 2: подтверждение TOTP
export async function verify2FA(totpCode, tempToken) {
  const { data } = await api.post('/auth/2fa/verify', { token: totpCode, tempToken });
  if (data?.token || data?.jwt) {
    keepAuth(data);
    return { ok: true };
  }
  throw new Error('2FA verification failed');
}

// Шаг 2 (альтернатива): резервный код
export async function verify2FAWithBackup(backupCode, tempToken) {
  const { data } = await api.post('/auth/2fa/verify', { backupCode, tempToken });
  if (data?.token || data?.jwt) {
    keepAuth(data);
    return { ok: true };
  }
  throw new Error('Backup code verification failed');
}

// ====== ОПЕРАЦИИ 2FA В ЛК (требуют обычный JWT) ======
export async function enroll2FA() {
  const { data } = await api.post('/auth/2fa/enroll');
  return data; // { qr, otpauthUrl }
}

export async function verifyEnroll2FA(totpCode) {
  const { data } = await api.post('/auth/2fa/verify-enroll', { token: totpCode });
  return data; // { ok: true, enabled: true }
}

export async function disable2FA(payload) {
  const { data } = await api.post('/auth/2fa/disable', payload);
  return data; // { ok: true, enabled: false }
}

export async function regenerateBackupCodes() {
  const { data } = await api.post('/auth/2fa/backup/regenerate');
  return data; // { codes: [...] }
}
