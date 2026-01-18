// src/controllers/googleOidc.controller.js
import * as OpenID from 'openid-client';
import jwt from 'jsonwebtoken';
import { getLinkedSqlCreds, linkGoogleToSql } from '../lib/oidcStore.fs.js';
import { createSession } from '../lib/sessionStore.js';
import { signSession } from '../lib/auth.js';
import { sql } from '../db.js';
import { auditEvent } from '../lib/auditEvents.js'; // ← НОВЫЙ ИМПОРТ

const {
  GOOGLE_CLIENT_ID,
  GOOGLE_CLIENT_SECRET,
  GOOGLE_REDIRECT_URI,
  JWT_SECRET = 'dev',
  APP_ORIGIN = 'http://localhost:5173',
} = process.env;

// аккуратно достаём Issuer/generators
const Issuer = OpenID?.Issuer;
const generators = OpenID?.generators;

if (!Issuer || !generators) {
  console.error('[OIDC] Failed to load openid-client exports. Check package version and ESM/CJS setup.');
}

let googleClient;
const stateStore = new Map(); // in-memory для dev

async function ensureClient() {
  if (!Issuer || !generators) {
    throw new Error('openid-client Issuer/generators not available. Did you install openid-client@5?');
  }
  if (!GOOGLE_CLIENT_ID || !GOOGLE_CLIENT_SECRET || !GOOGLE_REDIRECT_URI) {
    throw new Error('Missing GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET/GOOGLE_REDIRECT_URI in .env');
  }
  if (googleClient) return googleClient;

  const google = await Issuer.discover('https://accounts.google.com');
  googleClient = new google.Client({
    client_id: GOOGLE_CLIENT_ID,
    client_secret: GOOGLE_CLIENT_SECRET,
    redirect_uris: [GOOGLE_REDIRECT_URI],
    response_types: ['code'],
  });
  return googleClient;
}

export async function startGoogleAuth(req, res) {
  try {
    const client = await ensureClient();
    const state = generators.state();
    const nonce = generators.nonce();
    stateStore.set(state, { nonce, ts: Date.now(), ip: req.ip });

    const url = client.authorizationUrl({
      scope: 'openid email profile',
      state,
      nonce,
    });
    return res.redirect(url);
  } catch (e) {
    console.error('[OIDC] startGoogleAuth error:', e);
    return res.status(500).json({ error: e.message || 'OIDC init error' });
  }
}

function signTemp(sub, email) {
  return jwt.sign({ kind: 'oidc-link', sub, email }, JWT_SECRET, { expiresIn: '10m' });
}

export async function googleCallback(req, res) {
  try {
    const client = await ensureClient();
    const { state } = req.query || {};
    const entry = stateStore.get(state);
    if (!entry) {
      await auditEvent(req, 'USER_LOGIN_GOOGLE_FAILED', 'OIDC: неверный или просроченный state', { reason: 'invalid_state' });
      return res.status(400).send('Invalid or expired state');
    }
    stateStore.delete(state);

    const params = client.callbackParams(req);
    const tokenSet = await client.callback(GOOGLE_REDIRECT_URI, params, { state, nonce: entry.nonce });
    const claims = tokenSet.claims(); // { sub, email, name, picture, ... }

    const googleEmail = claims.email || 'unknown';
    const googleSub = claims.sub;

    // === 1. Уже есть привязка — сразу логиним ===
    const linked = getLinkedSqlCreds(googleSub);
    if (linked) {
      await auditEvent(req, 'USER_LOGIN_GOOGLE', 'Успешный вход через Google (существующая привязка)', {
        email: googleEmail,
        sub: googleSub,
        sqlLogin: linked.login
      });

      const pool = await new sql.ConnectionPool({
        server: process.env.DB_SERVER,
        port: Number(process.env.DB_PORT || 1433),
        database: process.env.DB_DATABASE,
        user: linked.login,
        password: linked.password,
        options: {
          encrypt: process.env.DB_ENCRYPT === 'true',
          trustServerCertificate: process.env.DB_TRUST_SERVER_CERTIFICATE !== 'false',
          enableArithAbort: true,
        },
        pool: { max: 1, min: 0, idleTimeoutMillis: 10000 },
      }).connect();

      const adminQ = await pool.request().query(`
        SELECT IS_SRVROLEMEMBER('sysadmin') AS isSysAdmin,
               HAS_PERMS_BY_NAME(NULL, NULL, 'CONTROL SERVER') AS canControl
      `);
      const row = adminQ.recordset?.[0] || {};
      const isAdmin = (row.isSysAdmin === 1) || (row.canControl === 1);

      const all = await pool.request().query(`
        SELECT s.name AS schema_name, t.name AS table_name
        FROM sys.tables t JOIN sys.schemas s ON s.schema_id = t.schema_id
        ORDER BY s.name, t.name;
      `);
      await pool.close();

      const read = all.recordset.map(r => `${r.schema_name}.${r.table_name}`);
      const write = read.slice();

      const sid = createSession({ login: linked.login, password: linked.password, read, write, admin: isAdmin });
      const final = signSession(sid, linked.login);

      return res.redirect(
        `${APP_ORIGIN}/oidc/callback?token=${encodeURIComponent(final)}&user=${encodeURIComponent(JSON.stringify({ login: linked.login, admin: isAdmin }))}`
      );
    }

    // === 2. Первый вход — требуется привязка ===
    await auditEvent(req, 'USER_OIDC_FIRST_SEEN', 'Первый вход через Google — отправка на привязку SQL-аккаунта', {
      email: googleEmail,
      sub: googleSub
    });

    const tempToken = signTemp(googleSub, googleEmail);
    return res.redirect(
      `${APP_ORIGIN}/oidc/link-sql?tempToken=${encodeURIComponent(tempToken)}&email=${encodeURIComponent(googleEmail)}`
    );
  } catch (e) {
    console.error('[OIDC] googleCallback error:', e);
    await auditEvent(req, 'USER_LOGIN_GOOGLE_FAILED', 'Ошибка при входе через Google', {
      error: e.message || 'unknown',
      stack: e.stack
    });
    return res.status(500).send('Authentication failed');
  }
}

// POST /api/auth/oidc/link-sql  { tempToken, login, password }
export async function linkSqlAfterGoogle(req, res) {
  try {
    const { tempToken, login, password } = req.body || {};
    if (!tempToken || !login || !password) {
      return res.status(400).json({ error: 'tempToken, login, password required' });
    }

    let payload;
    try {
      payload = jwt.verify(tempToken, JWT_SECRET);
    } catch (err) {
      await auditEvent(req, 'USER_OIDC_LINK_FAILED', 'Не удалось привязать Google: неверный или просроченный tempToken');
      return res.status(401).json({ error: 'Invalid or expired tempToken' });
    }

    if (payload?.kind !== 'oidc-link' || !payload.sub) {
      await auditEvent(req, 'USER_OIDC_LINK_FAILED', 'Не удалось привязать Google: неверный тип токена');
      return res.status(400).json({ error: 'Invalid token kind' });
    }

    // Проверяем, что SQL-логин/пароль рабочие
    const pool = await new sql.ConnectionPool({
      server: process.env.DB_SERVER,
      port: Number(process.env.DB_PORT || 1433),
      database: process.env.DB_DATABASE,
      user: login,
      password,
      options: {
        encrypt: process.env.DB_ENCRYPT === 'true',
        trustServerCertificate: process.env.DB_TRUST_SERVER_CERTIFICATE !== 'false',
        enableArithAbort: true,
      },
      pool: { max: 1, min: 0, idleTimeoutMillis: 10000 },
    }).connect();

    await pool.close();

    // Сохраняем привязку
    linkGoogleToSql(payload.sub, login, password);

    await auditEvent(req, 'USER_OIDC_LINKED', 'Google-аккаунт успешно привязан к SQL-логину', {
      sqlLogin: login,
      googleEmail: payload.email || 'unknown',
      sub: payload.sub
    });

    return res.json({ ok: true, linked: true });
  } catch (e) {
    console.error('[OIDC] linkSqlAfterGoogle error:', e);
    await auditEvent(req, 'USER_OIDC_LINK_FAILED', 'Ошибка при привязке Google-аккаунта', {
      error: e.message
    });
    return res.status(500).json({ error: e.message || 'Link error' });
  }
}