// src/routes/users.routes.js
import { Router } from 'express';
import { requireAuth } from '../middlewares/requireAuth.js';
import { requireAdmin } from '../middlewares/requireAdmin.js';
import {
  listUsers,
  getUser,
  createUser,
  updateUser,
  deleteUser,
} from '../controllers/users.controller.js';

const r = Router();

// Все ручки — только для аутентифицированного админа
r.use(requireAuth, requireAdmin);

// ВАЖНО: пути начинаются с /users
r.get('/users',        listUsers);      // GET    /api/admin/users
r.get('/users/:id',    getUser);        // GET    /api/admin/users/:id
r.post('/users',       createUser);     // POST   /api/admin/users
r.put('/users/:id',    updateUser);     // PUT    /api/admin/users/:id
r.delete('/users/:id', deleteUser);     // DELETE /api/admin/users/:id

export default r;
