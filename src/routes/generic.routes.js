// src/routes/generic.routes.js
import { Router } from 'express';
import { listRows, tableMeta, createRow, updateRow, deleteRow } from '../controllers/generic.controller.js';
import { requireAuth } from '../middlewares/requireAuth.js';
import { allowReadTable, allowWriteTable } from '../middlewares/enforceAcl.js';

const r = Router();

function canon(x) {
  return String(x || '')
    .replace(/[\[\]"]/g, '')
    .replace(/\s+/g, '')
    .toLowerCase();
}

r.get('/meta/tables', requireAuth, (req, res) => {
  const read = req.auth?.session?.read || new Set();
  const arr = read instanceof Set ? [...read] : Array.isArray(read) ? read : [];
  // вернём нормализованные имена (schema.table, lower-case)
  res.json(arr.map(canon));
});

r.get('/meta/:table',   requireAuth, allowReadTable,  tableMeta);
r.get('/table/:table',  requireAuth, allowReadTable,  listRows);
r.post('/table/:table', requireAuth, allowWriteTable, createRow);
r.put('/table/:table/:id', requireAuth, allowWriteTable, updateRow);
r.put('/table/:table',     requireAuth, allowWriteTable, updateRow);
r.delete('/table/:table/:id', requireAuth, allowWriteTable, deleteRow);
r.delete('/table/:table',     requireAuth, allowWriteTable, deleteRow);

export default r;
