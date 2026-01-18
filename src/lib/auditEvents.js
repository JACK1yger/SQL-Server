// src/lib/auditEvents.js
import { logToDb } from './logToDb.js';

/**
 * Универсальная функция аудита событий авторизации и управления пользователями
 * Работает даже если пользователь ещё не авторизован (например, при первом входе через Google)
 */
export async function auditEvent(req, eventType, description, details = {}) {
  // 1. Определяем, от чьего имени пишем лог
  let login = 'anonymous';

  if (req.auth?.login) {
    login = req.auth.login; // уже залогинен (SQL или OIDC)
  } else if (req.body?.login) {
    login = req.body.login; // например, при SQL-логине
  } else if (req.googleProfile?.email) {
    login = req.googleProfile.email; // ← если ты передашь профиль (см. ниже)
  } else if (details?.email) {
    login = details.email; // fallback — берём из details
  }

  // 2. IP-адрес — максимально надёжно
  const ip = req.ip ||
             req.headers['x-forwarded-for']?.split(',')[0].trim() ||
             req.connection?.remoteAddress ||
             req.socket?.remoteAddress ||
             'unknown';

  // 3. User-Agent
  const userAgent = req.headers['user-agent'] || 'unknown';

  // 4. Логируем
  await logToDb(
    `auth.${eventType}`,     // EventType, например: auth.USER_LOGIN_GOOGLE
    login,                   // Кто совершил действие
    null,                    // primaryKey — не нужен для событий
    {
      event: eventType,
      description,
      ip,
      userAgent,
      ...details               // сюда попадут email, sub, sqlLogin и т.д.
    }
  );
}