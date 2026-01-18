// src/controllers/users.controller.js
import { logToDb } from '../lib/logToDb.js';
import { getPool, sql } from '../db.js';
import { BadRequest, NotFound, Conflict } from '../lib/httpErrors.js';
import { audit } from '../lib/logger.js';

/*
CREATE TABLE dbo.Users(
  id INT IDENTITY(1,1) PRIMARY KEY,
  email NVARCHAR(255) NOT NULL UNIQUE,
  full_name NVARCHAR(255) NOT NULL,
  created_at DATETIME2 NOT NULL DEFAULT SYSUTCDATETIME()
);
*/

function getActor(req) {
  // кто выполняет операцию — полезно для аудита (admin routes должны передавать req.auth)
  try { return req.auth?.login ?? 'anonymous'; } catch { return 'anonymous'; }
}

export const listUsers = async (req, res, next) => {
  try {
    const { page = 1, page_size = 20 } = req.query;
    const rawQ = typeof req.query.q === 'string' ? req.query.q : '';
    const q = rawQ.trim();

    const size = Math.min(Math.max(parseInt(page_size, 10) || 20, 1), 100);
    const pageNum = Math.max(parseInt(page, 10) || 1, 1);
    const offset = (pageNum - 1) * size;

    const pool = await getPool();
    const request = pool.request();
    // если пустой поиск — передаём '%' чтобы выражение (LIKE @q) искало все
    const qParam = q.length ? `%${q}%` : '%';
    request.input('q', sql.NVarChar, qParam);
    request.input('limit', sql.Int, size);
    request.input('offset', sql.Int, offset);

    const result = await request.query(`
      WITH filtered AS (
        SELECT id, email, full_name, created_at
        FROM dbo.Users
        WHERE @q = '%' OR (email LIKE @q OR full_name LIKE @q)
      )
      SELECT *
      FROM filtered
      ORDER BY id DESC
      OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY;

      SELECT COUNT(*) AS total
      FROM dbo.Users
      WHERE @q = '%' OR (email LIKE @q OR full_name LIKE @q);
    `);

    const items = result.recordsets?.[0] ?? [];
    const total = (result.recordsets?.[1]?.[0]?.total) ?? items.length;

    res.json({ page: pageNum, page_size: size, total, items });
  } catch (e) {
    next(e);
  }
};

export const getUser = async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) throw BadRequest('Invalid id');

    const pool = await getPool();
    const result = await pool.request()
      .input('id', sql.Int, id)
      .query('SELECT id, email, full_name, created_at FROM dbo.Users WHERE id = @id');

    const row = result.recordset?.[0];
    if (!row) throw NotFound('User not found');

    res.json(row);
  } catch (e) {
    next(e);
  }
};

export const createUser = async (req, res, next) => {
  // trim и минимальная валидация
  const rawEmail = req.body?.email ?? '';
  const rawFull = req.body?.full_name ?? '';
  const email = String(rawEmail).trim();
  const full_name = String(rawFull).trim();

  try {
    if (!email || !full_name) throw BadRequest('email and full_name are required');

    const pool = await getPool();
    const tx = new sql.Transaction(pool);
    await tx.begin();

    try {
      const exists = await new sql.Request(tx)
        .input('email', sql.NVarChar, email)
        .query('SELECT 1 AS v FROM dbo.Users WHERE email = @email');

      if (exists.recordset?.length) throw Conflict('Email already exists');

      const insert = await new sql.Request(tx)
        .input('email', sql.NVarChar, email)
        .input('full_name', sql.NVarChar, full_name)
        .query(`
          INSERT INTO dbo.Users (email, full_name)
          OUTPUT inserted.id, inserted.email, inserted.full_name, inserted.created_at
          VALUES (@email, @full_name)
        `);

      await tx.commit();

      const created = insert.recordset?.[0] ?? null;
      // аудит
      await logToDb(
        "users.create",
        getActor(req),
        created?.id,
        {
          email: created?.email ?? email,
          full_name: created?.full_name ?? full_name
        }
      );

      res.status(201).json(created);
    } catch (err) {
      await tx.rollback();

      // попытка ловить уникальную ошибку (примерно)
      const text = String(err?.message || err);
      if (/unique|violation|duplicate/i.test(text)) {
        return next(Conflict('Email already exists'));
      }
      throw err;
    }
  } catch (e) {
    next(e);
  }
};

export const updateUser = async (req, res, next) => {
  const rawEmail = req.body?.email;
  const rawFull = req.body?.full_name;
  const email = rawEmail !== undefined ? String(rawEmail).trim() : undefined;
  const full_name = rawFull !== undefined ? String(rawFull).trim() : undefined;

  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) throw BadRequest('Invalid id');
    if (email === undefined && full_name === undefined) throw BadRequest('Nothing to update');

    const pool = await getPool();

    // optional: fetch previous row for audit diff
    const prevQ = await pool.request().input('id', sql.Int, id)
      .query('SELECT id, email, full_name FROM dbo.Users WHERE id = @id');
    const prev = prevQ.recordset?.[0] ?? null;
    if (!prev) throw NotFound('User not found');

    const sets = [];
    const request = pool.request().input('id', sql.Int, id);

    if (email !== undefined) {
      sets.push('email = @email');
      request.input('email', sql.NVarChar, email);
    }
    if (full_name !== undefined) {
      sets.push('full_name = @full_name');
      request.input('full_name', sql.NVarChar, full_name);
    }

    const result = await request.query(`
      UPDATE dbo.Users
      SET ${sets.join(', ')}
      OUTPUT inserted.id, inserted.email, inserted.full_name, inserted.created_at
      WHERE id = @id
    `);

    const row = result.recordset?.[0];
    if (!row) throw NotFound('User not found');

    // аудит — какие поля поменяны
    const changed = {};
    if (email !== undefined && email !== prev?.email) changed.email = { before: prev?.email, after: email };
    if (full_name !== undefined && full_name !== prev?.full_name) changed.full_name = { before: prev?.full_name, after: full_name };

    await logToDb(
      "users.update",
      getActor(req),
      row.id,
      { changed }
    );

    res.json(row);
  } catch (e) {
    // ловим конфликт по уникальности
    const text = String(e?.message || e);
    if (/unique|violation|duplicate/i.test(text)) {
      return next(Conflict('Email already exists'));
    }
    next(e);
  }
};

export const deleteUser = async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) throw BadRequest('Invalid id');

    const pool = await getPool();
    const result = await pool.request()
      .input('id', sql.Int, id)
      .query(`
        DELETE FROM dbo.Users
        OUTPUT deleted.id, deleted.email, deleted.full_name
        WHERE id = @id
      `);

    const deleted = result.recordset?.[0];
    if (!deleted) throw NotFound('User not found');

    // аудит
    await logToDb(
      "users.delete",
      getActor(req),
      deleted.id,
      deleted
    );

    res.status(204).send();
  } catch (e) {
    next(e);
  }
};
