// src/middlewares/requireAuth.js
import { verifyToken } from '../lib/auth.js';
import { getSession } from '../lib/sessionStore.js';

/**
 * Требует валидный Bearer JWT.
 * JWT -> { sid, login }, sid -> sessionStore (логин, права и т.д.).
 *
 * ВАЖНО по 2FA: выдавай боевой JWT ТОЛЬКО после успешного шага /auth/2fa/verify.
 * Тогда здесь дополнительная проверка на 2FA не нужна — у пользователя просто
 * не будет валидного токена до прохождения второго фактора.
 */
export function requireAuth(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Unauthorized' });

  try {
    const payload = verifyToken(token); // { sid, login }
    const session = getSession(payload.sid);
    if (!session) return res.status(401).json({ error: 'Session expired' });

    req.auth = { sid: payload.sid, login: payload.login, session };
    next();
  } catch {
    return res.status(401).json({ error: 'Unauthorized' });
  }
}
