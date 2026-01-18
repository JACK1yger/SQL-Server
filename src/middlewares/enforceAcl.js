// src/middlewares/enforceAcl.js

/**
 * Нормализует имя таблицы/строку, используемую в ACL:
 * - убирает [ ] и ",
 * - приводит к lower-case,
 * - убирает начальные/концевые пробелы,
 * - НЕ удаляет внутренние пробелы (на случай, если schema или table содержат пробелы в кавычках).
 */
function normalize(raw) {
  try {
    // decodeURIComponent может бросить, поэтому в try/catch
    const dec = decodeURIComponent(String(raw ?? ''));
    return dec.replace(/[\[\]"]/g, '').trim().toLowerCase();
  } catch {
    return String(raw ?? '').replace(/[\[\]"]/g, '').trim().toLowerCase();
  }
}

/**
 * Извлекает параметр table из route/query и валидирует форму schema.table
 * Возвращает нормализованную строку или null (и уже отправляет 400).
 */
function expectFullName(req, res) {
  const tableParam = req.params.table ?? req.query.table ?? '';
  const t = normalize(tableParam);
  if (!t || !t.includes('.')) {
    res.status(400).json({ error: 'Table must be in form schema.table' });
    return null;
  }
  return t;
}

/**
 * Коллекция может быть Set<string> или Array<string> или undefined.
 * valueNormalized уже приводит к lower-case.
 */
function hasCaseInsensitive(collection, valueNormalized) {
  if (!collection) return false;

  // перебираем элементы коллекции, нормализуем их и сравниваем
  if (collection instanceof Set) {
    for (const v of collection) {
      if (normalize(v) === valueNormalized) return true;
    }
    return false;
  }
  if (Array.isArray(collection)) {
    for (const v of collection) {
      if (normalize(v) === valueNormalized) return true;
    }
    return false;
  }

  // Вдруг кто-то положил plain object с ключами
  try {
    for (const v of Object.values(collection)) {
      if (normalize(v) === valueNormalized) return true;
    }
  } catch {}
  return false;
}

export function allowReadTable(req, res, next) {
  // отсутствующая аутентификация — 401
  if (!req.auth || !req.auth.session) return res.status(401).json({ error: 'Unauthorized' });

  if (req.auth.session.admin) return next();

  const t = expectFullName(req, res);
  if (!t) return;

  if (!hasCaseInsensitive(req.auth.session.read, t)) {
    return res.status(403).json({ error: 'Forbidden (read)' });
  }
  next();
}

export function allowWriteTable(req, res, next) {
  if (!req.auth || !req.auth.session) return res.status(401).json({ error: 'Unauthorized' });

  if (req.auth.session.admin) return next();

  const t = expectFullName(req, res);
  if (!t) return;

  if (!hasCaseInsensitive(req.auth.session.write, t)) {
    return res.status(403).json({ error: 'Forbidden (write)' });
  }
  next();
}
