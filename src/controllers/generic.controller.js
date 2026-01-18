// src/controllers/generic.controller.js
import { logToDb } from '../lib/logToDb.js';
import { sql } from '../db.js';
import { getPoolForReq } from '../lib/sessionPools.js';
import { BadRequest, NotFound } from '../lib/httpErrors.js';

/** Утилиты */
function splitFullName(full) {
  const cleaned = String(full || '').trim().replace(/[\[\]"]/g, '');
  const [schema, table] = cleaned.split('.');
  if (!schema || !table) throw BadRequest('Table must be in form schema.table');
  return { schema, table };
}
function qn(name) {
  return `[${String(name).replace(/]/g, ']]')}]`;
}
function fullQN(schema, table) {
  return `${qn(schema)}.${qn(table)}`;
}

/**
 * Определяем подходящий тип mssql по имени типа колонки
 * Возвращаем объект { kind: 'string'|'int'|'bigint'|'bit'|'float'|'decimal'|'date'|'binary', mssqlType }
 * mssqlType — значение из sql.* (или параметры, например sql.Decimal(18,4))
 */
function detectSqlType(typeName) {
  if (!typeName) return { kind: 'string', mssqlType: sql.NVarChar };
  const t = String(typeName).toLowerCase();
  if (t.includes('char') || t.includes('text') || t.includes('xml') || t.includes('json')) {
    return { kind: 'string', mssqlType: sql.NVarChar };
  }
  if (t === 'bit') return { kind: 'bit', mssqlType: sql.Bit };
  if (t === 'float' || t === 'real') return { kind: 'float', mssqlType: sql.Float };
  if (t === 'bigint') return { kind: 'bigint', mssqlType: sql.BigInt };
  if (t === 'int' || t === 'smallint' || t === 'tinyint') return { kind: 'int', mssqlType: sql.Int };
  if (t === 'decimal' || t === 'numeric' || t === 'money' || t === 'smallmoney') {
    // используем разумную дефолтную precision/scale — при необходимости можно улучшить
    return { kind: 'decimal', mssqlType: sql.Decimal(18, 4) };
  }
  // даты/время — обеспечиваем привязку как DateTime
  if (t.includes('date') || t.includes('time')) return { kind: 'date', mssqlType: sql.DateTime };
  if (t.includes('binary') || t.includes('image') || t.includes('varbinary')) return { kind: 'binary', mssqlType: sql.VarBinary };

  // По умолчанию — строка
  return { kind: 'string', mssqlType: sql.NVarChar };
}

/**
 * Приведение входного значения к значению, подходящему для mssql-параметра.
 * Возвращает { val } (можно доавть дополнительные флаги)
 */
function prepareValueForColumn(colMeta, rawValue) {
  const { type: typeName, isNullable } = colMeta || {};
  const t = detectSqlType(typeName);

  // пустые строки / undefined / null -> NULL (если колонка nullable), иначе стараемся привести к типу
  const isEmpty =
    rawValue === undefined ||
    rawValue === null ||
    (typeof rawValue === 'string' && rawValue.trim() === '');

  if (isEmpty) {
    if (isNullable) return { val: null, mssqlType: t.mssqlType };
    // если NOT NULL и пустое — для чисел попытаемся вернуть 0, для строк — пустую строку
    if (t.kind === 'int' || t.kind === 'bigint' || t.kind === 'float' || t.kind === 'decimal') return { val: 0, mssqlType: t.mssqlType };
    if (t.kind === 'bit') return { val: 0, mssqlType: t.mssqlType };
    return { val: '', mssqlType: t.mssqlType };
  }

  // Приводим по типу
  switch (t.kind) {
    case 'bit':
      if (typeof rawValue === 'boolean') return { val: rawValue ? 1 : 0, mssqlType: t.mssqlType };
      // строки '0'/'1'/'true'/'false'
      if (typeof rawValue === 'string') {
        const low = rawValue.trim().toLowerCase();
        if (low === 'true' || low === '1') return { val: 1, mssqlType: t.mssqlType };
        return { val: 0, mssqlType: t.mssqlType };
      }
      return { val: rawValue ? 1 : 0, mssqlType: t.mssqlType };

    case 'int':
      // попытка числа
      if (typeof rawValue === 'number') return { val: Math.trunc(rawValue), mssqlType: t.mssqlType };
      if (typeof rawValue === 'string' && rawValue.trim() !== '') {
        const n = Number(rawValue.replace(/\s+/g, ''));
        return { val: Number.isNaN(n) ? 0 : Math.trunc(n), mssqlType: t.mssqlType };
      }
      return { val: 0, mssqlType: t.mssqlType };

    case 'bigint':
      // BigInt может принимать string/number — mssql lib обычно принимает string
      if (typeof rawValue === 'bigint') return { val: rawValue.toString(), mssqlType: t.mssqlType };
      if (typeof rawValue === 'number') return { val: String(Math.trunc(rawValue)), mssqlType: t.mssqlType };
      if (typeof rawValue === 'string') return { val: rawValue.trim(), mssqlType: t.mssqlType };
      return { val: String(rawValue), mssqlType: t.mssqlType };

    case 'float':
      if (typeof rawValue === 'number') return { val: rawValue, mssqlType: t.mssqlType };
      if (typeof rawValue === 'string') {
        const f = Number(rawValue.replace(',', '.'));
        return { val: Number.isNaN(f) ? 0 : f, mssqlType: t.mssqlType };
      }
      return { val: 0, mssqlType: t.mssqlType };

    case 'decimal':
      if (typeof rawValue === 'number') return { val: rawValue, mssqlType: t.mssqlType };
      if (typeof rawValue === 'string') {
        const n = Number(rawValue.replace(/\s+/g, '').replace(',', '.'));
        return { val: Number.isNaN(n) ? 0 : n, mssqlType: t.mssqlType };
      }
      return { val: 0, mssqlType: t.mssqlType };

    case 'date':
      // если передали дату или ISO-строку — вернуть Date
      if (rawValue instanceof Date) return { val: rawValue, mssqlType: t.mssqlType };
      if (typeof rawValue === 'string') {
        const d = new Date(rawValue);
        if (!Number.isNaN(d.getTime())) return { val: d, mssqlType: t.mssqlType };
      }
      // fallback — NULL если nullable или current time
      return { val: isNullable ? null : new Date(), mssqlType: t.mssqlType };

    case 'binary':
      // ожидаем Buffer / base64 string
      if (Buffer.isBuffer(rawValue)) return { val: rawValue, mssqlType: t.mssqlType };
      if (typeof rawValue === 'string') return { val: Buffer.from(rawValue, 'base64'), mssqlType: t.mssqlType };
      return { val: null, mssqlType: t.mssqlType };

    case 'string':
    default:
      // Строки — безопасно привести к строке
      if (typeof rawValue === 'string') return { val: rawValue, mssqlType: t.mssqlType };
      // числа → строка, булевы → '1'/'0'
      if (rawValue === true || rawValue === false) return { val: rawValue ? '1' : '0', mssqlType: t.mssqlType };
      return { val: String(rawValue), mssqlType: t.mssqlType };
  }
}

/** ========== Экспорты для роутов ========== */

// GET /api/meta/:table
export const tableMeta = async (req, res, next) => {
  try {
    const { schema, table } = splitFullName(req.params.table);
    const pool = await getPoolForReq(req);
    const meta = await (async () => {
      // reuse readMeta below
      const reqM = pool.request()
        .input('schema', sql.NVarChar, schema)
        .input('table', sql.NVarChar, table);

      const colsQ = await reqM.query(`
        SELECT c.name AS name,
               TYPE_NAME(c.user_type_id) AS type,
               c.is_identity AS isIdentity,
               c.is_nullable AS isNullable
        FROM sys.columns c
        JOIN sys.tables t   ON t.object_id = c.object_id
        JOIN sys.schemas s  ON s.schema_id = t.schema_id
        WHERE s.name = @schema AND t.name = @table
        ORDER BY c.column_id;
      `);

      const pkQ = await reqM.query(`
        SELECT c.name AS name
        FROM sys.key_constraints k
        JOIN sys.index_columns ic
          ON ic.object_id = k.parent_object_id AND ic.index_id = k.unique_index_id
        JOIN sys.columns c
          ON c.object_id = ic.object_id AND c.column_id = ic.column_id
        JOIN sys.tables t  ON t.object_id = k.parent_object_id
        JOIN sys.schemas s ON s.schema_id = t.schema_id
        WHERE k.type = 'PK' AND s.name = @schema AND t.name = @table
        ORDER BY ic.key_ordinal;
      `);

      const columns = colsQ.recordset || [];
      const pkColumns = (pkQ.recordset || []).map(r => r.name);
      if (!columns.length) throw NotFound('Table not found');
      return { table: `${schema}.${table}`, columns, pkColumns };
    })();

    res.json(meta);
  } catch (e) { next(e); }
};

// GET /api/table/:table?page=&page_size=&q=
export const listRows = async (req, res, next) => {
  try {
    const { schema, table } = splitFullName(req.params.table);
    const page = Math.max(parseInt(req.query.page ?? '1', 10), 1);
    const size = Math.min(Math.max(parseInt(req.query.page_size ?? '20', 10), 1), 200);
    const q = (req.query.q ?? '').trim();

    const pool = await getPoolForReq(req);
    // reuse readMeta to get columns and pk
    const meta = await (async () => {
      const reqM = pool.request()
        .input('schema', sql.NVarChar, schema)
        .input('table', sql.NVarChar, table);

      const colsQ = await reqM.query(`
        SELECT c.name AS name,
               TYPE_NAME(c.user_type_id) AS type,
               c.is_identity AS isIdentity,
               c.is_nullable AS isNullable
        FROM sys.columns c
        JOIN sys.tables t   ON t.object_id = c.object_id
        JOIN sys.schemas s  ON s.schema_id = t.schema_id
        WHERE s.name = @schema AND t.name = @table
        ORDER BY c.column_id;
      `);

      const pkQ = await reqM.query(`
        SELECT c.name AS name
        FROM sys.key_constraints k
        JOIN sys.index_columns ic
          ON ic.object_id = k.parent_object_id AND ic.index_id = k.unique_index_id
        JOIN sys.columns c
          ON c.object_id = ic.object_id AND c.column_id = ic.column_id
        JOIN sys.tables t  ON t.object_id = k.parent_object_id
        JOIN sys.schemas s ON s.schema_id = t.schema_id
        WHERE k.type = 'PK' AND s.name = @schema AND t.name = @table
        ORDER BY ic.key_ordinal;
      `);

      const columns = colsQ.recordset || [];
      const pkColumns = (pkQ.recordset || []).map(r => r.name);
      if (!columns.length) throw NotFound('Table not found');
      return { table: `${schema}.${table}`, columns, pkColumns };
    })();

    const full = fullQN(schema, table);
    const textCols = meta.columns
      .filter(c => ['char','nchar','varchar','nvarchar','text','ntext'].includes(String(c.type).toLowerCase()))
      .map(c => c.name);

    const hasQ = q.length > 0 && textCols.length > 0;
    const where = hasQ
      ? 'WHERE ' + textCols.map(c => `${qn(c)} LIKE @q`).join(' OR ')
      : '';

    const orderByCols = meta.pkColumns.length ? meta.pkColumns : [meta.columns[0].name];
    const orderBy = orderByCols.map(c => qn(c)).join(', ');

    const offset = (page - 1) * size;

    const request = pool.request()
      .input('offset', sql.Int, offset)
      .input('limit', sql.Int, size);
    if (hasQ) request.input('q', sql.NVarChar, `%${q}%`);

    const query = `
      SELECT *
      FROM ${full}
      ${where}
      ORDER BY ${orderBy}
      OFFSET @offset ROWS FETCH NEXT @limit ROWS ONLY;

      SELECT COUNT(1) AS total
      FROM ${full}
      ${where};
    `;

    const result = await request.query(query);
    const items = result.recordsets[0] || [];
    const total = result.recordsets[1]?.[0]?.total ?? 0;

    res.json({ page, page_size: size, total, items });
  } catch (e) { next(e); }
};

// POST /api/table/:table
export const createRow = async (req, res, next) => {
  try {
    const { schema, table } = splitFullName(req.params.table);
    const body = req.body || {};

    const pool = await getPoolForReq(req);
    const meta = await (async () => {
      const reqM = pool.request()
        .input('schema', sql.NVarChar, schema)
        .input('table', sql.NVarChar, table);

      const colsQ = await reqM.query(`
        SELECT c.name AS name,
               TYPE_NAME(c.user_type_id) AS type,
               c.is_identity AS isIdentity,
               c.is_nullable AS isNullable
        FROM sys.columns c
        JOIN sys.tables t   ON t.object_id = c.object_id
        JOIN sys.schemas s  ON s.schema_id = t.schema_id
        WHERE s.name = @schema AND t.name = @table
        ORDER BY c.column_id;
      `);

      const pkQ = await reqM.query(`
        SELECT c.name AS name
        FROM sys.key_constraints k
        JOIN sys.index_columns ic
          ON ic.object_id = k.parent_object_id AND ic.index_id = k.unique_index_id
        JOIN sys.columns c
          ON c.object_id = ic.object_id AND c.column_id = ic.column_id
        JOIN sys.tables t  ON t.object_id = k.parent_object_id
        JOIN sys.schemas s ON s.schema_id = t.schema_id
        WHERE k.type = 'PK' AND s.name = @schema AND t.name = @table
        ORDER BY ic.key_ordinal;
      `);

      const columns = colsQ.recordset || [];
      const pkColumns = (pkQ.recordset || []).map(r => r.name);
      if (!columns.length) throw NotFound('Table not found');
      return { table: `${schema}.${table}`, columns, pkColumns };
    })();

    const allowed = meta.columns.filter(
      c => !c.isIdentity && Object.prototype.hasOwnProperty.call(body, c.name)
    );
    if (!allowed.length) throw BadRequest('Nothing to insert');

    const cols = allowed.map(c => qn(c.name)).join(', ');
    const vals = allowed.map(c => `@p_${c.name}`).join(', ');
    const full = fullQN(schema, table);

    const request = pool.request();
    for (const c of allowed) {
      const { val, mssqlType } = prepareValueForColumn(c, body[c.name]);
      request.input(`p_${c.name}`, mssqlType, val);
    }

    const result = await request.query(`
      INSERT INTO ${full} (${cols})
      OUTPUT inserted.*
      VALUES (${vals});
    `);

    const row = result.recordset?.[0];

    //------------------------ ЛОГИРОВАНИЕ -------------------------
    if (row) {
      await logToDb(
        `${schema}.${table}.create`,
        req.auth?.login ?? "anonymous",
        row[meta.pkColumns[0]] ?? null,
        { after: row }
      );
    }
    //--------------------------------------------------------------

    res.status(201).json(row);

  } catch (e) { next(e); }
};

// PUT /api/table/:table/:id   (если PK один)
// PUT /api/table/:table?pk1=&pk2=...   (составной PK)
export const updateRow = async (req, res, next) => {
  try {
    const { schema, table } = splitFullName(req.params.table);
    const body = req.body || {};

    const pool = await getPoolForReq(req);
    const meta = await (async () => {
      const reqM = pool.request()
        .input('schema', sql.NVarChar, schema)
        .input('table', sql.NVarChar, table);

      const colsQ = await reqM.query(`
        SELECT c.name AS name,
               TYPE_NAME(c.user_type_id) AS type,
               c.is_identity AS isIdentity,
               c.is_nullable AS isNullable
        FROM sys.columns c
        JOIN sys.tables t   ON t.object_id = c.object_id
        JOIN sys.schemas s  ON s.schema_id = t.schema_id
        WHERE s.name = @schema AND t.name = @table
        ORDER BY c.column_id;
      `);

      const pkQ = await reqM.query(`
        SELECT c.name AS name
        FROM sys.key_constraints k
        JOIN sys.index_columns ic
          ON ic.object_id = k.parent_object_id AND ic.index_id = k.unique_index_id
        JOIN sys.columns c
          ON c.object_id = ic.object_id AND c.column_id = ic.column_id
        JOIN sys.tables t  ON t.object_id = k.parent_object_id
        JOIN sys.schemas s ON s.schema_id = t.schema_id
        WHERE k.type = 'PK' AND s.name = @schema AND t.name = @table
        ORDER BY ic.key_ordinal;
      `);

      const columns = colsQ.recordset || [];
      const pkColumns = (pkQ.recordset || []).map(r => r.name);
      if (!columns.length) throw NotFound('Table not found');
      return { table: `${schema}.${table}`, columns, pkColumns };
    })();

    if (!meta.pkColumns.length) throw BadRequest('Table must have PRIMARY KEY');

    // --- Получаем PK ---
    const pkVals = {};
    if (req.params.id && meta.pkColumns.length === 1) {
      pkVals[meta.pkColumns[0]] = req.params.id;
    } else {
      for (const k of meta.pkColumns) {
        const v = req.query[k] ?? body[k];
        if (v === undefined || v === null || v === '')
          throw BadRequest(`Missing PK part: ${k}`);
        pkVals[k] = v;
      }
    }

    // --- Читаем предыдущее значение строки для аудита ---
    const reqPrev = pool.request();
    for (const k of meta.pkColumns) {
      const colMeta = meta.columns.find(x => x.name === k) || {};
      const { val, mssqlType } = prepareValueForColumn(colMeta, pkVals[k]);
      reqPrev.input(`pk_${k}`, mssqlType, val);
    }
    const wherePrev = meta.pkColumns
      .map(k => `${qn(k)} = @pk_${k}`)
      .join(" AND ");

    const prevQ = await reqPrev.query(`
      SELECT *
      FROM ${fullQN(schema, table)}
      WHERE ${wherePrev};
    `);
    const prev = prevQ.recordset?.[0] || null;
    if (!prev) throw NotFound("Row not found");

    // --- Определяем изменяемые поля ---
    const toSet = meta.columns
      .filter(c =>
        !c.isIdentity &&
        !meta.pkColumns.includes(c.name) &&
        Object.prototype.hasOwnProperty.call(body, c.name)
      );
    if (!toSet.length) throw BadRequest("Nothing to update");

    const setSql = toSet.map(c => `${qn(c.name)} = @set_${c.name}`).join(', ');
    const whereSql = wherePrev;
    const full = fullQN(schema, table);

    const request = pool.request();

    // SET параметры
    for (const c of toSet) {
      const { val, mssqlType } = prepareValueForColumn(c, body[c.name]);
      request.input(`set_${c.name}`, mssqlType, val);
    }

    // PK параметры
    for (const k of meta.pkColumns) {
      const colMeta = meta.columns.find(x => x.name === k) || {};
      const { val, mssqlType } = prepareValueForColumn(colMeta, pkVals[k]);
      request.input(`pk_${k}`, mssqlType, val);
    }

    const result = await request.query(`
      UPDATE ${full}
      SET ${setSql}
      OUTPUT inserted.*
      WHERE ${whereSql};
    `);

    const row = result.recordset?.[0];
    if (!row) throw NotFound("Row not found");

    // ----------- ЛОГИРОВАНИЕ DIFFERENCE -----------
    const diff = {};
    for (const c of toSet) {
      const name = c.name;
      const before = prev[name];
      const after = row[name];
      if (before !== after) {
        diff[name] = { before, after };
      }
    }

    await logToDb(
      `${schema}.${table}.update`,
      req.auth?.login ?? "anonymous",
      meta.pkColumns.length === 1 ? row[meta.pkColumns[0]] : null,
      { changed: diff, pk: pkVals }
    );
    // ------------------------------------------------

    res.json(row);

  } catch (e) {
    next(e);
  }
};

// DELETE /api/table/:table/:id
// DELETE /api/table/:table?pk1=&pk2=...
export const deleteRow = async (req, res, next) => {
  try {
    const { schema, table } = splitFullName(req.params.table);

    const pool = await getPoolForReq(req);
    const meta = await (async () => {
      const reqM = pool.request()
        .input('schema', sql.NVarChar, schema)
        .input('table', sql.NVarChar, table);

      const colsQ = await reqM.query(`
        SELECT c.name AS name,
               TYPE_NAME(c.user_type_id) AS type,
               c.is_identity AS isIdentity,
               c.is_nullable AS isNullable
        FROM sys.columns c
        JOIN sys.tables t   ON t.object_id = c.object_id
        JOIN sys.schemas s  ON s.schema_id = t.schema_id
        WHERE s.name = @schema AND t.name = @table
        ORDER BY c.column_id;
      `);

      const pkQ = await reqM.query(`
        SELECT c.name AS name
        FROM sys.key_constraints k
        JOIN sys.index_columns ic
          ON ic.object_id = k.parent_object_id AND ic.index_id = k.unique_index_id
        JOIN sys.columns c
          ON c.object_id = ic.object_id AND c.column_id = ic.column_id
        JOIN sys.tables t  ON t.object_id = k.parent_object_id
        JOIN sys.schemas s ON s.schema_id = t.schema_id
        WHERE k.type = 'PK' AND s.name = @schema AND t.name = @table
        ORDER BY ic.key_ordinal;
      `);

      const columns = colsQ.recordset || [];
      const pkColumns = (pkQ.recordset || []).map(r => r.name);
      if (!columns.length) throw NotFound("Table not found");

      return { table: `${schema}.${table}`, columns, pkColumns };
    })();

    if (!meta.pkColumns.length) throw BadRequest("Table must have PRIMARY KEY");

    // --- Получаем PK ---
    const pkVals = {};
    if (req.params.id && meta.pkColumns.length === 1) {
      pkVals[meta.pkColumns[0]] = req.params.id;
    } else {
      for (const k of meta.pkColumns) {
        const v = req.query[k];
        if (v === undefined || v === null || v === "") {
          throw BadRequest(`Missing PK part: ${k}`);
        }
        pkVals[k] = v;
      }
    }

    // --- Читаем строку ДО удаления ---
    const reqPrev = pool.request();
    for (const k of meta.pkColumns) {
      const colMeta = meta.columns.find(x => x.name === k) || {};
      const { val, mssqlType } = prepareValueForColumn(colMeta, pkVals[k]);
      reqPrev.input(`pk_${k}`, mssqlType, val);
    }

    const whereSql = meta.pkColumns
      .map(k => `${qn(k)} = @pk_${k}`)
      .join(" AND ");

    const prevQ = await reqPrev.query(`
      SELECT *
      FROM ${fullQN(schema, table)}
      WHERE ${whereSql};
    `);

    const prevRow = prevQ.recordset?.[0] || null;
    if (!prevRow) throw NotFound("Row not found");

    // --- DELETE ---
    const reqDel = pool.request();
    for (const k of meta.pkColumns) {
      const colMeta = meta.columns.find(x => x.name === k) || {};
      const { val, mssqlType } = prepareValueForColumn(colMeta, pkVals[k]);
      reqDel.input(`pk_${k}`, mssqlType, val);
    }

    const result = await reqDel.query(`
      DELETE FROM ${fullQN(schema, table)}
      WHERE ${whereSql};
    `);

    if ((result.rowsAffected?.[0] ?? 0) === 0)
      throw NotFound("Row not found");

    // --- Логирование ---
    await logToDb(
      `${schema}.${table}.delete`,
      req.auth?.login ?? "anonymous",
      meta.pkColumns.length === 1 ? pkVals[meta.pkColumns[0]] : null,
      { deleted: prevRow, pk: pkVals }
    );

    res.status(204).send();

  } catch (e) {
    next(e);
  }
};