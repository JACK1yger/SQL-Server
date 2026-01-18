// src/routes/auth.routes.js
import { Router } from 'express';
import { sqlLogin } from '../controllers/sqlAuth.controller.js';
import {
  enroll2FA,
  verifyEnroll2FA,
  verifyLogin2FA,
  disable2FA,
  twofaStatus,
  startReEnroll2FA,
  confirmReEnroll2FA,
} from '../controllers/twofa.controller.js';

import {
  startGoogleAuth,
  googleCallback,
  linkSqlAfterGoogle,
} from '../controllers/googleOidc.controller.js';

import { requireAuth } from '../middlewares/requireAuth.js';
import { destroySession } from '../lib/sessionStore.js';     // ← ОК
import { auditEvent } from '../lib/auditEvents.js';
import { INSTANCE_ID, STARTED_AT } from '../lib/instanceId.js';

const r = Router();

// 1) Логин (шаг 1)
r.post('/auth/login', sqlLogin);

// 2) 2FA — ВКЛЮЧЕНИЕ ДОЛЖНО БЫТЬ БЕЗ requireAuth!
r.post('/auth/2fa/enroll', enroll2FA);                    // ← УБРАЛ requireAuth
r.post('/auth/2fa/verify-enroll', verifyEnroll2FA);       // ← УБРАЛ requireAuth
r.post('/auth/2fa/verify', verifyLogin2FA);               // ← этот остаётся без requireAuth (по tempToken)
r.post('/auth/2fa/disable', disable2FA);     // ← можно оставить
r.get('/auth/2fa/status', twofaStatus);      // ← можно оставить

// Перепривязка 2FA — по tempToken, без requireAuth
r.post('/auth/2fa/re-enroll/start', startReEnroll2FA);
r.post('/auth/2fa/re-enroll/confirm', confirmReEnroll2FA);

// 3) Google OIDC
r.get('/auth/oidc/google', startGoogleAuth);
r.get('/auth/oidc/google/callback', googleCallback);
r.post('/auth/oidc/link-sql', linkSqlAfterGoogle);

// 4) Инфо о себе
r.get('/auth/me', requireAuth, (req, res) => {
  const { login } = req.auth || {};
  const { read, write, admin } = req.auth.session || { read: new Set(), write: new Set(), admin: false };
  res.json({
    login,
    admin,
    canRead: read.size,
    canWrite: write.size,
    tables: { read: [...read], write: [...write] }
  });
});

// ЛОГАУТ — исправлено имя функции!
r.post('/auth/logout', requireAuth, async (req, res) => {
  const login = req.auth?.login || 'unknown';

  if (req.auth?.sid) {
    destroySession(req.auth.sid);  // ← ИСПРАВЛЕНО: destroySession, а не deleteSession
  }

  await auditEvent(req, 'USER_LOGOUT', 'Успешный выход из системы', {
    login,
    method: 'manual'
  });

  res.clearCookie('token', { httpOnly: true, secure: process.env.NODE_ENV === 'production' });
  res.json({ ok: true, logout: true });
});

r.get('/auth/logout', requireAuth, (req, res) => {
  res.redirect('/api/auth/logout');
});

// Healthcheck
r.get('/health', (_req, res) => res.json({ ok: true, instanceId: INSTANCE_ID, startedAt: STARTED_AT }));

export default r;