// src/app.js
import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import morgan from 'morgan';

// логи
import { logger } from './lib/logger.js';

// middlewares (импортируем прежде чем использовать)
import { requestId, requestLogger } from './middlewares/logging.js';
import { errorHandler } from './middlewares/errorHandler.js';

// роуты
import authRoutes from './routes/auth.routes.js';
import genericRoutes from './routes/generic.routes.js';
import adminRoutes from './routes/admin.routes.js';
import usersRoutes from './routes/users.routes.js';
import debugRoutes from './routes/debug.routes.js';

const app = express();

// корректная работа за прокси
app.set('trust proxy', true);

// базовые мидлвары
app.use(cors());
app.use(express.json());

// request id должен быть первым, чтобы дальше middleware/логгеры его видели
app.use(requestId);

// morgan пишет в logger.stream (технический лог)
app.use(morgan('combined', { stream: logger.stream }));

// наш кастомный логгер, который пишет детальные мета-данные (REQ/RES)
app.use(requestLogger);

// health
app.get('/api/health', (_req, res) => res.json({ ok: true }));

// ====== РОУТЫ (всё выше 404!) ======
app.use('/api', authRoutes);          // /api/auth/*
app.use('/api', genericRoutes);       // /api/meta/*, /api/table/*
app.use('/api/admin', adminRoutes);   // /api/admin/* (прочие админ-ручки)
app.use('/api/admin', usersRoutes);   // /api/admin/users, /api/admin/users/:id
app.use('/api', debugRoutes);         // /api/debug/* (если есть)

// ====== 404 в самом конце ======
app.use((req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// глобальный обработчик ошибок — всегда последним
app.use(errorHandler);

export default app;
