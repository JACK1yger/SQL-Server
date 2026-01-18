// src/controllers/twofa.controller.js
import jwt from 'jsonwebtoken';
import speakeasy from 'speakeasy';
import QRCode from 'qrcode';
import { getSession } from '../lib/sessionStore.js';
import { signSession } from '../lib/auth.js';
import * as twofa from '../lib/twofaStore.fs.js';
import { auditEvent } from '../lib/auditEvents.js'; // ← ДОБАВИЛ!

const { JWT_SECRET = 'dev' } = process.env;

/**
 * POST /auth/2fa/enroll
 */
export async function enroll2FA(req, res) {
  const login = req.auth?.login;
  if (!login) return res.status(401).json({ error: 'Unauthorized' });

  const secret = speakeasy.generateSecret({
    name: `MS-SQL (${login})`,
    length: 20,
  });

  twofa.setPendingSecret(login, secret.base32);
  const qr = await QRCode.toDataURL(secret.otpauth_url);

  await auditEvent(req, 'USER_2FA_ENROLL_STARTED', 'Начата настройка двухфакторной аутентификации', {
    login,
    method: 'TOTP'
  });

  res.json({ otpauthUrl: secret.otpauth_url, qr });
}

/**
 * POST /auth/2fa/verify-enroll
 */
export async function verifyEnroll2FA(req, res) {
  const login = req.auth?.login;
  const token = String(req.body?.token || '').trim();

  if (!login) return res.status(401).json({ error: 'Unauthorized' });
  if (!/^\d{6}$/.test(token)) {
    await auditEvent(req, 'USER_2FA_ENROLL_FAILED', 'Неверный код при включении 2FA', { login });
    return res.status(400).json({ error: 'Invalid code' });
  }

  const base32 = twofa.getPendingSecret(login);
  if (!base32) {
    await auditEvent(req, 'USER_2FA_ENROLL_FAILED', 'Нет ожидающего секрета 2FA', { login });
    return res.status(400).json({ error: 'No pending 2FA' });
  }

  const ok = speakeasy.totp.verify({
    secret: base32,
    encoding: 'base32',
    token,
    window: 1,
  });

  if (!ok) {
    await auditEvent(req, 'USER_2FA_ENROLL_FAILED', 'Неверный код подтверждения 2FA', { login });
    return res.status(400).json({ error: 'Invalid 2FA code' });
  }

  twofa.confirmSecret(login);

  await auditEvent(req, 'USER_2FA_ENROLLED', 'Двухфакторная аутентификация успешно включена', {
    login,
    method: 'TOTP',
    via: 'user'
  });

  res.json({ ok: true, enabled: true });
}

/**
 * POST /auth/2fa/verify — второй шаг логина
 */
export async function verifyLogin2FA(req, res) {
  const { token: totp, backupCode, tempToken } = req.body || {};
  if (!tempToken) return res.status(400).json({ error: 'tempToken required' });

  let payload;
  try {
    payload = jwt.verify(tempToken, JWT_SECRET);
  } catch {
    await auditEvent(req, 'USER_2FA_LOGIN_FAILED', 'Неверный или просроченный tempToken при 2FA', {
      error: 'invalid_temp_token'
    });
    return res.status(401).json({ error: 'Invalid or expired tempToken' });
  }
  if (payload?.kind !== '2fa' || !payload.sid || !payload.login) {
    return res.status(400).json({ error: 'Invalid token kind' });
  }

  const login = payload.login;
  const base32 = twofa.getEnabledSecret(login);

  if (!base32) {
    await auditEvent(req, 'USER_2FA_DISABLED_DURING_LOGIN', '2FA отключена во время входа — требуется перепривязка', {
      login
    });
    return res.status(409).json({
      error: '2FA is not enabled for this user',
      reenrollAvailable: true,
    });
  }

  const supplied = String(totp || backupCode || '').replace(/\D/g, '').slice(0, 6);
  if (!/^\d{6}$/.test(supplied)) {
    await auditEvent(req, 'USER_2FA_LOGIN_FAILED', 'Неверный формат кода 2FA', { login });
    return res.status(400).json({ error: 'Invalid 2FA code format' });
  }

  const ok = speakeasy.totp.verify({
    secret: base32,
    encoding: 'base32',
    token: supplied,
    window: 1,
  });

  if (!ok) {
    await auditEvent(req, 'USER_2FA_LOGIN_FAILED', 'Неверный код 2FA при входе', { login });
    return res.status(400).json({ error: 'Invalid 2FA code' });
  }

  const sess = getSession(payload.sid);
  if (!sess) {
    await auditEvent(req, 'USER_2FA_LOGIN_FAILED', 'Сессия истекла при проверке 2FA', { login });
    return res.status(401).json({ error: 'Session expired' });
  }

  const finalJwt = signSession(payload.sid, login);

  await auditEvent(req, 'USER_2FA_LOGIN_SUCCESS', 'Успешное прохождение 2FA при входе', {
    login,
    method: 'TOTP'
  });

  res.json({
    token: finalJwt,
    user: { login, admin: !!sess.admin },
    capabilities: { canRead: sess.read?.length || 0, canWrite: sess.write?.length || 0 },
  });
}

/**
 * POST /auth/2fa/disable
 */
export async function disable2FA(req, res) {
  const login = req.auth?.login;
  if (!login) return res.status(401).json({ error: 'Unauthorized' });

  twofa.disable2FA(login);

  await auditEvent(req, 'USER_2FA_DISABLED', 'Двухфакторная аутентификация отключена', {
    login,
    by: 'user'
  });

  res.json({ ok: true, enabled: false });
}

/**
 * GET /auth/2fa/status
 */
export async function twofaStatus(req, res) {
  const login = req.auth?.login;
  if (!login) return res.status(401).json({ error: 'Unauthorized' });
  res.json({ enabled: twofa.isEnabled(login) });
}

/* ===================== ПЕРЕПРИВЯЗКА 2FA ===================== */

/**
 * POST /auth/2fa/re-enroll/start
 */
export async function startReEnroll2FA(req, res) {
  const { tempToken } = req.body || {};
  if (!tempToken) return res.status(400).json({ error: 'tempToken required' });

  let payload;
  try {
    payload = jwt.verify(tempToken, JWT_SECRET);
  } catch {
    return res.status(401).json({ error: 'Invalid or expired tempToken' });
  }
  if (payload?.kind !== '2fa' || !payload.sid || !payload.login) {
    return res.status(400).json({ error: 'Invalid token kind' });
  }

  const login = payload.login;
  const secret = speakeasy.generateSecret({
    name: `MS-SQL (${login})`,
    length: 20,
  });
  twofa.setPendingSecret(login, secret.base32);
  const qr = await QRCode.toDataURL(secret.otpauth_url);

  const reenrollToken = jwt.sign(
    { kind: '2fa-reenroll', sid: payload.sid, login },
    JWT_SECRET,
    { expiresIn: '5m' }
  );

  await auditEvent(req, 'USER_2FA_REENROLL_STARTED', 'Начата перепривязка 2FA', { login });

  return res.json({ otpauthUrl: secret.otpauth_url, qr, reenrollToken });
}

/**
 * POST /auth/2fa/re-enroll/confirm
 */
export async function confirmReEnroll2FA(req, res) {
  const { reenrollToken, token } = req.body || {};
  if (!reenrollToken) return res.status(400).json({ error: 'reenrollToken required' });

  let payload;
  try {
    payload = jwt.verify(reenrollToken, JWT_SECRET);
  } catch {
    return res.status(401).json({ error: 'Invalid or expired reenrollToken' });
  }
  if (payload?.kind !== '2fa-reenroll' || !payload.sid || !payload.login) {
    return res.status(400).json({ error: 'Invalid token kind' });
  }

  const login = payload.login;
  const base32 = twofa.getPendingSecret(login);
  if (!base32) return res.status(400).json({ error: 'No pending 2FA' });

  const supplied = String(token || '').replace(/\D/g, '').slice(0, 6);
  if (!/^\d{6}$/.test(supplied)) {
    await auditEvent(req, 'USER_2FA_REENROLL_FAILED', 'Неверный код при перепривязке 2FA', { login });
    return res.status(400).json({ error: 'Invalid 2FA code format' });
  }

  const ok = speakeasy.totp.verify({
    secret: base32,
    encoding: 'base32',
    token: supplied,
    window: 1,
  });
  if (!ok) {
    await auditEvent(req, 'USER_2FA_REENROLL_FAILED', 'Неверный код при перепривязке 2FA', { login });
    return res.status(400).json({ error: 'Invalid 2FA code' });
  }

  twofa.confirmSecret(login);
  const sess = getSession(payload.sid);
  if (!sess) return res.status(401).json({ error: 'Session expired' });

  const finalJwt = signSession(payload.sid, login);

  await auditEvent(req, 'USER_2FA_REENROLLED', '2FA успешно перепривязана', { login, method: 'TOTP' });

  return res.json({
    token: finalJwt,
    user: { login, admin: !!sess.admin },
    capabilities: { canRead: sess.read?.length || 0, canWrite: sess.write?.length || 0 },
  });
}