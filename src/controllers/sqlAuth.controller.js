// src/controllers/sqlAuth.controller.js
import jwt from 'jsonwebtoken';
import { sql } from '../db.js';
import { createSession } from '../lib/sessionStore.js';
import { signSession } from '../lib/auth.js';
import twofa from '../lib/twofaStore.fs.js'; // ← default import!
import { auditEvent } from '../lib/auditEvents.js';

const { JWT_SECRET = 'dev' } = process.env;

function connCfg(user, password) {
  return {
    server: process.env.DB_SERVER,
    port: Number(process.env.DB_PORT || 1433),
    database: process.env.DB_DATABASE,
    user,
    password,
    options: {
      encrypt: process.env.DB_ENCRYPT === 'true',
      trustServerCertificate: process.env.DB_TRUST_SERVER_CERTIFICATE !== 'false',
      enableArithAbort: true,
    },
    pool: { max: 1, min: 0, idleTimeoutMillis: 10000 },
  };
}

function normalizeTableName(raw) {
  try {
    return decodeURIComponent(String(raw ?? '')).replace(/[\[\]"]/g, '').trim().toLowerCase();
  } catch {
    return String(raw ?? '').replace(/[\[\]"]/g, '').trim().toLowerCase();
  }
}

function makeTemp2FAToken(sid, login) {
  return jwt.sign({ kind: '2fa', sid, login }, JWT_SECRET, { expiresIn: '5m' });
}

export const sqlLogin = async (req, res) => {
  const username = String(req.body?.username ?? req.body?.login ?? '').trim();
  const password = String(req.body?.password ?? '');

  if (!username || !password) {
    await auditEvent(req, 'USER_LOGIN_SQL_FAILED', 'Отсутствует логин или пароль', {
      attemptedLogin: username || 'empty',
      error: 'missing_credentials'
    });
    return res.status(400).json({ error: 'username and password are required' });
  }

  let pool;
  let isAdmin = false;
  let read = [], write = [];

  try {
    pool = await new sql.ConnectionPool(connCfg(username, password)).connect();

    // === Проверка админа ===
    const adminQ = await pool.request().query(`
      SELECT
        IS_SRVROLEMEMBER('sysadmin') AS isSysAdmin,
        HAS_PERMS_BY_NAME(NULL, NULL, 'CONTROL SERVER') AS canControl
    `);
    const adminRow = adminQ.recordset?.[0] || {};
    isAdmin = (adminRow.isSysAdmin === 1) || (adminRow.canControl === 1);

    // === Получение прав на таблицы ===
    if (isAdmin) {
      const all = await pool.request().query(`
        SELECT s.name AS schema_name, t.name AS table_name
        FROM sys.tables t JOIN sys.schemas s ON s.schema_id = t.schema_id
        ORDER BY s.name, t.name;
      `);
      const rows = all.recordset || [];
      const tables = rows.map(r => normalizeTableName(`${r.schema_name}.${r.table_name}`));
      read = write = Array.from(new Set(tables));
    } else {
      const q = await pool.request().query(`
        WITH objs AS (
          SELECT s.name AS schema_name, t.name AS table_name,
                 QUOTENAME(s.name)+'.'+QUOTENAME(t.name) AS full_name
          FROM sys.tables t
          JOIN sys.schemas s ON s.schema_id = t.schema_id
        ),
        perms AS (
          SELECT o.schema_name, o.table_name, p.permission_name
          FROM objs o
          CROSS APPLY fn_my_permissions(o.full_name, 'OBJECT') p
        )
        SELECT schema_name, table_name,
               MAX(CASE WHEN permission_name='SELECT' THEN 1 ELSE 0 END) AS can_select,
               MAX(CASE WHEN permission_name IN ('INSERT','UPDATE','DELETE') THEN 1 ELSE 0 END) AS can_write
        FROM perms
        GROUP BY schema_name, table_name;
      `);
      const rows = q.recordset || [];
      read = Array.from(new Set(
        rows.filter(r => r.can_select === 1).map(r => normalizeTableName(`${r.schema_name}.${r.table_name}`))
      ));
      write = Array.from(new Set(
        rows.filter(r => r.can_write === 1).map(r => normalizeTableName(`${r.schema_name}.${r.table_name}`))
      ));
    }

    // === Создаём сессию ===
    const sid = createSession({ login: username, password, read, write, admin: isAdmin });

    // === ПРИНУДИТЕЛЬНАЯ 2FA ДЛЯ ВСЕХ — ВСЕГДА! ===
    const tempToken = makeTemp2FAToken(sid, username);

    if (!twofa.isEnabled(username)) {
      // Первый вход — автоматически генерируем секрет и QR
      const speakeasy = (await import('speakeasy')).default;
      const QRCode = (await import('qrcode')).default;

      const secret = speakeasy.generateSecret({
        name: `MS-SQL Admin (${username})`,
        length: 32,
      });

      twofa.setPendingSecret(username, secret.base32);
      const qr = await QRCode.toDataURL(secret.otpauth_url);

      await auditEvent(req, 'USER_2FA_FORCE_ENROLL', 'Принудительное включение 2FA при первом входе', {
        login: username,
        method: 'forced_first_login'
      });

      return res.json({
        ok: true,
        twoFactorRequired: true,
        forceEnroll: true,                    // ← Фронт покажет QR-код
        tempToken,
        qr,
        otpauthUrl: secret.otpauth_url,
        user: { login: username, admin: isAdmin },
      });
    }

    // 2FA уже включена — просто просим код
    await auditEvent(req, 'USER_LOGIN_SQL_2FA', 'Требуется 2FA при входе', {
      login: username,
      step: 'await_2fa'
    });

    return res.json({
      ok: true,
      twoFactorRequired: true,
      tempToken,
      user: { login: username, admin: isAdmin },
    });

  } catch (err) {
    await auditEvent(req, 'USER_LOGIN_SQL_FAILED', 'Неверный логин или пароль', {
      attemptedLogin: username,
      error: err?.message || 'authentication_failed',
      ip: req.ip
    });

    console.error('[auth/login] failed for', username, err?.message || err);
    return res.status(401).json({ error: 'Invalid SQL login or password' });
  } finally {
    try { await pool?.close(); } catch {}
  }
};