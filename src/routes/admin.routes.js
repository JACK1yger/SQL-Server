// src/routes/admin.routes.js
import { Router } from 'express';
import { requireAuth } from '../middlewares/requireAuth.js';
import { requireAdmin } from '../middlewares/requireAdmin.js';
import {
  listLogins,
  listDbUsers,
  createLoginAndUser,
  deleteLoginAndUser,
} from '../controllers/admin.controller.js';

const r = Router();

// всё, что ниже — только для авторизованных админов
r.use(requireAuth, requireAdmin);

r.get('/logins', listLogins);
r.get('/db-users', listDbUsers);
r.post('/logins', createLoginAndUser);
r.delete('/logins/:login', deleteLoginAndUser);

export default r;
