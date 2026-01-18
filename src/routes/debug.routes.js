// src/routes/debug.routes.js
import { Router } from 'express'
import { requireAuth } from '../middlewares/requireAuth.js'
import { sql } from '../db.js'

const r = Router()

// Кто я? Проверяем, что requireAuth видит сессию и пользователя
r.get('/debug/whoami', requireAuth, (req, res) => {
  const s = req.auth?.session || {}
  return res.json({
    login: req.auth?.login || null,
    admin: !!s.admin,
    readTables: Array.from(s.read || []),
    writeTables: Array.from(s.write || []),
    hasPassword: !!s.password, // для проверки, пронесся ли пароль в сессию
  })
})

// Прямой ping к MSSQL с текущими кредами (из сессии)
r.get('/debug/db-ping', requireAuth, async (req, res) => {
  const { login, session } = req.auth || {}
  if (!session?.password) {
    return res.status(400).json({ error: 'No SQL password in session' })
  }
  try {
    const pool = await new sql.ConnectionPool({
      server: process.env.DB_SERVER,
      port: Number(process.env.DB_PORT || 1433),
      database: process.env.DB_DATABASE,
      user: login,
      password: session.password,
      options: {
        encrypt: process.env.DB_ENCRYPT === 'true',
        trustServerCertificate: process.env.DB_TRUST_SERVER_CERTIFICATE !== 'false',
        enableArithAbort: true,
      },
      pool: { max: 1, min: 0, idleTimeoutMillis: 10000 },
    }).connect()

    const pong = await pool.request().query('SELECT 1 AS ok')
    await pool.close()
    return res.json({ ok: true, pong: pong.recordset })
  } catch (e) {
    return res.status(500).json({ ok: false, error: e.message })
  }
})

export default r
