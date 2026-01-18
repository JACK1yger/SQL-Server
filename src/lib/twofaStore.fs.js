// src/lib/twofaStore.fs.js
import fs from 'node:fs';
import path from 'node:path';

const FILE = process.env.TWOFA_STORE_FILE || path.resolve('data/twofa.json');

// внутренняя "БД" в памяти: login -> { enabled:boolean, base32:string, pending?:string }
let db = new Map();

// гарантируем наличие каталога
function ensureDirFor(file) {
  const dir = path.dirname(file);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
}

// загрузка при старте
function load() {
  try {
    if (fs.existsSync(FILE)) {
      const raw = fs.readFileSync(FILE, 'utf8') || '{}';
      const obj = JSON.parse(raw);
      // ожидаем простой объект { login: {enabled, base32, pending?}, ... }
      db = new Map(
        Object.entries(obj).filter(([login, val]) => {
          return !!login && val && typeof val === 'object';
        })
      );
    }
  } catch (e) {
    console.error('[twofaStore] failed to load:', e.message);
    db = new Map();
  }
}

// простое сохранение (для учебного проекта ок)
function save() {
  try {
    ensureDirFor(FILE);
    const obj = Object.fromEntries(db.entries());
    fs.writeFileSync(FILE, JSON.stringify(obj, null, 2), 'utf8');
  } catch (e) {
    console.error('[twofaStore] failed to save:', e.message);
  }
}

load();

// ===== API =====
export function setPendingSecret(login, base32) {
  const cur = db.get(login) || {};
  db.set(login, { ...cur, pending: base32 });
  save();
}

export function getPendingSecret(login) {
  return db.get(login)?.pending || null;
}

export function confirmSecret(login) {
  const cur = db.get(login);
  if (!cur?.pending) return false;
  db.set(login, { enabled: true, base32: cur.pending }); // pending убрали
  save();
  return true;
}

export function getEnabledSecret(login) {
  const rec = db.get(login);
  return rec?.enabled ? rec.base32 : null;
}

export function disable2FA(login) {
  db.delete(login);
  save();
}

export function isEnabled(login) {
  return !!db.get(login)?.enabled;
}

// Дополнительно: на всякий — сброс pending (если потребуется где-то в будущем)
export function clearPending(login) {
  const cur = db.get(login);
  if (!cur) return;
  const { pending, ...rest } = cur;
  db.set(login, rest);
  save();
}

// ===== default-экспорт, чтобы работали оба стиля импорта =====
const api = {
  setPendingSecret,
  getPendingSecret,
  confirmSecret,
  getEnabledSecret,
  disable2FA,
  isEnabled,
  clearPending,
};
export default api;
