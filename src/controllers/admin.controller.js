// src/controllers/admin.controller.js
import { sql } from '../db.js';
import { getPoolForReq } from '../lib/sessionPools.js';
import { auditEvent } from '../lib/auditEvents.js'; // ← ДОБАВИЛ!

const qn = (name) => `[${String(name).replace(/]/g, ']]')}]`;
const errText = (e) => e?.originalError?.info?.message || e?.message || 'Admin action failed';

// GET /api/admin/logins — без изменений
export async function listLogins(req, res, next) {
  try {
    const pool = await getPoolForReq(req);
    const r = await pool.request().query(`
      SELECT
        sp.name,
        sp.type_desc,
        sl.is_disabled,
        sl.default_database_name,
        sp.create_date
      FROM master.sys.server_principals AS sp
      LEFT JOIN master.sys.sql_logins AS sl
        ON sl.principal_id = sp.principal_id
      WHERE sp.type = 'S'
        AND sp.name NOT IN ('##MS_PolicyEventProcessingLogin##','##MS_PolicyTsqlExecutionLogin##')
      ORDER BY sp.name;
    `);
    res.json(r.recordset || []);
  } catch (e) { next(e); }
}

export async function listDbUsers(req, res, next) {
  try {
    const pool = await getPoolForReq(req);
    const r = await pool.request().query(`
      SELECT name, type_desc, authentication_type_desc, create_date
      FROM sys.database_principals
      WHERE type IN ('S','U')
        AND name NOT IN ('dbo','guest','INFORMATION_SCHEMA','sys')
      ORDER BY name;
    `);
    res.json(r.recordset || []);
  } catch (e) {
    console.error('[admin/listDbUsers]', e);
    res.status(500).json({ error: errText(e) });
  }
}

// POST /api/admin/logins — с аудитом!
export async function createLoginAndUser(req, res) {
  const { login, password, createUser = true, roles = [], grants = {} } = req.body || {};
  if (!login || !password) return res.status(400).json({ error: 'login and password are required' });

  try {
    const pool = await getPoolForReq(req);

    // === ВЫПОЛНЯЕМ ДЕЙСТВИЯ ===
    await pool.request()
      .input('p_login', sql.NVarChar, login)
      .input('p_pwd',   sql.NVarChar, password)
      .query(`
        DECLARE @login sysname       = @p_login;
        DECLARE @pwd   nvarchar(128) = @p_pwd;
        DECLARE @pwdLit nvarchar(max) = N'N''' + REPLACE(@pwd, '''', '''''') + N'''';
        DECLARE @sql nvarchar(max) =
          N'IF NOT EXISTS(SELECT 1 FROM sys.server_principals WHERE name = ' + QUOTENAME(@login, '''') + N')
               CREATE LOGIN ' + QUOTENAME(@login) + N' WITH PASSWORD=' + @pwdLit + N', CHECK_POLICY=OFF;';
        EXEC (@sql);
      `);

    if (createUser) {
      await pool.request()
        .input('p_login', sql.NVarChar, login)
        .query(`
          DECLARE @login sysname = @p_login;
          DECLARE @sql nvarchar(max) =
            N'IF NOT EXISTS(SELECT 1 FROM sys.database_principals WHERE name = ' + QUOTENAME(@login, '''') + N')
                 CREATE USER ' + QUOTENAME(@login) + N' FOR LOGIN ' + QUOTENAME(@login) + N' WITH DEFAULT_SCHEMA = dbo;';
          EXEC (@sql);
        `);

      for (const role of roles) {
        await pool.request()
          .input('p_login', sql.NVarChar, login)
          .input('p_role',  sql.NVarChar, role)
          .query(`
            DECLARE @login sysname = @p_login, @role sysname = @p_role;
            IF IS_ROLEMEMBER(@role, @login) IS NULL OR IS_ROLEMEMBER(@role, @login) = 0
            BEGIN
              DECLARE @sql nvarchar(max) = N'ALTER ROLE ' + QUOTENAME(@role) + N' ADD MEMBER ' + QUOTENAME(@login) + N';';
              EXEC (@sql);
            END
          `);
      }

      const readTables  = Array.isArray(grants.read)  ? grants.read  : [];
      const writeTables = Array.isArray(grants.write) ? grants.write : [];

      for (const full of readTables) {
        const [schema, table] = String(full).split('.');
        if (!schema || !table) continue;
        await pool.request().query(`GRANT SELECT ON ${qn(schema)}.${qn(table)} TO ${qn(login)};`);
      }
      for (const full of writeTables) {
        const [schema, table] = String(full).split('.');
        if (!schema || !table) continue;
        await pool.request().query(`GRANT INSERT, UPDATE, DELETE ON ${qn(schema)}.${qn(table)} TO ${qn(login)};`);
      }
    }

    // АУДИТ СОЗДАНИЯ ПОЛЬЗОВАТЕЛЯ
    await auditEvent(req, 'USER_CREATED', `Создан SQL-логин: ${login}`, {
      targetLogin: login,
      createUser,
      roles: roles.length ? roles : undefined,
      readTables: readTables.length ? readTables : undefined,
      writeTables: writeTables.length ? writeTables : undefined,
      createdBy: req.auth?.login
    });

    res.status(201).json({ ok: true });
  } catch (e) {
    console.error('[admin/createLoginAndUser]', e);

    // Даже при ошибке — логируем попытку
    await auditEvent(req, 'USER_CREATE_FAILED', `Ошибка при создании логина: ${login}`, {
      targetLogin: login,
      error: errText(e),
      createdBy: req.auth?.login
    });

    res.status(500).json({ error: errText(e) });
  }
}

// DELETE /api/admin/logins/:login — с аудитом!
export async function deleteLoginAndUser(req, res) {
  const login = req.params.login;
  if (!login) return res.status(400).json({ error: 'login param required' });
  if (login === req.auth?.login) return res.status(400).json({ error: 'Cannot drop current login' });

  try {
    const pool = await getPoolForReq(req);

    await pool.request()
      .input('p_login', sql.NVarChar, login)
      .query(`
        DECLARE @login sysname = @p_login;

        DECLARE @uid int = USER_ID(@login);
        IF @uid IS NOT NULL
        BEGIN
          DECLARE @s sysname, @sql nvarchar(max);
          DECLARE cur CURSOR LOCAL FAST_FORWARD FOR
            SELECT name FROM sys.schemas WHERE principal_id = @uid;
          OPEN cur; FETCH NEXT FROM cur INTO @s;
          WHILE @@FETCH_STATUS = 0
          BEGIN
            SET @sql = N'ALTER AUTHORIZATION ON SCHEMA::' + QUOTENAME(@s) + N' TO dbo;';
            EXEC (@sql);
            FETCH NEXT FROM cur INTO @s;
          END
          CLOSE cur; DEALLOCATE cur;

          SET @sql = N'DROP USER ' + QUOTENAME(@login) + N';';
          EXEC (@sql);
        END

        IF EXISTS(SELECT 1 FROM sys.server_principals WHERE name = @login)
        BEGIN
          DECLARE @sql2 nvarchar(max) = N'DROP LOGIN ' + QUOTENAME(@login) + N';';
          EXEC (@sql2);
        END
      `);

    // АУДИТ УДАЛЕНИЯ
    await auditEvent(req, 'USER_DELETED', `Удалён SQL-логин: ${login}`, {
      targetLogin: login,
      deletedBy: req.auth?.login
    });

    res.status(204).send();
  } catch (e) {
    console.error('[admin/deleteLoginAndUser]', e);

    await auditEvent(req, 'USER_DELETE_FAILED', `Ошибка при удалении логина: ${login}`, {
      targetLogin: login,
      error: errText(e),
      deletedBy: req.auth?.login
    });

    res.status(500).json({ error: errText(e) });
  }
}