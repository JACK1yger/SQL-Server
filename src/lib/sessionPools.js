// src/lib/sessionPools.js
import sql from 'mssql';

const pools = new Map(); // sid -> { pool }

function cfg(login, password) {
  return {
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
    pool: { max: 5, min: 0, idleTimeoutMillis: 30000 },
  };
}

export async function getPoolForReq(req) {
  const sid = req.auth?.sid;
  const s = req.auth?.session;
  if (!sid || !s) {
    const err = new Error('No session'); err.statusCode = 401; throw err;
  }
  if (!s.password) { // ключевая проверка
    const err = new Error('Session has no password'); err.statusCode = 401; throw err;
  }

  const existing = pools.get(sid)?.pool;
  if (existing?.connected) return existing;

  if (existing) { try { existing.close(); } catch {} }
  const pool = await new sql.ConnectionPool(cfg(s.login, s.password)).connect();
  pools.set(sid, { pool });
  return pool;
}

export function closePool(sid) {
  const e = pools.get(sid);
  if (e?.pool) { try { e.pool.close(); } catch {} }
  pools.delete(sid);
}
