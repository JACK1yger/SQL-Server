// src/lib/sessionStore.js
import { randomUUID } from 'node:crypto';
import { closePool } from './sessionPools.js';

/**
 * В памяти храним:
 * sid -> {
 *   login: string,
 *   password: string,
 *   read: Set<string>,   // schema.table (нормализованное)
 *   write: Set<string>,  // schema.table (нормализованное)
 *   admin: boolean,
 *   exp: number
 * }
 */
const store = new Map();

const DEFAULT_TTL = 1000 * 60 * 60 * 8; // 8 часов

// === ВАЖНО: нормализация имён таблиц — строго как в enforceAcl.js ===
function normalizeName(raw) {
  return String(raw ?? '')
    .replace(/[\[\]"]/g, '')   // убираем [] и "
    .toLowerCase()             // регистр игнорируем
    .trim();                   // лишние пробелы по краям (внутренние пробелы сохраняем!)
}

function toSet(arr) {
  return new Set((arr || []).map(normalizeName));
}

export function createSession(
  { login, password, read = [], write = [], admin = false },
  ttlMs = DEFAULT_TTL
) {
  const sid = randomUUID();
  const exp = Date.now() + ttlMs;

  store.set(sid, {
    login,
    password,
    read:  toSet(read),
    write: toSet(write),
    admin,
    exp,
  });

  return sid;
}

export function getSession(sid) {
  const s = store.get(sid);
  if (!s) return null;
  if (s.exp < Date.now()) {
    try { closePool(sid); } catch {}
    store.delete(sid);
    return null;
  }
  return s;
}

/** Обновить TTL активной сессии. */
export function touchSession(sid, ttlMs = DEFAULT_TTL) {
  const s = store.get(sid);
  if (!s) return false;
  s.exp = Date.now() + ttlMs;
  return true;
}

/** Разлогиниться: удалить сессию и закрыть пул. */
export function destroySession(sid) {
  try { closePool(sid); } catch {}
  store.delete(sid);
}

/** Почистить протухшие сессии. */
export function purgeExpiredSessions() {
  const now = Date.now();
  for (const [sid, s] of store) {
    if (s.exp < now) {
      try { closePool(sid); } catch {}
      store.delete(sid);
    }
  }
}

// Авто-очистка раз в 10 минут
setInterval(purgeExpiredSessions, 10 * 60 * 1000).unref?.();
